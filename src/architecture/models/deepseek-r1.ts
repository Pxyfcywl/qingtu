import type { ArchitectureDocument } from "../model";
import type { Dimensions } from "../computation/types";
import type { TensorModel } from "../explorer/graph-types";
import { Recipe, axis, finishRecipe, hiddenAxes } from "../mechanisms/recipe";
import { mla, type MlaPath } from "../mechanisms/mla";
import { deepseekMoe } from "../mechanisms/deepseek-moe";
import { r1Config as c } from "./r1-config";
import { repeatLayers } from "../mechanisms/repeat";
import { deepseekProfile } from "./deepseek-config";

export type R1BuildOptions = {
  requested?: Set<string>;
  mlaPath?: MlaPath;
  yarnFactor?: number;
  expertIndex?: number;
  layers?: Record<string, number>;
};
export function buildR1Model(
  doc: ArchitectureDocument,
  dims: Dimensions,
  options: R1BuildOptions,
): TensorModel {
  const profile = deepseekProfile(doc);
  const model: TensorModel = {
    items: new Map(),
    links: [],
    roots: [],
    notes: [`${profile?.name ?? "DeepSeek-R1"} · 文本前向 · 符号计算；模型权重未载入`],
  };
  const d = { ...dims, D: c.hidden },
    source = doc.nodes.find((n) => n.data.kind === (profile?.id ?? "deepseek-r1"))!,
    r = new Recipe(model, d, source, options.requested ?? new Set());
  const hidden = hiddenAxes(d),
    factor = options.yarnFactor ?? c.yarnFactor;
  const tokens = r.tensor("r1/tokens", undefined, {
    title: "输入 token 编号",
    name: "token_ids",
    axes: hidden.slice(0, 2),
    math: ["I\\in\\{0,\\ldots,129279\\}^{B\\times T}"],
    role: "输入",
  });
  model.items.get(tokens)!.endpoint = "tokens";
  const embedding = r.group(
    "r1/embedding",
    undefined,
    "Token Embedding",
    hidden,
    "按 token 编号查找嵌入表，得到 7168 维隐藏状态",
    (input) => {
      const w = r.tensor("r1/embedding/weight", "r1/embedding", {
        title: "嵌入表权重",
        name: "W_embed",
        axes: [axis("v", c.vocabulary, "词表"), axis("i", d.D, "隐藏通道")],
        math: ["W_E\\in\\mathbb R^{129280\\times7168}"],
        role: "权重",
      });
      const out = r.tensor("r1/embedding/lookup", "r1/embedding", {
        title: "按词编号取行",
        name: "H_0",
        axes: hidden,
        math: ["H_{0,b,t,i}=W_E[I_{b,t},i]"],
        element: ([b, t, i]) => `W_E[I[${b},${t}],${i}]`,
        role: "取值",
      });
      r.link(input, out);
      r.link(w, out);
      return out;
    },
  );
  model.items.get(embedding.entry)!.axes = hidden.slice(0, 2);
  model.items.get(embedding.entry)!.shape = `[${d.B}, ${d.T}]`;
  model.items.get(embedding.entry)!.name = "token_ids";
  model.items.get(embedding.exit)!.name = "H_0";
  r.link(tokens, embedding.entry);
  const block = (id: string, parent: string, index: number) =>
    r.group(
      id,
      parent,
      `第 ${index + 1} 层 · MLA + ${index < 3 ? "SwiGLU" : "MoE"}`,
      hidden,
      "两次 RMSNorm，注意力与前馈各带一条残差",
      (input) => {
        const norm = r.calculation(
          id + "/norm1",
          id,
          "注意力前 RMSNorm",
          "norm",
          d,
        );
        r.link(input, norm.entry);
        const attention = mla(
          r,
          id + "/mla",
          id,
          options.mlaPath ?? "absorbed",
          factor,
          profile?.family === "v32",
        );
        r.link(norm.exit, attention.entry);
        const sum = r.tensor(id + "/residual1", id, {
          title: "注意力残差相加",
          name: `H_${index + 1}`,
          axes: hidden,
          math: ["H=X+\\operatorname{MLA}(\\operatorname{RMSNorm}(X))"],
          element: (ix) => `X[${ix.join(",")}]+Y_{attn}[${ix.join(",")}]`,
        });
        r.link(input, sum, "residual", "残差 x");
        r.link(attention.exit, sum);
        const norm2 = r.calculation(
          id + "/norm2",
          id,
          "前馈前 RMSNorm",
          "norm",
          d,
        );
        r.link(sum, norm2.entry);
        const ffn =
          index < 3
            ? r.calculation(id + "/ffn", id, "稠密 SwiGLU", "ffn", {
                ...d,
                I: c.denseWidth,
              })
            : deepseekMoe(r, id + "/moe", id, options.expertIndex ?? 0);
        r.link(norm2.exit, ffn.entry);
        const out = r.tensor(id + "/residual2", id, {
          title: "前馈残差相加",
          name: `X_${index + 1}`,
          axes: hidden,
          math: ["Y=H+\\operatorname{FFN}(\\operatorname{RMSNorm}(H))"],
          element: (ix) => `H[${ix.join(",")}]+Y_{ffn}[${ix.join(",")}]`,
        });
        r.link(sum, out, "residual", "残差 h");
        r.link(ffn.exit, out);
        return out;
      },
    );
  let previous = embedding.exit;
  for (const [key, title, start, end] of [
    ["dense", "第 1–3 层 · 稠密前馈", 0, 3],
    ["moe", "第 4–61 层 · MoE 前馈", 3, 61],
  ] as const) {
    const requestedLayer = [...(options.requested ?? [])]
      .map((path) => path.match(new RegExp(`^r1/${key}/layer(\\d+)(?:/|$)`)))
      .find(Boolean);
    const candidate =
      options.layers?.[key] ??
      (requestedLayer ? Number(requestedLayer[1]) : start + 1);
    const iteration = Math.max(start + 1, Math.min(end, Math.floor(candidate)));
    const group = repeatLayers(
      r,
      "r1/" + key,
      title,
      start + 1,
      end,
      iteration,
      block,
    );
    r.link(previous, group.entry);
    previous = group.exit;
  }
  const final = r.calculation(
    "r1/finalNorm",
    undefined,
    "最终 RMSNorm",
    "norm",
    d,
  );
  // Root mechanisms have no parent container.
  model.items.get("r1/finalNorm")!.parent = undefined;
  model.items.get(final.exit)!.name = "H_norm";
  r.link(previous, final.entry);
  const head = r.group(
    "r1/head",
    undefined,
    "LM Head · 输出 logits",
    hidden,
    "独立输出权重，将隐藏状态映射为词表分数",
    (input) => {
      const weight = r.tensor("r1/head/weight", "r1/head", {
        title: "输出头权重",
        name: "W_head",
        axes: [axis("i", d.D, "隐藏通道"), axis("v", c.vocabulary, "词表")],
        math: ["W_H\\in\\mathbb R^{7168\\times129280}"],
        role: "权重",
        note: "输出头与嵌入表分别拥有独立权重。",
      });
      const result = r.tensor("r1/head/logits", "r1/head", {
        title: "每个词位置的词表分数",
        name: "logits",
        axes: [...hidden.slice(0, 2), axis("v", c.vocabulary, "词表")],
        math: ["L_{b,t,v}=\\sum_i X_{b,t,i}W^H_{i,v}"],
        element: ([b, t, v]) => `\\sum_{i=0}^{7167}X[${b},${t},i]W_H[i,${v}]`,
      });
      r.link(input, result);
      r.link(weight, result);
      return result;
    },
  );
  model.items.get(head.exit)!.axes = [
    ...hidden.slice(0, 2),
    axis("v", c.vocabulary, "词表"),
  ];
  model.items.get(head.exit)!.name = "logits";
  model.items.get("r1/head")!.axes = model.items.get(head.exit)!.axes;
  model.items.get(head.exit)!.shape = `[${d.B}, ${d.T}, ${c.vocabulary}]`;
  model.items.get("r1/head")!.shape = model.items.get(head.exit)!.shape;
  model.items.get("r1/head")!.endpoint = "logits";
  r.link(final.exit, head.entry);
  return finishRecipe(model);
}
