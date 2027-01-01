import { Recipe, axis, hiddenAxes, type Terminal } from "./recipe";
import { glmLinear } from "./glm-attention";
import { qwenTensor as tensor, qwenNorm } from "./qwen-ops";
import type { QwenProfile } from "../models/qwen-config";

export function qwenDelta(r: Recipe, id: string, parent: string, c: QwenProfile): Terminal {
  const d = r.dims, hidden = hiddenAxes(d), bt = hidden.slice(0, 2), H = c.linearValueHeads;
  const heads = (count: number, width: number) => [...bt, axis("h", count, "递归头"), axis("i", width, "每头通道")];
  const valueAxes = heads(H, c.linearValueDim), keyAxes = heads(H, c.linearKeyDim);
  const stateAxes = [axis("b", d.B, "批次"), axis("h", H, "递归头"), axis("i", c.linearKeyDim, "Key 通道"), axis("j", c.linearValueDim, "Value 通道")];
  const channels = 2 * c.linearKeyHeads * c.linearKeyDim + H * c.linearValueDim;
  return r.group(id, parent, "Gated DeltaNet · 衰减与 Delta 状态更新", hidden,
    `${c.linearKeyHeads} 个 Q/K 头 → ${H} 个 Value 头 · 核宽 ${c.convKernel}`, (input) => {
      const projections = ["q", "k", "v"].map((key) => {
        const count = key === "v" ? H : c.linearKeyHeads, width = key === "v" ? c.linearValueDim : c.linearKeyDim;
        return glmLinear(r, id + "/" + key, id, key.toUpperCase() + " 内容投影与拆头", input, c.hidden, count * width, heads(count, width));
      });
      const convAxes = [axis("b", d.B, "批次"), axis("i", channels, "Q/K/V 原始投影通道"), axis("u", c.convKernel, "短卷积缓存槽位")];
      const convPast = tensor(r, id + "/convPast", id, "本层历史短卷积缓冲", "conv_past", ["C_{conv,past}^{(\\ell)}"], convAxes, [],
        "P=0 时置零。核宽 4 使用当前词及前三个词，缓存保存原始投影。");
      const weight = tensor(r, id + "/convWeight", id, "逐通道短卷积权重", "W_conv",
        [`W_{conv}\\in\\mathbb R^{${channels}\\times${c.convKernel}}`], [axis("i", channels, "通道"), axis("u", c.convKernel, "核")], []);
      const conv = tensor(r, id + "/conv", id, "Q/K/V 拼接、因果短卷积与 SiLU", "QKV_conv",
        [`Z_{t,i}=\\operatorname{SiLU}(\\sum_{u=0}^{${c.convKernel - 1}}W_{i,u}X^{proj}_{t-${c.convKernel - 1}+u,i})`],
        [...bt, axis("i", channels, "Q/K/V 通道")], [...projections, convPast, weight]);
      tensor(r, id + "/convNext", id, "卷积缓冲交给下一步", "conv_next",
        [`C_{conv,next}=\\operatorname{tail}_{${c.convKernel}}([C_{conv,past};X^{proj}])`], convAxes, [convPast, ...projections]);
      const qk = ["q", "k"].map((key) => tensor(r, id + "/" + key + "Unit", id, key.toUpperCase() + " 拆分、L2 归一化与头重复", key + "_unit",
        [`g(h)=\\lfloor h/${H / c.linearKeyHeads}\\rfloor`,
          `${key}_{t,h,i}=Z^{${key}}_{t,g(h),i}/\\sqrt{\\sum_j(Z^{${key}}_{t,g(h),j})^2+10^{-6}}`], keyAxes, [conv],
        `相邻 ${H / c.linearKeyHeads} 个 Value 头共享一个 Q/K 头。各 Value 头维护独立状态。`));
      qk.forEach((node, branch) => {
        r.model.items.get(node)!.element = ([b, t, h, i]) => {
          const start = (branch * c.linearKeyHeads + Math.floor(h / (H / c.linearKeyHeads))) * c.linearKeyDim;
          return `Z[${b},${t},${start + i}]/\\sqrt{\\sum_{j=0}^{${c.linearKeyDim - 1}}Z[${b},${t},${start}+j]^2+10^{-6}}`;
        };
      });
      const value = tensor(r, id + "/value", id, "拆分卷积后的 Value", "V_delta", ["V=Z^v"], valueAxes, [conv]);
      r.model.items.get(value)!.element = ([b, t, h, i]) => `Z[${b},${t},${2 * c.linearKeyHeads * c.linearKeyDim + h * c.linearValueDim + i}]`;
      const gateAxes = [...bt, axis("h", H, "递归头")];
      const a = glmLinear(r, id + "/a", id, "每头衰减门投影", input, c.hidden, H, gateAxes);
      const b = glmLinear(r, id + "/b", id, "每头更新门投影", input, c.hidden, H, gateAxes);
      const rate = tensor(r, id + "/rate", id, "每头衰减速率与偏置参数", "W_decay",
        [`A,b_{dt}\\in\\mathbb R^{${H}}`], [axis("h", H, "递归头")], []);
      const decay = tensor(r, id + "/decay", id, "每头标量衰减与更新系数", "gates",
        ["\\alpha_{t,h}=\\exp[-e^{A_h}\\operatorname{softplus}(a_{t,h}+b_{dt,h})]", "\\beta_{t,h}=\\sigma(b_{t,h})"], gateAxes, [a, b, rate],
        "α 在整张 Key×Value 状态矩阵上广播。β 控制当前 Key 对应关联的更新幅度。");
      const past = tensor(r, id + "/statePast", id, "本层上一步 FP32 递归状态", "S_past", ["S_{past}^{(\\ell)}"], stateAxes, [],
        "P=0 时置零。多 token 预填充按词序等价递推，下一 token 读取上一 token 的结果。");
      const faded = tensor(r, id + "/decayed", id, "整头状态先衰减", "S_decay",
        ["\\widetilde S_{t,h,i,j}=\\alpha_{t,h}S_{t-1,h,i,j}"], stateAxes, [past, decay]);
      const delta = tensor(r, id + "/delta", id, "读取已有 Value 并计算残差增量", "delta",
        ["\\widehat v_{t,h,j}=\\sum_i k_{t,h,i}\\widetilde S_{t,h,i,j}", "\\Delta_{t,h,j}=\\beta_{t,h}(v_{t,h,j}-\\widehat v_{t,h,j})"], valueAxes, [faded, qk[1], value, decay]);
      const next = tensor(r, id + "/stateNext", id, "Key 与增量外积写入并交给下一步", "S_next",
        ["S_{t,h,i,j}=\\widetilde S_{t,h,i,j}+k_{t,h,i}\\Delta_{t,h,j}"], stateAxes, [faded, qk[1], delta]);
      r.model.items.get(past)!.element = (ix) => d.P === 0 ? "0" : `S^{(\\ell)}_{${d.P - 1}}[${ix.join(",")}]`;
      r.model.items.get(next)!.element = ([b, h, i, j]) => `\\widetilde S[${b},${h},${i},${j}]+k[${b},${d.T - 1},${h},${i}]\\Delta[${b},${d.T - 1},${h},${j}]`;
      r.model.items.get(next)!.note = "按 t=0…T−1 顺序重复衰减、预测、增量与写入。这里输出本步最后一个 token 的状态。每词输出使用该词更新后即时状态。";
      const read = tensor(r, id + "/read", id, "Query 读取更新后的状态", "O_delta",
        [`O_{t,h,j}=\\frac1{\\sqrt{${c.linearKeyDim}}}\\sum_i q_{t,h,i}S_{t,h,i,j}`], valueAxes, [qk[0], next]);
      r.model.items.get(delta)!.element = ([b, t, h, j]) => `\\beta[${b},${t},${h}](V[${b},${t},${h},${j}]-\\sum_{i=0}^{${c.linearKeyDim - 1}}k[${b},${t},${h},i]\\widetilde S^{[${t}]}[${b},${h},i,${j}])`;
      r.model.items.get(read)!.element = ([b, t, h, j]) => `\\frac1{\\sqrt{${c.linearKeyDim}}}\\sum_{i=0}^{${c.linearKeyDim - 1}}q[${b},${t},${h},i]S^{[${t}]}[${b},${h},i,${j}]`;
      const norm = qwenNorm(r, id + "/outputNorm", id, valueAxes, c, !!c.qsa);
      r.link(read, norm.entry);
      const gate = glmLinear(r, id + "/z", id, "逐头逐 Value 通道输出门投影", input, c.hidden, H * c.linearValueDim, valueAxes);
      const out = tensor(r, id + "/gated", id, c.linearGate === "sigmoid" ? "Sigmoid 输出门" : "SiLU 输出门", "O_gated",
        [c.linearGate === "sigmoid" ? "O'=\\operatorname{RMSNorm}(O)\\odot\\sigma(Z)" : "O'=\\operatorname{RMSNorm}(O)\\odot\\operatorname{SiLU}(Z)"], valueAxes, [norm.exit, gate]);
      return glmLinear(r, id + "/output", id, "合并递归头并投影回隐藏宽度", out, H * c.linearValueDim, c.hidden, hidden);
    });
}
