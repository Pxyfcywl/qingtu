import { describe, expect, it } from "vitest";
import katex from "katex";
import { qwenProfiles, qwenDimensions, qwenDocument } from "../src/architecture/models/qwen-config";
import { builtinDocument, builtinModel } from "../src/architecture/models/catalog";
import { buildTensorModel, projectTensorModel, traceTensor } from "../src/architecture/explorer/model";
import { parseArchitecture } from "../src/architecture/persistence";
import { itemLatex, shapeLatex, elementLatex } from "../src/architecture/explorer/math-rules";
import { qwenMediaPlan } from "../src/architecture/mechanisms/qwen-vision";
import type { ModelBuildOptions } from "../src/architecture/models/glm";
import type { QwenProfile } from "../src/architecture/models/qwen-config";
import { nextForwardStep } from "../src/architecture/explorer/forward-step";

function expanded(c: QwenProfile, options: ModelBuildOptions = {}, P = 0, T = 3) {
  const doc = qwenDocument(c), dims = { ...qwenDimensions(c), B: 1, T, P };
  options.requested = new Set(options.requested);
  let model = buildTensorModel(doc, dims, options);
  for (let i = 0; i < 16; i++) {
    const groups = [...model.items.values()].filter((n) => n.children).map((n) => n.id);
    if (groups.every((id) => options.requested!.has(id))) break;
    groups.forEach((id) => options.requested!.add(id));
    model = buildTensorModel(doc, dims, options);
  }
  return { model, dims, options };
}

