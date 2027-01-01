import type { ArchitectureDocument } from "../model";
import type { Dimensions } from "../computation/types";
import type { TensorModel } from "../explorer/graph-types";
import { Recipe, axis, finishRecipe, hiddenAxes } from "../mechanisms/recipe";
import { layerLayout } from "../mechanisms/layer-layout";
import { deepseekLayerStates } from "../mechanisms/family-layer-states";
import { deepseekLayerPlan } from "./layer-plans";
import {
  compressedAttention,
  attentionMode,
} from "../mechanisms/compressed-attention";
import { hyperSublayer, streamAxes } from "../mechanisms/hyper-connections";
import { deepseekMoe } from "../mechanisms/deepseek-moe";
import { deepseekVision, imagePlan } from "../mechanisms/deepseek-vision";
import { engram } from "../mechanisms/engram";
import { deepseekProfile } from "./deepseek-config";
import type { R1BuildOptions } from "./deepseek-r1";

export type DeepSeekBuildOptions = R1BuildOptions & {
  includeImage?: boolean;
  imageWidth?: number;
  imageHeight?: number;
};

export function buildDeepSeekModel(
  doc: ArchitectureDocument,
  dims: Dimensions,
  options: DeepSeekBuildOptions,
): TensorModel {
  const c = deepseekProfile(doc)!;
  const d = { ...dims, D: c.hidden },
    v41 = c.family === "v41";
  const model: TensorModel = {
    items: new Map(),
    links: [],
    roots: [],
    notes: [`${c.name} · ${c.summary} · 教学符号前向，权重使用符号表达`],
  };
  const source = doc.nodes.find((node) => node.data.kind === c.id)!;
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
    streams = streamAxes(r);
  const add = (
    key: string,
    parent: string | undefined,
    title: string,
    name: string,
    math: string[],
    axes = hidden,
    sources: string[] = [],
    note?: string,
  ) => {
    const node = r.tensor("ds/" + key, parent, {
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
  );
  model.items.get(tokens)!.endpoint = "tokens";
  const embedding = r.group(
    "ds/embedding",
    undefined,
    "Token Embedding",
    hidden,
    `词表 ${c.vocabulary} · 隐藏宽度 ${c.hidden}`,
    (input) => {
      const weight = add(
        "embedding/weight",
        "ds/embedding",
        "嵌入表独立权重",
        "W_embed",
        [`W_E\\in\\mathbb R^{${c.vocabulary}\\times${c.hidden}}`],
        [axis("v", c.vocabulary, "词表"), axis("i", c.hidden, "隐藏通道")],
      );
      return add(
        "embedding/lookup",
        "ds/embedding",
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
  const includeImage = v41 && options.includeImage && d.P === 0;
  const imageTokens = includeImage
    ? imagePlan(options.imageWidth ?? 560, options.imageHeight ?? 560)
        .spanTokens
    : 0;
  const imageMask = v41
    ? add(
        "imageMask",
        undefined,
        "文本与图像跨度角色",
        "image_mask",
        [
          includeImage
            ? `m_{b,t}=\\mathbf1\\{t\\ge${d.T - imageTokens}\\}`
            : "m_{b,t}=0",
        ],
        hidden.slice(0, 2),
        [tokens],
        includeImage
          ? `本示例先放 ${d.T - imageTokens} 个文本 token，再放 ${imageTokens} 个图像跨度位置，每个 batch 一张图像。图像编号为 129264，图像起止/换行由 token_types 区分。`
          : "当前为纯文本输入。可在视图中启用图像预填充示例。解码阶段沿用预填充缓存，图像前端只执行一次。",
      )
    : "";
  if (includeImage) {
    const vision = deepseekVision(
      r,
      "ds/vision",
      options.imageWidth ?? 560,
      options.imageHeight ?? 560,
    );
    previous = add(
      "fusion",
      undefined,
      "把图像嵌入写入输入序列",
      "E_fused",
      [
        "E_{b,t}=\\begin{cases}E^{image}_{b,t-T_{text}}&m_{b,t}=1\\\\W_E[I_{b,t}]&m_{b,t}=0\\end{cases}",
      ],
      hidden,
      [embedding.exit, vision.exit, imageMask],
      "序列总长度包含文本、视觉特征、图像起止及逐行换行位置。所有位置共同进入因果语言骨干。",
    );
  }
  previous = add(
    "expand",
    undefined,
    "扩展为四条残差流",
    "H_0",
    ["H_{0,b,t,r,i}=E_{b,t,i},\\quad r=0,1,2,3"],
    streams,
    [previous],
  );
  const layerStates = v41 ? deepseekLayerStates(r, c) : undefined;
  const dependencies = (start: number, end: number) => [
    ...(imageMask ? [imageMask] : []),
    ...((v41 ? [2, 15].some(layer => layer >= start && layer <= end) : start <= 3) ? [tokens] : []),
  ];
  const block = (id: string, parent: string, index: number) => {
    const terminal = r.group(
      id,
      parent,
      `第 ${index + 1} 层 · ${v41 && [1, 14].includes(index) ? "Engram → " : ""}${attentionMode(c, index)} + ${!v41 && index < 3 ? "Hash MoE" : "MoE"}`,
      streams,
      `${v41 ? "Single-Pass mHC" : "mHC"} · 本层配置的注意力与专家 · 独立窗口状态`,
      (input) => {
        let state = input;
        if (v41 && [1, 14].includes(index)) {
          const memory = engram(
            r,
            id + "/engram",
            id,
            index + 1,
            tokens,
            imageMask,
          );
          r.link(state, memory.entry);
          state = memory.exit;
        }
        const pre = v41
          ? r.tensor(id + "/preIn", id, {
              title: "上一子层传来的混合系数",
              name: `A_prev_${index + 1}`,
              axes: [...hidden.slice(0, 2), axis("r", 4, "残差流")],
              math: [
                index === 0
                  ? "A^{prev}=[1,0,0,0]"
                  : `A^{prev}=A^{FFN}_{${index}}`,
              ],
              role: "层间状态",
              note:
                index === 0
                  ? "第一层以第一条残差流进入。"
                  : "来自前一层 FFN 动态映射生成的输入系数，作为 Single-Pass mHC 的层间携带状态。",
            })
          : undefined;
        const attention = hyperSublayer(
          r,
          id + "/attention",
          id,
          "注意力",
          c,
          (owner) =>
            compressedAttention(
              r,
              owner + "/core",
              owner,
              c,
              index,
              v41 && index >= 20 ? "ds/bridge/out" : undefined,
            ),
          pre,
        );
        r.link(state, attention.entry);
        const ffn = hyperSublayer(
          r,
          id + "/ffn",
          id,
          "前馈",
          c,
          (owner) =>
            deepseekMoe(
              r,
              owner + "/moe",
              owner,
              options.expertIndex ?? 0,
              { ...c.moe, hash: !v41 && index < 3 },
              tokens,
              imageMask || undefined,
            ),
          v41 ? attention.pre : undefined,
          dependencies(index + 1, index + 1).filter(source => source !== tokens || !v41),
        );
        r.link(attention.exit, ffn.entry);
        if (v41) {
          const carry = r.tensor(id + "/preOut", id, {
            title: "传给下一层注意力的混合系数",
            name: `A_FFN_${index + 1}`,
            axes: [...hidden.slice(0, 2), axis("r", 4, "残差流")],
            math: [`A^{prev}_{${index + 2}}=A^{FFN}_{${index + 1}}`],
            role: "层间状态",
          });
          r.link(ffn.pre, carry);
        }
        return ffn.exit;
      },
      dependencies(index + 1, index + 1),
    );
    layerStates?.layer(id, index);
    return terminal;
  };
  const segments: [string, string, number, number][] = v41
    ? [
        ["encoder", "因果编码器 · 第 1–20 层", 1, 20],
        ["decoder", "因果解码器 · 第 21–40 层", 21, 40],
      ]
    : [
        ["hash", "第 1–3 层 · Hash 路由", 1, 3],
        ["main", `第 4–${c.layers} 层 · 分数路由`, 4, c.layers],
      ];
  for (const [key, , , end] of segments) {
    if (key === "decoder") {
      const bridge = r.group(
        "ds/bridge",
        undefined,
        "CED · 编码器末态生成解码器全局 KV",
        hidden,
        "全局主 KV 与索引 Key 由第 21 层拥有，后续解码层共享",
        (input) => {
          const collapsed = add(
            "bridge/collapse",
            "ds/bridge",
            "编码器末态合并为隐藏向量",
            "H_encoder",
            ["H^{enc}_i=\\sum_r A^{FFN}_{20,r}H_{20,r,i}"],
            hidden,
            [input],
          );
          const latent = add(
            "bridge/latent",
            "ds/bridge",
            "第 21 层主 KV 独立投影",
            "C_decoder_latent",
            ["C^{dec}_{latent}=\\operatorname{RMSNorm}(H^{enc}W^{(21)}_C)"],
            [...hidden.slice(0, 2), axis("i", 512, "共享 KV 通道")],
            [collapsed],
            "解码器使用逐词主 KV，压缩率为 1。第 21 层查询仍由当前解码隐藏状态产生。",
          );
          const pastIndex = add(
            "bridge/indexPast",
            "ds/bridge",
            "上一生成步的共享索引 Key",
            "KI_decoder_past",
            [`P=${d.P}`],
            [
              axis("b", d.B, "批次"),
              axis("s", d.P, "历史位置"),
              axis("i", 128, "索引通道"),
            ],
            [],
          );
          add(
            "bridge/indexK",
            "ds/bridge",
            "RoPE 前潜变量生成共享索引 Key",
            "KI_decoder",
            [
              "K^I_{new}=\\operatorname{FP4}_{32}(\\operatorname{RoPE}(\\operatorname{RMSNorm}(C^{dec}_{latent}W_K^I)))",
              "K^I_{cache}=[K^I_{past};K^I_{new}]",
            ],
            [
              axis("b", d.B, "批次"),
              axis("s", d.P + d.T, "全部位置"),
              axis("i", 128, "索引通道"),
            ],
            [latent, pastIndex],
          );
          const history = add(
            "bridge/past",
            "ds/bridge",
            "上一生成步的解码器共享主 KV",
            "KV_decoder_past",
            [`P=${d.P}`],
            [
              axis("b", d.B, "批次"),
              axis("s", d.P, "历史位置"),
              axis("i", 512, "共享 KV 通道"),
            ],
            [],
            "共享缓存由第 21 层拥有，后续解码层读取同一份状态。",
          );
          return add(
            "bridge/cache",
            "ds/bridge",
            "位置旋转、FP4 量化并延续共享缓存",
            "KV_decoder",
            [
              "C_{new}=\\operatorname{FP4}_{16,E4M3}(\\operatorname{RoPE}(C^{dec}_{latent}))",
              "C^{dec}_{cache}=[C^{dec}_{past};C_{new}]",
            ],
            [
              axis("b", d.B, "批次"),
              axis("s", d.P + d.T, "全部位置"),
              axis("i", 512, "共享 KV 通道"),
            ],
            [latent, history],
            "历史缓存来自上一生成步。解码器所有全局 KV 都追溯到因果编码器末态。",
          );
        },
      );
      r.axes(bridge.entry, streams);
      r.axes(bridge.exit, [
        axis("b", d.B, "批次"),
        axis("s", d.P + d.T, "全部位置"),
        axis("i", 512, "共享 KV 通道"),
      ]);
      r.axes("ds/bridge", model.items.get(bridge.exit)!.axes);
      r.link(previous, bridge.entry);
      const indexOutput = add(
        "bridge/indexKOut",
        "ds/bridge",
        "共享索引 Key 状态输出",
        "KI_decoder_cache",
        ["K^I_{shared}=K^{I,(21)}_{cache}"],
        [
          axis("b", d.B, "批次"),
          axis("s", d.P + d.T, "全部位置"),
          axis("i", 128, "索引通道"),
        ],
        [
          model.items.has("ds/bridge/indexK")
            ? "ds/bridge/indexK"
            : bridge.entry,
        ],
        "第 21 层从 RoPE 之前的主 KV 潜变量生成索引 Key，并按位置延续历史缓存。",
      );
      model.items.get(indexOutput)!.role = "状态输出";
      const hiddenOutput = add(
        "bridge/hiddenOut", "ds/bridge", "编码器隐藏状态交给解码器", "H_20",
        ["H^{dec}_0=H^{enc}_{20}"], streams, [bridge.entry],
        "隐藏流沿主链交给解码器，共享主 KV 与索引 Key 从侧边端口交接。",
      );
      model.items.get(hiddenOutput)!.role = "输出";
      r.axes("ds/bridge", streams);
      previous = hiddenOutput;
    }
    const group = layerLayout(r, deepseekLayerPlan(key, end, v41, attentionMode(c, 0)), {
      axes: streams, key, label: key === "encoder" ? "编码器" : key === "decoder" ? "解码器" : key === "hash" ? "Hash" : "主干",
      dependencies,
      layers: options.layers, layerId: layer => `ds/${key}/layer${layer}`, buildLayer: block,
      footnote: v41 ? "各层权重独立，主 KV、索引 Key 与 Top-K 按来源层标注复用。" : "各层权重与缓存独立，HCA / CSA 按实际层序交替。",
    });
    model.items.get(group.exit)!.note += v41
      ? " 同时把本段最后一层 FFN 生成的 A 传给下一子层。"
      : "";
    r.link(previous, group.entry);
    previous = group.exit;

  }
  const collapse = add(
    "collapse",
    undefined,
    "合并最终四条残差流",
    "H_collapsed",
    [
      v41
        ? "H_i=\\sum_r A^{FFN}_{40,r}H_{40,r,i}"
        : `a=\\sigma(\\alpha\\operatorname{RMSNorm}(\\operatorname{vec}(H_{${c.layers}}))W_{head}+b)+10^{-6},\\quad H_i=\\sum_ra_rH_{${c.layers},r,i}`,
    ],
    hidden,
    [previous],
  );
  const norm = r.calculation(
    "ds/finalNorm",
    undefined,
    "最终 RMSNorm",
    "norm",
    d,
  );
  r.link(collapse, norm.entry);
  const head = r.group(
    "ds/head",
    undefined,
    "LM Head · 输出 logits",
    hidden,
    `隐藏宽度 ${c.hidden} → 词表 ${c.vocabulary}`,
    (input) => {
      const weight = add(
        "head/weight",
        "ds/head",
        "独立输出头权重",
        "W_head",
        [`W_H\\in\\mathbb R^{${c.hidden}\\times${c.vocabulary}}`],
        [axis("i", c.hidden, "隐藏通道"), axis("v", c.vocabulary, "词表")],
      );
      return add(
        "head/logits",
        "ds/head",
        "每个词位置的词表分数",
        "logits",
        [`L_{b,t,v}=\\sum_{i=0}^{${c.hidden - 1}}H_{b,t,i}W^H_{i,v}`],
        [...hidden.slice(0, 2), axis("v", c.vocabulary, "词表")],
        [input, weight],
        "教学图保留每个词位置的逻辑 logits。采样时读取需要预测的词位置。",
      );
    },
  );
  r.link(norm.exit, head.entry);
  const logitsAxes = [...hidden.slice(0, 2), axis("v", c.vocabulary, "词表")];
  r.axes(head.exit, logitsAxes);
  r.axes("ds/head", logitsAxes);
  model.items.get(head.exit)!.name = "logits";
  model.items.get("ds/head")!.endpoint = "logits";
  layerStates?.finish();
  return finishRecipe(model);
}
