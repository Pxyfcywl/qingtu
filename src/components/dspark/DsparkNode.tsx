import { createContext, memo, useContext, useEffect } from 'react';
import { Handle, Position, useUpdateNodeInternals, type Node, type NodeProps } from '@xyflow/react';
import Formula from '../Formula';
import type {
  FormulaCardData,
  LoopFrameData,
  StageOvalData,
  VarCardData,
} from '../../domain/dspark-graph';

export const SchematicInteraction = createContext<{
  onSelect: (id: string) => void;
  onOpenModal: (id: string) => void;
}>({
  onSelect: () => {},
  onOpenModal: () => {},
});

export function SchematicMath({
  latex,
  display = true,
  className = '',
}: {
  latex: string;
  display?: boolean;
  className?: string;
}) {
  const full = display ? `\\displaystyle ${latex}` : latex;
  return (
    <span className={`dspark-katex ${className}`} data-latex={latex}>
      <Formula latex={full} inline />
    </span>
  );
}

// 1. Top Stretched Colored Mechanism Oval
export const StageOvalNode = memo(function StageOvalNode({
  data,
}: NodeProps<Node<StageOvalData>>) {
  return (
    <div
      className={`dspark-stage-oval tone-${data.tone}`}
      data-stage-oval={data.title}
    >
      <span className="dspark-stage-oval-title">{data.title}</span>
      <div
        className="dspark-stage-column-tint"
        style={{ height: data.guideHeight }}
        aria-hidden="true"
      />
    </div>
  );
});

// 2. Outer ×5 / ×7 Loop Frame
export const LoopFrameNode = memo(function LoopFrameNode({
  data,
}: NodeProps<Node<LoopFrameData>>) {
  return (
    <div
      className={`dspark-loop-frame tone-${data.tone}`}
      data-loop-frame={data.badge}
    >
      <div className="dspark-loop-header">
        <span className="dspark-loop-subtitle">
          <SchematicMath latex={data.subtitleLatex} display={false} />
        </span>
        <span className="dspark-loop-badge">{data.badge}</span>
      </div>
    </div>
  );
});

// 3. Soft-Rounded Variable Card (Variable Name + KaTeX Shape + Optional Dashed Rename)
export const VarCardNode = memo(function VarCardNode({
  id,
  data,
}: NodeProps<Node<VarCardData>>) {
  const actions = useContext(SchematicInteraction);
  const update = useUpdateNodeInternals();
  const portSig = `${data.inPorts.join(',')}|${data.outPorts.join(',')}`;

  useEffect(() => {
    update(id);
  }, [id, portSig, update]);

  return (
    <div
      className={[
        'dspark-var-card',
        `trace-${data.trace}`,
        data.isWeight ? 'is-weight' : '',
        data.aliasTo ? 'has-alias' : '',
      ]
        .filter(Boolean)
        .join(' ')}
      data-var-node={id}
      data-dspark-node={id}
      title="单击高亮依赖流向 · 双击查看变量说明"
      onClick={(e) => {
        e.stopPropagation();
        actions.onSelect(id);
      }}
      onDoubleClick={(e) => {
        e.stopPropagation();
        actions.onOpenModal(id);
      }}
    >
      {data.inPorts.map((pid) => (
        <Handle
          key={pid}
          type="target"
          id={pid}
          position={Position.Left}
          isConnectable={false}
          style={{ top: '50%' }}
        />
      ))}

      <div className="dspark-var-main-row">
        <div className="dspark-var-name-wrap">
          <code className="dspark-var-name">{data.name}</code>
          {data.isWeight && <span className="dspark-var-weight-tag">冻结</span>}
        </div>
        <span className="dspark-var-shape">
          <SchematicMath latex={data.shapeLatex} display={false} />
        </span>
      </div>

      {data.aliasTo && (
        <div className="dspark-var-alias-row">
          <span className="dspark-var-alias-arrow" aria-hidden="true">
            ┄▸
          </span>
          <code className="dspark-var-alias-name">{data.aliasTo}</code>
          {data.aliasShapeLatex && (
            <span className="dspark-var-shape">
              <SchematicMath latex={data.aliasShapeLatex} display={false} />
            </span>
          )}
        </div>
      )}

      {data.nextRoundTag && (
        <div className="dspark-var-handover">{data.nextRoundTag}</div>
      )}

      {data.outPorts.map((pid) => (
        <Handle
          key={pid}
          type="source"
          id={pid}
          position={Position.Right}
          isConnectable={false}
          style={{ top: '50%' }}
        />
      ))}
    </div>
  );
});

// 4. Sharp-Cornered Horizontally Divided Pure-Math Formula Box
export const FormulaCardNode = memo(function FormulaCardNode({
  id,
  data,
}: NodeProps<Node<FormulaCardData>>) {
  const actions = useContext(SchematicInteraction);
  const update = useUpdateNodeInternals();
  const portSig = `${data.inPorts.join(',')}|${data.outPorts.join(',')}`;

  useEffect(() => {
    update(id);
  }, [id, portSig, update]);

  return (
    <div
      className={[
        'dspark-formula-card',
        `trace-${data.trace}`,
        data.lowerLatex ? 'is-divided' : '',
      ]
        .filter(Boolean)
        .join(' ')}
      data-formula-node={id}
      data-dspark-node={id}
      title="单击高亮依赖流向 · 双击查看公式与参数说明"
      onClick={(e) => {
        e.stopPropagation();
        actions.onSelect(id);
      }}
      onDoubleClick={(e) => {
        e.stopPropagation();
        actions.onOpenModal(id);
      }}
    >
      {data.inPorts.map((pid, idx) => (
        <Handle
          key={pid}
          type="target"
          id={pid}
          position={Position.Left}
          isConnectable={false}
          className={pid === 'in:loopback' ? 'is-loopback-handle' : ''}
          style={{ top: `${((idx + 1) / (data.inPorts.length + 1)) * 100}%` }}
        />
      ))}

      <div className="dspark-formula-upper">
        <SchematicMath latex={data.upperLatex} display={true} />
      </div>

      {data.lowerLatex && (
        <div className="dspark-formula-lower">
          <SchematicMath latex={data.lowerLatex} display={false} />
        </div>
      )}

      {data.outPorts.map((pid, idx) => (
        <Handle
          key={pid}
          type="source"
          id={pid}
          position={Position.Right}
          isConnectable={false}
          style={{
            top:
              data.outPorts.length === 1
                ? '50%'
                : `${((idx + 1) / (data.outPorts.length + 1)) * 100}%`,
          }}
        />
      ))}
    </div>
  );
});
