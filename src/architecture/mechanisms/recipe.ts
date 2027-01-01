import type { PartNode } from "../model";
import type { ComputationKind, Dimensions } from "../computation/types";
import type { Axis, TensorItem, TensorModel } from "../explorer/graph-types";
import { appendCalculationModule } from "../explorer/current-model";
import { tensorSymbol } from "../explorer/math-rules";

export type Terminal = { entry: string; exit: string };
export type TensorSpec = {
  title: string;
  name: string;
  axes: Axis[];
  math: string[];
  note?: string;
  role?: string;
  element?: (indices: number[]) => string;
  steps?: { label: string; latex: string }[];
  valueAt?: (indices: number[]) => number;
};
export const axis = (symbol: string, size: number, name: string): Axis => ({
  symbol,
  size,
  name,
});
export const hiddenAxes = (d: Dimensions) => [
  axis("b", d.B, "批次"),
  axis("t", d.T, "当前词位置"),
  axis("i", d.D, "隐藏通道"),
];

// Model recipes describe composition. Cards, ports, tracing and layout stay shared.
export class Recipe {
  constructor(
    readonly model: TensorModel,
    readonly dims: Dimensions,
    readonly source: PartNode,
    readonly requested: Set<string>,
  ) {}

  wants(id: string) {
    return [...this.requested].some(
      (key) => key === id || key.startsWith(id + "/"),
    );
  }

  axes(id: string, axes: Axis[]) {
    const item = this.model.items.get(id)!;
    item.axes = axes;
    item.shape = axes.length ? `[${axes.map(a => a.size).join(", ")}]` : "标量";
  }

  region(id: string, parent: string, title: string, body: () => void) {
    this.tensor(id, parent, { title, name: title, axes: [], math: [] });
    const item = this.model.items.get(id)!;
    item.children = [];
    item.color = "green";
    item.formula = "展开查看变量、公式与形状";
    body();
    const last = this.model.items.get(item.children.at(-1) ?? "");
    if (last) {
      item.axes = last.axes;
      item.shape = last.shape;
    }
  }

  link(source: string, target: string, port = "in", label?: string) {
    this.model.links.push({
      id: `${source}>${target}:${port}`,
      source,
      target,
      port,
      label,
    });
  }

  tensor(id: string, parent: string | undefined, spec: TensorSpec) {
    const role = spec.role ?? (/^W(?:_|[gud]$)/.test(spec.name) ? "权重" : undefined);
    const item: TensorItem = {
      id,
      parent,
      ...spec,
      role,
      formula: spec.title,
      shape: spec.axes.length
        ? "[" + spec.axes.map((a) => a.size).join(", ") + "]"
        : "标量",
      color: role === "权重" ? "neutral" : "blue",
      context: {
        kind: "architecture",
        key: "recipe",
        branch: "Q",
        dims: this.dims,
        hiddenNorm: false,
        sourceId: this.source.id,
      },
    };
    if (spec.steps)
      item.explanation = {
        summary: spec.note ?? spec.title,
        steps:
          spec.steps ??
          spec.math.map((latex) => ({ label: "计算关系", latex })),
      };
    this.model.items.set(id, item);
    if (parent) this.model.items.get(parent)!.children!.push(id);
    else this.model.roots.push(id);
    return id;
  }

  group(
    id: string,
    parent: string | undefined,
    title: string,
    axes: Axis[],
    summary: string,
    body: (entry: string) => string,
    dependencies: string[] = [],
  ): Terminal {
    this.tensor(id, parent, {
      title,
      name: title,
      axes,
      math: [],
      note: summary,
    });
    const group = this.model.items.get(id)!;
    group.children = [];
    group.color = "purple";
    group.formula = summary;
    const input = this.tensor(id + "/x", id, {
      title: "输入张量",
      name: "X",
      axes,
      math: ["X=X_{\\mathrm{upstream}}"],
      role: "输入引用",
    });
    const result = this.wants(id) ? body(input) : input;
    const output = this.tensor(id + "/out", id, {
      title: "输出张量",
      name: "Y",
      axes,
      math: ["Y=X_{\\mathrm{result}}"],
      role: this.wants(id) ? "输出" : "模块输出",
      note: this.wants(id)
        ? "输出引用本模块计算结果。"
        : "展开模块后查看内部计算；此连线表示模块的输入输出依赖。",
    });
    this.link(result, output);
    // A closed module still depends on its side inputs. When opened, its
    // children declare the concrete consumers instead of duplicating this edge.
    if (!this.wants(id))
      for (const source of dependencies) this.link(source, output, "dependency");
    this.model.items.get(output)!.math = undefined;
    return { entry: input, exit: output };
  }

  calculation(
    id: string,
    parent: string | undefined,
    title: string,
    kind: ComputationKind,
    dims: Dimensions,
    epsilon?: number,
  ): Terminal {
    if (this.wants(id)) {
      const terminal = appendCalculationModule(
        this.model,
        dims,
        id,
        title,
        kind,
        parent,
        kind === "norm" ? { ...this.source, data: { ...this.source.data, params: { ...this.source.data.params, Epsilon: epsilon === undefined ? this.source.data.params.Epsilon ?? "1e-6" : String(epsilon) } } } : this.source,
        "Q",
        true,
      );
      if (parent) this.model.items.get(parent)!.children!.push(id);
      else this.model.roots.push(id);
      this.model.items.get(terminal.exit)!.name =
        kind === "norm" ? "X_norm" : "Y_ffn";
      return terminal;
    }
    const terminal = this.group(
      id,
      parent,
      title,
      hiddenAxes(dims),
      "沿用共用机制，展开查看公式、权重及元素来源",
      (input) => input,
    );
    this.model.items.get(terminal.exit)!.name =
      kind === "norm" ? "X_norm" : "Y_ffn";
    return terminal;
  }
}

export function finishRecipe(model: TensorModel) {
  for (const item of model.items.values()) item.inputs = [];
  for (const edge of model.links)
    model.items.get(edge.target)!.inputs!.push({
      id: edge.source,
      name: model.items.get(edge.source)!.name,
    });
  for (const item of model.items.values()) {
    if (
      !["输入引用", "输出"].includes(item.role ?? "") ||
      item.inputs?.length !== 1
    )
      continue;
    const source = model.items.get(item.inputs[0].id)!;
    item.math = [`${tensorSymbol(item.name)}=${tensorSymbol(source.name)}`];
    item.element = (indices) =>
      `${tensorSymbol(source.name)}[${indices.join(",")}]`;
    item.note = "直接引用上游张量，元素数值、形状与顺序保持一致。";
  }
  return model;
}
