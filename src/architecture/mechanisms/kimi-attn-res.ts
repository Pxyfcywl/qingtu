import { Recipe, axis, hiddenAxes, type Terminal } from "./recipe";

export const blockBankAxes = (r: Recipe, count: number) => [
  ...hiddenAxes(r.dims).slice(0, 2),
  axis("k", count, "已完成残差块"),
  axis("i", r.dims.D, "隐藏通道"),
];

export function attentionResidual(
  r: Recipe,
  id: string,
  parent: string | undefined,
  bank: string,
  count: number,
): Terminal {
  const hidden = hiddenAxes(r.dims),
    candidates = blockBankAxes(r, count + 1);
  const terminal = r.group(
    id,
    parent,
    "Attention Residuals · 深度方向选择",
    hidden,
    `${count} 个已完成块与当前块前缀，沿深度做逐 token softmax`,
    (prefix) => {
      const add = (
        key: string,
        title: string,
        name: string,
        math: string[],
        axes: ReturnType<typeof axis>[],
        sources: string[],
      ) => {
        const node = r.tensor(id + "/" + key, id, { title, name, math, axes });
        sources.forEach((source) => r.link(source, node));
        return node;
      };
      const values = add(
        "values",
        "拼接完整块与当前前缀",
        "V_depth",
        ["V=[B_0,\\ldots,B_{K-1},P_{current}]"],
        candidates,
        [bank, prefix],
      );
      const gamma = add(
        "gamma",
        "深度打分归一化增益",
        "W_gamma",
        [`\\gamma\\in\\mathbb R^{${r.dims.D}}`],
        [axis("i", r.dims.D, "隐藏通道")],
        [],
      );
      const query = add(
        "query",
        "本子层的可学习深度查询",
        "W_depth",
        [`w\\in\\mathbb R^{${r.dims.D}}`],
        [axis("i", r.dims.D, "隐藏通道")],
        [],
      );
      const norm = add(
        "keys",
        "每个候选沿隐藏通道 RMSNorm",
        "K_depth",
        [
          "K_{b,t,k,i}=\\gamma_iV_{b,t,k,i}/\\sqrt{\\operatorname{mean}_jV_{b,t,k,j}^2+10^{-5}}",
        ],
        candidates,
        [values, gamma],
      );
      const scores = add(
        "scores",
        "每个词对各深度候选打分",
        "a_depth",
        ["a_{b,t,k}=\\sum_i w_iK_{b,t,k,i}"],
        candidates.slice(0, 3),
        [norm, query],
      );
      const probs = add(
        "softmax",
        "沿深度候选做 softmax",
        "p_depth",
        ["p_{b,t,k}=\\exp(a_{b,t,k})/\\sum_v\\exp(a_{b,t,v})"],
        candidates.slice(0, 3),
        [scores],
      );
      return add(
        "weighted",
        "加权原始候选值形成子层输入",
        "H_depth",
        ["H_{b,t,i}=\\sum_k p_{b,t,k}V_{b,t,k,i}"],
        hidden,
        [values, probs],
      );
    },
  );
  if (!r.wants(id)) r.link(bank, terminal.exit, "blocks");
  return terminal;
}
