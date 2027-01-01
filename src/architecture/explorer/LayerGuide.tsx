import type { TensorItem } from "./graph-types";
export default function LayerGuide({ id, item, onChange }: {
  id: string;
  item: TensorItem;
  onChange: (id: string, layer: number) => void;
}) {
  const view = item.layerView!;
  if (view.start === view.end)
    return null;
  return <aside className="tensor-layer-guide nodrag nopan" onClick={event => event.stopPropagation()} onDoubleClick={event => event.stopPropagation()}>
  <label>定位具体层
   <select aria-label={`循环查看 ${view.label} 层`} value={view.selected} onChange={event => onChange(id, Number(event.target.value))}>
    {Array.from({ length: view.end - view.start + 1 }, (_, offset) => view.start + offset).map(layer => <option key={layer} value={layer}>第 {layer} 层</option>)}
   </select>
  </label>
  <small>第 {view.start}–{view.end} 层，按图中分段执行</small>
 </aside>;
}
