import type { ArchitectureDocument } from "../model";
import type { Dimensions } from "../computation/types";
import type { TensorModel } from "../explorer/graph-types";
import { Recipe, axis, hiddenAxes, finishRecipe } from "../mechanisms/recipe";
import { repeatLayers } from "../mechanisms/repeat";
import { qwenTensor as tensor, qwenNorm } from "../mechanisms/qwen-ops";
import { qwenAttention } from "../mechanisms/qwen-attention";
import { qwenDelta } from "../mechanisms/qwen-delta";
import { qwenMoe } from "../mechanisms/qwen-moe";
import { qwenNgram, qwenRead, qwenStreamAxes, qwenWrite } from "../mechanisms/qwen-residual";
import { qwenVision, qwenMediaPlan } from "../mechanisms/qwen-vision";
import { qwenProfile } from "./qwen-config";
import type { ModelBuildOptions } from "./glm";

export function buildQwenModel(doc: ArchitectureDocument, dims: Dimensions, options: ModelBuildOptions): TensorModel {
  const c = qwenProfile(doc)!, d = { ...dims, D: c.hidden, theta: c.theta };
  const model: TensorModel = { items: new Map(), links: [], roots: [],
    notes: [`${c.name} · ${c.layers} 层 · 符号前向与分层推理状态`, "配置及实现来源可在视图侧栏查看。"] };
  const source = doc.nodes.find((node) => node.data.kind === c.id)!;
  const r = new Recipe(model, d, source, options.requested ?? new Set()), hidden = hiddenAxes(d), bt = hidden.slice(0, 2);
  const selectedMedia = c.vision ? options.qwenMedia ?? "text" : "text";
  const media = d.P === 0 ? selectedMedia : "text";
  const textTokens = options.qwenTextTokens ?? (d.P === 0 ? d.T - qwenMediaPlan(media).spanTokens : 0);
  const plan = qwenMediaPlan(selectedMedia, textTokens);
  const positionAt = (t: number, component: number) => {
    const absolute = d.P + t;
    return plan.coordinates[absolute]?.[component] ?? absolute + plan.delta;
  };
  const positions = tensor(r, "qwen/positions", undefined, c.vision ? "三轴位置与跨步 RoPE 偏移" : "绝对词位置", "position_ids",
    c.vision ? ["p^{text}_t=(a_t,a_t,a_t)", "p^{visual}_{f,y,x}=(a_f,a_f+y,a_f+x)", `\\Delta_{rope}=${plan.delta},\\quad p^{decode}=P+t+\\Delta_{rope}`]
      : ["p_t=P+t"], [axis("a", c.vision ? 3 : 1, "位置轴"), ...bt], [],
    c.vision ? "本例文本在媒体之前。视觉时间组内使用 8×8 空间位置，后续文本从最大视觉坐标加一开始。缓存长度按完整 token 序列累计。" : "P 是历史 token 数，t 是当前段内索引。");
  model.items.get(positions)!.valueAt = ([a, , t]) => positionAt(t, a);
  const tokens = tensor(r, "qwen/tokens", undefined, "输入 token 编号", "token_ids",
    [`I\\in\\{0,\\ldots,${c.vocabulary - 1}\\}^{B\\times T}`], bt, [], media === "text" ? "本步输入的 token 编号。" : "完整序列包括文本、媒体边界、视频时间戳与展开的媒体槽位。");
  model.items.get(tokens)!.endpoint = "tokens";
  const weight = tensor(r, "qwen/embeddingWeight", undefined, "Token Embedding 权重", "W_embed",
    [`W_E\\in\\mathbb R^{${c.vocabulary}\\times${c.hidden}}`], [axis("v", c.vocabulary, "词表"), axis("i", c.hidden, "隐藏通道")], [],
    c.tied ? "输出头引用同一参数的转置，两个入口指向同一张嵌入表。" : "词嵌入参数与输出头独立。");
  const embedding = r.group("qwen/embedding", undefined, "Token Embedding", hidden, `词表 ${c.vocabulary} · 隐藏宽度 ${c.hidden}`, (input) =>
    tensor(r, "qwen/embedding/lookup", "qwen/embedding", "按 token 编号读取嵌入行", "E_tokens", ["E_{b,t,i}=W_E[I_{b,t},i]"], hidden, [input, weight]), [weight]);
  r.axes(embedding.entry, bt); r.link(tokens, embedding.entry);
  let previous = embedding.exit;
  if (media !== "text") {
    const vision = qwenVision(r, "qwen/vision", c, media, options.layers?.encoder);
    previous = tensor(r, "qwen/fusion", undefined, "视觉特征替换媒体槽位", "E_fused",
      ["E_{b,t}=\\begin{cases}V_{visual(b,t)}&t\\in\\mathcal V\\\\W_E[I_{b,t}]&\\text{其余位置}\\end{cases}"], hidden, [embedding.exit, vision.exit, positions],
      `${textTokens} 个文本 token + ${plan.spanTokens} 个媒体序列位置，其中 ${plan.visualTokens} 个为视觉槽位。边界和时间戳保留词嵌入。`);
  }
  const streamAxes = qwenStreamAxes(r, c);
  if (c.streams > 1) previous = tensor(r, "qwen/widen", undefined, "复制隐藏状态为四条残差分支", "R_0",
    ["R_{b,t,r,i}=E_{b,t,i},\\quad0\\le r<4"], streamAxes, [previous]);
  const block = (id: string, parent: string, index: number) => {
    const linear = c.layerTypes[index] === "linear_attention";
    const terminal = r.group(id, parent,
      `第 ${index + 1} 层 · ${linear ? "Gated DeltaNet" : c.qsa ? "QSA" : c.hybrid ? "Gated GQA" : "GQA"} + ${c.experts ? "MoE" : "SwiGLU"}`,
      c.streams > 1 ? streamAxes : hidden, "各层按官方层序列选择机制，权重与缓存分别独立", (input) => {
        let residual = input;
        if (c.qsa && index === 1) {
          const ngram = qwenNgram(r, id + "/ngram", id, c, tokens);
          r.link(residual, ngram.entry); residual = ngram.exit;
        }
        const read = c.streams > 1 ? qwenRead(r, id + "/attnRead", id, c) : qwenNorm(r, id + "/norm1", id, hidden, c);
        r.link(residual, read.entry);
        const attention = linear ? qwenDelta(r, id + "/attention", id, c) : qwenAttention(r, id + "/attention", id, c, positions, positionAt);
        r.link(read.exit, attention.entry);
        const sum = c.streams > 1 ? qwenWrite(r, id + "/residual1", id, c, residual, attention.exit)
          : tensor(r, id + "/residual1", id, "注意力残差相加", "H_attn", ["H=X+\\operatorname{Attention}(\\operatorname{Norm}(X))"], hidden, [residual, attention.exit]);
        const ffnRead = c.streams > 1 ? qwenRead(r, id + "/ffnRead", id, c) : qwenNorm(r, id + "/norm2", id, hidden, c);
        r.link(sum, ffnRead.entry);
        const ffn = c.experts ? qwenMoe(r, id + "/moe", id, c)
          : r.calculation(id + "/ffn", id, "稠密 SwiGLU 前馈", "ffn", { ...d, I: c.ffnWidth });
        r.link(ffnRead.exit, ffn.entry);
        return c.streams > 1 ? qwenWrite(r, id + "/residual2", id, c, sum, ffn.exit)
          : tensor(r, id + "/residual2", id, "前馈残差相加", "H_next", ["Y=H+\\operatorname{FFN}(\\operatorname{Norm}(H))"], hidden, [sum, ffn.exit]);
      }, [...(!linear ? [positions] : []), ...(c.qsa && index === 1 ? [tokens] : [])]);
    return terminal;
  };
  const layer = Math.max(1, Math.min(c.layers, Math.floor(options.layers?.main ?? 1)));
  const groupStart = Math.floor((layer - 1) / 4) * 4 + 1;
  const groupEnd = groupStart + 3;
  // Keep the concrete /layerN paths stable for calculation pages and caches.
  if (c.hybrid && [...r.requested].some(path => /^qwen\/main\/layer\d+(?:\/|$)/.test(path)))
    r.requested.add("qwen/main/delta");
  const mainAxes = c.streams > 1 ? streamAxes : hidden;
  const repeated = c.hybrid
    ? r.group("qwen/main", undefined, `第 1–${c.layers} 层 · 3 层递归 + 1 层注意力 循环`, mainAxes,
      `${c.layers / 4} 组：3×Gated DeltaNet → 1×${c.qsa ? "QSA" : "Gated GQA"}；每层含${c.experts ? " MoE" : " SwiGLU"}`,
      input => {
        const delta = repeatLayers(r, "qwen/main/delta", `第 ${groupStart}–${groupStart + 2} 层 · Gated DeltaNet + ${c.experts ? "MoE" : "SwiGLU"} ×3`,
          groupStart, groupStart + 2, Math.min(layer, groupStart + 2), block,
          { parent: "qwen/main", layerPrefix: "qwen/main", leftLoop: true, selectionId: "qwen/main",
            dependencies: c.qsa && groupStart === 1 ? [tokens] : [] });
        for (const key of ["qwen/main/delta", delta.entry, delta.exit]) r.axes(key, mainAxes);
        if (c.qsa && groupStart === 1) {
          const segment = model.items.get("qwen/main/delta")!;
          segment.repeat!.note = "仅第 2 层先注入 N-gram Embedding；其余层不执行。";
          segment.formula = segment.note = "依次执行 3 层 DeltaNet + MoE；仅第 2 层先注入 n-gram。";
        }
        const full = block(`qwen/main/layer${groupEnd}`, "qwen/main", groupEnd - 1);
        model.items.get(full.entry)!.name = `H_${groupEnd - 1}`;
        model.items.get(full.exit)!.name = `H_${groupEnd}`;
        model.items.get(full.exit)!.phase = "iteration";
        r.link(input, delta.entry); r.link(delta.exit, full.entry);
        return full.exit;
      }, [positions, ...(c.qsa ? [tokens] : [])])
    : repeatLayers(r, "qwen/main", `第 1–${c.layers} 层 · Transformer 循环`, 1, c.layers, layer, block,
      { dependencies: [positions], leftLoop: true });
  if (c.hybrid) {
    model.items.get("qwen/main")!.repeat = {
      start: 1, end: c.layers, iteration: groupStart, step: 4,
      bodyId: "qwen/main/delta", bodyIds: ["qwen/main/delta", `qwen/main/layer${groupEnd}`], leftLoop: true,
      initial: "H_0", current: `H_${groupStart - 1}`, next: `H_${groupEnd}`, result: `H_${c.layers}`,
      note: c.qsa ? "N-gram Embedding 仅第 2 层执行一次，不随四层循环重复。" : undefined,
    };
    const entry = model.items.get(repeated.entry)!, exit = model.items.get(repeated.exit)!;
    entry.name = `H_${groupStart - 1}`; entry.phase = groupStart === 1 ? "initial" : "iteration";
    entry.role = "循环入口"; entry.title = `第 ${groupStart}–${groupEnd} 层组输入`;
    entry.math = [`H_{${groupStart - 1}}`];
    exit.name = `H_${c.layers}`; exit.phase = "result"; exit.role = "循环结果";
    exit.title = "所有四层组完成"; exit.math = [`H_{${c.layers}}`];
    exit.note = `当前展示第 ${groupStart}–${groupEnd} 层，后续再执行 ${(c.layers - groupEnd) / 4} 组。各层权重、缓存与递归状态独立。`;
  }
  if (c.streams > 1) for (const key of ["qwen/main", repeated.entry, repeated.exit]) r.axes(key, streamAxes);
  model.items.get("qwen/main")!.formula = c.hybrid ? `${c.layers / 4} 组 3×Gated DeltaNet → 1×${c.qsa ? "QSA" : "Gated GQA"}；每层含前馈${c.qsa ? "；仅第 2 层注入 n-gram" : ""}` : `${c.layers} 层 ${c.experts ? "GQA + MoE" : "GQA + SwiGLU"}，各层参数独立`;
  r.link(previous, repeated.entry);
  previous = repeated.exit;
  const final = c.streams > 1 ? qwenRead(r, "qwen/finalRead", undefined, c) : qwenNorm(r, "qwen/finalNorm", undefined, hidden, c);
  r.link(previous, final.entry);
  const logitsAxes = [...bt, axis("v", c.vocabulary, "词表")];
  const head = r.group("qwen/head", undefined, "LM Head · 输出 logits", hidden, `${c.hidden} 通道 → ${c.vocabulary} 个词表分数`, (input) => {
    const headWeight = c.tied ? weight : tensor(r, "qwen/head/weight", "qwen/head", "独立输出头权重", "W_head",
      [`W_H\\in\\mathbb R^{${c.hidden}\\times${c.vocabulary}}`], [axis("i", c.hidden, "隐藏通道"), axis("v", c.vocabulary, "词表")], []);
    return tensor(r, "qwen/head/logits", "qwen/head", "每词位置的词表分数", "logits",
      [c.tied ? "L_{b,t,v}=\\sum_iH_{b,t,i}W^E_{v,i}" : "L_{b,t,v}=\\sum_iH_{b,t,i}W^H_{i,v}"], logitsAxes, [input, headWeight]);
  }, c.tied ? [weight] : []);
  r.link(final.exit, head.entry); r.axes("qwen/head", logitsAxes); r.axes(head.exit, logitsAxes);
  model.items.get(head.exit)!.name = "logits"; model.items.get("qwen/head")!.endpoint = "logits";
  return finishRecipe(model);
}
