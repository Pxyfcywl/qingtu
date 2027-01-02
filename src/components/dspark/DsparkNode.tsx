import { createContext, Fragment, memo, useContext, useEffect, useId } from 'react';
import { Handle, Position, useUpdateNodeInternals, type NodeProps } from '@xyflow/react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import Formula from '../Formula';
import {
  shapeLatex,
  type ExplorerFlowNode,
  type RepeatDefinition,
  type TensorItem,
} from '../../domain/dspark-graph';

export const TensorInteraction = createContext<{
  select: (id: string) => void;
  toggle: (id: string) => void;
  iteration: (id: string, value: number) => void;
  toggleUnroll: (id: string) => void;
}>({
  select: () => {},
  toggle: () => {},
  iteration: () => {},
  toggleUnroll: () => {},
});

function TensorMath({
  latex,
  className = '',
  label,
}: {
  latex: string;
  className?: string;
  label?: string;
}) {
  return (
    <span className={`tensor-math ${className}`} data-latex={latex} aria-label={label}>
      <Formula latex={'\\displaystyle ' + latex} inline />
    </span>
  );
}

function mathTextParts(text: string) {
  return text
    .split(/(\$\$[\s\S]+?\$\$|\$[^$\n]+?\$)/g)
    .filter(Boolean)
    .map((value) => {
      const delimiter = value.startsWith('$$') ? 2 : value.startsWith('$') ? 1 : 0;
      return delimiter
        ? { latex: value.slice(delimiter, -delimiter), text: '' }
        : { latex: '', text: value };
    });
}

function TensorText({ text }: { text: string }) {
  return (
    <>
      {mathTextParts(text).map((part, i) => (
        <Fragment key={i}>{part.latex ? <TensorMath latex={part.latex} /> : part.text}</Fragment>
      ))}
    </>
  );
}

