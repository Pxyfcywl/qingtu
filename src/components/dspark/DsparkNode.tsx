import { createContext, memo, useContext } from 'react';
import { Handle, Position, type NodeProps } from '@xyflow/react';
import { ChevronDown, ChevronRight, Flame, Snowflake } from 'lucide-react';
import Formula from '../Formula';
import { displayToken } from '../../domain/dspark-cases';
import type { DsparkFlowNode } from '../../domain/dspark-graph';

export interface DsparkNodeActions {
  select: (id: string) => void;
  toggleExpand: (id: string) => void;
  selectDraftLayer: (layerIdx: number) => void;
}

export const DsparkInteractionContext = createContext<DsparkNodeActions>({
  select: () => {},
  toggleExpand: () => {},
  selectDraftLayer: () => {},
});

function MicroVisual({ node }: { node: DsparkFlowNode['data'] }) {
  const { spec, inferenceCase: inf, trainingCase: trn } = node;
  if (spec.microView === 'dual_bus_5layer') {
    const layers = [0, 1, 2, 3, 4];
    const activeL = spec.layerSelector?.selected ?? 0;
    return (
      <div className="dspark-micro-dualbus" aria-label="5层双流主干微缩拓扑">
        <div className="dualbus-col dualbus-draft-rail">
          <span className="dualbus-tag">草稿串行流 Q + MLP (仅 q_len)</span>
          <div className="dualbus-layers">
            {layers.map((l) => (
              <span key={l} className={`dualbus-layer-chip ${l === activeL ? 'is-active' : ''}`}>
                L{l}
              </span>
            ))}
          </div>
        </div>
        <div className="dualbus-col dualbus-ctx-rail">
          <span className="dualbus-tag">C_target 只读母线 → 5 层 K/V</span>
          <div className="dualbus-taps">
            {layers.map((l) => (
              <span key={l} className="dualbus-tap">
                ⇢ K,V
              </span>
            ))}
          </div>
        </div>
      </div>
    );
  }
  if (spec.microView === 'slot_strip_inference' && inf) {
    return (
      <div className="dspark-micro-slots" aria-label="7步半自回归采样槽位">
        {inf.slots.map((s) => {
          const changed = s.baseTopToken !== s.sampledToken;
          return (
            <div key={s.slotIdx} className={`micro-slot-cell ${changed ? 'is-corrected' : ''}`} title={`槽 ${s.slotIdx}: 前驱 ${displayToken(s.prevToken)} → ${displayToken(s.sampledToken)}`}>
              <small>k={s.slotIdx}</small>
              <strong>{displayToken(s.sampledToken)}</strong>
              {changed && <em>Markov↗</em>}
            </div>
          );
        })}
      </div>
    );
  }
  if (spec.microView === 'confidence_bars' && inf) {
    return (
      <div className="dspark-micro-conf" aria-label="逐位置信度与截断线">
        {inf.slots.map((s) => (
          <div
            key={s.slotIdx}
            className={`micro-conf-col ${s.scheduledForVerify ? 'is-kept' : 'is-dropped'}`}
            title={`槽 ${s.slotIdx}: σ(c)=${s.stepConfidence.toFixed(2)} (${s.scheduledForVerify ? '送检' : '截断跳过'})`}
          >
            <div className="micro-conf-bar-track">
              <div className="micro-conf-bar-fill" style={{ height: `${Math.round(s.stepConfidence * 100)}%` }} />
              {inf.threshold > 0 && (
                <i className="micro-conf-thr-line" style={{ bottom: `${Math.round(inf.threshold * 100)}%` }} />
              )}
            </div>
            <small>{s.stepConfidence.toFixed(2)}</small>
          </div>
        ))}
      </div>
    );
  }
  if (spec.microView === 'verify_strip' && inf) {
    return (
      <div className="dspark-micro-verify" aria-label="目标模型验证结果条">
        {inf.slots.map((s) => (
          <span key={s.slotIdx} className={`micro-verify-chip outcome-${s.outcome}`}>
            <b>{displayToken(s.sampledToken)}</b>
            <i>
              {s.outcome === 'accepted'
                ? '✓'
                : s.outcome === 'rejected'
                  ? '✕'
                  : s.outcome === 'truncated_by_confidence'
                    ? '✂'
                    : '⊘'}
            </i>
          </span>
        ))}
        <span className="micro-verify-chip outcome-bonus" title="保底修正词 / 免费 Bonus 词">
          <b>{displayToken(inf.nextToken)}</b>
          <i>★</i>
        </span>
      </div>
    );
  }
  if (spec.microView === 'loss_bars' && trn) {
    return (
      <div className="dspark-micro-conf" aria-label="位置衰减监督权重">
        {trn.activeSlots.map((s) => (
          <div
            key={s.slotIdx}
            className={`micro-conf-col ${s.evalMask ? 'is-kept' : 'is-dropped'}`}
            title={`槽 ${s.slotIdx} (${displayToken(s.targetToken)}): 权重 w=${s.lossWeight.toFixed(2)}, α*=${s.theoreticalAcceptTarget.toFixed(2)}`}
          >
            <div className="micro-conf-bar-track">
              <div className="micro-conf-bar-fill is-loss" style={{ height: `${Math.round(s.lossWeight * 100)}%` }} />
            </div>
            <small>{s.evalMask ? s.lossWeight.toFixed(2) : '屏蔽'}</small>
          </div>
        ))}
      </div>
    );
  }
  return null;
}

