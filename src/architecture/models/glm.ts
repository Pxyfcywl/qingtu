import type { ArchitectureDocument } from "../model";
import type { Dimensions } from "../computation/types";
import type { TensorModel } from "../explorer/graph-types";
import { Recipe, axis, hiddenAxes, finishRecipe } from "../mechanisms/recipe";
import { repeatLayers } from "../mechanisms/repeat";
import { layerLayout } from "../mechanisms/layer-layout";
import { glmLayerStates } from "../mechanisms/family-layer-states";
import { glmLayerPlan } from "./layer-plans";
import { deepseekMoe, expertTemplate } from "../mechanisms/deepseek-moe";
import { hyperSublayer, streamAxes } from "../mechanisms/hyper-connections";
import { glmAttention } from "../mechanisms/glm-attention";
import { glmKda } from "../mechanisms/glm-kda";
import {
  glmVision,
  glmMediaPlan,
  type GlmMedia,
} from "../mechanisms/glm-vision";
import type { DeepSeekBuildOptions } from "./deepseek";
import { glmProfile } from "./glm-config";
import type { KimiMedia } from "../mechanisms/kimi-vision";

export type ModelBuildOptions = DeepSeekBuildOptions & {
  vlaStep?: number;
  glmMedia?: GlmMedia;
  kimiMedia?: KimiMedia;
  qwenMedia?: import("../mechanisms/qwen-vision").QwenMedia;
  qwenTextTokens?: number;
};
export function buildGlmModel(
  doc: ArchitectureDocument,
  dims: Dimensions,
  options: ModelBuildOptions,
): TensorModel {
  const c = glmProfile(doc)!,
    d = { ...dims, D: c.hidden },
    hybrid = c.style === "hybrid";
  const model: TensorModel = {
    items: new Map(),
    links: [],
    roots: [],
    notes: [`${c.name} · ${c.summary} · 教学符号前向，模型权重使用符号表达`],
  };
  const source = doc.nodes.find((n) => n.data.kind === c.id)!;
  const r = new Recipe(
    model,
    d,
    {
      ...source,
      data: {
        ...source.data,
        params: { ...source.data.params, Epsilon: String(c.normEps) },
      },
    },
    options.requested ?? new Set(),
  );
  const hidden = hiddenAxes(d),
    streams = hybrid ? streamAxes(r) : hidden;
  const add = (
    key: string,
    parent: string | undefined,
    title: string,
    name: string,
    math: string[],
    axes: ReturnType<typeof axis>[],
    sources: string[],
    note?: string,
  ) => {
    const node = r.tensor("glm/" + key, parent, {
      title,
      name,
      math,
      axes,
      note,
    });
    sources.forEach((source) => r.link(source, node));
    return node;
  };
  const tokens = add(
    "tokens",
    undefined,
    "输入 token 编号",
    "token_ids",
    [`I\\in\\{0,\\ldots,${c.vocabulary - 1}\\}^{B\\times T}`],
    hidden.slice(0, 2),
    [],
  );
  model.items.get(tokens)!.endpoint = "tokens";
  const embedding = r.group(
    "glm/embedding",
    undefined,
    "Token Embedding",
    hidden,
    `词表 ${c.vocabulary} · 隐藏宽度 ${c.hidden}`,
    (input) => {
      const weight = add(
        "embedding/weight",
        "glm/embedding",
        "嵌入表独立权重",
        "W_embed",
        [`W_E\\in\\mathbb R^{${c.vocabulary}\\times${c.hidden}}`],
        [axis("v", c.vocabulary, "词表"), axis("i", c.hidden, "隐藏通道")],
        [],
      );
      return add(
        "embedding/lookup",
        "glm/embedding",
        "按 token 编号读取嵌入行",
        "E_tokens",
        ["E_{b,t,i}=W_E[I_{b,t},i]"],
        hidden,
        [input, weight],
      );
    },
  );
  r.axes(embedding.entry, hidden.slice(0, 2));
  r.link(tokens, embedding.entry);
  let previous = embedding.exit;
  const media = hybrid && d.P === 0 ? (options.glmMedia ?? "text") : "text";
  if (media !== "text") {
    const plan = glmMediaPlan(media),
      vision = glmVision(r, "glm/vision", media, embedding.exit);
    previous = add(
      "fusion",
      undefined,
      "把视觉特征写入图像 / 视频位置",
      "E_fused",
      [
        "E_{b,t}=\\begin{cases}E_{tokens,b,t}&t<T_{text}\\\\V_{span,b,t-T_{text}}&t\\ge T_{text}\\end{cases}",
      ],
      hidden,
      [embedding.exit, vision.exit],
      `本例先放 ${d.T - plan.spanTokens} 个文本 token，再放 ${plan.spanTokens} 个媒体跨度位置。视觉槽位替换为视觉特征，起止与时间戳保留 token 嵌入。`,
    );
  }
  if (hybrid)
    previous = add(
      "expand",
      undefined,
      "扩展为四条 mHC 残差流",
      "H_0",
      ["H_{0,b,t,r,i}=E_{b,t,i},\\quad r=0,1,2,3"],
      streams,
      [previous],
    );
  const layerStates = c.id === "glm-5.2" ? glmLayerStates(r, c) : undefined;
  const block = (id: string, parent: string, index: number) => {
    const terminal = r.group(
      id,
      parent,
      `第 ${index + 1} 层 · ${c.layerTypes[index] === "linear_attention" ? "KDA" : c.style === "gqa" ? "GQA" : "DSA"} + ${index < c.dense ? "SwiGLU" : "MoE"}`,
      streams,
      "按本层配置生成注意力、前馈和独立状态",
      (input) => {
        const attn = (owner: string) =>
          c.layerTypes[index] === "linear_attention"
            ? glmKda(r, owner + "/core", owner)
            : glmAttention(
                r,
                owner + "/core",
                owner,
                c,
                index,
                options.mlaPath ?? "absorbed",
              );
        const ffn = (owner: string) =>
          index < c.dense
            ? c.moe.limit
              ? expertTemplate(
                  r,
                  owner + "/dense",
                  owner,
                  { ...c.moe, expertWidth: c.denseWidth },
                  false,
                  "稠密 SwiGLU · 裁剪 10",
                )
              : r.calculation(owner + "/dense", owner, "稠密 SwiGLU", "ffn", {
                  ...d,
                  I: c.denseWidth,
                })
            : deepseekMoe(
                r,
                owner + "/moe",
                owner,
                options.expertIndex ?? 0,
                c.moe,
              );
        if (hybrid) {
          const attention = hyperSublayer(
            r,
            id + "/attention",
            id,
            "注意力",
            { family: "glm", normEps: c.normEps },
            attn,
          );
          r.link(input, attention.entry);
          const feedforward = hyperSublayer(
            r,
            id + "/ffn",
            id,
            "前馈",
            { family: "glm", normEps: c.normEps },
            ffn,
          );
          r.link(attention.exit, feedforward.entry);
          return feedforward.exit;
        }
        const norm = r.calculation(
          id + "/norm1",
          id,
          "注意力前 RMSNorm",
          "norm",
          d,
        );
        r.link(input, norm.entry);
        const attention = glmAttention(
          r,
          id + "/attention",
          id,
          c,
          index,
          options.mlaPath ?? "absorbed",
        );
        r.link(norm.exit, attention.entry);
        const sum = r.tensor(id + "/residual1", id, {
          title: "注意力残差相加",
          name: "H_attn",
          axes: hidden,
          math: ["H=X+\\operatorname{Attention}(\\operatorname{RMSNorm}(X))"],
        });
        r.link(input, sum, "residual");
        r.link(attention.exit, sum);
        const norm2 = r.calculation(
          id + "/norm2",
          id,
          "前馈前 RMSNorm",
          "norm",
          d,
        );
        r.link(sum, norm2.entry);
        const feedforward = ffn(id);
        r.link(norm2.exit, feedforward.entry);
        const out = r.tensor(id + "/residual2", id, {
          title: "前馈残差相加",
          name: "H_next",
          axes: hidden,
          math: ["Y=H+\\operatorname{FFN}(\\operatorname{RMSNorm}(H))"],
        });
        r.link(sum, out, "residual");
        r.link(feedforward.exit, out);
        return out;
      },
    );
    layerStates?.layer(id, index);
    return terminal;
  };
  for (const [key, start, end] of [
    ["dense", 1, c.dense],
    ["moe", c.dense + 1, c.layers],
  ] as const) {
    const requested = [...r.requested]
      .map((path) => path.match(new RegExp(`^glm/${key}/layer(\\d+)(?:/|$)`)))
      .find(Boolean);
    const layer = Math.max(
      start,
      Math.min(
        end,
        Math.floor(
          options.layers?.[key] ?? (requested ? Number(requested[1]) : start),
        ),
      ),
    );
    const grouped = hybrid || c.id === "glm-5.2";
    const group = grouped ? layerLayout(r, glmLayerPlan(key, hybrid), {
      axes: streams, key, label: key === "dense" ? "稠密" : "MoE", layers: options.layers,
      layerId: layer => `glm/${key}/layer${layer}`, buildLayer: block,
      footnote: hybrid ? "各层权重与缓存独立，KDA / DSA 按实际层序执行。" : "各层权重和主 KV 缓存独立，Top-K 位置编号按标注跨层复用。",
    }) : repeatLayers(
      r,
      "glm/" + key,
      `第 ${start}–${end} 层 · ${key === "dense" ? "稠密前馈" : "MoE 前馈"}`,
      start,
      end,
      layer,
      block,
    );
    for (const id of ["glm/" + key, group.entry, group.exit])
      r.axes(id, streams);

    r.link(previous, group.entry);
    previous = group.exit;
  }
  if (hybrid)
    previous = add(
      "collapse",
      undefined,
      "四条残差流取平均",
      "H_collapsed",
      ["H_{b,t,i}=\\frac14\\sum_{r=0}^3H_{45,b,t,r,i}"],
      hidden,
      [previous],
      "GLM-5.3-Flash 的 HyperHead 使用无权平均。各子层内部使用动态 mHC 映射。",
    );
  const norm = r.calculation(
    "glm/finalNorm",
    undefined,
    "最终 RMSNorm",
    "norm",
    d,
  );
  r.link(previous, norm.entry);
  const head = r.group(
    "glm/head",
    undefined,
    "LM Head · 输出 logits",
    hidden,
    `${c.hidden} 隐藏通道 → ${c.vocabulary} 个词表分数`,
    (input) => {
      const w = add(
        "head/weight",
        "glm/head",
        "独立输出头权重",
        "W_head",
        [`W_H\\in\\mathbb R^{${c.hidden}\\times${c.vocabulary}}`],
        [axis("i", c.hidden, "隐藏通道"), axis("v", c.vocabulary, "词表")],
        [],
      );
      return add(
        "head/logits",
        "glm/head",
        "每个词位置的词表分数",
        "logits",
        [`L_{b,t,v}=\\sum_{i=0}^{${c.hidden - 1}}H_{b,t,i}W^H_{i,v}`],
        [...hidden.slice(0, 2), axis("v", c.vocabulary, "词表")],
        [input, w],
      );
    },
  );
  r.link(norm.exit, head.entry);
  for (const id of ["glm/head", head.exit])
    r.axes(id, [...hidden.slice(0, 2), axis("v", c.vocabulary, "词表")]);
  model.items.get("glm/head")!.endpoint = "logits";
  model.items.get(head.exit)!.name = "logits";
  layerStates?.finish();
  return finishRecipe(model);
}
