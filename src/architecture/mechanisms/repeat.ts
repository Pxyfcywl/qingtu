import { Recipe, hiddenAxes, type Terminal } from "./recipe";

function composition(first: number, last: number) {
  if (first === last) return `F_{${first}}`;
  if (last === first + 1) return `F_{${last}}\\circ F_{${first}}`;
  return `F_{${last}}\\circ\\cdots\\circ F_{${first}}`;
}

export function repeatLayers(
  r: Recipe,
  id: string,
  title: string,
  start: number,
  end: number,
  iteration: number,
  buildLayer: (id: string, parent: string, index: number) => Terminal,
  options: { parent?: string; layerPrefix?: string; dependencies?: string[]; leftLoop?: boolean; selectionId?: string } = {},
): Terminal {
  const bodyId = `${options.layerPrefix ?? id}/layer${iteration}`;
  const terminal = r.group(
    id,
    options.parent,
    title,
    hiddenAxes(r.dims),
    `相同结构依次执行 ${end - start + 1} 次；每层拥有独立权重与缓存`,
    (input) => {
      const layer = buildLayer(bodyId, id, iteration - 1);
      r.model.items.get(layer.entry)!.name = `H_${iteration - 1}`;
      r.model.items.get(layer.exit)!.name = `H_${iteration}`;
      r.model.items.get(layer.exit)!.phase = "iteration";
      r.link(input, layer.entry);
      return layer.exit;
    },
    options.dependencies,
  );
  const group = r.model.items.get(id)!;
  group.repeat = {
    start,
    end,
    iteration,
    bodyId,
    initial: `H_${start - 1}`,
    current: `H_${iteration - 1}`,
    next: `H_${iteration}`,
    result: `H_${end}`,
    leftLoop: options.leftLoop,
    selectionId: options.selectionId,
  };
  const input = r.model.items.get(terminal.entry)!,
    output = r.model.items.get(terminal.exit)!;
  input.name = `H_${iteration - 1}`;
  input.phase = iteration === start ? "initial" : "iteration";
  input.title = iteration === start ? "首次进入本段" : "进入当前层";
  input.role = "循环入口";
  input.math = [`H_{${start - 1}}`];
  input.note = `上游隐藏状态作为第 ${start} 层的输入。`;
  input.element = (indices) => `H_{${start - 1}}[${indices.join(",")}]`;
  if (iteration > start) {
    input.role = "循环输入";
    input.math = [
      `H_{${iteration - 1}}=(${composition(start, iteration - 1)})(H_{${start - 1}})`,
    ];
    input.note = `从首次输入开始，已通过前 ${iteration - start} 层，当前查看第 ${iteration} 层。`;
    input.element = (indices) =>
      `(${composition(start, iteration - 1)})(H_{${start - 1}})[${indices.join(",")}]`;
  }
  output.name = `H_${end}`;
  output.phase = "result";
  output.title = "本段循环完成";
  output.role = "循环结果";
  output.math =
    iteration === end
      ? [`H_{${end}}=F_{${end}}(H_{${end - 1}})`]
      : [`H_{${end}}=(${composition(iteration + 1, end)})(H_{${iteration}})`];
  output.note = `完整执行第 ${start}–${end} 层后，交给下一模块。当前层之后还有 ${end - iteration} 层。`;
  output.element = (indices) =>
    iteration === end
      ? `H_{${end}}[${indices.join(",")}]`
      : `(${composition(iteration + 1, end)})(H_{${iteration}})[${indices.join(",")}]`;
  return terminal;
}
