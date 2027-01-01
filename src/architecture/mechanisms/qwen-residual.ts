import { Recipe, axis, hiddenAxes, type Terminal } from "./recipe";
import { glmLinear } from "./glm-attention";
import { qwenTensor as tensor, qwenNorm } from "./qwen-ops";
import type { QwenProfile } from "../models/qwen-config";

export const qwenStreamAxes = (r: Recipe, c: QwenProfile) => [
  ...hiddenAxes(r.dims).slice(0, 2), axis("r", c.streams, "残差分支"), axis("i", c.hidden, "隐藏通道"),
];

export function qwenRead(r: Recipe, id: string, parent: string | undefined, c: QwenProfile): Terminal {
  const streamAxes = qwenStreamAxes(r, c), hidden = hiddenAxes(r.dims), bt = hidden.slice(0, 2);
  const terminal = r.group(id, parent, "Gated Residual · 逐通道读取四分支", streamAxes,
    "分支独立归一化 → 320 维瓶颈 → Sigmoid 门 → 分支均值", (input) => {
      const norm = qwenNorm(r, id + "/norm", id, streamAxes, c, true, true);
      r.link(input, norm.entry);
      const down = glmLinear(r, id + "/down", id, "展平四分支并投影到读取瓶颈", norm.exit, c.hidden * c.streams, c.residualRank,
        [...bt, axis("i", c.residualRank, "低秩瓶颈")]);
      const activation = tensor(r, id + "/activation", id, "除以分支数并施加 SiLU", "read_low",
        [`Z=\\operatorname{SiLU}(X_{norm}^{flat}W_d/${c.streams})`], [...bt, axis("i", c.residualRank, "瓶颈")], [down]);
      const up = glmLinear(r, id + "/up", id, "升维为逐分支逐通道门", activation, c.residualRank, c.hidden * c.streams, streamAxes);
      return tensor(r, id + "/read", id, "逐通道门控后沿分支求均值", "X_read",
        [`Y_i=\\frac1{${c.streams}}\\sum_{r=0}^{${c.streams - 1}}\\sigma(G_{r,i})X^{norm}_{r,i}`], hidden, [norm.exit, up]);
    });
  r.axes(id, hidden); r.axes(terminal.exit, hidden);
  return terminal;
}

export function qwenWrite(r: Recipe, id: string, parent: string, c: QwenProfile, residual: string, branch: string) {
  const streamAxes = qwenStreamAxes(r, c), bt = hiddenAxes(r.dims).slice(0, 2);
  const norm = qwenNorm(r, id + "/norm", parent, streamAxes, c, true, true);
  r.link(residual, norm.entry);
  const gate = glmLinear(r, id + "/gate", parent, "写入门投影 · 每分支一个标量", norm.exit, c.hidden * c.streams, c.streams,
    [...bt, axis("r", c.streams, "分支")]);
  return tensor(r, id, parent, "Gated Residual · 标量门写回四分支", "R_next",
    [`w_r=2\\sigma((X^{flat}_{norm}W_w)_r/${c.streams})`, "R'_{r,i}=R_{r,i}+w_rF_i"], streamAxes, [residual, branch, gate],
    "写入门由该子层输入残差产生，沿隐藏通道广播。注意力与 MoE 各自拥有独立的读写参数。");
}

