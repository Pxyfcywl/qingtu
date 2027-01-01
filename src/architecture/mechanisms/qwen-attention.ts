import { Recipe, axis, hiddenAxes, type Terminal } from "./recipe";
import { glmLinear } from "./glm-attention";
import { qwenTensor as tensor, qwenNorm, qwenRope } from "./qwen-ops";
import type { QwenProfile } from "../models/qwen-config";

export function qwenAttention(r: Recipe, id: string, parent: string, c: QwenProfile,
  positions: string, positionAt: (t: number, component: number) => number): Terminal {
  const d = r.dims, hidden = hiddenAxes(d), bt = hidden.slice(0, 2), S = d.P + d.T;
  const heads = (count: number) => [...bt, axis("h", count, "注意力头"), axis("i", c.headDim, "每头通道")];
  const cacheAxes = [axis("b", d.B, "批次"), axis("s", S, "历史与当前词位置"), ...heads(c.kvHeads).slice(2)];
  return r.group(id, parent, c.qsa ? "QSA · 块级稀疏注意力" : c.hybrid ? "Gated GQA · 门控分组查询注意力" : "GQA · Q/K 归一化注意力",
    hidden, `${c.heads} 个 Q 头 / ${c.kvHeads} 个 KV 头 · 每头 ${c.headDim}`, (input) => {
      const raw = ["q", "k", "v"].map((key) => glmLinear(r, id + "/" + key, id, key.toUpperCase() + " 投影与分头", input,
        c.hidden, (key === "q" ? c.heads : c.kvHeads) * c.headDim, heads(key === "q" ? c.heads : c.kvHeads)));
      const norm = raw.slice(0, 2).map((source, i) => {
        const group = qwenNorm(r, id + (i ? "/kNorm" : "/qNorm"), id, heads(i ? c.kvHeads : c.heads), c);
        r.link(source, group.entry); return group.exit;
      });
      const rotated = norm.map((source, i) => {
        const rope = qwenRope(r, id + (i ? "/kRope" : "/qRope"), id, heads(i ? c.kvHeads : c.heads), c, positions, positionAt);
        r.link(source, rope.entry); return rope.exit;
      });
      const caches = [rotated[1], raw[2]].map((source, i) => {
        const key = i ? "v" : "k";
        const past = tensor(r, id + "/" + key + "Past", id, "本层历史 " + key.toUpperCase() + " 缓存", key + "_past",
          ["C_{past}^{(\\ell)}"], [axis("b", d.B, "批次"), axis("s", d.P, "历史词位置"), ...heads(c.kvHeads).slice(2)], [],
          "P=0 时为空，各层缓存独立。Key 已经完成归一化与旋转，Value 保留投影结果。");
        return tensor(r, id + "/" + key + "Next", id, "拼接当前 " + key.toUpperCase() + " 并交给下一步", key + "_next",
          ["C_{next}=\\operatorname{concat}_{s}(C_{past},C_{current})"], cacheAxes, [past, source]);
      });
      let selection: string | undefined;
      if (c.qsa) {
        const group = r.group(id + "/indexer", id, "QSA Indexer · 4 词块选择", hidden,
          "4 个 Query 头 × 128 · 均值压缩先于位置旋转 · 最多 512 块", (x) => {
            const query = glmLinear(r, id + "/indexer/q", id + "/indexer", "索引 Query 投影", x, c.hidden, 512,
              [...bt, axis("h", 4, "索引 Query 头"), axis("i", 128, "索引通道")]);
            const key = glmLinear(r, id + "/indexer/k", id + "/indexer", "共享索引 Key 投影", x, c.hidden, 128,
              [...bt, axis("h", 1, "共享 Key 头"), axis("i", 128, "索引通道")]);
            const history = tensor(r, id + "/indexer/past", id + "/indexer", "本层索引历史与未满块尾部", "index_past",
              ["C_{index,past},\\quad K_{tail,past}"], [], [], "跨步保存已压缩块和不足 4 词的原始索引 Key。满块形成时再计算均值。");
            const blocks = tensor(r, id + "/indexer/pool", id + "/indexer", "完整 4 词块均值压缩", "K_blocks",
              ["\\bar k_b=\\frac14\\sum_{u=0}^3k_{4b+u}"],
              [axis("b", d.B, "批次"), axis("s", Math.floor(S / 4), "完整块"), axis("h", 1, "共享索引头"), axis("i", 128, "索引通道")], [key, history]);
            const normalized = [query, blocks].map((source, i) => {
              const axes = r.model.items.get(source)!.axes;
              const group = qwenNorm(r, id + "/indexer/" + (i ? "kNorm" : "qNorm"), id + "/indexer", axes, c);
              r.link(source, group.entry);
              const rope = qwenRope(r, id + "/indexer/" + (i ? "kRope" : "qRope"), id + "/indexer", axes, c,
                positions, i ? (t, component) => positionAt(t - d.P, component) : positionAt, i ? 4 : 1);
              r.link(group.exit, rope.entry); return rope.exit;
            });
            tensor(r, id + "/indexer/next", id + "/indexer", "索引缓存与尾部交给下一步", "index_next",
              ["C_{index,next}=[C_{index,past};\\bar K_{new}]", "K_{tail,next}=K_{4\\lfloor S/4\\rfloor:S}"], [], [blocks, key, history]);
            return tensor(r, id + "/indexer/selected", id + "/indexer", "因果块评分、Top-512 与展开词位置", "selected_positions",
              ["I_{t,b}=\\sum_{h=0}^3\\max(0,\\langle q_{t,h},\\bar k_b\\rangle)",
                "I_{t,b}=-\\infty\\quad\\text{当 }4b+3>P+t",
                "K_B=\\min(512,\\lfloor(P+t+1)/4\\rfloor)",
                "\\mathcal B_t=\\operatorname{TopK}_{K_B}(I_{t,:})",
                "\\mathcal S_t=\\operatorname{expand}_4(\\mathcal B_t)\\cup\\mathcal T_t",
                "\\mathcal T_t=\\{4\\lfloor(P+t+1)/4\\rfloor,\\ldots,P+t\\}"],
              [axis("b", d.B, "批次"), axis("t", d.T, "Query 词位置"), axis("s", Math.min(S, 2051), "最多 2048 选中词与未满块尾部")], normalized,
              "只选择已完整观测的块，当前未满块内的因果词始终保留。核心注意力读取对应原始 K/V。");
          }, [positions]);
        r.link(input, group.entry); selection = group.exit;
        r.axes(group.exit, r.model.items.get(id + "/indexer/selected")?.axes ?? hidden);
      }
      const scoreAxes = [axis("b", d.B, "批次"), axis("h", c.heads, "Query 头"), axis("t", d.T, "当前 Query 词"), axis("s", S, "Key 词")];
      const scores = tensor(r, id + "/scores", id, "头映射、缩放与因果掩码", "scores",
        [`g(h)=\\lfloor h/${c.heads / c.kvHeads}\\rfloor`,
          `A_{b,h,t,s}=\\frac{\\sum_i Q_{b,t,h,i}K_{b,s,g(h),i}}{\\sqrt{${c.headDim}}}+M_{t,s}`,
          c.qsa ? "M_{t,s}=0\\ \text{当 }s\\in\\mathcal S_t,\\quad\\text{否则 }-\\infty" : "M_{t,s}=0\\ \text{当 }s\\le P+t,\\quad\\text{否则 }-\\infty"],
        scoreAxes, [rotated[0], caches[0], ...(selection ? [selection] : [])],
        "每组 Query 头共用对应的一个 KV 头。主图保留逻辑词轴，稀疏实现仅计算被选中的位置。");
      const probs = tensor(r, id + "/softmax", id, "沿 Key 词位置归一化", "probabilities",
        ["p_{b,h,t,s}=e^{A_{b,h,t,s}}/\\sum_{s'}e^{A_{b,h,t,s'}}"], scoreAxes, [scores]);
      r.model.items.get(scores)!.element = ([b, h, t, s]) => `\\frac{\\sum_{i=0}^{${c.headDim - 1}}Q[${b},${t},${h},i]K[${b},${s},${Math.floor(h / (c.heads / c.kvHeads))},i]}{\\sqrt{${c.headDim}}}+M[${t},${s}]`;
      r.model.items.get(probs)!.element = ([b, h, t, s]) => `e^{A[${b},${h},${t},${s}]}/\\sum_{u=0}^{${S - 1}}e^{A[${b},${h},${t},u]}`;
      let out = tensor(r, id + "/weighted", id, "按注意力概率汇聚 Value", "O_heads",
        ["O_{b,t,h,i}=\\sum_s p_{b,h,t,s}V_{b,s,g(h),i}"], heads(c.heads), [probs, caches[1]]);
      r.model.items.get(out)!.element = ([b, t, h, i]) => `\\sum_{s=0}^{${S - 1}}p[${b},${h},${t},s]V[${b},s,${Math.floor(h / (c.heads / c.kvHeads))},${i}]`;
      if (c.hybrid) {
        const gate = glmLinear(r, id + "/gate", id, "逐头逐通道输出门投影", input, c.hidden, c.heads * c.headDim, heads(c.heads));
        out = tensor(r, id + "/gated", id, "Sigmoid 输出门", "O_gated", ["O'=O\\odot\\sigma(G)"], heads(c.heads), [out, gate]);
      }
      return glmLinear(r, id + "/output", id, "合并各头并投影回隐藏宽度", out, c.heads * c.headDim, c.hidden, hidden);
    }, [positions]);
}
