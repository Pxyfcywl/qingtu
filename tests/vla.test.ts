import { expect, it } from "vitest";
import katex from "katex";
import { vlaProfiles, vlaDocument, vlaDimensions } from "../src/architecture/models/vla-config";
import { builtinModels, builtinModel, builtinDocument, modelFamilies } from "../src/architecture/models/catalog";
import { buildTensorModel, projectTensorModel, traceTensor } from "../src/architecture/explorer/model";
import { shapeLatex } from "../src/architecture/explorer/math-rules";

function expandedModel(id: string, layers: Record<string, number> = {}) {
  const c = vlaProfiles.find(c => c.id === id)!;
  const requested = new Set<string>();
  let model = buildTensorModel(vlaDocument(c), vlaDimensions(c), { requested, layers });
  for (let depth = 0; depth < 15; depth++) {
    const closed = [...model.items.values()].filter(item => item.children && !requested.has(item.id));
    if (!closed.length) break;
    closed.forEach(item => requested.add(item.id));
    model = buildTensorModel(vlaDocument(c), vlaDimensions(c), { requested, layers });
  }
  return { c, model, requested };
}

it("六个 π 与四个 OpenVLA 均从正常目录载入，总数为 44", () => {
  expect(vlaProfiles.filter(c => c.family === "pi")).toHaveLength(6);
  expect(vlaProfiles.filter(c => c.family === "openvla")).toHaveLength(4);
  expect(builtinModels).toHaveLength(44);
  expect(builtinModels[0].id).toBe("minimind-v1");
  expect(modelFamilies.map(c => c.id)).toContain("pi");
  for (const c of vlaProfiles) {
    const doc = builtinDocument(c.id)!;
    expect(builtinModel(doc)?.id).toBe(c.id);
    expect(c.sources.length).toBeGreaterThan(0);
    expect(buildTensorModel(doc, vlaDimensions(c)).items.get("vla/actions")!.axes.at(-1)!.size).toBe(c.actionDim);
  }
});

it("十型号可全部展开，公式与形状渲染有效，动作均交接下一轮观察", () => {
  for (const c of vlaProfiles) for (const tail of [false, true]) {
    const { model, requested } = expandedModel(c.id, tail ? {
      flow: c.steps, decode: c.steps, layers: c.layers, decodeLayers: c.layers, expertLayers: 18, dino: 23, siglip: c.family === "pi" ? 27 : 26,
    } : {});
    const view = projectTensorModel(model, requested, null);
    expect(view.edges.every(edge => view.nodes.some(n => n.id === edge.source) && view.nodes.some(n => n.id === edge.target))).toBe(true);
    for (const item of model.items.values()) {
      for (const latex of [...item.math ?? [], shapeLatex(item)])
        expect(() => katex.renderToString(latex, { throwOnError: true }), `${c.id} ${item.id} ${latex}`).not.toThrow();
    }
    expect(model.links.some(edge => edge.source === "vla/actions" && edge.target === "vla/execute")).toBe(true);
    expect(model.items.get("vla/execute")!.continuation).toBe("下一轮观察");
    expect(model.items.get("vla/actions")!.endpoint).toBe("actions");
    const trace = traceTensor(model, "vla/actions");
    for (const input of ["vla/cameras", "vla/task", "vla/actionStats"])
      expect(trace.upstream.has(input), `${c.id} ${input}`).toBe(true);
  }
}, 120000);

it("π₀ 连续状态接后缀，π₀.₅ 离散状态与时间 adaRMSNorm 分别接入", () => {
  const pi0 = expandedModel("pi0").model;
  expect(pi0.items.has("vla/stateEmbedding")).toBe(false);
  expect(pi0.links.some(edge => edge.source === "vla/state" && edge.target.endsWith("/stateToken"))).toBe(true);
  const pi05 = expandedModel("pi05").model;
  expect(pi05.items.get("vla/stateEmbedding")!.math!.join("")).toContain("Bin");
  expect(pi05.links.some(edge => edge.source.endsWith("/timeEmbedding") && edge.target.endsWith("/norm1Modulation"))).toBe(true);
  expect(pi05.items.has("vla/flow/layer1/stateToken")).toBe(false);
});

it("FAST 首个 token 与后续循环分开，动作经 BPE 解压和逆 DCT", () => {
  const { model } = expandedModel("pi0-fast");
  expect(model.items.has("vla/noise")).toBe(false);
  expect(model.items.has("vla/firstToken/logits")).toBe(true);
  expect(model.items.get("vla/decode")!.repeat).toMatchObject({ start: 2, end: 256, bounded: true, unit: "token" });
  expect(traceTensor(model, "vla/actions").upstream.has("vla/actionDecoder/idct")).toBe(true);
});

it("OpenVLA 初版与正式版的视觉编码及 OFT+ FiLM 路径按源码区分", () => {
  const original = expandedModel("openvla-7b").model;
  expect(original.items.get("vla/vision/siglip")!.repeat!.end).toBe(26);
  expect(original.items.get("vla/vision/dino")!.repeat!.end).toBe(23);
  expect(expandedModel("openvla-v01-7b").model.items.has("vla/vision/dino")).toBe(false);
  const oft = expandedModel("openvla-oft").model;
  expect(oft.items.has("vla/decode")).toBe(false);
  expect(oft.items.get("vla/actionQueries")!.math!.join("")).toContain("E_a=0");
  expect(oft.items.get("vla/actions")!.axes.map(a => a.size)).toEqual([1, 8, 7]);
  const plus = expandedModel("openvla-oft-plus").model;
  expect(plus.items.has("vla/vision/dino/layer1/film")).toBe(true);
  expect(plus.links.some(edge => edge.source === "vla/text/out" && edge.target.endsWith("/film"))).toBe(true);
  expect(plus.items.get("vla/actions")!.axes.map(a => a.size)).toEqual([1, 25, 14]);
});

it("π₀.₆ 系列采用公开粒度，π₀.₇ 的记忆、目标图像和 RTC 都有消费者", () => {
  for (const id of ["pi06", "pi06-star", "pi07"]) {
    const { model } = expandedModel(id);
    expect(model.items.has("vla/backbone/publicArchitecture")).toBe(true);
    expect(model.items.get("vla/flow")!.repeat!.end).toBe(5);
    expect(model.items.has("vla/flow/layer1/expert/publicArchitecture")).toBe(true);
  }
  const star = expandedModel("pi06-star").model;
  expect(traceTensor(star, "vla/actions").upstream.has("vla/advantage")).toBe(true);
  const memory = expandedModel("pi07").model;
  const inputs = traceTensor(memory, "vla/actions").upstream;
  for (const id of ["vla/state", "vla/subgoalImages", "vla/metadata", "vla/pendingActions"])
    expect(inputs.has(id), id).toBe(true);
});
