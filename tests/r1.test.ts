import { describe, it, expect } from "vitest";
import katex from "katex";
import { r1Document, r1Dimensions } from "../src/architecture/models/r1-config";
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
import { routeExperts } from "../src/architecture/mechanisms/routing";
import {yarnFrequency} from '../src/architecture/mechanisms/yarn-rope';
import {elementRule} from '../src/architecture/explorer/elements';
import { parseArchitecture } from "../src/architecture/persistence";

describe("DeepSeek-R1 模型接入", () => {
  const doc = r1Document(),
    dims = r1Dimensions();
  it('YaRN 系数从基础参数计算，扩展倍数改变低频 cos/sin',()=>{
    expect(yarnFrequency(10000,0,40)).toBe(1);
    expect(yarnFrequency(10000,31,40)).toBeCloseTo(Math.pow(10000,-62/64)/40,12);
    expect(yarnFrequency(2,31,40)).toBeCloseTo(Math.pow(2,-62/64)/40,12);
    const id='r1/dense/layer1/mla/@query/rope/cos',requested=new Set([id]);
    const first=buildTensorModel(doc,{...dims,P:1000},{requested,yarnFactor:40}),second=buildTensorModel(doc,{...dims,P:1000},{requested,yarnFactor:1});
    const a=elementRule(first,first.items.get(id)!,[0,31]),b=elementRule(second,second.items.get(id)!,[0,31]);
    expect(a.value).toBeCloseTo(Math.cos(1000*yarnFrequency(10000,31,40)),12);
    expect(a.value).not.toBe(b.value);expect(a.formula).toContain('40');
  });
  it("紧凑描述可保存与导入，收起时只构造模型边界", () => {
    expect(parseArchitecture(doc).nodes[0].data.kind).toBe("deepseek-r1");
    const model = buildTensorModel(doc, dims);
    expect(model.roots).toHaveLength(6);
    expect(model.items.size).toBeLessThan(30);
    expect(projectTensorModel(model, new Set(), null).nodes).toHaveLength(6);
    const open = buildTensorModel(doc, dims, {
      requested: new Set(["r1/dense", "r1/moe"]),
    });
    expect(
      [...open.items.values()].filter(
        (i) => i.children && /\/layer\d+$/.test(i.id),
      ),
    ).toHaveLength(2);
    expect(open.items.get('r1/dense')!.repeat!.end-open.items.get('r1/dense')!.repeat!.start+1).toBe(3);
    expect(open.items.get('r1/moe')!.repeat!.end-open.items.get('r1/moe')!.repeat!.start+1).toBe(58);
    expect(open.items.size).toBeLessThan(50);
  });
  it("MLA 两种执行形式有独立正确的缓存维度与归一化", () => {
    const mla = "r1/dense/layer1/mla",
      requested = new Set([
        mla + "/@query/norm",
        mla + "/@kv/norm",
        mla + "/@query/rope",
        mla + "/@kv/rope",
      ]);
    const model = buildTensorModel(doc, dims, { requested });
    expect(model.items.get(mla + "/@query/norm/x")!.shape).toBe("[2, 3, 1536]");
    expect(model.items.get(mla + "/@kv/norm/x")!.shape).toBe("[2, 3, 512]");
    expect(model.items.get(mla + "/@cache/C")!.axes.map((a) => a.size)).toEqual(
      [2, 5, 512],
    );
    expect(model.items.get(mla + "/@cache/R")!.axes.map((a) => a.size)).toEqual(
      [2, 5, 64],
    );
    expect(
      model.items.get(mla + "/@kv/rope/x")!.axes.map((a) => a.size),
    ).toEqual([2, 1, 3, 64]);
    expect(
      model.items.get(mla + "/@query/rope/x")!.axes.map((a) => a.size),
    ).toEqual([2, 128, 3, 64]);
    const explicit = buildTensorModel(doc, dims, {
      requested,
      mlaPath: "explicit",
    });
    expect(
      explicit.items.get(mla + "/@cache/K")!.axes.map((a) => a.size),
    ).toEqual([2, 128, 5, 128]);
    expect(
      explicit.items.get(mla + "/@cache/V")!.axes.map((a) => a.size),
    ).toEqual([2, 128, 5, 128]);
    const trace = traceTensor(model, mla + "/@query/rope/cos");
    expect(trace.downstream.has("r1/head/out")).toBe(true);
    expect(trace.upstream.has(mla + "/@query/rope/theta")).toBe(true);
    expect(trace.upstream.has(mla + "/@query/rope/factor")).toBe(true);
  });
  it('重复段保留首次来源与最终结果，按当前层选择独立内部结构',()=>{
    for(const iteration of [4,5,60,61]){
      const requested=new Set([`r1/moe/layer${iteration}/mla`]);
      const model=buildTensorModel(doc,dims,{requested,layers:{dense:1,moe:iteration}});
      const repeat=model.items.get('r1/moe')!.repeat!;
      expect(repeat.initial).toBe('H_3');expect(repeat.result).toBe('H_61');expect(repeat.current).toBe(`H_${iteration-1}`);
      expect(model.items.get(`r1/moe/layer${iteration}/mla/@cache/C`)).toBeDefined();
      expect([...model.items.values()].filter(item=>item.parent==='r1/moe'&&/\/layer\d+$/.test(item.id))).toHaveLength(1);
      expect(model.items.get('r1/moe/out')!.role).toBe('循环结果');
      expect(traceTensor(model,`r1/moe/layer${iteration}/mla/@cache/C`).downstream.has('r1/head/out')).toBe(true);
      const expanded=new Set(['r1/moe']),projected=projectTensorModel(model,expanded,null);
      expect(projected.nodes.find(node=>node.id==='r1/moe')!.data.loopPath!==undefined).toBe(iteration<61);
      expect(projected.edges.some(edge=>edge.data?.phase==='result')).toBe(true);
    }
  });
  it("完整展开的端口都有来源，兄弟节点无重叠，所有公式均可渲染", () => {
    for (const mlaPath of ["absorbed", "explicit"] as const) {
      const requested = new Set([
        "r1/embedding",
        "r1/finalNorm",
        "r1/head",
        "r1/moe/layer4/moe/experts/e149",
        "r1/moe/layer4/moe/shared",
        "r1/moe/layer4/mla/@query/rope",
        "r1/moe/layer4/mla/@kv/rope",
        "r1/moe/layer4/mla/@query/norm",
        "r1/moe/layer4/mla/@kv/norm",
      ]);
      const model = buildTensorModel(doc, dims, {
        requested,
        expertIndex: 149,
        mlaPath,
      });
      for (const edge of model.links) {
        expect(model.items.has(edge.source), edge.source).toBe(true);
        expect(model.items.has(edge.target), edge.target).toBe(true);
      }
      for (const item of model.items.values()) {
        for (const formula of [
          ...(itemLatex(item) ?? []),
          shapeLatex(item),
          elementLatex(
            model,
            item,
            item.axes.map(() => 0),
          ),
        ])
          expect(
            () =>
              katex.renderToString(formula, {
                throwOnError: true,
                strict: "ignore",
              }),
            item.id + " " + formula,
          ).not.toThrow();
      }
      const expanded = new Set(
        [...model.items.values()].filter((i) => i.children).map((i) => i.id),
      );
      const projected = projectTensorModel(model, expanded, null);
      for (const edge of projected.edges) {
        expect(
          projected.nodes
            .find((n) => n.id === edge.source)!
            .data.outputs.some((p) => p.id === edge.sourceHandle),
        ).toBe(true);
        expect(
          projected.nodes
            .find((n) => n.id === edge.target)!
            .data.inputs.some((p) => p.id === edge.targetHandle),
        ).toBe(true);
      }
      const siblings = new Map<string, typeof projected.nodes>();
      for (const node of projected.nodes) {
        const key = node.parentId ?? "",
          list = siblings.get(key) ?? [];
        list.push(node);
        siblings.set(key, list);
      }
      for (const list of siblings.values())
        for (let i = 0; i < list.length; i++)
          for (let j = i + 1; j < list.length; j++) {
            const a = list[i],
              b = list[j];
            expect(
              a.position.x < b.position.x + b.data.width &&
                b.position.x < a.position.x + a.data.width &&
                a.position.y < b.position.y + b.data.height &&
                b.position.y < a.position.y + a.data.height,
              `${a.id} / ${b.id}`,
            ).toBe(false);
          }
    }
  });
  it("修正偏置改变选择，混合系数仍由原始亲和分数得到", () => {
    const affinity = Array.from({ length: 256 }, (_, e) => (e + 1) / 257),
      bias = Array(256).fill(0);
    bias[0] = 10;
    bias[1] = 10;
    const result = routeExperts(affinity, bias);
    expect(result.groups).toContain(0);
    expect(result.ids).toContain(0);
    expect(result.ids).toContain(1);
    expect(result.ids).toHaveLength(8);
    expect(result.groups).toHaveLength(4);
    expect(result.coefficients.reduce((a, b) => a + b, 0)).toBeCloseTo(2.5);
    const total = result.ids.reduce((sum, e) => sum + affinity[e], 0);
    expect(result.coefficients[result.ids.indexOf(0)]).toBeCloseTo(
      (2.5 * affinity[0]) / total,
    );
  });
  it("跨步时缓存只延长词位置轴，层间状态身份独立", () => {
    const requested = new Set(["r1/dense/layer1/mla", "r1/dense/layer2/mla"]);
    const model = buildTensorModel(doc, { ...dims, P: 0, T: 1 }, { requested });
    expect(
      model.items
        .get("r1/dense/layer1/mla/@cache/CPast")!
        .axes.map((a) => a.size),
    ).toEqual([2, 0, 512]);
    expect(
      buildTensorModel(doc,{...dims,P:0,T:1},{requested:new Set(['r1/dense/layer2/mla']),layers:{dense:2,moe:4}}).items.get("r1/dense/layer2/mla/@cache/C")!.axes.map((a) => a.size),
    ).toEqual([2, 1, 512]);
    expect(
      traceTensor(model, "r1/dense/layer1/mla/@cache/CPast").upstream.has(
        "r1/dense/layer2/mla/@cache/C",
      ),
    ).toBe(false);
  });
});
