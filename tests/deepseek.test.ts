import { describe, expect, it } from "vitest";
import katex from "katex";
import {
  deepseekProfiles,
  deepseekDocument,
  deepseekDimensions,
} from "../src/architecture/models/deepseek-config";
import {
  buildTensorModel,
  projectTensorModel,
  traceTensor,
} from "../src/architecture/explorer/model";
import {
  itemLatex,
  elementLatex,
  shapeLatex,
} from "../src/architecture/explorer/math-rules";
import { parseArchitecture } from "../src/architecture/persistence";
import { imagePlan } from "../src/architecture/mechanisms/deepseek-vision";
import { attentionMode } from "../src/architecture/mechanisms/compressed-attention";
import type { DeepSeekBuildOptions } from "../src/architecture/models/deepseek";
import { partialFrequency } from "../src/architecture/mechanisms/partial-rope";

describe("DeepSeek 家族接入", () => {
  it("V4 位置频率沿用各注意力分支的上下文与相邻通道映射", () => {
    expect(partialFrequency(10000, 5, 1, 65536)).toBeCloseTo(
      1 / Math.pow(10000, 10 / 64),
      12,
    );
    expect(partialFrequency(160000, 31, 16, 65536)).toBeCloseTo(
      1 / (16 * Math.pow(160000, 62 / 64)),
      12,
    );
    const c = deepseekProfiles.find((c) => c.id === "deepseek-v4-flash")!;
    const root = "ds/main/layer5/attention/core/qRope";
    const model = buildTensorModel(
      deepseekDocument(c),
      { ...deepseekDimensions(c), P: 128, T: 1 },
      { layers: { main: 5 }, requested: new Set([root]) },
    );
    const frequency = partialFrequency(160000, 0, 16, 65536);
    expect(model.items.get(root + "/cos")!.valueAt!([0, 0])).toBeCloseTo(
      Math.cos(128 * frequency),
      12,
    );
    expect(
      model.items.get(root + "/rotate")!.element!([0, 0, 0, 448]),
    ).toContain("448");
    expect(
      model.items.get(root + "/rotate")!.element!([0, 0, 0, 448]),
    ).toContain("449");
    expect(model.items.get(root + "/rotate")!.element!([0, 0, 0, 1])).toBe(
      "Z[0,0,0,1]",
    );
    const core = root.slice(0, -"/qRope".length);
    const indexModel = buildTensorModel(
      deepseekDocument(c),
      { ...deepseekDimensions(c), P: 128, T: 1 },
      {
        layers: { main: 5 },
        requested: new Set([core + "/indexCompressor", core + "/compressor"]),
      },
    );
    expect(
      indexModel.items
        .get(core + "/indexCompressor/out")!
        .axes.map((a) => a.size),
    ).toEqual([2, 32, 128]);
    expect(
      indexModel.items.get(core + "/compressor/out")!.axes.map((a) => a.size),
    ).toEqual([2, 32, 512]);
    const source = traceTensor(indexModel, core + "/indexK").upstream;
    expect(source.has(core + "/indexCompressor/weight")).toBe(true);
    expect(source.has(core + "/compressor/weight")).toBe(false);
  });
  for (const c of deepseekProfiles) {
    it(`${c.name} 紧凑保存、按需构图与端到端来源`, () => {
      const doc = parseArchitecture(deepseekDocument(c)),
        dims = deepseekDimensions(c);
      const model = buildTensorModel(doc, dims);
      expect(doc.nodes[0].data.kind).toBe(c.id);
      expect(model.items.size).toBeLessThan(60);
      const prefix = c.family === "v3" || c.family === "v32" ? "r1" : "ds";
      expect(
        model.items.get(`${prefix}/head/out`)!.axes.map((a) => a.size),
      ).toEqual([dims.B, dims.T, 129280]);
      expect(
        traceTensor(model, `${prefix}/tokens`).downstream.has(
          `${prefix}/head/out`,
        ),
      ).toBe(true);
      expect(JSON.stringify(doc).length).toBeLessThan(2500);
    });
    it(`${c.name} 完整展开的公式、端口、形状与依赖无环`, () => {
      const doc = deepseekDocument(c),
        dims = { ...deepseekDimensions(c), P: 0, T: 7 };
      const options: DeepSeekBuildOptions = {
        includeImage: c.family === "v41",
        requested: new Set(),
      };
      if (options.includeImage) dims.T += imagePlan(560, 560).spanTokens;
      let model = buildTensorModel(doc, dims, options);
      for (let depth = 0; depth < 12; depth++) {
        const groups = [...model.items.values()]
          .filter((item) => item.children)
          .map((item) => item.id);
        if (groups.every((id) => options.requested!.has(id))) break;
        groups.forEach((id) => options.requested!.add(id));
        model = buildTensorModel(doc, dims, options);
      }
      const parents = new Set<string>();
      for (const item of model.items.values()) {
        if (item.parent) {
          expect(model.items.get(item.parent)?.children, item.id).toContain(
            item.id,
          );
          expect(parents.has(item.id), item.id).toBe(false);
          parents.add(item.id);
        }
        expect(
          item.axes.every((a) => Number.isInteger(a.size) && a.size >= 0),
          item.id,
        ).toBe(true);
        for (const formula of [
          ...(itemLatex(item) ?? []),
          shapeLatex(item),
          elementLatex(
            model,
            item,
            item.axes.map(() => 0),
          ),
        ]) {
          expect(formula, item.id).not.toMatch(/NaN|undefined/);
          expect(
            () =>
              katex.renderToString(formula, {
                throwOnError: true,
                strict: "ignore",
              }),
            `${item.id} ${formula}`,
          ).not.toThrow();
        }
      }
      const degrees = new Map([...model.items.keys()].map((id) => [id, 0]));
      const outputs = new Map<string, string[]>();
      for (const edge of model.links) {
        expect(model.items.has(edge.source), edge.source).toBe(true);
        expect(model.items.has(edge.target), edge.target).toBe(true);
        degrees.set(edge.target, degrees.get(edge.target)! + 1);
        outputs.set(edge.source, [
          ...(outputs.get(edge.source) ?? []),
          edge.target,
        ]);
      }
      const queue = [...degrees].filter(([, n]) => n === 0).map(([id]) => id);
      for (let i = 0; i < queue.length; i++)
        for (const out of outputs.get(queue[i]) ?? []) {
          degrees.set(out, degrees.get(out)! - 1);
          if (degrees.get(out) === 0) queue.push(out);
        }
      expect(queue.length).toBe(model.items.size);
      const projected = projectTensorModel(model, options.requested!, null);
      for (const edge of projected.edges) {
        expect(
          projected.nodes
            .find((node) => node.id === edge.source)!
            .data.outputs.some((port) => port.id === edge.sourceHandle),
          edge.id,
        ).toBe(true);
        expect(
          projected.nodes
            .find((node) => node.id === edge.target)!
            .data.inputs.some((port) => port.id === edge.targetHandle),
          edge.id,
        ).toBe(true);
      }
    });
  }
  it("V3.2 索引 Key 跨步延续，因果稀疏选择连到主注意力", () => {
    const c = deepseekProfiles.find((c) => c.family === "v32")!,
      doc = deepseekDocument(c);
    const prefix = "r1/dense/layer1/mla";
    for (const P of [0, 3, 4096]) {
      const model = buildTensorModel(
        doc,
        { ...deepseekDimensions(c), P, T: 1 },
        { requested: new Set([prefix + "/indexer"]) },
      );
      expect(
        model.items.get(prefix + "/indexer/cache")!.axes.map((a) => a.size),
      ).toEqual([2, P + 1, 128]);
      expect(model.items.get(prefix + "/indexer/topk")!.axes.at(-1)!.size).toBe(
        Math.min(2048, P + 1),
      );
      expect(
        traceTensor(model, prefix + "/indexer/cache").downstream.has(
          "r1/head/out",
        ),
      ).toBe(true);
      expect(model.items.get(prefix + "/@scores/mask")!.axes).toHaveLength(3);
    }
  });
  it("V4 层序列保留 SWA、CSA、HCA 的实际差异", () => {
    const flash = deepseekProfiles.find((c) => c.id === "deepseek-v4-flash")!;
    const pro = deepseekProfiles.find((c) => c.id === "deepseek-v4-pro")!;
    expect(flash.ratios).toHaveLength(43);
    expect(pro.ratios).toHaveLength(61);
    expect([0, 1, 2, 3, 42].map((i) => attentionMode(flash, i))).toEqual([
      "SWA",
      "SWA",
      "CSA",
      "HCA",
      "CSA",
    ]);
    expect(attentionMode(pro, 0)).toBe("HCA");
    for (const layer of [3, 4, 5, 43]) {
      const key = layer < 4 ? "hash" : "main",
        prefix = `ds/${key}/layer${layer}/attention/core`;
      const model = buildTensorModel(
        deepseekDocument(flash),
        { ...deepseekDimensions(flash), P: 127, T: 1 },
        {
          requested: new Set([prefix + "/compressor"]),
          layers: { [key]: layer },
        },
      );
      expect(
        model.items.get(prefix + "/window")!.axes.map((a) => a.size),
      ).toEqual([2, 128, 512]);
      expect(model.items.get(prefix + "/compressor/out")!.axes[1].size).toBe(
        Math.floor(128 / flash.ratios[layer - 1]),
      );
    }
  });
  it("V4.1 Full/Reindex/Reuse、CED、Single-Pass 与 Engram 所有者", () => {
    const c = deepseekProfiles.find((c) => c.family === "v41")!;
    expect(
      [0, 2, 3, 8, 20, 24, 25, 36].map((i) => attentionMode(c, i)),
    ).toEqual([
      "SWA",
      "Full",
      "Reuse",
      "Full",
      "Full",
      "Reindex",
      "Reuse",
      "Reindex",
    ]);
    for (const layer of [2, 3, 9, 15, 20, 21, 25, 26, 40]) {
      const key = layer <= 20 ? "encoder" : "decoder",
        prefix = `ds/${key}/layer${layer}`;
      const model = buildTensorModel(
        deepseekDocument(c),
        { ...deepseekDimensions(c), P: 10, T: 1 },
        {
          layers: { [key]: layer },
          requested: new Set([prefix + "/attention/core", prefix + "/ffn"]),
        },
      );
      expect(model.items.get(prefix + "/preIn")).toBeDefined();
      expect(
        model.items
          .get(prefix + "/preOut")!
          .inputs!.some((source) => source.id === prefix + "/ffn/pre"),
      ).toBe(true);
      if ([2, 15].includes(layer))
        expect(model.items.get(prefix + "/engram")).toBeDefined();
      if (layer >= 21)
        expect(
          traceTensor(model, "ds/bridge/out").downstream.has("ds/head/out"),
        ).toBe(true);
      if ([25, 26].includes(layer))
        expect(
          model.items.get(prefix + "/attention/core/compressor"),
        ).toBeUndefined();
      if (layer === 26)
        expect(
          model.items.get(prefix + "/attention/core/indexQ"),
        ).toBeUndefined();
    }
  });
  it("图像预处理与语言序列长度覆盖极端长宽比和 1024 上限", () => {
    for (const [w, h] of [
      [560, 560],
      [8192, 14],
      [14, 8192],
      [8192, 8192],
      [1920, 1080],
      [14, 14],
    ]) {
      const plan = imagePlan(w, h);
      expect(plan.spanTokens).toBeLessThanOrEqual(1024);
      expect(plan.width % 14).toBe(0);
      expect(plan.height % 14).toBe(0);
      expect(plan.spanTokens).toBe(plan.gridH * (plan.gridW + 1) + 2);
    }
  });
});
