import { expect, it } from "vitest";
import { deepseekLayerPlan, glmLayerPlan, kimiLayerPlan } from "../src/architecture/models/layer-plans";
import type { LayerPlan } from "../src/architecture/mechanisms/layer-layout";
import { buildTensorModel, projectTensorModel } from "../src/architecture/explorer/model";
import { deepseekProfiles, deepseekDocument, deepseekDimensions } from "../src/architecture/models/deepseek-config";
import { glmProfiles, glmDocument, glmDimensions } from "../src/architecture/models/glm-config";
import { kimiProfiles, kimiDocument, kimiDimensions } from "../src/architecture/models/kimi-config";

function layers(plan: LayerPlan): number[] {
  if (!plan.parts) return Array.from({ length: plan.end - plan.start + 1 }, (_, offset) => plan.start + offset);
  const result: number[] = [];
  const step = plan.step ?? plan.end - plan.start + 1;
  expect((plan.end - plan.start + 1) % step, plan.title).toBe(0);
  for (let start = plan.start; start <= plan.end; start += step) {
    const children = plan.parts(start, start + step - 1);
    expect(children[0].start).toBe(start);
    expect(children.at(-1)!.end).toBe(start + step - 1);
    result.push(...children.flatMap(layers));
  }
  return result;
}

it("分组完整覆盖每一主干层，首尾特例与循环次数吻合", () => {
  const plans = [
    [43, [deepseekLayerPlan("hash", 3, false, "SWA"), deepseekLayerPlan("main", 43, false, "SWA")]],
    [61, [deepseekLayerPlan("hash", 3, false, "HCA"), deepseekLayerPlan("main", 61, false, "HCA")]],
    [40, [deepseekLayerPlan("encoder", 20, true, "SWA"), deepseekLayerPlan("decoder", 40, true, "SWA")]],
    [78, [glmLayerPlan("dense", false), glmLayerPlan("moe", false)]],
    [45, [glmLayerPlan("dense", true), glmLayerPlan("moe", true)]],
    [27, [kimiLayerPlan("dense", false, false), kimiLayerPlan("moe", false, false)]],
    [93, [kimiLayerPlan("dense", true, false), kimiLayerPlan("moe", true, false)]],
    [93, [kimiLayerPlan("dense", true, true), kimiLayerPlan("moe", true, true)]],
  ] as const;
  for (const [count, groups] of plans)
    expect(groups.flatMap(layers)).toEqual(Array.from({ length: count }, (_, offset) => offset + 1));
});

it("所有分组可在末组沿左侧回接与退出，主链中心对齐", () => {
  const entries = [
    ...deepseekProfiles.filter(c => c.family === "v4" || c.family === "v41").map(c => ({ doc: deepseekDocument(c), dims: deepseekDimensions(c), selected: { main: c.layers, encoder: 20, decoder: 40 } })),
    ...glmProfiles.filter(c => c.id === "glm-5.2" || c.style === "hybrid").map(c => ({ doc: glmDocument(c), dims: glmDimensions(c), selected: { moe: c.layers } })),
    ...kimiProfiles.filter(c => c.kind !== "classic").map(c => ({ doc: kimiDocument(c), dims: kimiDimensions(c), selected: { moe: c.layers } })),
  ];
  for (const entry of entries) {
    const requested = new Set<string>();
    let model = buildTensorModel(entry.doc, entry.dims, { layers: entry.selected, requested });
    for (let depth = 0; depth < 7; depth++) {
      for (const item of model.items.values()) if (item.layerView) requested.add(item.id);
      model = buildTensorModel(entry.doc, entry.dims, { layers: entry.selected, requested });
    }
    const view = projectTensorModel(model, requested, null);
    const nodes = new Map(view.nodes.map(node => [node.id, node]));
    for (const node of view.nodes.filter(node => node.data.item.repeat && node.data.item.layerView)) {
      const repeat = node.data.item.repeat!;
      const chain = [node.id + "/x", ...repeat.bodyIds!, node.id + "/out"].map(id => nodes.get(id)!);
      expect(chain.every(Boolean), node.id).toBe(true);
      const centers = chain.map(child => child.position.x + child.data.width / 2);
      expect(Math.max(...centers) - Math.min(...centers), node.id).toBeLessThan(0.01);
      expect(!!node.data.loopPath, node.id).toBe(repeat.iteration + (repeat.step ?? 1) <= repeat.end);
    }
  }
});

it("GLM 共享索引接到真实来源层，保留旧计算页路径", () => {
  const c = glmProfiles.find(c => c.id === "glm-5.2")!;
  const target = "glm/moe/layer8/attention/indexShareInput";
  const model = buildTensorModel(glmDocument(c), glmDimensions(c), { layers: { moe: 8 }, requested: new Set([target]) });
  expect(model.items.has(target)).toBe(true);
  expect(model.links.some(edge => edge.source === "glm/states/topk7" && edge.target === target)).toBe(true);
  expect(model.items.get("glm/states/topk7")!.parent).toBe("glm/moe/layer7");
  const direct = buildTensorModel(glmDocument(c), glmDimensions(c), { requested: new Set(["glm/states/topk75"]) });
  expect(direct.items.get("glm/states/topk75")!.name).toBe("TopK_L75");
});

it("DeepSeek 的 KV、Top-K 与候选池分别追溯到正确所有者", () => {
  const c = deepseekProfiles.find(c => c.family === "v41")!;
  for (const layer of [26, 30, 38]) {
    const core = `ds/decoder/layer${layer}/attention/core`;
    const model = buildTensorModel(deepseekDocument(c), deepseekDimensions(c), { layers: { decoder: layer }, requested: new Set([core]) });
    expect(model.links.some(edge => edge.source === "ds/states/kv21" && edge.target === core + "/sharedKV")).toBe(true);
    expect(model.links.some(edge => edge.source === `ds/states/topk${layer - 1}` && edge.target === core + "/reuseIndices")).toBe(true);
    expect(model.items.get("ds/states/pool21")!.parent).toBe("ds/decoder/layer21");
  }
});

it("Kimi 第 13 层先读取旧块库，再生成新块库，最终读取第 85 层交接状态", () => {
  const c = kimiProfiles.find(c => c.kind === "k3")!;
  const model = buildTensorModel(kimiDocument(c), kimiDimensions(c), { layers: { moe: 13 }, requested: new Set(["kimi/moe/layer13"]) });
  expect(model.links.some(edge => edge.source === "kimi/states/bank1" && edge.target === "kimi/moe/layer13/bankInput")).toBe(true);
  expect(model.links.some(edge => edge.source === "kimi/moe/layer13/bankAppend" && edge.target === "kimi/states/bank13")).toBe(true);
  expect(model.links.filter(edge => edge.target === "kimi/finalBank").map(edge => edge.source)).toEqual(["kimi/states/bank85"]);
});