function EndpointPreview({ item }: { item: TensorItem }) {
  const B = item.batchPreview?.B ?? item.axes.find((a) => a.symbol === 'b')?.size ?? 1;
  const T =
    item.batchPreview?.T ??
    item.axes.find((a) => a.symbol === 't' || a.symbol === 's')?.size ??
    4;
  const batches = Array.from({ length: Math.min(B, 2) }, (_, b) => b);
  const tokens = Array.from({ length: Math.min(T, 4) }, (_, t) => t);

  if (item.endpoint === 'tokens') {
    return (
      <div className="tensor-endpoint-preview" aria-label="输入批次与 token 排列">
        <p>
          <b>{B}</b> 组序列 <span>×</span> 每组 <b>{T}</b> 个 token
        </p>
        <div className="tensor-token-batches">
          {batches.map((b) => (
            <div key={b}>
              <span className="tensor-batch-label">
                序列 {b + 1}
                <small>b={b}</small>
              </span>
              <div>
                {tokens.map((t) => (
                  <span className="tensor-token-pill" key={t} title={`token 编号 I[${b},${t}]`}>
                    <TensorMath latex={`I_{${b},${t}}`} />
                    <small>t={t}</small>
                  </span>
                ))}
                {T > 4 && <span className="tensor-token-more">…</span>}
              </div>
            </div>
          ))}
        </div>
        {B > 2 && <small className="tensor-endpoint-more">… 共 {B} 组序列</small>}
      </div>
    );
  }

  const vocabulary = item.axes.at(-1)?.size ?? 0;
  return (
    <div className="tensor-endpoint-preview tensor-logits-preview" aria-label="每个 token 的词表分数向量">
      <p>
        每个词位置 <span>→</span> <b>{vocabulary.toLocaleString('en-US')}</b> 个词表分数
      </p>
      <div className="tensor-logits-batches">
        {batches.map((b) => (
          <div key={b}>
            <span className="tensor-batch-label">
              序列 {b + 1}
              <small>b={b}</small>
            </span>
            {tokens.slice(0, 3).map((t) => (
              <div className="tensor-logits-row" key={t}>
                <span>t={t}</span>
                <div>
                  <TensorMath latex={String.raw`[\ell_{${b},${t},0},\ \ell_{${b},${t},1},\ \ldots]`} />
                </div>
              </div>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}

function RepeatGuide({
  id,
  repeat,
  path,
  frame,
  onChange,
  onToggleUnroll,
}: {
  id: string;
  repeat: RepeatDefinition;
  path?: string;
  frame?: { x: number; y: number; width: number; height: number };
  onChange: (id: string, layer: number) => void;
  onToggleUnroll: (id: string) => void;
}) {
  const marker = useId().replace(/:/g, '');
  const step = repeat.step ?? 1;
  const count = (repeat.end - repeat.start + 1) / step;
  const unit = repeat.unit === 'step' ? '步' : repeat.unit === 'token' ? 'token' : '层';

  return (
    <>
      {!repeat.unrolled && (path || frame) && (
        <svg
          className="tensor-repeat-arrow"
          aria-label={`本${unit}输出作为下一${unit}输入`}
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
        style={frame && !repeat.unrolled ? { top: frame.y + 16 } : { top: 96 }}
        aria-label="重复层说明"
        onClick={(e) => e.stopPropagation()}
        onDoubleClick={(e) => e.stopPropagation()}
      >
        <span className="tensor-repeat-kicker">{repeat.unit ? 'INFERENCE LOOP' : 'LAYER LOOP'}</span>
        <strong>
          {repeat.unrolled ? '已串联展开' : '重复'} <b>{count}</b> {repeat.unrolled ? unit : '次'}
        </strong>
        <p>
          第 {repeat.start}–{repeat.end} {unit}
        </p>

        {!repeat.unrolled ? (
          <>
            <p>
              当前第 {repeat.iteration} {unit}，完成后
              {repeat.iteration + step > repeat.end
                ? '向下退出'
                : `沿左侧回接；后续 ${Math.floor((repeat.end - repeat.iteration) / step)} ${unit}`}
              。
            </p>
            <label>
              查看其中一{unit}
              <select
                aria-label={`循环查看${unit}`}
                value={repeat.iteration}
                onClick={(e) => e.stopPropagation()}
                onChange={(e) => onChange(repeat.selectionId ?? id, Number(e.target.value))}
              >
                {Array.from({ length: count }, (_, i) => repeat.start + i * step).map((val) => (
                  <option key={val} value={val}>
                    第 {val} {unit}
                  </option>
                ))}
              </select>
            </label>
          </>
        ) : (
          <p>
            第 {repeat.start}–{repeat.end} {unit}已依次展开串联，右侧共享母线只读并联接入每一{unit}。
          </p>
        )}

        {repeat.supportsUnroll && (
          <button
            type="button"
            className="tensor-unroll-btn"
            onClick={(e) => {
              e.stopPropagation();
              onToggleUnroll(id);
            }}
          >
            {repeat.unrolled ? `合并为单${unit}循环 ×${count}` : `展开全部 ${count} ${unit}串联`}
          </button>
        )}

        <p className="tensor-repeat-footnote">
          {repeat.footnote ?? `各${unit}使用独立权重`}
          <br />第 {repeat.end} {unit}完成后退出
        </p>
        {repeat.note && <p className="tensor-repeat-special">{repeat.note}</p>}
      </aside>
    </>
  );
}

function operationRole(item: TensorItem): string {
  if (item.endpoint === 'tokens') return '模型输入';
  if (item.endpoint === 'logits') return '模型输出';
  if (item.continuation) return item.continuation;
  if (item.role) return item.role;
  if (item.children) return '模块';
  return '计算';
}

export default memo(function DsparkNode({ id, data }: NodeProps<ExplorerFlowNode>) {
  const { item, group, open, inputs, outputs, trace } = data;
  const actions = useContext(TensorInteraction);
  const update = useUpdateNodeInternals();

  const portSignature = [...inputs, ...outputs].map((port) => port.id + Boolean(port.side)).join(';');
  useEffect(() => {
    update(id);
  }, [id, data.width, data.height, open, portSignature, update]);

  const operator = !item.parent && !!item.isAddOperator;
  const role = operationRole(item);
  const formulas = item.math?.length ? item.math : null;
  const primaryInputs = inputs.filter((p) => !p.side);
  const sideInputs = inputs.filter((p) => p.side);
  const primaryOutputs = outputs.filter((p) => !p.side);
  const sideOutputs = outputs.filter((p) => p.side);

  return (
    <div
      className={[
        'tensor-node',
        `tensor-${item.color}`,
        `tensor-trace-${trace}`,
        open ? 'tensor-container' : '',
        !item.parent ? 'tensor-root-node' : '',
        operator ? 'tensor-root-add' : '',
        item.repeat ? 'tensor-repeat-node' : '',
        item.repeat?.leftLoop && !item.repeat.unrolled ? 'tensor-left-loop' : '',
        sideInputs.some((port) => port.shared) || sideOutputs.length ? 'tensor-has-states' : '',
        item.endpoint ? `tensor-endpoint tensor-endpoint-${item.endpoint}` : '',
        item.phase ? `tensor-phase-${item.phase}` : '',
      ]
        .filter(Boolean)
        .join(' ')}
      data-tensor-node={id}
      data-dspark-node={id}
      data-module={group ? 'true' : 'false'}
      data-expanded={open ? 'true' : 'false'}
      style={{ width: data.width, height: data.height }}
      onClick={(e) => {
        e.stopPropagation();
        actions.select(id);
      }}
      onDoubleClick={(e) => {
        e.stopPropagation();
        // Leaf nodes deliberately do NOT open a detail page ("只是最里面点不进去")
        if (group) actions.toggle(id);
      }}
    >
      {!open &&
        primaryInputs.map((p, i) => (
          <Handle
            key={p.id}
            type="target"
            id={p.id}
            position={Position.Top}
            isConnectable={false}
            style={{ left: ((i + 1) / (primaryInputs.length + 1)) * 100 + '%' }}
            title={p.name}
          />
        ))}
      {sideInputs.map((p, i) => (
        <Handle
          key={p.id}
          type="target"
          id={p.id}
          position={Position.Right}
          isConnectable={false}
          style={{ top: ((i + 1) / (sideInputs.length + sideOutputs.length + 1)) * 100 + '%' }}
          title={p.name}
        />
      ))}
      {sideOutputs.map((p, i) => (
        <Handle
          key={p.id}
          type="source"
          id={p.id}
          position={Position.Right}
          isConnectable={false}
          style={{
            top:
              ((sideInputs.length + i + 1) / (sideInputs.length + sideOutputs.length + 1)) * 100 +
              '%',
          }}
          title={p.name}
        />
      ))}
      {sideInputs.map((p, i) =>
        p.shared ? (
          <button
            key={p.id}
            type="button"
            className="tensor-state-port nodrag nopan"
            onPointerDown={(event) => event.stopPropagation()}
            style={{ top: ((i + 1) / (sideInputs.length + sideOutputs.length + 1)) * 100 + '%' }}
            title={`查看侧输入 ${p.name}`}
            onClick={(event) => {
              event.stopPropagation();
              actions.select(p.tensorId);
            }}
          >
            {p.name}
          </button>
        ) : null
      )}
      {sideOutputs.map((p, i) => (
        <button
          key={p.id}
          type="button"
          className="tensor-state-port nodrag nopan"
          onPointerDown={(event) => event.stopPropagation()}
          style={{
            top:
              ((sideInputs.length + i + 1) / (sideInputs.length + sideOutputs.length + 1)) * 100 +
              '%',
          }}
          title={`查看状态 ${p.name}`}
          onClick={(event) => {
            event.stopPropagation();
            actions.select(p.tensorId);
          }}
        >
          {p.name}
        </button>
      ))}

      {operator ? (
        <span className="tensor-operator-symbol" title={item.title}>
          +
        </span>
      ) : (
        <>
          <div className="tensor-card-header">
            <span className="tensor-kind">{role}</span>
            <strong title={item.title}>{item.title}</strong>
            {group && (
              <button
                type="button"
                className="nodrag nopan"
                aria-label={`${open ? '收起' : '展开'} ${item.title}`}
                title={open ? '收起模块' : '在当前画布展开模块'}
                onClick={(e) => {
                  e.stopPropagation();
                  actions.toggle(id);
                }}
              >
                {open ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
              </button>
            )}
          </div>

          {open ? (
            <>
              <div className="tensor-container-caption">
                {item.formula}
                <span>
                  {item.repeat
                    ? `${(item.repeat.end - item.repeat.start + 1) / (item.repeat.step ?? 1)} 次重复`
                    : `${item.children!.length} 个内部节点`}
                </span>
              </div>
              {item.repeat && (
                <RepeatGuide
                  id={id}
                  repeat={item.repeat}
                  path={data.loopPath}
                  frame={data.loopFrame}
                  onChange={actions.iteration}
                  onToggleUnroll={actions.toggleUnroll}
                />
              )}
            </>
          ) : (
            <>
              {item.endpoint && <EndpointPreview item={item} />}
              {item.repeat && (
                <div className="tensor-repeat-summary">
                  <span>
                    ↻ {item.repeat.bounded ? '≤' : '×'}{' '}
                    {(item.repeat.end - item.repeat.start + 1) / (item.repeat.step ?? 1)}
                  </span>
                  <small>{item.repeat.footnote ?? '每层独立权重'}</small>
                </div>
              )}
              {!!item.parent && !item.endpoint && (
                <div className="tensor-card-formula">
                  {formulas
                    ? formulas.map((latex, i) => (
                        <span className="tensor-formula-line" key={i}>
                          <TensorMath latex={latex} />
                        </span>
                      ))
                    : item.formula}
                </div>
              )}
              {!!item.parent && item.note && item.note !== item.formula && (
                <p className="tensor-card-note">
                  <TensorText text={item.note} />
                </p>
              )}
              <div className="tensor-output-tags" data-output-count={outputs.length}>
                {primaryOutputs.map((p, i) => (
                  <button
                    type="button"
                    className="tensor-output-label nodrag nopan"
                    key={p.id}
                    data-tensor-tag={p.tensorId}
                    style={{
                      left: ((i + 1) / (primaryOutputs.length + 1)) * 100 + '%',
                      maxWidth:
                        (primaryOutputs.length === 1 ? 90 : 90 / (primaryOutputs.length + 1)) + '%',
                    }}
                    onClick={(e) => {
                      e.stopPropagation();
                      actions.select(p.tensorId);
                    }}
                    title={`查看张量 ${p.name}`}
                  >
                    <b>{p.name}</b>
                  </button>
                ))}
                <span className="tensor-shape" aria-label={`张量形状 ${item.shape}`}>
                  {group && primaryOutputs.length > 1 ? (
                    `${primaryOutputs.length} 路输出`
                  ) : item.symbolicShape || item.axes.length || item.shape === '标量' ? (
                    <TensorMath latex={shapeLatex(item)} />
                  ) : null}
                </span>
              </div>
            </>
          )}
        </>
      )}

      {!open &&
        !item.continuation &&
        primaryOutputs.map((p, i) => (
          <Handle
            key={p.id}
            type="source"
            id={p.id}
            position={Position.Bottom}
            isConnectable={false}
            style={{ left: ((i + 1) / (primaryOutputs.length + 1)) * 100 + '%' }}
            title={p.name}
          />
        ))}
    </div>
  );
});
