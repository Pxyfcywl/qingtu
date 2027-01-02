import { createContext, memo, useContext, useEffect, useId } from 'react';
import { Handle, Position, useUpdateNodeInternals, type NodeProps } from '@xyflow/react';
import { ChevronDown, ChevronRight, Code2, Maximize2 } from 'lucide-react';
import Formula from '../Formula';
import type { DsparkFlowNode } from '../../domain/dspark-graph';

export interface DsparkNodeActions {
  select: (id: string) => void;
  toggleExpand: (id: string) => void;
  focusScope: (id: string) => void;
  openDetail: (id: string) => void;
  setIteration: (unit: '层' | '步', index: number) => void;
  toggleUnroll5Layers: () => void;
}

export const DsparkInteractionContext = createContext<DsparkNodeActions>({
  select: () => {},
  toggleExpand: () => {},
  focusScope: () => {},
  openDetail: () => {},
  setIteration: () => {},
  toggleUnroll5Layers: () => {},
});

export default memo(function DsparkNode({ id, data }: NodeProps<DsparkFlowNode>) {
  const actions = useContext(DsparkInteractionContext);
  const updateNodeInternals = useUpdateNodeInternals();
  const markerId = useId().replace(/:/g, '');
  const {
    item,
    isRootLevel,
    group,
    open,
    width,
    height,
    inputs,
    outputs,
    trace,
    loopPath,
    loopFrame,
  } = data;

  const primaryInputs = inputs.filter((p) => !p.side);
  const leftInputs = inputs.filter((p) => p.side && p.id.startsWith('left-in:'));
  const rightInputs = inputs.filter((p) => p.side && !p.id.startsWith('left-in:'));

  const primaryOutputs = outputs.filter((p) => !p.side);
  const leftOutputs = outputs.filter((p) => p.side && p.id.startsWith('left-out:'));
  const rightOutputs = outputs.filter((p) => p.side && !p.id.startsWith('left-out:'));

  const portSig = [...inputs, ...outputs].map((p) => p.id).join('|');
  useEffect(() => {
    updateNodeInternals(id);
  }, [id, width, height, open, portSig, updateNodeInternals]);

  const rightTotal = rightInputs.length + rightOutputs.length;
  const leftTotal = leftInputs.length + leftOutputs.length;

  const renderHandles = () => (
    <>
      {!open &&
        primaryInputs.map((p, i) => (
          <Handle
            key={p.id}
            type="target"
            id={p.id}
            position={Position.Top}
            isConnectable={false}
            style={{ left: `${((i + 1) / (primaryInputs.length + 1)) * 100}%` }}
          />
        ))}
      {!open &&
        primaryOutputs.map((p, i) => (
          <Handle
            key={p.id}
            type="source"
            id={p.id}
            position={Position.Bottom}
            isConnectable={false}
            style={{ left: `${((i + 1) / (primaryOutputs.length + 1)) * 100}%` }}
          />
        ))}
      {leftInputs.map((p, i) => (
        <Handle
          key={p.id}
          type="target"
          id={p.id}
          position={Position.Left}
          isConnectable={false}
          style={{ top: `${((i + 1) / (leftTotal + 1)) * 100}%` }}
        />
      ))}
      {leftOutputs.map((p, i) => (
        <Handle
          key={p.id}
          type="source"
          id={p.id}
          position={Position.Left}
          isConnectable={false}
          style={{ top: `${((leftInputs.length + i + 1) / (leftTotal + 1)) * 100}%` }}
        />
      ))}
      {rightInputs.map((p, i) => (
        <Handle
          key={p.id}
          type="target"
          id={p.id}
          position={Position.Right}
          isConnectable={false}
          style={{ top: `${((i + 1) / (rightTotal + 1)) * 100}%` }}
        />
      ))}
      {rightOutputs.map((p, i) => (
        <Handle
          key={p.id}
          type="source"
          id={p.id}
          position={Position.Right}
          isConnectable={false}
          style={{ top: `${((rightInputs.length + i + 1) / (rightTotal + 1)) * 100}%` }}
        />
      ))}
    </>
  );

  // 1. Circular Operator Node (+ / ⊙)
  if (item.kind === 'operator') {
    return (
      <div
        className={`dspark-op-circle nodrag nopan tone-${item.tone} trace-${trace}`}
        data-dspark-node={id}
        title={`${item.title}: ${item.tensorName}`}
        onClick={(e) => {
          e.stopPropagation();
          actions.select(id);
        }}
        onDoubleClick={(e) => {
          e.stopPropagation();
          actions.openDetail(id);
        }}
      >
        {renderHandles()}
        <span>{item.operatorSymbol ?? '+'}</span>
      </div>
    );
  }

  // 2. Expanded In-Place Module Container
  if (open) {
    const shortFile = item.source.file.split('/').slice(-2).join('/');
    return (
      <div
        className={`dspark-tensor-node is-container tone-${item.tone} trace-${trace}`}
        data-dspark-node={id}
        data-expanded="true"
        onClick={(e) => {
          e.stopPropagation();
          actions.select(id);
        }}
      >
        {renderHandles()}

        {(loopFrame || loopPath) && (
          <svg className="dspark-loop-svg" width="100%" height="100%" aria-hidden="true">
            <defs>
              <marker
                id={markerId}
                viewBox="0 0 10 10"
                refX="8"
                refY="5"
                markerWidth="6.5"
                markerHeight="6.5"
                orient="auto"
              >
                <path d="M 0 0 L 10 5 L 0 10 z" fill="#c87b20" />
              </marker>
            </defs>
            {loopFrame && <rect {...loopFrame} rx="11" className="dspark-loop-rect" />}
            {loopPath && <path d={loopPath} className="dspark-loop-path" markerEnd={`url(#${markerId})`} />}
          </svg>
        )}

        <div className="tensor-container-header nodrag nopan" onClick={(e) => e.stopPropagation()}>
          <span className="tensor-role-badge">{item.role}</span>
          <strong title={item.title}>{item.title}</strong>
          <code className="container-file-tag">{shortFile}</code>

          <div className="container-header-controls">
            <button
              type="button"
              className="container-icon-btn"
              title="独立聚焦此模块"
              aria-label={`聚焦 ${item.title}`}
              onClick={() => actions.focusScope(id)}
            >
              <Maximize2 size={13} />
            </button>
            <button
              type="button"
              className="container-icon-btn"
              title="查看源码实现"
              aria-label={`查看源码 ${item.title}`}
              onClick={() => actions.openDetail(id)}
            >
              <Code2 size={13} />
            </button>
            <button
              type="button"
              className="container-icon-btn is-chevron"
              title="收起模块"
              aria-label={`收起 ${item.title}`}
              onClick={() => actions.toggleExpand(id)}
            >
              <ChevronDown size={15} />
            </button>
          </div>
        </div>

        {item.repeat && (
          <div className="tensor-container-subbar nodrag nopan" onClick={(e) => e.stopPropagation()}>
            {item.repeat.supportsUnroll && (
              <div className="container-pill-switch" role="group" aria-label="5层结构展示切换">
                <button
                  type="button"
                  aria-pressed={!item.repeat.unrolled}
                  onClick={() => {
                    if (item.repeat?.unrolled) actions.toggleUnroll5Layers();
                  }}
                >
                  单层循环 ×5
                </button>
                <button
                  type="button"
                  aria-pressed={!!item.repeat.unrolled}
                  onClick={() => {
                    if (!item.repeat?.unrolled) actions.toggleUnroll5Layers();
                  }}
                >
                  5层串联母线
                </button>
              </div>
            )}

            {!item.repeat.unrolled && (
              <div className="container-iter-pills" role="group" aria-label={`切换${item.repeat.unit}`}>
                {Array.from({ length: item.repeat.count }, (_, idx) => (
                  <button
                    key={idx}
                    type="button"
                    aria-pressed={item.repeat!.activeIndex === idx}
                    onClick={() => actions.setIteration(item.repeat!.unit, idx)}
                  >
                    {item.repeat!.unit === '层' ? `L${idx}` : `k=${idx}`}
                  </button>
                ))}
              </div>
            )}

            <span className="container-subnote-text">
              {item.repeat.unrolled
                ? '右侧 C_target 只读并联注入 L0..L4 K/V · 草稿流 h 逐层串行'
                : `↻ ×${item.repeat.count} · ${item.repeat.summary}`}
            </span>
          </div>
        )}
      </div>
    );
  }

  // 3. Collapsed Module or Leaf Variable / Weight Card
  return (
    <div
      className={[
        'dspark-tensor-node',
        'nodrag',
        'nopan',
        `tone-${item.tone}`,
        `kind-${item.kind}`,
        `trace-${trace}`,
        isRootLevel ? 'is-root-card' : 'is-inner-card',
        item.stopGrad ? 'is-stop-grad' : '',
      ]
        .filter(Boolean)
        .join(' ')}
      data-dspark-node={id}
      data-expanded="false"
      onClick={(e) => {
        e.stopPropagation();
        actions.select(id);
      }}
      onDoubleClick={(e) => {
        e.stopPropagation();
        if (group) actions.toggleExpand(id);
        else actions.openDetail(id);
      }}
    >
      {renderHandles()}

      <div className="tensor-card-meta">
        <span className="tensor-role-badge">{item.role}</span>
        {group ? (
          <button
            type="button"
            className="tensor-expand-btn nodrag nopan"
            aria-label={`展开 ${item.title}`}
            title="在当前画布展开内部结构"
            onClick={(e) => {
              e.stopPropagation();
              actions.toggleExpand(id);
            }}
          >
            <ChevronRight size={14} />
          </button>
        ) : (
          !isRootLevel && (
            <button
              type="button"
              className="tensor-expand-btn is-code-btn nodrag nopan"
              aria-label={`查看源码 ${item.title}`}
              title="查看对应 DeepSpec 源码与公式"
              onClick={(e) => {
                e.stopPropagation();
                actions.openDetail(id);
              }}
            >
              <Code2 size={12} />
            </button>
          )
        )}
      </div>
      <strong className="tensor-card-title" title={item.title}>
        {item.title}
      </strong>

      {/* Root level stays ultra-clean like the old branch; repeat modules show a 1-line loop summary */}
      {item.repeat && (
        <div className="tensor-repeat-pill">
          <b>↻ ×{item.repeat.count}</b>
          <small>{item.repeat.summary}</small>
        </div>
      )}

      {/* Expanded inner variable cards display pure KaTeX math & axis transitions */}
      {!isRootLevel && !group && item.mathLatex.length > 0 && (
        <div className="tensor-math-box">
          {item.mathLatex.map((latex, idx) => (
            <div key={idx} className="tensor-math-line">
              <Formula latex={latex} inline />
            </div>
          ))}
        </div>
      )}

      {!isRootLevel && !group && item.insight && (
        <p className="tensor-insight-line">{item.insight}</p>
      )}

      {/* Bottom Output Port Tags & Color-Coded KaTeX Shape (old branch signature!) */}
      <div className="tensor-output-footer">
        <div className="tensor-port-pills">
          {primaryOutputs.map((p, idx) => (
            <span
              key={p.id}
              className="tensor-output-pill"
              style={
                primaryOutputs.length > 1
                  ? { left: `${((idx + 1) / (primaryOutputs.length + 1)) * 100}%` }
                  : undefined
              }
            >
              {p.name}
            </span>
          ))}
        </div>
        <span className="tensor-shape-badge">
          <Formula latex={item.shapeLatex} inline />
        </span>
      </div>
    </div>
  );
});
