import { describe, expect, it } from "vitest";
import katex from "katex";
import {
  glmDimensions,
  glmDocument,
  glmProfiles,
} from "../src/architecture/models/glm-config";
import {
  builtinDocument,
  builtinModels,
  isBuiltinModel,
} from "../src/architecture/models/catalog";
import type { ModelBuildOptions } from "../src/architecture/models/glm";
import {
  buildTensorModel,
  projectTensorModel,
  traceTensor,
} from "../src/architecture/explorer/model";
import {
  elementLatex,
  itemLatex,
  shapeLatex,
} from "../src/architecture/explorer/math-rules";
import { parseArchitecture } from "../src/architecture/persistence";
import { glmMediaPlan } from "../src/architecture/mechanisms/glm-vision";
import { nextForwardStep } from "../src/architecture/explorer/forward-step";

describe("GLM 家族", () => {
  it("家族目录保留 DeepSeek 并提供七个 GLM 型号", () => {
    expect(builtinModels.filter((c) => c.family === "deepseek")).toHaveLength(
      6,
    );
    expect(builtinModels.filter((c) => c.family === "glm")).toHaveLength(7);
    expect(glmProfiles.map((c) => [c.layers, c.hidden, c.moe.experts])).toEqual(
      [
        [92, 5120, 160],
        [46, 4096, 128],
        [92, 5120, 160],
        [78, 6144, 256],
        [78, 6144, 256],
        [78, 6144, 256],
        [45, 4096, 288],
      ],
    );
  });

  for (const c of glmProfiles) {
    it(`${c.name} 从预设入口保存、重开并连接到输出`, () => {
      const doc = builtinDocument(c.id)!;
      const before = JSON.stringify(doc);
      const parsed = parseArchitecture(JSON.parse(before));
      const dims = glmDimensions(c);
      const model = buildTensorModel(parsed, dims);
      expect(isBuiltinModel(parsed)).toBe(true);
      expect(model.items.size).toBeLessThan(60);
      expect(model.items.get("glm/head/out")!.axes.map((a) => a.size)).toEqual([
        dims.B,
        dims.T,
        c.vocabulary,
      ]);
      expect(
        traceTensor(model, "glm/tokens").downstream.has("glm/head/out"),
      ).toBe(true);
      expect(JSON.stringify(doc)).toBe(before);
      expect(before.length).toBeLessThan(2500);
    });

    it(`${c.name} 两种 MLA 路径的完整公式、形状、端口和依赖`, () => {
      for (const mlaPath of ["absorbed", "explicit"] as const) {
        const doc = glmDocument(c);
        const media = c.style === "hybrid" ? "video" : "text";
        const dims = {
          ...glmDimensions(c),
          T: 7 + glmMediaPlan(media).spanTokens,
        };
        const options: ModelBuildOptions = {
          mlaPath,
          glmMedia: media,
          requested: new Set(),
        };
        let model = buildTensorModel(doc, dims, options);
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
            expect(model.items.get(item.parent)!.children).toContain(item.id);
          expect(
            item.axes.every((a) => Number.isInteger(a.size) && a.size >= 0),
            item.id,
          ).toBe(true);
          if (
            ["输入引用", "输出"].includes(item.role ?? "") &&
            item.inputs?.length === 1
          ) {
            expect(item.shape, item.id).toEqual(
              model.items.get(item.inputs[0].id)!.shape,
            );
          }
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
        const queue = [...degrees]
          .filter(([, count]) => count === 0)
          .map(([id]) => id);
        for (let i = 0; i < queue.length; i++)
          for (const out of outputs.get(queue[i]) ?? []) {
            degrees.set(out, degrees.get(out)! - 1);
            if (degrees.get(out) === 0) queue.push(out);
          }
        expect(queue.length).toBe(model.items.size);
        const projected = projectTensorModel(model, options.requested!, null);
        const nodes = new Map(projected.nodes.map((node) => [node.id, node]));
        for (const edge of projected.edges) {
          expect(
            nodes
              .get(edge.source)!
              .data.outputs.some((port) => port.id === edge.sourceHandle),
            edge.id,
          ).toBe(true);
          expect(
            nodes
              .get(edge.target)!
              .data.inputs.some((port) => port.id === edge.targetHandle),
            edge.id,
          ).toBe(true);
        }
      }
    });
  }

  it("GLM4 的 QK-Norm 与前后半 RoPE 按型号生效", () => {
    const root = "glm/dense/layer1/attention";
    for (const c of glmProfiles.filter((c) => c.style === "gqa")) {
      const model = buildTensorModel(
        glmDocument(c),
        { ...glmDimensions(c), P: 11, T: 1 },
        { requested: new Set([root + "/qRope"]) },
      );
      expect(model.items.has(root + "/qNorm")).toBe(c.id !== "glm-4.5-air");
      expect(
        model.items.get(root + "/q/weight")!.axes.map((a) => a.size),
      ).toEqual([c.hidden, 12288]);
      expect(model.items.get(root + "/q/bias")).toBeDefined();
      expect(
        model.items.get(root + "/qRope/rotate")!.element!([0, 0, 0, 0]),
      ).toContain("0,0,0,32");
      expect(
        model.items.get(root + "/qRope/rotate")!.element!([0, 0, 0, 64]),
      ).toBe("Z[0,0,0,64]");
      expect(
        model.items.get(root + "/qRope/cos")!.valueAt!([0, 0]),
      ).toBeCloseTo(Math.cos(11));
      expect(
        model.items.get(root + "/keyCache")!.axes.map((a) => a.size),
      ).toEqual([2, 8, 12, 128]);
    }
  });

  it("GLM5 相邻输入配对与输出重排，以及独立索引缓存", () => {
    const c = glmProfiles.find((c) => c.id === "glm-5")!;
    const root = "glm/dense/layer1/attention";
    const model = buildTensorModel(
      glmDocument(c),
      { ...glmDimensions(c), P: 128, T: 1 },
      { requested: new Set([root + "/qRope", root + "/indexer"]) },
    );
    const rotate = model.items.get(root + "/qRope/rotate")!;
    expect(rotate.element!([0, 0, 0, 0])).toContain("0,0,0,1");
    expect(rotate.element!([0, 0, 0, 1])).toContain("0,0,0,2");
    expect(rotate.element!([0, 0, 0, 32])).toContain("0,0,0,1");
    expect(
      model.items.get(root + "/latentCache")!.axes.map((a) => a.size),
    ).toEqual([2, 129, 512]);
    expect(model.items.get(root + "/positionCache")!.axes.at(-1)!.size).toBe(
      64,
    );
    expect(
      model.items.get(root + "/indexer/cache")!.axes.map((a) => a.size),
    ).toEqual([2, 129, 128]);
    expect(
      traceTensor(model, root + "/indexer/cache").downstream.has(
        "glm/head/out",
      ),
    ).toBe(true);
  });

  it("IndexShare 引用最近 Full 层，同时保留本层 KV", () => {
    const c = glmProfiles.find((c) => c.id === "glm-5.2")!;
    for (const [layer, owner] of [
      [4, 3],
      [6, 3],
      [8, 7],
      [78, 75],
    ]) {
      const root = `glm/moe/layer${layer}/attention`;
      const model = buildTensorModel(
        glmDocument(c),
        { ...glmDimensions(c), P: 4096, T: 1 },
        { layers: { moe: layer }, requested: new Set([root]) },
      );
      expect(model.items.get(root + "/indexShare")!.title).toContain(
        `第 ${owner} 层`,
      );
      expect(model.items.get(root + "/indexShareInput")!.role).toBe("跨层输入");
      expect(model.items.get(root + "/indexer")).toBeUndefined();
      expect(model.items.get(root + "/latentCache/past")!.note).toContain(
        "本层",
      );
      expect(
        traceTensor(model, root + "/latentCache").downstream.has(
          "glm/head/out",
        ),
      ).toBe(true);
    }
  });

  it("GLM5.3 层序列、KDA 固定状态、池化 DSA 与四流均值", () => {
    const c = glmProfiles.find((c) => c.style === "hybrid")!;
    expect(c.layerTypes.filter((t) => t === "linear_attention")).toHaveLength(
      34,
    );
    expect(
      c.layerTypes
        .map((t, i) => (t === "deepseek_sparse_attention" ? i : -1))
        .filter((i) => i >= 0),
    ).toEqual([3, 7, 11, 15, 19, 23, 27, 31, 35, 39, 43]);
    for (const P of [0, 3, 4096]) {
      const root = "glm/dense/layer1/attention/core";
      const sparse = "glm/moe/layer4/attention/core";
      const model = buildTensorModel(
        glmDocument(c),
        { ...glmDimensions(c), P, T: 1 },
        { requested: new Set([root, sparse + "/indexer"]) },
      );
      expect(
        model.items.get(root + "/stateNext")!.axes.map((a) => a.size),
      ).toEqual([2, 64, 128, 128]);
      expect(
        model.items.get(root + "/convNext")!.axes.map((a) => a.size),
      ).toEqual([2, 24576, 4]);
      expect(model.items.get(sparse + "/positionCache")).toBeUndefined();
      expect(model.items.get(sparse + "/latentCache")!.axes.at(-1)!.size).toBe(
        512,
      );
      expect(
        model.items.get(sparse + "/indexer/out")!.axes.map((a) => a.size),
      ).toEqual([2, 1, 2051]);
      expect(model.items.get("glm/collapse")!.math![0]).toContain("\\frac14");
      expect(
        traceTensor(model, root + "/statePast").downstream.has("glm/head/out"),
      ).toBe(true);
    }
  });

  it("媒体跨度接入语言序列，解码保留完整历史并结束视觉前端", () => {
    const c = glmProfiles.find((c) => c.style === "hybrid")!;
    for (const media of ["image", "video"] as const) {
      const plan = glmMediaPlan(media);
      const dims = { ...glmDimensions(c), T: 3 + plan.spanTokens };
      const model = buildTensorModel(glmDocument(c), dims, {
        glmMedia: media,
        requested: new Set(["glm/vision"]),
      });
      expect(plan.spanTokens).toBe(media === "image" ? 258 : 526);
      expect(
        model.items.get("glm/vision/out")!.axes.map((a) => a.size),
      ).toEqual([2, plan.spanTokens, 4096]);
      expect(
        traceTensor(model, "glm/vision/preprocess").downstream.has(
          "glm/head/out",
        ),
      ).toBe(true);
      const step = nextForwardStep(dims, 0);
      expect(step).toMatchObject({ P: dims.T, T: 1 });
      const next = buildTensorModel(
        glmDocument(c),
        { ...dims, ...step },
        { glmMedia: media },
      );
      expect(next.items.has("glm/vision")).toBe(false);
    }
  });
});