export function qwenNgram(r: Recipe, id: string, parent: string, c: QwenProfile, tokens: string): Terminal {
  const streams = qwenStreamAxes(r, c), bt = hiddenAxes(r.dims).slice(0, 2);
  return r.group(id, parent, "N-gram Embedding · 第 2 层查表记忆", streams,
    "二元 / 三元各 8 个哈希头 · 16×160=2560 通道 · 51B 查表参数", (input) => {
      const history = tensor(r, id + "/tokenPast", id, "最近两个 token 编号", "ngram_past", ["I_{P-2},I_{P-1}"],
        [axis("b", r.dims.B, "批次"), axis("u", 2, "历史 token")], [], "预填充边界以 EOS 编号补齐，遇到 EOS 后清除跨文档历史。");
      const hashes = tensor(r, id + "/hash", id, "多头二元与三元哈希", "ngram_ids",
        ["h_{n,a}(t)=o_{n,a}+((\\bigoplus_{u=0}^{n-1}m_uI_{t-u})\\bmod V_{n,a})", "n\\in\\{2,3\\},\\quad0\\le a<8"],
        [...bt, axis("a", 16, "哈希头")], [tokens, history], "m_u 是官方确定性奇数乘子，V 为各头约两千万的素数词表，o 为表偏移。");
      tensor(r, id + "/tokenNext", id, "最近两个 token 交给下一步", "ngram_next", ["I_{next}=\\operatorname{tail}_2([I_{past};I_{current}])"],
        [axis("b", r.dims.B, "批次"), axis("u", 2, "历史 token")], [tokens, history]);
      const table = tensor(r, id + "/table", id, "主机侧 n-gram 嵌入表权重", "W_ngram", ["E^{(n,a)}\\in\\mathbb R^{V_{n,a}\\times160}"], [], [],
        "各哈希头查表行拼接为 2560 维，可从主机内存预取。表行和投影权重以符号表达。");
      const embedding = tensor(r, id + "/lookup", id, "按哈希索引查表并拼接", "E_ngram", ["E_t=\\operatorname{concat}_{n,a}E^{(n,a)}[h_{n,a}(t)]"], hiddenAxes(r.dims), [hashes, table]);
      const key = glmLinear(r, id + "/key", id, "n-gram Key 投影到四分支", embedding, c.hidden, c.hidden * c.streams, streams);
      const value = glmLinear(r, id + "/value", id, "n-gram Value 投影", embedding, c.hidden, c.hidden, hiddenAxes(r.dims));
      const normalized = [input, key].map((source, i) => {
        const group = qwenNorm(r, id + (i ? "/keyNorm" : "/queryNorm"), id, streams, c, true, true);
        r.link(source, group.entry); return group.exit;
      });
      const gated = tensor(r, id + "/gated", id, "分支内容相关门控 n-gram Value", "G_ngram",
        [`s_r=\\langle Q^{norm}_r,K^{norm}_r\\rangle/\\sqrt{${c.hidden}}`,
          "g_r=\\sigma(\\operatorname{sign}(s_r)\\sqrt{\\max(|s_r|,10^{-6})})", "U_{r,i}=g_rV_i"], streams, [...normalized, value]);
      const norm = qwenNorm(r, id + "/convNorm", id, streams, c, true, true);
      r.link(gated, norm.entry);
      const convAxes = [axis("b", r.dims.B, "批次"), axis("i", c.hidden * c.streams, "分支展平通道"), axis("u", 9, "膨胀卷积历史")];
      const past = tensor(r, id + "/convPast", id, "n-gram 膨胀卷积历史", "ple_conv_past", ["C_{ple,past}"], convAxes, [], "核宽 4、膨胀率 3，保存前 9 词。");
      const weight = tensor(r, id + "/convWeight", id, "n-gram 膨胀卷积权重", "W_pleconv",
        [`W\\in\\mathbb R^{${c.hidden * c.streams}\\times4}`], [], []);
      const conv = tensor(r, id + "/conv", id, "核宽 4、膨胀率 3 的因果卷积与 SiLU", "C_ngram",
        ["C_{t,r,i}=\\operatorname{SiLU}(\\sum_{u=0}^3W_{r,i,u}U^{norm}_{t-9+3u,r,i})"], streams, [norm.exit, past, weight]);
      tensor(r, id + "/convNext", id, "膨胀卷积历史交给下一步", "ple_conv_next", ["C_{ple,next}=\\operatorname{tail}_9([C_{ple,past};U^{norm}])"], convAxes, [past, norm.exit]);
      return tensor(r, id + "/result", id, "查表特征与卷积特征注入残差分支", "R_ngram", ["R'=R+U+C"], streams, [input, gated, conv]);
    }, [tokens]);
}
