import { layerPart as part, type LayerPlan } from "../mechanisms/layer-layout";
export function deepseekLayerPlan(key: string, end: number, v41: boolean, firstMode: string): LayerPlan {
  const id = `ds/${key}`;
  if (!v41 && key === "hash")
    return {
      id, start: 1, end: 3, title: "第 1–3 层 · Hash 路由",
      parts: () => [part(id + "/first", 1, 2, `第 1–2 层 · ${firstMode} + Hash MoE ×2`), part(id + "/last", 3, 3, "第 3 层 · CSA + Hash MoE")],
    };
  if (!v41)
    return {
      id, start: 4, end, step: 2, title: `第 4–${end} 层 · HCA / CSA 交替`,
      parts: start => [part(id + "/hca", start, start, `第 ${start} 层 · HCA + MoE`), part(id + "/csa", start + 1, start + 1, `第 ${start + 1} 层 · CSA + MoE`)],
    };
  if (key === "encoder")
    return {
      id, start: 1, end: 20, title: "因果编码器 · 第 1–20 层",
      parts: () => [
        part(id + "/first", 1, 1, "第 1 层 · SWA + MoE"),
        part(id + "/memory2", 2, 2, "第 2 层 · Engram → SWA + MoE"),
        { id: id + "/cycles", start: 3, end: 14, step: 6, title: "第 3–14 层 · Full + 5×Reuse，重复 2 组",
          parts: start => [part(id + "/cycles/full", start, start, `第 ${start} 层 · CSA2 Full + MoE`), part(id + "/cycles/reuse", start + 1, start + 5, `第 ${start + 1}–${start + 5} 层 · Reuse + MoE ×5`)] },
        part(id + "/memory15", 15, 15, "第 15 层 · Engram → CSA2 Full + MoE"),
        part(id + "/lastReuse", 16, 20, "第 16–20 层 · Reuse + MoE ×5"),
      ],
    };
  return {
    id, start: 21, end: 40, title: "因果解码器 · 第 21–40 层",
    parts: () => [
      part(id + "/first", 21, 21, "第 21 层 · CSA2 Full，建立候选池"),
      part(id + "/firstReuse", 22, 24, "第 22–24 层 · Reuse + MoE ×3"),
      { id: id + "/cycles", start: 25, end: 40, step: 4, title: "第 25–40 层 · Reindex + 3×Reuse，重复 4 组",
        parts: start => [part(id + "/cycles/reindex", start, start, `第 ${start} 层 · Reindex + MoE`), part(id + "/cycles/reuse", start + 1, start + 3, `第 ${start + 1}–${start + 3} 层 · Reuse + MoE ×3`)] },
    ],
  };
}
export function glmLayerPlan(key: string, hybrid: boolean): LayerPlan {
  const id = `glm/${key}`;
  if (key === "dense")
    return part(id, 1, 3, `第 1–3 层 · ${hybrid ? "KDA + " : "独立索引 + "}稠密前馈 ×3`);
  if (hybrid)
    return {
      id, start: 4, end: 45, title: "第 4–45 层 · KDA / DSA 与 MoE",
      parts: () => [
        part(id + "/first", 4, 4, "第 4 层 · DSA + MoE"),
        { id: id + "/cycles", start: 5, end: 44, step: 4, title: "第 5–44 层 · 3×KDA + DSA，重复 10 组",
          parts: start => [part(id + "/cycles/kda", start, start + 2, `第 ${start}–${start + 2} 层 · KDA + MoE ×3`), part(id + "/cycles/dsa", start + 3, start + 3, `第 ${start + 3} 层 · DSA + MoE`)] },
        part(id + "/tail", 45, 45, "第 45 层 · KDA + MoE"),
      ],
    };
  return {
    id, start: 4, end: 78, title: "第 4–78 层 · 索引刷新与共享 + MoE",
    parts: () => [
      part(id + "/prefix", 4, 6, "第 4–6 层 · 共享第 3 层索引 + MoE ×3"),
      { id: id + "/cycles", start: 7, end: 78, step: 4, title: "第 7–78 层 · 索引刷新 + 3×共享，重复 18 组",
        parts: start => [part(id + "/cycles/full", start, start, `第 ${start} 层 · 重新计算索引 + MoE`), part(id + "/cycles/shared", start + 1, start + 3, `第 ${start + 1}–${start + 3} 层 · 共享索引 + MoE ×3`)] },
    ],
  };
}
function kimiCycles(id: string, start: number, end: number, attention: string, ffn: string): LayerPlan {
  return { id, start, end, step: 4, title: `第 ${start}–${end} 层 · 3×KDA + ${attention}`,
    parts: first => [part(id + "/kda", first, first + 2, `第 ${first}–${first + 2} 层 · KDA + ${ffn} ×3`), part(id + "/mla", first + 3, first + 3, `第 ${first + 3} 层 · ${attention} + ${ffn}`)] };
}
export function kimiLayerPlan(key: string, k3: boolean, sparse: boolean): LayerPlan {
  const id = `kimi/${key}`;
  const attention = k3 ? sparse ? "Gated MLA + DSA" : "Gated MLA" : "NoPE MLA";
  const ffn = k3 ? "LatentMoE" : "MoE";
  const blockParts = (blockId: string, first: number, last: number, initial: boolean): LayerPlan[] => [
    part(blockId + "/boundary", first, first, `第 ${first} 层 · ${initial ? "KDA + 稠密 SiTU" : "残差块边界 · KDA + LatentMoE"}`),
    part(blockId + "/firstKda", first + 1, first + 2, `第 ${first + 1}–${first + 2} 层 · KDA + ${ffn} ×2`),
    part(blockId + "/firstMla", first + 3, first + 3, `第 ${first + 3} 层 · ${attention} + ${ffn}`),
    kimiCycles(blockId + "/inner", first + 4, last, attention, ffn),
  ];
  if (key === "dense")
    return {
      id, start: 1, end: k3 ? 12 : 4, title: k3 ? "首个残差块 · 第 1–12 层" : "首组 · 第 1–4 层",
      note: k3 ? "第 1 层为稠密 SiTU，块首保存 embedding，块内包含三组 KDA / MLA。" : "仅第 1 层为稠密 SwiGLU，第 2 层起使用 MoE。",
      parts: () => k3 ? blockParts(id, 1, 12, true) : [
        part(id + "/first", 1, 1, "第 1 层 · KDA + 稠密 SwiGLU"),
        part(id + "/kda", 2, 3, "第 2–3 层 · KDA + MoE ×2"),
        part(id + "/mla", 4, 4, "第 4 层 · NoPE MLA + MoE"),
      ],
    };
  if (!k3)
    return {
      id, start: 5, end: 27, title: "第 5–27 层 · KDA / NoPE MLA 与尾组",
      parts: () => [kimiCycles(id + "/cycles", 5, 24, attention, ffn), part(id + "/tailKda", 25, 26, "第 25–26 层 · KDA + MoE ×2"), part(id + "/tailMla", 27, 27, "第 27 层 · NoPE MLA + MoE")],
    };
  return {
    id, start: 13, end: 93, title: "第 13–93 层 · 十二层残差块与末块",
    parts: () => [
      { id: id + "/blocks", start: 13, end: 84, step: 12, title: "第 13–84 层 · 十二层残差块 ×6", note: "每块开始保存前一块前缀，块内三组 3×KDA + MLA，AttnRes 读取已完成块库。", parts: first => blockParts(id + "/blocks", first, first + 11, false) },
      { id: id + "/tail", start: 85, end: 93, title: "末个残差块 · 第 85–93 层", parts: () => [
          ...blockParts(id + "/tail", 85, 92, false),
          part(id + "/tail/last", 93, 93, `第 93 层 · ${attention} + LatentMoE`),
        ] },
    ],
  };
}