describe("Qwen 系列配置与机制前向", () => {
  it("归档的十三个型号均进入正式模型家族", () => expect(qwenProfiles).toHaveLength(13));
  for (const c of qwenProfiles) {
    it(`${c.name} 正常入口、紧凑保存与输入输出依赖`, () => {
      const doc = builtinDocument(c.id)!, before = JSON.stringify(doc), dims = qwenDimensions(c);
      const model = buildTensorModel(parseArchitecture(JSON.parse(before)), dims);
      expect(builtinModel(doc)?.family).toBe("qwen");
      expect(model.items.get("qwen/head/out")!.axes.map((a) => a.size)).toEqual([dims.B, dims.T, c.vocabulary]);
      expect(traceTensor(model, "qwen/tokens").downstream.has("qwen/head/out")).toBe(true);
      expect(model.items.size).toBeLessThan(50);
      expect(before.length).toBeLessThan(2500);
      expect(JSON.stringify(doc)).toBe(before);
    });
    it(`${c.name} 机制展开、数学渲染与无环数据流`, () => {
      for (const layer of c.hybrid ? [1, 4] : [1]) {
        const { model, options } = expanded(c, { layers: { main: layer } }, 7, 2);
        for (const item of model.items.values()) {
          if (item.parent) expect(model.items.get(item.parent)!.children).toContain(item.id);
          expect(item.axes.every((a) => Number.isInteger(a.size) && a.size >= 0), item.id).toBe(true);
          if (["输入引用", "输出"].includes(item.role ?? "") && item.inputs?.length === 1)
            expect(item.shape, item.id).toBe(model.items.get(item.inputs[0].id)!.shape);
          for (const formula of [...(itemLatex(item) ?? []), shapeLatex(item), elementLatex(model, item, item.axes.map(() => 0))]) {
            expect(formula, item.id).not.toMatch(/NaN|undefined/);
            expect(() => katex.renderToString(formula, { throwOnError: true, strict: "ignore" }), item.id + " " + formula).not.toThrow();
          }
        }
        const degrees = new Map([...model.items.keys()].map((id) => [id, 0])), outputs = new Map<string, string[]>();
        for (const edge of model.links) {
          expect(model.items.has(edge.source), edge.source).toBe(true);
          expect(model.items.has(edge.target), edge.target).toBe(true);
          degrees.set(edge.target, degrees.get(edge.target)! + 1);
          outputs.set(edge.source, [...(outputs.get(edge.source) ?? []), edge.target]);
        }
        const queue = [...degrees].filter(([, n]) => n === 0).map(([id]) => id);
        for (let i = 0; i < queue.length; i++) for (const out of outputs.get(queue[i]) ?? []) {
          degrees.set(out, degrees.get(out)! - 1); if (degrees.get(out) === 0) queue.push(out);
        }
        expect(queue.length).toBe(model.items.size);
        const projected = projectTensorModel(model, options.requested!, null), nodes = new Map(projected.nodes.map((n) => [n.id, n]));
        for (const edge of projected.edges) {
          expect(nodes.get(edge.source)!.data.outputs.some((p) => p.id === edge.sourceHandle)).toBe(true);
          expect(nodes.get(edge.target)!.data.inputs.some((p) => p.id === edge.targetHandle)).toBe(true);
        }
      }
    });
  }
  it("Qwen3-4B 的投影宽度独立于隐藏宽度，且头与嵌入共享权重", () => {
    const c = qwenProfiles.find((c) => c.id === "qwen3-4b")!, { model } = expanded(c);
    expect(model.items.get("qwen/main/layer1/attention/q")!.axes.map((a) => a.size)).toEqual([1, 3, 32, 128]);
    expect(model.items.get("qwen/main/layer1/attention/q/weight")!.axes.map((a) => a.size)).toEqual([2560, 4096]);
    expect(model.items.get("qwen/head/logits")!.inputs!.map((x) => x.id)).toContain("qwen/embeddingWeight");
    expect(model.items.has("qwen/head/weight")).toBe(false);
  });
  it("混合层逐组显示三层递归与一层注意力，入口出口在框外且主链中心对齐", () => {
    for (const c of qwenProfiles.filter(c => c.hybrid)) {
      expect(c.layers % 4).toBe(0);
      for (let start = 1; start <= c.layers; start += 4) {
        expect(c.layerTypes.slice(start - 1, start + 3)).toEqual(["linear_attention", "linear_attention", "linear_attention", "full_attention"]);
        const requested = new Set(["qwen/main"]);
        const model = buildTensorModel(qwenDocument(c), qwenDimensions(c), { requested, layers: { main: start } });
        const repeat = model.items.get("qwen/main")!.repeat!;
        expect(repeat.step).toBe(4);
        expect(model.items.get("qwen/main/delta")!.repeat).toMatchObject({ start, end: start + 2 });
        const view = projectTensorModel(model, requested, null), nodes = new Map(view.nodes.map(n => [n.id, n]));
        const chain = ["qwen/main/x", "qwen/main/delta", `qwen/main/layer${start + 3}`, "qwen/main/out"].map(id => nodes.get(id)!);
        expect(new Set(chain.map(n => n.position.x + n.data.width / 2)).size).toBe(1);
        for (let i = 1; i < chain.length; i++) expect(chain[i].position.y).toBeGreaterThan(chain[i-1].position.y + chain[i-1].data.height);
        const main = nodes.get("qwen/main")!;
        expect(chain[0].position.y + chain[0].data.height).toBeLessThan(main.data.loopFrame!.y);
        expect(chain.at(-1)!.position.y).toBeGreaterThan(main.data.loopFrame!.y + main.data.loopFrame!.height);
        expect(!!main.data.loopPath).toBe(start + 3 < c.layers);
        if (main.data.loopPath) expect(main.data.loopPath).toContain("H 36 V");
      }
    }
  });
  it("收起、分组展开、注意力展开与 RoPE 展开时位置来源均有真实消费者", () => {
    for (const c of qwenProfiles) {
      const layer = c.hybrid ? 4 : 1, root = `qwen/main/layer${layer}`, requested = new Set<string>();
      for (const open of [undefined, "qwen/main", root, root + "/attention", root + "/attention/qRope"]) {
        if (open) requested.add(open);
        const model = buildTensorModel(qwenDocument(c), qwenDimensions(c), { requested, layers: { main: layer } });
        const view = projectTensorModel(model, requested, null);
        expect(view.edges.some(e => e.source === "qwen/positions"), c.id).toBe(true);
        expect(view.edges.some(e => e.source === "qwen/embeddingWeight"), c.id).toBe(true);
        expect(model.links.filter(e => e.source === "qwen/positions").every(e => !e.target.includes("delta") && !e.target.endsWith("/x"))).toBe(true);
        if (open?.endsWith("qRope")) expect(model.links.some(e => e.source === "qwen/positions" && e.target === root + "/attention/qRope/cos")).toBe(true);
      }
    }
  });
  it("N-gram 只属于第 2 层，不出现在后续四层组", () => {
    const c = qwenProfiles.find(c => c.qsa)!;
    for (const layer of [1, 2, 3, 4, 5, 6, 46, 48]) {
      const { model } = expanded(c, { layers: { main: layer } });
      const memories = [...model.items.keys()].filter(id => id.endsWith("/ngram"));
      expect(memories).toEqual(layer === 2 ? ["qwen/main/layer2/ngram"] : []);
      expect(model.items.get("qwen/main")!.repeat!.note).toContain("仅第 2 层");
    }
  });
  it("MoE 使用 Softmax 选中概率归一化，Qwen3 无共享专家，Next 有共享门", () => {
    for (const c of qwenProfiles.filter((c) => c.experts)) {
      const { model } = expanded(c), root = "qwen/main/layer1/moe";
      expect(model.items.get(root + "/probabilities")!.math!.join()).toContain("e^{z");
      expect(model.items.has(root + "/sharedGate")).toBe(!!c.sharedWidth);
      expect(model.items.has(root + "/experts/Wg")).toBe(true);
      expect(model.items.has(root + "/bias")).toBe(false);
    }
  });
  it("混合层的递归状态与短卷积尺寸按型号独立配置", () => {
    for (const c of qwenProfiles.filter((c) => c.hybrid)) {
      const { model } = expanded(c), root = "qwen/main/layer1/attention";
      expect(model.items.get(root + "/stateNext")!.axes.map((a) => a.size)).toEqual([1, c.linearValueHeads, 128, 128]);
      expect(model.items.get(root + "/convPast")!.axes.map((a) => a.size)).toEqual([1, 2 * c.linearKeyHeads * 128 + c.linearValueHeads * 128, 4]);
      expect(model.items.get(root + "/outputNorm/result")!.math![0]).toContain(c.qsa ? "1+" : "gamma_i");
      expect(model.items.get(root + "/gated")!.math![0]).toContain(c.linearGate === "sigmoid" ? "sigma" : "SiLU");
    }
  });
  it("QSA 为完整块索引，非整块尾部单独保留，RoPE 首 64 通道", () => {
    const c = qwenProfiles.find((c) => c.qsa)!, { model } = expanded(c, { layers: { main: 4 } }, 8, 3), root = "qwen/main/layer4/attention";
    expect(model.items.get(root + "/indexer/pool")!.axes[1].size).toBe(2);
    expect(model.items.get(root + "/indexer/selected")!.math!.join()).toContain("4b+3");
    expect(model.items.get(root + "/qRope/rotate")!.element!([0, 0, 0, 64])).toBe("X[0,0,0,64]");
    expect(model.items.get(root + "/indexer/kRope/cos")!.valueAt!([1, 0])).toBeCloseTo(Math.cos(4), 12);
  });
  it("Flash-Next 四分支归一化使用独立增益，第 2 层查表并交接状态，最终门控读取", () => {
    const c = qwenProfiles.find((c) => c.qsa)!, { model } = expanded(c, { layers: { main: 2 } }), root = "qwen/main/layer2";
    expect(model.items.get(root + "/attnRead/norm/weight")!.axes.map((a) => a.size)).toEqual([4, 2560]);
    expect(model.items.get(root + "/ngram/convPast")!.axes.map((a) => a.size)).toEqual([1, 10240, 9]);
    expect(model.items.get(root + "/ngram/tokenNext")!.axes.map((a) => a.size)).toEqual([1, 2]);
    expect(traceTensor(model, "qwen/tokens").downstream.has(root + "/ngram/hash")).toBe(true);
    expect(model.items.has("qwen/finalRead/read")).toBe(true);
    expect(model.items.has("qwen/finalNorm")).toBe(false);
  });
  it("图像 / 视频槽位、完整缓存长度与 M-RoPE 跨步坐标一致", () => {
    for (const media of ["image", "video"] as const) {
      const c = qwenProfiles.find((c) => c.id === "qwen3.6-27b")!, plan = qwenMediaPlan(media, 3);
      const { model, dims } = expanded(c, { layers: { main: 4 }, qwenMedia: media, qwenTextTokens: 3 }, 0, 3 + plan.spanTokens);
      expect(plan.spanTokens).toBe(media === "image" ? 66 : 144);
      expect(plan.visualSlots).toHaveLength(plan.visualTokens);
      expect(model.items.get("qwen/vision/out")!.axes.map((a) => a.size)).toEqual([1, plan.visualTokens, c.hidden]);
      expect(traceTensor(model, "qwen/vision/normalize").downstream.has("qwen/head/out")).toBe(true);
      for (const item of model.items.values()) for (const formula of item.math ?? [])
        expect(() => katex.renderToString(formula, { throwOnError: true, strict: "ignore" }), item.id).not.toThrow();
      const step = nextForwardStep(dims), next = buildTensorModel(qwenDocument(c), { ...dims, ...step }, { qwenMedia: media, qwenTextTokens: 3 });
      expect(next.items.has("qwen/vision")).toBe(false);
      expect(next.items.get("qwen/positions")!.valueAt!([0, 0, 0])).toBe(3 + plan.spanTokens + plan.delta);
      expect(step.P).toBe(3 + plan.spanTokens);
    }
  });
});
