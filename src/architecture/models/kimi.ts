import type { ArchitectureDocument } from "../model";
import type { Dimensions } from "../computation/types";
import type { TensorModel } from "../explorer/graph-types";
import { Recipe, axis, hiddenAxes, finishRecipe } from "../mechanisms/recipe";
import { repeatLayers } from "../mechanisms/repeat";
import { layerLayout } from "../mechanisms/layer-layout";
import { kimiLayerStates } from "../mechanisms/family-layer-states";
import { kimiLayerPlan } from "./layer-plans";
import { glmAttention } from "../mechanisms/glm-attention";
import { glmKda } from "../mechanisms/glm-kda";
import { deepseekMoe, expertTemplate } from "../mechanisms/deepseek-moe";
import { attentionResidual, blockBankAxes } from "../mechanisms/kimi-attn-res";
import { kimiMediaPlan, kimiVision } from "../mechanisms/kimi-vision";
import { kimiProfile } from "./kimi-config";
import type { ModelBuildOptions } from "./glm";

export function buildKimiModel(
  doc: ArchitectureDocument,
  dims: Dimensions,
  options: ModelBuildOptions,
): TensorModel {
  const c = kimiProfile(doc)!,
    d = { ...dims, D: c.hidden, theta: c.attention.theta };
  const source = doc.nodes.find((node) => node.data.kind === c.id)!;
  const model: TensorModel = {
    items: new Map(),
    links: [],
    roots: [],
    notes: [`${c.name} · ${c.layers} 层 · 教学符号前向与推理状态`],
  };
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
    media = d.P === 0 ? (options.kimiMedia ?? "text") : "text";
  const add = (
    id: string,
    parent: string | undefined,
    title: string,
    name: string,
    math: string[],
    axes: ReturnType<typeof axis>[],
    sources: string[],
    note?: string,
  ) => {
    const node = r.tensor(id, parent, { title, name, math, axes, note });
    sources.forEach((source) => r.link(source, node));
    return node;
  };
  const tokens = add(
    "kimi/tokens",
    undefined,
    "输入 token 编号",
    "token_ids",
    [`I\\in\\{0,\\ldots,${c.vocabulary - 1}\\}^{B\\times T}`],
    hidden.slice(0, 2),
    [],
    media !== "text"
      ? "本例编号序列已把媒体占位扩展为完整的视觉槽位。"
      : "本步输入的 token 编号。",
  );
  model.items.get(tokens)!.endpoint = "tokens";
  const embedding = r.group(
    "kimi/embedding",
    undefined,
    "Token Embedding",
    hidden,
    `词表 ${c.vocabulary} · 隐藏宽度 ${c.hidden}`,
    (input) => {
      const weight = add(
        "kimi/embedding/weight",
        "kimi/embedding",
        "嵌入表独立权重",
        "W_embed",
        [`W_E\\in\\mathbb R^{${c.vocabulary}\\times${c.hidden}}`],
        [axis("v", c.vocabulary, "词表"), axis("i", c.hidden, "隐藏通道")],
        [],
      );
      return add(
        "kimi/embedding/lookup",
        "kimi/embedding",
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
  if (media !== "text") {
    const plan = kimiMediaPlan(c, media),
      vision = kimiVision(r, "kimi/vision", c, media);
    previous = add(
      "kimi/fusion",
      undefined,
      "视觉特征替换媒体槽位",
      "E_fused",
      [
        "E_{b,t}=\\begin{cases}V_{visual(b,t)}&t\\in\\mathcal V\\\\W_E[I_{b,t}]&\\text{其余位置}\\end{cases}",
      ],
      hidden,
      [embedding.exit, vision.exit],
      `本例文本 ${d.T - plan.spanTokens} 个 token，媒体跨度 ${plan.spanTokens}。256 个视觉特征替换 media_pad 扩展的位置，其余标记与文本使用词嵌入。`,
    );
  }
  const layerStates = c.attnResBlockSize ? kimiLayerStates(r) : undefined;
  const block = (id: string, parent: string, index: number) => {
    const terminal = r.group(
      id,
      parent,
      `第 ${index + 1} 层 · ${c.layerTypes[index] === "kda" ? "KDA" : c.attention.indexHeads ? "Gated MLA + DSA" : c.kind === "k3" ? "Gated MLA" : c.kind === "linear" ? "NoPE MLA" : "MLA"} + ${index < c.dense ? (c.moe.situ ? "SiTU" : "SwiGLU") : c.kind === "k3" ? "LatentMoE" : "MoE"}`,
      hidden,
      c.kind === "k3"
        ? "Attention Residuals 在深度方向选择已完成块与当前前缀"
        : "注意力与前馈各带一条残差",
      (input) => {
        let attentionInput = input,
          bank = "",
          bankCount = 0;
        if (c.attnResBlockSize) {
          bankCount = Math.ceil(index / c.attnResBlockSize);
          bank = add(
            id + "/bankInput",
            id,
            "本层之前已完成的残差块",
            "B_blocks",
            [
              `B\\in\\mathbb R^{B\\times T\\times${bankCount}\\times${c.hidden}}`,
            ],
            blockBankAxes(r, bankCount),
            [],
            "来自同一步前序层的块边界状态。它沿网络深度传递，各词位置保持独立。",
          );
          model.items.get(bank)!.role = "跨层输入";
          if (bankCount) {
            const mix = attentionResidual(
              r,
              id + "/attnRes",
              id,
              bank,
              bankCount,
            );
            r.link(input, mix.entry);
            attentionInput = mix.exit;
          }
          if (index % c.attnResBlockSize === 0) {
            bank = add(
              id + "/bankAppend",
              id,
              "块边界保存当前前缀并开启新块",
              "B_blocks_next",
              ["B_{next}=[B_{previous};P_{current}]"],
              blockBankAxes(r, bankCount + 1),
              [bank, input],
              `每 ${c.attnResBlockSize} 层在注意力之前保存前缀，第 1 层保存 embedding。当前块随后从本层注意力输出开始累加。`,
            );
            bankCount++;
          }
        }
        const norm = r.calculation(
          id + "/norm1",
          id,
          "注意力前 RMSNorm",
          "norm",
          d,
        );
        r.link(attentionInput, norm.entry);
        const layerKind = c.layerTypes[index],
          path = options.mlaPath ?? "absorbed";
        const attention =
          layerKind === "kda"
            ? glmKda(r, id + "/attention", id, {
                heads: c.kdaHeads,
                gateLowerBound: c.gateLowerBound,
                fullGate: c.fullGate,
              })
            : glmAttention(r, id + "/attention", id, c.attention, index, path, {
                sparse: c.attention.indexHeads > 0,
                rotatePosition: c.kind === "classic",
                indexRope: false,
                yarn: c.yarn ?? undefined,
                outputGate: c.kind === "k3",
                title: `${c.kind !== "classic" ? "NoPE " : ""}${c.kind === "k3" ? "Gated " : ""}MLA-192${c.attention.indexHeads ? " + DSA" : ""} · ${path === "absorbed" ? "压缩缓存" : "显式 K/V"}`,
              });
        r.link(norm.exit, attention.entry);
        const boundary =
          !!c.attnResBlockSize && index % c.attnResBlockSize === 0;
        const sum = add(
          id + "/residual1",
          id,
          boundary ? "新块从注意力输出开始" : "累加注意力到当前残差前缀",
          "P_attn",
          [
            boundary
              ? "P_{attn}=F_{attn}(H_{mix})"
              : "P_{attn}=P_{input}+F_{attn}(H_{mix})",
          ],
          hidden,
          boundary ? [attention.exit] : [input, attention.exit],
        );
        let ffnInput = sum;
        if (c.attnResBlockSize) {
          const mix = attentionResidual(r, id + "/ffnRes", id, bank, bankCount);
          r.link(sum, mix.entry);
          ffnInput = mix.exit;
        }
        const norm2 = r.calculation(
          id + "/norm2",
          id,
          "前馈前 RMSNorm",
          "norm",
          d,
        );
        r.link(ffnInput, norm2.entry);
        const ffn =
          index < c.dense
            ? c.moe.situ
              ? expertTemplate(
                  r,
                  id + "/dense",
                  id,
                  { ...c.moe, expertWidth: c.denseWidth },
                  false,
                  "稠密 SiTU 前馈",
                )
              : r.calculation(id + "/dense", id, "稠密 SwiGLU", "ffn", {
                  ...d,
                  I: c.denseWidth,
                })
            : deepseekMoe(r, id + "/moe", id, options.expertIndex ?? 0, c.moe);
        r.link(norm2.exit, ffn.entry);
        const out = add(
          id + "/residual2",
          id,
          "前馈结果累加到残差前缀",
          "P_next",
          ["P_{next}=P_{attn}+F_{ffn}(H_{mix})"],
          hidden,
          [sum, ffn.exit],
        );
        if (c.attnResBlockSize)
          add(
            id + "/bankNext",
            id,
            "完成块状态交给下一层",
            "B_handoff",
            ["B_{handoff}=B_{blocks}"],
            blockBankAxes(r, bankCount),
            [bank],
            "深度状态交接与 token 历史缓存分别管理。下一层读取这些块与当前前缀。",
          );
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
      .map((path) => path.match(new RegExp(`^kimi/${key}/layer(\\d+)(?:/|$)`)))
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
    const segment = c.kind !== "classic" ? layerLayout(r, kimiLayerPlan(key, c.kind === "k3", c.attention.indexHeads > 0), {
      axes: hidden, key: "moe", label: key === "dense" ? "首组" : "主干", layers: options.layers,
      layerId: layer => `kimi/${layer <= c.dense ? "dense" : "moe"}/layer${layer}`, buildLayer: block,
      footnote: c.attnResBlockSize ? "各层参数与 token 历史缓存独立，残差块库沿深度交接。" : "各层参数与推理缓存独立，首层与尾组三层分别执行。",
    }) : repeatLayers(
      r,
      "kimi/" + key,
      `第 ${start}–${end} 层 · ${key === "dense" ? "稠密前馈" : "MoE 前馈"}`,
      start,
      end,
      layer,
      block,
    );
    if (c.kind === "classic") model.items.get("kimi/" + key)!.formula =
      `按实际层号执行 ${c.kind === "classic" ? "MLA" : "KDA / NoPE MLA"}，各层权重与推理状态独立`;
    r.link(previous, segment.entry);
    previous = segment.exit;
  }
  if (c.attnResBlockSize) {
    const count = Math.ceil(c.layers / c.attnResBlockSize);
    const bank = add(
      "kimi/finalBank",
      undefined,
      "层循环完成后的完整块状态",
      "B_final",
      [`B\\in\\mathbb R^{B\\times T\\times${count}\\times${c.hidden}}`],
      blockBankAxes(r, count),
      [previous],
      "由完整层循环交接的块边界状态。末块当前前缀作为额外候选进入输出 Attention Residuals。",
    );
    model.items.get(bank)!.sideState = true;
    const mix = attentionResidual(
      r,
      "kimi/finalAttnRes",
      undefined,
      bank,
      count,
    );
    r.link(previous, mix.entry);
    previous = mix.exit;
  }
  const norm = r.calculation(
    "kimi/finalNorm",
    undefined,
    "最终 RMSNorm",
    "norm",
    d,
  );
  r.link(previous, norm.entry);
  const logitsAxes = [...hidden.slice(0, 2), axis("v", c.vocabulary, "词表")];
  const head = r.group(
    "kimi/head",
    undefined,
    "LM Head · 输出 logits",
    hidden,
    `${c.hidden} 通道 → ${c.vocabulary} 个词表分数`,
    (input) => {
      const weight = add(
        "kimi/head/weight",
        "kimi/head",
        "独立输出头权重",
        "W_head",
        [`W_H\\in\\mathbb R^{${c.hidden}\\times${c.vocabulary}}`],
        [axis("i", c.hidden, "隐藏通道"), axis("v", c.vocabulary, "词表")],
        [],
      );
      return add(
        "kimi/head/logits",
        "kimi/head",
        "每词位置的词表分数",
        "logits",
        ["L_{b,t,v}=\\sum_iH_{b,t,i}W^H_{i,v}"],
        logitsAxes,
        [input, weight],
      );
    },
  );
  r.link(norm.exit, head.entry);
  r.axes("kimi/head", logitsAxes);
  r.axes(head.exit, logitsAxes);
  model.items.get(head.exit)!.name = "logits";
  model.items.get("kimi/head")!.endpoint = "logits";
  layerStates?.finish();
  return finishRecipe(model);
}
