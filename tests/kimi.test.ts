import { describe, expect, it } from "vitest";
import katex from "katex";
import {
  kimiProfiles,
  kimiDocument,
  kimiDimensions,
} from "../src/architecture/models/kimi-config";
import {
  buildTensorModel,
  projectTensorModel,
  traceTensor,
} from "../src/architecture/explorer/model";
import {
  itemLatex,
  shapeLatex,
  elementLatex,
} from "../src/architecture/explorer/math-rules";
import { parseArchitecture } from "../src/architecture/persistence";
import {
  builtinDocument,
  builtinModel,
} from "../src/architecture/models/catalog";
import { kimiMediaPlan } from "../src/architecture/mechanisms/kimi-vision";
import type { ModelBuildOptions } from "../src/architecture/models/glm";
import { nextForwardStep } from "../src/architecture/explorer/forward-step";
import { yarnFrequency } from "../src/architecture/mechanisms/yarn-rope";
import { preset } from "../src/architecture/model";

describe("minimind 名称与 Kimi 家族", () => {
  it("最初的残差块以 minimind-v1 保存并出现在 minimind 家族", () => {
    const doc = builtinDocument("minimind-v1")!;
    expect(doc.title).toBe("minimind-v1");
    expect(doc.nodes).toHaveLength(8);
    expect(builtinModel(doc)?.family).toBe("minimind");
    expect(parseArchitecture(JSON.parse(JSON.stringify(doc))).modelId).toBe(
      "minimind-v1",
    );
    const legacy = { ...doc, title: "Transformer 残差块", modelId: undefined };
    const parsed = parseArchitecture(legacy);
    expect(parsed.title).toBe("minimind-v1");
    expect(parsed.nodes).toEqual(legacy.nodes);
    expect(parsed.edges).toEqual(legacy.edges);
    expect(
      parseArchitecture({ ...preset("blank"), title: "自定义架构" }).title,
    ).toBe("自定义架构");
  });

  for (const c of kimiProfiles) {
    it(`${c.name} 预设入口、序列边界与紧凑保存`, () => {
      const doc = builtinDocument(c.id)!,
        before = JSON.stringify(doc),
        dims = kimiDimensions(c);
      const model = buildTensorModel(
        parseArchitecture(JSON.parse(before)),
        dims,
      );
      expect(builtinModel(doc)?.family).toBe("kimi");
      expect(model.items.get("kimi/head/out")!.axes.map((a) => a.size)).toEqual(
        [dims.B, dims.T, c.vocabulary],
      );
      expect(
        traceTensor(model, "kimi/tokens").downstream.has("kimi/head/out"),
      ).toBe(true);
      expect(model.items.size).toBeLessThan(65);
      expect(before.length).toBeLessThan(2500);
      expect(JSON.stringify(doc)).toBe(before);
    });
    it(`${c.name} 全展开的公式、形状、端口与无环依赖`, () => {
      for (const mlaPath of ["absorbed", "explicit"] as const) {
        const media = c.vision ? (c.kind === "k3" ? "image" : "video") : "text";
        const dims = {
          ...kimiDimensions(c),
          T: 3 + kimiMediaPlan(c, media).spanTokens,
        };
        const options: ModelBuildOptions = {
          mlaPath,
          kimiMedia: media,
          layers: { moe: c.kind === "classic" ? 2 : 4 },
          requested: new Set(),
        };
        let model = buildTensorModel(kimiDocument(c), dims, options);
        const doc = kimiDocument(c);
        for (let depth = 0; depth < 15; depth++) {
          const groups = [...model.items.values()]
            .filter((item) => item.children)
            .map((item) => item.id);
          if (groups.every((id) => options.requested!.has(id))) break;
          groups.forEach((id) => options.requested!.add(id));
          model = buildTensorModel(doc, dims, options);
        }
        for (const item of model.items.values()) {
          if (item.parent)
            expect(model.items.get(item.parent)!.children, item.id).toContain(
              item.id,
            );
          expect(
            item.axes.every((a) => Number.isInteger(a.size) && a.size >= 0),
            item.id,
          ).toBe(true);
          if (
            ["输入引用", "输出"].includes(item.role ?? "") &&
            item.inputs?.length === 1
          )
            expect(item.shape, item.id).toBe(
              model.items.get(item.inputs[0].id)!.shape,
            );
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
        const degrees = new Map([...model.items.keys()].map((id) => [id, 0])),
          outputs = new Map<string, string[]>();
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
        const projected = projectTensorModel(model, options.requested!, null),
          nodes = new Map(projected.nodes.map((n) => [n.id, n]));
        for (const edge of projected.edges) {
          expect(
            nodes
              .get(edge.source)!
              .data.outputs.some((p) => p.id === edge.sourceHandle),
            edge.id,
          ).toBe(true);
          expect(
            nodes
              .get(edge.target)!
              .data.inputs.some((p) => p.id === edge.targetHandle),
            edge.id,
          ).toBe(true);
        }
      }
    }, 15000);
  }

  it("K2 按官方 YaRN beta=1/1，K2.5 使用 beta=32/1", () => {
    for (const c of kimiProfiles.filter((c) => c.kind === "classic")) {
      const root = "kimi/dense/layer1/attention/qRope";
      const model = buildTensorModel(
        kimiDocument(c),
        { ...kimiDimensions(c), P: 128, T: 1 },
        { requested: new Set([root]) },
      );
      const frequency = yarnFrequency(50000, 15, c.yarn!.factor, c.yarn!);
      expect(model.items.get(root + "/frequency")!.valueAt!([15])).toBeCloseTo(
        frequency,
        12,
      );
      expect(model.items.get(root + "/cos")!.valueAt!([0, 15])).toBeCloseTo(
        Math.cos(128 * frequency),
        12,
      );
      expect(
        model.items.get(root + "/rotate")!.element!([0, 0, 0, 1]),
      ).toContain("0,0,0,2");
      expect(
        model.items.get("kimi/dense/layer1/attention/indexer"),
      ).toBeUndefined();
    }
  });

  it("Kimi Linear 保留无位置旋转的 64 通道共享分支与直接 Query", () => {
    const c = kimiProfiles.find((c) => c.kind === "linear")!,
      root = "kimi/moe/layer4/attention";
    const model = buildTensorModel(
      kimiDocument(c),
      { ...kimiDimensions(c), P: 16, T: 1 },
      { layers: { moe: 4 }, requested: new Set([root]) },
    );
    expect(c.layerTypes.filter((type) => type === "kda")).toHaveLength(20);
    expect(c.layerTypes.at(-1)).toBe("mla");
    expect(
      model.items.get(root + "/qDirect/weight")!.axes.map((a) => a.size),
    ).toEqual([2304, 6144]);
    expect(model.items.get(root + "/qNorm")).toBeUndefined();
    expect(model.items.get(root + "/qRope")).toBeUndefined();
    expect(
      model.items.get(root + "/positionCache")!.axes.map((a) => a.size),
    ).toEqual([2, 17, 64]);
    expect(
      model.items.get(root + "/latentCache")!.axes.map((a) => a.size),
    ).toEqual([2, 17, 512]);
  });

  it("不同 KDA 头数、Softplus / 安全遗忘门和全秩输出门", () => {
    for (const c of kimiProfiles.filter((c) => c.kind !== "classic"))
      for (const P of [0, 4096]) {
        const root = "kimi/dense/layer1/attention",
          H = c.kdaHeads;
        const model = buildTensorModel(
          kimiDocument(c),
          { ...kimiDimensions(c), P, T: 1 },
          { requested: new Set([root]) },
        );
        expect(
          model.items.get(root + "/stateNext")!.axes.map((a) => a.size),
        ).toEqual([2, H, 128, 128]);
        expect(
          model.items.get(root + "/convNext")!.axes.map((a) => a.size),
        ).toEqual([2, H * 128 * 3, 4]);
        expect(model.items.get(root + "/forget")!.math![0]).toContain(
          c.kind === "linear" ? "softplus" : "-5",
        );
        expect(model.items.has(root + "/outputGateFull")).toBe(c.kind === "k3");
      }
  });

  it("K3 残差块边界、潜空间专家、SiTU 与共享专家宽度", () => {
    const c = kimiProfiles.find((c) => c.id === "kimi-k3")!;
    const compact = buildTensorModel(kimiDocument(c), kimiDimensions(c), {
      requested: new Set(["kimi/moe/layer2"]),
    });
    expect(
      traceTensor(compact, "kimi/finalBank").downstream.has("kimi/head/out"),
    ).toBe(true);
    expect(
      traceTensor(compact, "kimi/moe/layer2/bankInput").downstream.has(
        "kimi/head/out",
      ),
    ).toBe(true);
    for (const layer of [2, 12, 13, 93]) {
      const root = `kimi/moe/layer${layer}`,
        count = Math.ceil((layer - 1) / 12);
      const model = buildTensorModel(kimiDocument(c), kimiDimensions(c), {
        layers: { moe: layer },
        requested: new Set([
          root + "/ffnRes",
          root + "/moe/experts/e0",
          root + "/moe/shared",
        ]),
      });
      expect(model.items.get(root + "/bankInput")!.axes[2].size).toBe(count);
      expect(model.items.has(root + "/bankAppend")).toBe(layer === 13);
      expect(
        model.items
          .get(root + "/moe/latentDownWeight")!
          .axes.map((a) => a.size),
      ).toEqual([7168, 3584]);
      expect(model.items.get(root + "/moe/experts/e0/Wg")!.symbolicShape).toBe(
        "[3584,3072]",
      );
      expect(model.items.get(root + "/moe/shared/Wg")!.symbolicShape).toBe(
        "[7168,6144]",
      );
      expect(
        model.items.get(root + "/moe/experts/e0/silu")!.math![0],
      ).toContain("tanh");
      expect(
        model.items.get(root + "/moe/experts/e0/upBound")!.math![0],
      ).toContain("25");
      expect(model.items.get("kimi/finalBank")!.axes[2].size).toBe(8);
    }
  });

  it("K3.1 的无 RoPE 索引器与主注意力输出门", () => {
    const c = kimiProfiles.find((c) => c.id === "kimi-k3.1-pro")!,
      root = "kimi/moe/layer4/attention";
    const model = buildTensorModel(
      kimiDocument(c),
      { ...kimiDimensions(c), P: 4096, T: 1 },
      { layers: { moe: 4 }, requested: new Set([root + "/indexer"]) },
    );
    expect(
      model.items.get(root + "/indexer/cache")!.axes.map((a) => a.size),
    ).toEqual([2, 4097, 128]);
    expect(model.items.get(root + "/indexer/out")!.axes.at(-1)!.size).toBe(
      2048,
    );
    expect(model.items.get(root + "/indexer/qRope")).toBeUndefined();
    expect(
      model.items.get(root + "/outputGate/weight")!.axes.map((a) => a.size),
    ).toEqual([7168, 12288]);
    expect(
      traceTensor(model, root + "/indexer/cache").downstream.has(
        "kimi/head/out",
      ),
    ).toBe(true);
  });

  it("媒体跨度按官方 tokenizer 计数并传入下一步历史", () => {
    for (const c of kimiProfiles.filter((c) => c.vision))
      for (const media of c.kind === "k3"
        ? (["image"] as const)
        : (["image", "video"] as const)) {
        const plan = kimiMediaPlan(c, media),
          dims = { ...kimiDimensions(c), T: 3 + plan.spanTokens };
        const model = buildTensorModel(kimiDocument(c), dims, {
          kimiMedia: media,
          requested: new Set(["kimi/vision"]),
        });
        expect(plan.visualTokens).toBe(256);
        expect(plan.spanTokens).toBe(
          media === "video" ? 267 : c.kind === "k3" ? 264 : 260,
        );
        expect(
          model.items.get("kimi/vision/out")!.axes.map((a) => a.size),
        ).toEqual([2, 256, 7168]);
        expect(
          traceTensor(model, "kimi/vision/preprocess").downstream.has(
            "kimi/head/out",
          ),
        ).toBe(true);
        const step = nextForwardStep(dims, 0);
        expect(step.P).toBe(dims.T);
        expect(
          buildTensorModel(
            kimiDocument(c),
            { ...dims, ...step },
            { kimiMedia: media },
          ).items.has("kimi/vision"),
        ).toBe(false);
      }
  });
});
