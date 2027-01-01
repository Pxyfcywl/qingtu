import type { Axis } from "../explorer/graph-types";
import { Recipe } from "./recipe";
export type LayerState = {
  kind: string;
  owner: number;
  name: string;
  title: string;
  axes: Axis[];
  math: string[];
  inputs?: LayerState[];
};
/** Cross-layer outputs have their own tensor identity and boundary ports. */
export class LayerStates {
  private readonly required = new Map<string, LayerState>();
  private readonly providers = new Map<string, {
    parent: string;
    source?: string;
  }>();
  constructor(private readonly r: Recipe, private readonly family: string) { }
  private id(state: Pick<LayerState, "kind" | "owner">) {
    return `${this.family}/states/${state.kind}${state.owner}`;
  }
  provide(kind: string, owner: number, parent: string, source?: string) {
    this.providers.set(this.id({ kind, owner }), { parent, source: source && this.r.model.items.has(source) ? source : undefined });
  }
  need(state: LayerState) {
    const id = this.id(state);
    if (!this.required.has(id)) {
      this.required.set(id, state);
      for (const input of state.inputs ?? [])
        this.need(input);
    }
    return id;
  }
  consume(state: LayerState, targets: string[]) {
    const source = this.need(state);
    const target = targets.find(id => this.r.model.items.has(id));
    if (!target)
      throw new Error(`Missing state consumer for ${source}`);
    if (!this.r.model.links.some(edge => edge.source === source && edge.target === target))
      this.r.link(source, target, "shared", state.title);
  }
  finish() {
    for (const [id, state] of this.required) {
      const provider = this.providers.get(id);
      const span = [...this.r.model.items.values()]
        .filter(item => item.layerSpan && state.owner >= item.layerSpan.start && state.owner <= item.layerSpan.end)
        .sort((a, b) => (a.layerSpan!.end - a.layerSpan!.start) - (b.layerSpan!.end - b.layerSpan!.start))[0];
      const parent = provider?.parent ?? span?.id;
      if (!parent)
        throw new Error(`Missing producer scope for ${id}`);
      this.r.tensor(id, parent, {
        title: state.title, name: state.name, axes: state.axes, math: state.math, role: "跨层状态输出",
        note: provider?.source ? `第 ${state.owner} 层的实际计算结果，交给同一步的后续层。` : `第 ${state.owner} 层的本步状态。本模块包含该层的计算，展开来源层可查看具体生成操作。`,
      });
      const item = this.r.model.items.get(id)!;
      item.boundaryState = true;
      item.boundarySource = provider?.source;
      const source = provider?.source ?? `${parent}/x`;
      this.r.link(source, id, "state-result");
      for (const input of state.inputs ?? [])
        this.r.link(this.id(input), id, "shared", input.title);
    }
  }
}
