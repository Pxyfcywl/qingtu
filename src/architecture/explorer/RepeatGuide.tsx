import { useId } from "react";
import type { RepeatDefinition } from "./graph-types";
import TensorMath from "./TensorMath";

export default function RepeatGuide({
  id,
  repeat,
  path,
  frame,
  label,
  header,
  onChange,
}: {
  id: string;
  repeat: RepeatDefinition;
  path?: string;
  frame?: { x: number; y: number; width: number; height: number };
  label?: string;
  header?: boolean;
  onChange: (id: string, layer: number) => void;
}) {
  const marker = useId().replace(/:/g, "");
  const step = repeat.step ?? 1, count = (repeat.end - repeat.start + 1) / step;
  const unit = repeat.unit === "step" ? "步" : repeat.unit === "token" ? "token" : "层";
  return (
    <>
      {(path || frame) && (
        <svg
          className="tensor-repeat-arrow"
          aria-label={step > 1 ? "本组输出沿左侧回接下一组输入" : `本${unit}输出作为下一${unit}输入`}
          width="100%"
          height="100%"
        >
          <defs>
            <marker
              id={marker}
              viewBox="0 0 10 10"
              refX="8"
              refY="5"
              markerWidth="7"
              markerHeight="7"
              orient="auto"
            >
              <path d="M 0 0 L 10 5 L 0 10 z" fill="#c87b20" />
            </marker>
          </defs>
          {frame && <rect {...frame} rx="12" className="tensor-loop-frame" />}
          {path && <path d={path} markerEnd={`url(#${marker})`} />}
        </svg>
      )}
      <aside
        className="tensor-repeat-guide nodrag nopan"
        style={header ? { top: 96 } : frame ? { top: frame.y + 16 } : undefined}
        aria-label="重复层说明"
        onClick={event=>event.stopPropagation()}
        onDoubleClick={event=>event.stopPropagation()}
      >
        <span className="tensor-repeat-kicker">{repeat.unit ? "INFERENCE LOOP" : "LAYER LOOP"}</span>
        <strong>
          {repeat.bounded ? "最多重复" : step > 1 ? "整组重复" : "重复"} <b>{count}</b> 次
        </strong>
        <p>
          第 {repeat.start}–{repeat.end} {unit}
        </p>
        {!repeat.leftLoop && <><div className="tensor-repeat-phase phase-initial">
          <small>首次输入</small>
          <TensorMath latex={`H_{${repeat.start - 1}}`} />
        </div>
        <div className="tensor-repeat-phase phase-iteration">
          <small>后续每层</small>
          <TensorMath latex="H_l\longrightarrow\text{下一层输入}" />
        </div>
        <div className="tensor-repeat-phase phase-result">
          <small>循环结束</small>
          <TensorMath latex={`H_{${repeat.end}}`} />
        </div>
        </>}
        {repeat.leftLoop && <p>当前第 {repeat.unit ? repeat.iteration : (repeat.iteration - repeat.start) / step + 1} {step > 1 ? "组" : unit}，完成后{repeat.iteration + step > repeat.end ? "向下退出" : `沿左侧回接；后续 ${Math.floor((repeat.end - repeat.iteration) / step)} ${step > 1 ? "组" : unit}`}。</p>}
        <label>
          {step > 1 ? "查看其中一组" : `查看其中一${unit}`}
          <select
            aria-label={repeat.label ? `循环查看 ${repeat.label} ${unit}` : label ? `循环查看 ${label} ${step > 1 ? "组" : unit}` : step > 1 ? "循环查看 主干 组" : `循环查看 ${id.endsWith("/delta") ? "递归" : id.endsWith("/moe") ? "MoE" : id.endsWith("/dense") ? "稠密" : id.endsWith("encoder") ? "编码器" : id.endsWith("decoder") ? "解码器" : id.endsWith("hash") ? "Hash" : "主干"} 层`}
            value={repeat.iteration}
            onClick={(e) => e.stopPropagation()}
            onChange={(e) => onChange(repeat.selectionId ?? id, Number(e.target.value))}
          >
            {Array.from(
              { length: count },
              (_, i) => repeat.start + i * step,
            ).map((layer) => (
              <option key={layer} value={layer}>
                {step > 1 ? `第 ${(layer - repeat.start) / step + 1} 组 · ${layer}–${layer + step - 1} 层` : `第 ${layer} ${unit}`}
              </option>
            ))}
          </select>
        </label>
        <p className="tensor-repeat-footnote">
          {repeat.footnote ?? "各层使用独立权重与缓存"}
          <br />{repeat.bounded ? "遇 EOS 或达到上限退出" : `第 ${repeat.end} ${unit}完成后退出`}
        </p>
        {repeat.note && <p className="tensor-repeat-special">{repeat.note}</p>}
      </aside>
    </>
  );
}
