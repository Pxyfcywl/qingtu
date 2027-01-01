import { Recipe, axis, hiddenAxes, type Terminal } from "./recipe";

export const streamAxes = (r: Recipe) => [
  ...hiddenAxes(r.dims).slice(0, 2),
  axis("r", 4, "残差流"),
  axis("i", r.dims.D, "隐藏通道"),
];

export function hyperSublayer(
  r: Recipe,
  id: string,
  parent: string,
  title: string,
  c: { family: string; normEps: number },
  operation: (parent: string) => Terminal,
  incomingPre?: string,
  dependencies: string[] = [],
): Terminal & { pre: string } {
  let generatedPre = "";
  const single = c.family === "v41";
  const terminal = r.group(
    id,
    parent,
    `${single ? "Single-Pass " : ""}mHC · ${title}`,
    streamAxes(r),
    "4 条残差流 → 加权汇入子层 → 双随机残差混合与输出回写",
    (input) => {
      const token = hiddenAxes(r.dims).slice(0, 2);
      const add = (
        key: string,
        label: string,
        name: string,
        math: string[],
        axes: ReturnType<typeof streamAxes>,
        sources: string[],
        note?: string,
      ) => {
        const node = r.tensor(`${id}/${key}`, id, {
          title: label,
          name,
          axes,
          math,
          note,
        });
        sources.forEach((source) => r.link(source, node));
        return node;
      };
      const weights = add(
        "weights",
        "mHC 动态映射权重与静态参数",
        "W_hc",
        [
          `W\\in\\mathbb R^{${4 * r.dims.D}\\times24}`,
          "\\alpha_{pre},\\alpha_{post},\\alpha_{res},\\quad b\\in\\mathbb R^{24}",
        ],
        [],
        [],
        "每个注意力、前馈子层分别拥有映射权重、缩放参数和偏置。",
      );
      const flat = add(
        "flat",
        "展开残差流并归一化",
        "X_flat_norm",
        [
          `\\widehat X=\\frac{\\operatorname{vec}(X)}{\\sqrt{\\operatorname{mean}(\\operatorname{vec}(X)^2)+10^{${Math.log10(c.normEps)}}}}`,
        ],
        [...token, axis("i", 4 * r.dims.D, "残差流×通道")],
        [input],
      );
      const raw = add(
        "raw",
        "生成 pre、post 和 residual 映射",
        "M_hc_raw",
        [
          "[\\widetilde A,\\widetilde C,\\operatorname{vec}(\\widetilde B)]=\\alpha\\odot(\\widehat XW)+b",
          "4+4+4\\times4=24",
        ],
        [...token, axis("m", 24, "映射参数")],
        [flat, weights],
      );
      generatedPre = add(
        "pre",
        single ? "传给下一子层的输入系数" : "当前子层输入系数",
        "A_hc",
        ["A_r=\\sigma(\\widetilde A_r)+10^{-6}"],
        [...token, axis("r", 4, "残差流")],
        [raw],
        single
          ? "当前子层生成 A，供下一个子层使用。当前注意力读上一层 FFN 的 A，当前 FFN 读本层注意力的 A。"
          : "当前子层读取同一次动态映射生成的输入系数。",
      );
      const post = add(
        "post",
        "输出回写系数",
        "C_hc",
        ["C_r=2\\sigma(\\widetilde C_r)"],
        [...token, axis("r", 4, "残差流")],
        [raw],
      );
      const comb = add(
        "sinkhorn",
        "Sinkhorn 双随机残差映射 · 20 次",
        "B_hc",
        [
          "M^{(0)}=\\mathcal T_c(\\operatorname{softmax}_{row}(\\widetilde B)+10^{-6})",
          "M^{(k+1)}=\\mathcal T_c(\\mathcal T_r(M^{(k)})),\\quad B=M^{(19)}",
          "\\mathcal T_r(M)_{ij}=\\frac{M_{ij}}{\\sum_j M_{ij}+10^{-6}}",
          "\\mathcal T_c(M)_{ij}=\\frac{M_{ij}}{\\sum_i M_{ij}+10^{-6}}",
        ],
        [...token, axis("r", 4, "输入残差流"), axis("q", 4, "输出残差流")],
        [raw],
        "首次行 softmax 后作列归一化，再执行 19 次行列归一化，合计 20 次。B 的行和、列和接近 1。",
      );
      const mixed = add(
        "mix",
        single ? "读取前一子层系数并合并四条流" : "加权合并四条残差流",
        "X_mixed",
        [
          single
            ? "x_i=\\sum_{r=0}^3 A^{prev}_rX_{r,i}"
            : "x_i=\\sum_{r=0}^3 A_rX_{r,i}",
        ],
        hiddenAxes(r.dims),
        [input, single && incomingPre ? incomingPre : generatedPre],
      );
      const norm = r.calculation(
        id + "/norm",
        id,
        `${title}前 RMSNorm`,
        "norm",
        r.dims,
      );
      r.model.items.get(mixed)!.element = ([b, t, i]) =>
        `\\sum_{r=0}^3 ${single ? "A^{prev}" : "A"}[${b},${t},r]X[${b},${t},r,${i}]`;
      r.link(mixed, norm.entry);
      const inner = operation(id);
      r.link(norm.exit, inner.entry);
      const result = add(
        "combine",
        "残差流混合与子层输出回写",
        "X_hc_next",
        ["Y_{q,i}=\\sum_{r=0}^3 B_{r,q}X_{r,i}+C_qF(x)_i"],
        streamAxes(r),
        [input, comb, post, inner.exit],
      );
      r.model.items.get(result)!.element = ([b, t, q, i]) =>
        `\\sum_{r=0}^3 B[${b},${t},r,${q}]X[${b},${t},r,${i}]+C[${b},${t},${q}]F[${b},${t},${i}]`;
      return result;
    },
    [...dependencies, ...(single && incomingPre ? [incomingPre] : [])],
  );
  if (!generatedPre) {
    generatedPre = r.tensor(id + "/pre", id, {
      title: "下一子层输入系数",
      name: "A_hc",
      axes: [...hiddenAxes(r.dims).slice(0, 2), axis("r", 4, "残差流")],
      math: ["A=\\sigma(\\alpha_{pre}\\widehat XW_{pre}+b_{pre})+10^{-6}"],
      note: "展开 mHC 后查看其动态映射参数来源。",
    });
    r.link(terminal.entry, generatedPre);
  }
  return { ...terminal, pre: generatedPre };
}
