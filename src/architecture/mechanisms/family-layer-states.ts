import type { DeepSeekProfile } from "../models/deepseek-config";
import type { GlmProfile } from "../models/glm-config";
import { attentionMode } from "./compressed-attention";
import { LayerStates, type LayerState } from "./layer-states";
import { Recipe, axis, hiddenAxes } from "./recipe";
function closedRanges(r: Recipe) {
  return [...r.model.items.values()].filter(item => item.layerView && !r.wants(item.id));
}
export function glmLayerStates(r: Recipe, c: GlmProfile) {
  const states = new LayerStates(r, "glm");
  const topk = (owner: number): LayerState => ({
    kind: "topk", owner, name: `TopK_L${owner}`, title: `第 ${owner} 层 Top-K 位置编号`,
    axes: [...hiddenAxes(r.dims).slice(0, 2), axis("k", Math.min(2048, r.dims.P + r.dims.T), "选中原词位置")],
    math: [`\\mathcal I^{(${owner})}=\\operatorname{Indexer}^{(${owner})}(H_{${owner - 1}})`],
  });
  const ownerOf = (index: number) => c.indexerTypes.slice(0, index + 1).lastIndexOf("full") + 1;
  return {
    layer(id: string, index: number) {
      if (c.indexerTypes[index] !== "shared") {
        states.provide("topk", index + 1, id, id + "/attention/indexer/out");
      }
      else {
        states.consume(topk(ownerOf(index)), [id + "/attention/indexShareInput", id + "/attention/out", id + "/out"]);
      }
    },
    finish() {
      for (const path of r.requested) {
        const match = path.match(/^glm\/states\/topk(\d+)(?:\/|$)/);
        const owner = match ? Number(match[1]) : 0;
        if (owner >= 1 && owner <= c.layers && c.indexerTypes[owner - 1] === "full")
          states.need(topk(owner));
      }
      for (const item of closedRanges(r)) {
        const { start, end } = item.layerSpan!;
        for (let layer = start; layer <= end; layer++) {
          const owner = ownerOf(layer - 1);
          if (c.indexerTypes[layer - 1] === "shared" && owner < start)
            states.consume(topk(owner), [item.id + "/out"]);
        }
      }
      states.finish();
    },
  };
}
export function deepseekLayerStates(r: Recipe, c: DeepSeekProfile) {
  const states = new LayerStates(r, "ds");
  const d = r.dims, bt = hiddenAxes(d).slice(0, 2), total = d.P + d.T;
  const kvOwner = (index: number) => ([2, 8, 14, 20].filter(layer => layer <= index).at(-1) ?? index) + 1;
  const indexOwner = (index: number) => ([2, 8, 14, 20, 24, 28, 32, 36].filter(layer => layer <= index).at(-1) ?? index) + 1;
  const kv = (owner: number): LayerState => ({
    kind: "kv", owner, name: `KV_L${owner}`, title: `第 ${owner} 层共享主 KV`,
    axes: [axis("b", d.B, "批次"), axis("s", owner >= 21 ? total : Math.floor(total / 2), "共享 KV 位置"), axis("i", 512, "主 KV 通道")],
    math: [owner === 21 ? "C^{(21)}=\\operatorname{Project}^{(21)}(H_{20}^{enc})" : `C^{(${owner})}=\\operatorname{KV}^{(${owner})}(H_{${owner - 1}})`],
  });
  const indexKey = (owner: number): LayerState => ({
    kind: "indexKey", owner, name: `KI_L${owner}`, title: `第 ${owner} 层共享索引 Key`,
    axes: [axis("b", d.B, "批次"), axis("s", owner >= 21 ? total : Math.floor(total / 2), "共享索引位置"), axis("i", 128, "索引通道")],
    math: [owner === 21 ? "K^{I,(21)}=\\operatorname{IndexerKey}^{(21)}(H_{20}^{enc})" : `K^{I,(${owner})}=\\operatorname{IndexerKey}^{(${owner})}(H_{${owner - 1}})`],
  });
  const pool: LayerState = {
    kind: "pool", owner: 21, name: "Pool_L21", title: "第 21 层分层候选池",
    axes: [...bt, axis("k", Math.min(16384, total), "候选原词位置")], math: ["\\mathcal C_t=\\mathcal C_t^{(21)}"],
  };
  const topk = (owner: number): LayerState => ({
    kind: "topk", owner, name: `TopK_L${owner}`, title: `第 ${owner} 层 Top-K 位置编号`,
    axes: [...bt, axis("k", Math.min(c.indexTopK, owner >= 21 ? total : Math.floor(total / 2)), "选中位置")],
    math: [`\\mathcal I_t^{(${owner})}=\\operatorname{TopK}(I_t^{(${owner})})`],
    inputs: owner >= 21 ? [indexKey(21), ...(owner > 21 ? [pool] : [])] : [indexKey(owner)],
  });
  const mix = (owner: number): LayerState => ({
    kind: "mix", owner, name: `A_FFN_L${owner}`, title: `第 ${owner} 层 FFN 混合系数`,
    axes: [...bt, axis("r", 4, "残差流")], math: [`A^{prev}_{${owner + 1}}=A^{FFN}_{${owner}}`],
  });
  function consume(id: string, layer: number, externalStart = layer) {
    const index = layer - 1, mode = attentionMode(c, index), core = id + "/attention/core";
    const fallback = [core + "/out", id + "/attention/out", id + "/out"];
    if (layer > 1 && layer - 1 < externalStart)
      states.consume(mix(layer - 1), [id + "/preIn", ...fallback]);
    if (!c.ratios[index])
      return;
    const owner = kvOwner(index);
    if ((mode === "Reuse" || mode === "Reindex" || layer >= 21) && (owner < externalStart || layer >= 21))
      states.consume(kv(owner), [core + "/sharedKV", ...fallback]);
    if ((mode === "Reindex" || mode === "Full" && layer >= 21) && (owner < externalStart || layer >= 21))
      states.consume(indexKey(owner), [core + "/indexK", ...fallback]);
    if (mode === "Reuse" && indexOwner(index) < externalStart)
      states.consume(topk(indexOwner(index)), [core + "/reuseIndices", ...fallback]);
    if (mode === "Reindex" && layer >= 21 && 21 < externalStart)
      states.consume(pool, [core + "/candidates", ...fallback]);
  }
  return {
    layer(id: string, index: number) {
      const layer = index + 1, mode = attentionMode(c, index), core = id + "/attention/core";
      states.provide("mix", layer, id, id + "/preOut");
      if (mode === "Full" && layer < 21) {
        states.provide("kv", layer, id, core + "/compressCache");
        states.provide("indexKey", layer, id, core + "/indexK");
      }
      if (mode === "Full" || mode === "Reindex")
        states.provide("topk", layer, id, core + "/topk");
      if (layer === 21)
        states.provide("pool", 21, id, core + "/candidates");
      consume(id, layer);
    },
    finish() {
      states.provide("kv", 21, "ds/bridge", "ds/bridge/out");
      states.provide("indexKey", 21, "ds/bridge", "ds/bridge/indexKOut");
      for (const path of r.requested) {
        const match = path.match(/^ds\/states\/(kv|indexKey|topk|pool|mix)(\d+)(?:\/|$)/);
        if (!match)
          continue;
        const owner = Number(match[2]);
        if (owner < 1 || owner > c.layers)
          continue;
        const definitions = { kv, indexKey, topk, mix, pool: () => pool };
        states.need(definitions[match[1] as keyof typeof definitions](owner));
      }
      for (const item of closedRanges(r)) {
        for (let layer = item.layerSpan!.start; layer <= item.layerSpan!.end; layer++)
          consume(item.id, layer, item.layerSpan!.start);
      }
      for (const edge of r.model.links.filter(edge => edge.source.endsWith("/sharedKV") && edge.target.endsWith("/reuseIndices")))
        r.model.links.splice(r.model.links.indexOf(edge), 1);
      states.consume(mix(20), ["ds/bridge/collapse", "ds/bridge/out"]);
      states.consume(mix(c.layers), ["ds/collapse"]);
      states.finish();
    },
  };
}
export function kimiLayerStates(r: Recipe) {
  const states = new LayerStates(r, "kimi");
  const bt = hiddenAxes(r.dims).slice(0, 2);
  const bank = (owner: number): LayerState => ({
    kind: "bank", owner, name: `Bank_L${owner}`, title: `第 ${owner} 层块边界后的残差块库`,
    axes: [...bt, axis("k", (owner - 1) / 12 + 1, "已保存残差块"), axis("i", r.dims.D, "隐藏通道")],
    math: [owner === 1 ? "B^{(1)}=[E]" : `B^{(${owner})}=[B^{(${owner - 12})};P_{${owner - 1}}]`],
    inputs: owner > 1 ? [bank(owner - 12)] : [],
  });
  const previousBoundary = (layer: number) => Math.floor((layer - 2) / 12) * 12 + 1;
  return {
    layer(id: string, index: number) {
      const layer = index + 1;
      if (index % 12 === 0)
        states.provide("bank", layer, id, id + "/bankAppend");
      if (layer > 1)
        states.consume(bank(previousBoundary(layer)), [id + "/bankInput", id + "/out"]);
    },
    finish() {
      for (const item of closedRanges(r)) {
        const first = item.layerSpan!.start;
        if (first > 1)
          states.consume(bank(previousBoundary(first)), [item.id + "/out"]);
      }
      r.model.links = r.model.links.filter(edge => edge.target !== "kimi/finalBank");
      states.consume(bank(85), ["kimi/finalBank"]);
      states.finish();
    },
  };
}
