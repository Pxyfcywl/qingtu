import type { Axis } from "../explorer/graph-types";
import { Recipe, type Terminal } from "./recipe";
export type LayerPlan = {
  id: string;
  title: string;
  start: number;
  end: number;
  step?: number;
  note?: string;
  parts?: (start: number, end: number) => LayerPlan[];
};
type LayoutOptions = {
  axes: Axis[];
  key: string;
  label: string;
  layers?: Record<string, number>;
  layerId: (layer: number) => string;
  buildLayer: (id: string, parent: string, index: number) => Terminal;
  footnote?: string;
  dependencies?: (start: number, end: number) => string[];
};
/** A finite diagram of a layer schedule. Repeated bodies retain concrete layer IDs. */
export function layerLayout(r: Recipe, plan: LayerPlan, options: LayoutOptions, parent?: string): Terminal {
  const { start, end } = plan;
  if (start === end && !plan.parts && parent) {
    const terminal = options.buildLayer(options.layerId(start), parent, start - 1);
    r.model.items.get(options.layerId(start))!.layerSpan = { start, end };
    r.model.items.get(terminal.entry)!.name = `H_${start - 1}`;
    r.model.items.get(terminal.exit)!.name = `H_${start}`;
    return terminal;
  }
  const requestedLayers = [...r.requested].flatMap(path => {
    const match = path.match(/\/layer(\d+)(?:\/|$)/);
    if (!match)
      return [];
    const layer = Number(match[1]);
    return layer >= start && layer <= end && path.startsWith(options.layerId(layer)) ? [layer] : [];
  });
  if (requestedLayers.length)
    r.requested.add(plan.id);
  const preferred = options.layers?.[options.key];
  const selected = preferred !== undefined && preferred >= start && preferred <= end
    ? preferred : requestedLayers.length ? Math.min(...requestedLayers) : start;
  const step = plan.step ?? (plan.parts ? end - start + 1 : 1);
  const current = start + Math.floor((selected - start) / step) * step;
  const currentEnd = Math.min(end, current + step - 1);
  const count = (end - start + 1) / step;
  const repeated = count > 1;
  let bodyIds: string[] = [];
  const terminal = r.group(plan.id, parent, plan.title, options.axes, plan.note ?? (repeated ? `每组 ${step} 层，依次执行 ${count} 组` : `按顺序执行第 ${start}–${end} 层`), input => {
    let previous = input;
    if (plan.parts) {
      for (const child of plan.parts(current, currentEnd)) {
        const part = layerLayout(r, child, options, plan.id);
        r.link(previous, part.entry);
        previous = part.exit;
        bodyIds.push(r.model.items.get(part.entry)!.parent!);
      }
    }
    else {
      const id = options.layerId(selected);
      const layer = options.buildLayer(id, plan.id, selected - 1);
      r.model.items.get(layer.entry)!.name = `H_${selected - 1}`;
      r.model.items.get(layer.exit)!.name = `H_${selected}`;
      r.model.items.get(layer.exit)!.phase = "iteration";
      r.link(previous, layer.entry);
      previous = layer.exit;
      bodyIds = [id];
    }
    return previous;
  }, options.dependencies?.(start, end));
  const group = r.model.items.get(plan.id)!;
  group.layerSpan = { start, end };
  group.layerView = { start, end, selected, step: repeated ? step : 1, key: options.key, label: parent ? plan.title : options.label };
  if (repeated)
    group.repeat = {
      start, end, iteration: current, step, bodyId: bodyIds[0] ?? "", bodyIds,
      initial: `H_${start - 1}`, current: `H_${current - 1}`, next: `H_${currentEnd}`, result: `H_${end}`,
      leftLoop: true, note: plan.note, footnote: options.footnote,
    };
  const entry = r.model.items.get(terminal.entry)!;
  entry.name = `H_${current - 1}`;
  entry.phase = current === start ? "initial" : "iteration";
  entry.role = "循环入口";
  entry.title = `第 ${current}–${currentEnd} 层输入`;
  entry.math = [`H_{${current - 1}}`];
  entry.note = current === start ? `上游状态进入第 ${start} 层。` : `前 ${current - start} 层完成后，进入当前展示的层组。`;
  const output = r.model.items.get(terminal.exit)!;
  output.name = `H_${end}`;
  output.phase = "result";
  output.role = "循环结果";
  output.title = `第 ${end} 层完成`;
  output.math = [`H_{${end}}`];
  output.note = `完整执行第 ${start}–${end} 层后交给下一模块。${options.footnote ?? "每层权重和推理状态按实际层号归属。"}`;
  return terminal;
}
export const layerPart = (id: string, start: number, end: number, title: string, note?: string): LayerPlan => ({ id, start, end, title, note });