export default memo(function DsparkNode({ id, data }: NodeProps<DsparkFlowNode>) {
  const actions = useContext(DsparkInteractionContext);
  const { spec, open, group, trace, stageActive, stageDimmed, flowOverlay } = data;
  const backwardMode = flowOverlay === 'backward';
  const stopGradNode = backwardMode && (spec.grad === 'frozen' || spec.grad === 'detached');

  return (
    <div
      className={[
        'dspark-node',
        `lane-${spec.lane}`,
        `grad-${spec.grad}`,
        `trace-${trace}`,
        open ? 'is-container-open' : '',
        spec.parent ? 'is-child-node' : '',
        stageActive ? 'is-stage-active' : '',
        stageDimmed ? 'is-stage-dimmed' : '',
        stopGradNode ? 'is-stop-grad' : '',
      ]
        .filter(Boolean)
        .join(' ')}
      style={{ width: data.width, height: data.height }}
      data-dspark-node={id}
      onClick={(e) => {
        e.stopPropagation();
        actions.select(id);
      }}
      onDoubleClick={(e) => {
        e.stopPropagation();
        if (group) actions.toggleExpand(id);
        else actions.select(id);
      }}
    >
      <Handle type="target" id="t-in" position={Position.Top} isConnectable={false} />
      <Handle type="source" id="t-out" position={Position.Top} isConnectable={false} />
      <Handle type="source" id="b-out" position={Position.Bottom} isConnectable={false} />
      <Handle type="target" id="b-in" position={Position.Bottom} isConnectable={false} />
      <Handle type="target" id="l-in" position={Position.Left} isConnectable={false} />
      <Handle type="source" id="l-out" position={Position.Left} isConnectable={false} />
      <Handle type="source" id="r-out" position={Position.Right} isConnectable={false} />
      <Handle type="target" id="r-in" position={Position.Right} isConnectable={false} />
      <Handle type="source" id="loop-out" position={Position.Left} isConnectable={false} />
      <Handle type="target" id="loop-in" position={Position.Left} isConnectable={false} />

      <header className="dspark-node-header">
        <span className="dspark-role-badge">
          {spec.grad === 'trainable' ? (
            <Flame size={12} />
          ) : spec.grad === 'frozen' ? (
            <Snowflake size={12} />
          ) : null}
          {spec.role}
        </span>
        {stopGradNode && <span className="dspark-stopgrad-pill">⛔ 梯度截断</span>}
        <span className="dspark-shape-badge">{spec.prodShape}</span>
        {group && (
          <button
            type="button"
            className="dspark-expand-btn nodrag nopan"
            aria-label={`${open ? '收起' : '原地展开'} ${spec.title}`}
            title={open ? '收起内部子结构' : '在当前画布原地展开内部计算子结构'}
            onClick={(e) => {
              e.stopPropagation();
              actions.toggleExpand(id);
            }}
          >
            {open ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
            <span>{open ? '收起' : '展开'}</span>
          </button>
        )}
      </header>

      <div className="dspark-node-title-row">
        <strong>{spec.title}</strong>
        <small>{spec.subtitle}</small>
      </div>

      {open ? (
        spec.layerSelector && (
          <div
            className="dspark-layer-switcher nodrag nopan"
            onClick={(e) => e.stopPropagation()}
            onDoubleClick={(e) => e.stopPropagation()}
          >
            <span>C_target 母线并联注入全部 5 层 · 切换检视层：</span>
            <div>
              {Array.from({ length: spec.layerSelector.total }, (_, idx) => (
                <button
                  key={idx}
                  type="button"
                  aria-pressed={spec.layerSelector!.selected === idx}
                  onClick={() => actions.selectDraftLayer(idx)}
                >
                  Layer {idx}
                </button>
              ))}
            </div>
          </div>
        )
      ) : (
        <>
          {spec.formulas[0] && (
            <div className="dspark-node-formula">
              <Formula latex={spec.formulas[0]} inline />
            </div>
          )}
          <MicroVisual node={data} />
          <p className="dspark-case-headline">{spec.caseHeadline}</p>
          <div className="dspark-pill-row">
            {spec.casePills.map((pill, idx) => (
              <span key={idx} className={`dspark-pill tone-${pill.tone}`}>
                {pill.label}
              </span>
            ))}
          </div>
        </>
      )}
    </div>
  );
});
