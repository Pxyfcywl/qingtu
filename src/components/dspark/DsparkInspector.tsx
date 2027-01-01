import { useState } from 'react';
import { ArrowDownRight, ArrowUpLeft, Code2, Eye, Layers, Sigma, X } from 'lucide-react';
import CodeBlock from '../CodeBlock';
import Formula from '../Formula';
import {
  displayToken,
  formatTok,
  type DsparkModelPreset,
  type EvaluatedInferenceCase,
  type EvaluatedTrainingCase,
} from '../../domain/dspark-cases';
import type { DsparkGraphModel, DsparkNodeSpec } from '../../domain/dspark-graph';

export interface DsparkInspectorProps {
  model: DsparkGraphModel;
  spec: DsparkNodeSpec;
  preset: DsparkModelPreset;
  inferenceCase: EvaluatedInferenceCase;
  trainingCase: EvaluatedTrainingCase;
  activeDraftLayer: number;
  onSelectDraftLayer: (layerIdx: number) => void;
  onSelectNode: (id: string) => void;
  onClose: () => void;
}

function AttentionMaskWidget({ trn }: { trn: EvaluatedTrainingCase }) {
  const [hovered, setHovered] = useState<{ q: number; kv: number } | null>(null);
  const grid = trn.attentionMaskGrid;
  const activeCell = hovered ? grid[hovered.q]?.[hovered.kv] : grid[0]?.[0];

  return (
    <div className="dspark-widget" aria-label="FlexAttention 二维块掩码热力矩阵">
      <div className="widget-title-row">
        <strong><code>create_dspark_attention_mask</code> 真实 0/1 可见性矩阵</strong>
        <span>Q({grid.length}) × KV({grid[0]?.length ?? 0})</span>
      </div>
      <div className="mask-legend">
        <span><i className="mask-swatch is-ctx" />Context 前文 (<code>kv &lt; anchor</code>)</span>
        <span><i className="mask-swatch is-anchor-skip" />锚点自屏蔽 (<code>kv == anchor</code>)</span>
        <span><i className="mask-swatch is-block" />同块 7×7 全双向 (<code>b_q == b_kv</code>)</span>
        <span><i className="mask-swatch is-off" />屏蔽 (<code>0</code>)</span>
      </div>

      <div className="mask-grid-scroll">
        <table className="dspark-mask-table">
          <thead>
            <tr>
              <th>Q \ KV</th>
              {trn.caseDef.tokens.map((t) => (
                <th key={`ctx-${t.pos}`} title={`Context pos=${t.pos}: ${t.token}`}>
                  c{t.pos}
                </th>
              ))}
              {grid.map((row) => (
                <th
                  key={`dr-${row[0].qFlatIdx}`}
                  className={`is-draft-col b${row[0].qBlockId}`}
                  title={`Block ${row[0].qBlockId} 槽 ${row[0].qSlotIdx}`}
                >
                  b{row[0].qBlockId}.{row[0].qSlotIdx}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {grid.map((row, qIdx) => {
              const meta = row[0];
              const anchorPos = trn.sampledAnchorPositions[meta.qBlockId];
              return (
                <tr key={qIdx} className={meta.qSlotIdx === 0 ? 'is-block-start' : ''}>
                  <th className={`q-row-head b${meta.qBlockId}`}>
                    B{meta.qBlockId}·s{meta.qSlotIdx} <small>p{meta.qPosId}</small>
                  </th>
                  {row.map((cell) => {
                    const isAnchorSelf = cell.isContext && cell.kvIdx === anchorPos;
                    const cls = cell.visible
                      ? cell.isContext
                        ? 'is-ctx'
                        : 'is-block'
                      : isAnchorSelf
                        ? 'is-anchor-skip'
                        : 'is-off';
                    return (
                      <td
                        key={cell.kvIdx}
                        className={`mask-cell ${cls}`}
                        onMouseEnter={() => setHovered({ q: qIdx, kv: cell.kvIdx })}
                        onClick={() => setHovered({ q: qIdx, kv: cell.kvIdx })}
                      >
                        {cell.visible ? '1' : isAnchorSelf ? '×' : '·'}
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {activeCell && (
        <div className="mask-hover-explain" role="status">
          <code>
            Q[Block {activeCell.qBlockId}, slot {activeCell.qSlotIdx}, pos={activeCell.qPosId}] → KV[
            {activeCell.isContext
              ? `Context pos=${activeCell.kvIdx} (${displayToken(trn.caseDef.tokens[activeCell.kvIdx]?.token ?? '')})`
              : `Draft Block ${activeCell.kvBlockId} slot ${(activeCell.kvIdx - trn.seqLen) % trn.blockSize}`}
            ] = {activeCell.visible ? '1 (可见)' : '0 (屏蔽)'}
          </code>
          <p>{activeCell.reason}</p>
        </div>
      )}
    </div>
  );
}

function MarkovShiftWidget({
  mode,
  inf,
  trn,
}: {
  mode: 'inference' | 'training';
  inf: EvaluatedInferenceCase;
  trn: EvaluatedTrainingCase;
}) {
  const [slotIdx, setSlotIdx] = useState(1);

  if (mode === 'training') {
    return (
      <div className="dspark-widget" aria-label="训练期 Teacher-Forced 前驱词对齐表">
        <div className="widget-title-row">
          <strong>训练期 Teacher-Forced <code>prev_token_ids</code> 并行注入对照</strong>
          <span>Block {trn.activeBlockIdx}</span>
        </div>
        <table className="dspark-data-table">
          <thead>
            <tr>
              <th>槽 k</th>
              <th>输入噪声 <code>noise_ids</code></th>
              <th>真实前驱 <code>prev_token</code></th>
              <th>监督目标 <code>target_id</code></th>
              <th>草稿首选</th>
            </tr>
          </thead>
          <tbody>
            {trn.activeSlots.map((s) => (
              <tr key={s.slotIdx} className={!s.evalMask ? 'is-muted-row' : ''}>
                <td>k={s.slotIdx}</td>
                <td><code>{displayToken(s.noiseToken)}</code></td>
                <td><code>{displayToken(s.prevToken)}</code></td>
                <td><code>{s.evalMask ? displayToken(s.targetToken) : '越界/屏蔽'}</code></td>
                <td><code>{displayToken(s.draftTopToken)}</code></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }

  const slot = inf.slots[Math.min(slotIdx, inf.slots.length - 1)];
  return (
    <div className="dspark-widget" aria-label="VanillaMarkov 词表概率修正切面">
      <div className="widget-title-row">
        <strong><code>base_logits + W2(W1[prev])</code> 逐槽位概率修正</strong>
        <span>点击切换槽位 k=0..6</span>
      </div>

      <div className="slot-picker-tabs">
        {inf.slots.map((s) => (
          <button
            key={s.slotIdx}
            type="button"
            aria-pressed={s.slotIdx === slot.slotIdx}
            className={s.baseTopToken !== s.sampledToken ? 'has-shift' : ''}
            onClick={() => setSlotIdx(s.slotIdx)}
          >
            k={s.slotIdx} · {displayToken(s.sampledToken)}
          </button>
        ))}
      </div>

      <div className="markov-step-banner">
        <span>前驱词 <code>prev_token</code> = <b>{formatTok(slot.prevToken)}</b></span>
        <span>纯并行首选: <code>{displayToken(slot.baseTopToken)}</code> ({(slot.baseTopProb * 100).toFixed(0)}%)</span>
        <span>Markov 修正后: <b>{displayToken(slot.sampledToken)}</b></span>
      </div>

      <div className="candidate-prob-list">
        {slot.candidates.map((c) => (
          <div key={c.tokenId} className={`candidate-prob-row ${c.token === slot.sampledToken ? 'is-picked' : ''}`}>
            <div className="cand-head">
              <code>{formatTok(c.token)}</code>
              <span>
                Base {c.baseLogit.toFixed(1)} {c.markovBias >= 0 ? `+ ${c.markovBias.toFixed(1)}` : `− ${Math.abs(c.markovBias).toFixed(1)}`} = <b>{c.stepLogit.toFixed(1)}</b>
              </span>
            </div>
            <div className="cand-bars">
              <div className="cand-bar-line">
                <small>无头 Base</small>
                <div className="bar-bg"><div className="bar-fill is-base" style={{ width: `${Math.round(c.baseProb * 100)}%` }} /></div>
                <em>{(c.baseProb * 100).toFixed(1)}%</em>
              </div>
              <div className="cand-bar-line">
                <small>+Markov q(x)</small>
                <div className="bar-bg"><div className="bar-fill is-draft" style={{ width: `${Math.round(c.draftProb * 100)}%` }} /></div>
                <em>{(c.draftProb * 100).toFixed(1)}%</em>
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function ConfidenceCutoffWidget({ inf }: { inf: EvaluatedInferenceCase }) {
  return (
    <div className="dspark-widget" aria-label="置信度打分与前缀截断分析">
      <div className="widget-title-row">
        <strong>单步置信度 <code>σ(c_k)</code> vs 前缀连乘 <code>S_k</code></strong>
        <span>thr = {inf.threshold.toFixed(2)}</span>
      </div>
      <table className="dspark-data-table">
        <thead>
          <tr>
            <th>槽 k</th>
            <th>候选词</th>
            <th>单步 <code>σ(c_k)</code></th>
            <th>前缀连乘 <code>∏σ</code></th>
            <th>调度决策</th>
          </tr>
        </thead>
        <tbody>
          {inf.slots.map((s) => (
            <tr key={s.slotIdx} className={!s.scheduledForVerify ? 'is-muted-row' : ''}>
              <td>k={s.slotIdx}</td>
              <td><code>{displayToken(s.sampledToken)}</code></td>
              <td>
                <b>{s.stepConfidence.toFixed(3)}</b>
              </td>
              <td>{s.cumprodConfidence.toFixed(3)}</td>
              <td>
                {s.scheduledForVerify ? (
                  <span className="status-tag is-keep">✓ 送检</span>
                ) : (
                  <span className="status-tag is-drop">✂ 截断跳过</span>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="widget-footnote">
        本次送检 <code>m = {inf.scheduledLength}</code> 词（<code>verify_input_ids</code> 共 {inf.scheduledLength + 1} 位），实际推进 <code>τ = {inf.acceptanceLengthTau}</code>，窗口利用率 <b>{(inf.verifyRate * 100).toFixed(1)}%</b>。
      </p>
    </div>
  );
}

function RejectionVerifyWidget({ inf }: { inf: EvaluatedInferenceCase }) {
  const focusSlot =
    inf.firstRejectedSlot !== null
      ? inf.slots[inf.firstRejectedSlot]
      : inf.slots[Math.max(0, inf.scheduledLength - 1)];

  return (
    <div className="dspark-widget" aria-label="无损拒绝采样与残差重采样切面">
      <div className="widget-title-row">
        <strong><code>verify_draft_tokens</code> 逐位检验与残差重采样分布</strong>
        <span>{inf.temperature === 0 ? 'T=0 贪心精确匹配' : 'T=1.0 拒绝采样 min(1, p/q)'}</span>
      </div>

      <table className="dspark-data-table">
        <thead>
          <tr>
            <th>槽 k</th>
            <th>草稿 <code>x̂_k</code></th>
            <th><code>q(x̂_k)</code></th>
            <th><code>p(x̂_k)</code></th>
            <th><code>min(1,p/q)</code></th>
            <th>结果</th>
          </tr>
        </thead>
        <tbody>
          {inf.slots.map((s) => (
            <tr key={s.slotIdx} className={!s.scheduledForVerify ? 'is-muted-row' : ''}>
              <td>k={s.slotIdx}</td>
              <td><code>{displayToken(s.sampledToken)}</code></td>
              <td>{s.scheduledForVerify ? s.draftProbSelected.toFixed(2) : '—'}</td>
              <td>{s.scheduledForVerify ? s.targetProbSelected.toFixed(2) : '—'}</td>
              <td>
                {!s.scheduledForVerify
                  ? '未送检'
                  : inf.temperature === 0
                    ? s.rawAccepted
                      ? 'argmax 一致'
                      : 'argmax 分歧'
                    : `${s.acceptProb.toFixed(2)} (u=${s.uniformDraw.toFixed(2)})`}
              </td>
              <td>
                {s.outcome === 'accepted' && <span className="status-tag is-keep">✓ 接受</span>}
                {s.outcome === 'rejected' && <span className="status-tag is-reject">✕ 拒绝</span>}
                {s.outcome === 'discarded_after_reject' && <span className="status-tag is-drop">⊘ 作废</span>}
                {s.outcome === 'truncated_by_confidence' && <span className="status-tag is-drop">✂ 截断</span>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      {inf.nextTokenSource === 'residual_resample' && focusSlot ? (
        <div className="residual-box">
          <strong>
            槽 k={focusSlot.slotIdx} 被拒处：<code>sample_residual(clamp(p_target − p_draft, 0))</code> → 采出 <code>{formatTok(inf.nextToken)}</code> ★
          </strong>
          {focusSlot.candidates.map((c) => (
            <div key={c.tokenId} className="cand-bar-line">
              <code>{displayToken(c.token)}</code>
              <div className="bar-bg">
                <div className="bar-fill is-residual" style={{ width: `${Math.round(c.residualProb * 100)}%` }} />
              </div>
              <em>{(c.residualProb * 100).toFixed(1)}%</em>
            </div>
          ))}
        </div>
      ) : (
        <div className="residual-box is-bonus">
          <strong>
            送检前缀全部通过！直接从 Target 最后一个输出位置白拿 Bonus 词 <code>{formatTok(inf.nextToken)}</code> ★（总推进 τ = {inf.acceptanceLengthTau}）
          </strong>
        </div>
      )}
    </div>
  );
}

function DualCacheWidget({ inf }: { inf: EvaluatedInferenceCase }) {
  const renderTape = (title: string, segments: EvaluatedInferenceCase['draftCacheDuringForward']) => (
    <div className="cache-tape-card">
      <strong>{title}</strong>
      <div className="cache-segments">
        {segments.map((seg, i) => (
          <div key={i} className={`cache-seg seg-${seg.kind}`}>
            <small>{seg.label}</small>
            <div className="cache-tok-pills">
              {seg.tokens.map((t, j) => (
                <span key={j} title={`pos=${seg.startPos + j}`}>
                  <em>{seg.startPos + j}</em>
                  {displayToken(t)}
                </span>
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  );

  return (
    <div className="dspark-widget" aria-label="双端 DynamicCache 内存槽位与 crop 时间轴">
      <div className="widget-title-row">
        <strong>双 <code>DynamicCache</code> 写入与 <code>crop(start)</code> 内存对齐视图</strong>
        <span>start: {inf.startPos} → {inf.nextStartPos}</span>
      </div>
      {renderTape('① Draft 5-Layer Cache：前向期间拼接 7 个草稿槽 → 算完当场 crop(' + inf.startPos + ')', inf.draftCacheDuringForward)}
      {renderTape('② Target Cache：验证 m+1 位 → 验证后 crop(' + inf.nextStartPos + ') 切除被拒后缀', inf.targetCacheDuringVerify)}
      <p className="widget-footnote">
        下一轮 <code>_update</code> 仅截取 <code>verified_target_hidden[:, :{inf.acceptanceLengthTau}, :]</code>（对应 Token: <code>{inf.nextRoundTargetHiddenTokens.map(displayToken).join(' ')}</code>）补齐 Draft Cache 缺口！
      </p>
    </div>
  );
}

function LossBreakdownWidget({ trn }: { trn: EvaluatedTrainingCase }) {
  return (
    <div className="dspark-widget" aria-label="混合损失与理论接受率蒸馏表">
      <div className="widget-title-row">
        <strong>Block {trn.activeBlockIdx} 逐位置权重衰减与三项损失拆解</strong>
        <span>E[τ] = {trn.expectedTauActiveBlock.toFixed(2)}</span>
      </div>
      <table className="dspark-data-table">
        <thead>
          <tr>
            <th>k</th>
            <th>目标词</th>
            <th><code>w_k</code></th>
            <th><code>L1</code></th>
            <th><code>CE</code></th>
            <th>真值 <code>α*</code></th>
            <th>预测 <code>σ(η)</code></th>
          </tr>
        </thead>
        <tbody>
          {trn.activeSlots.map((s) => (
            <tr key={s.slotIdx} className={!s.evalMask ? 'is-muted-row' : ''}>
              <td>{s.slotIdx}</td>
              <td><code>{s.evalMask ? displayToken(s.targetToken) : '屏蔽(0)'}</code></td>
              <td>{s.lossWeight.toFixed(2)}</td>
              <td>{s.evalMask ? s.l1Distance.toFixed(2) : '—'}</td>
              <td>{s.evalMask ? s.ceLoss.toFixed(2) : '—'}</td>
              <td><b>{s.evalMask ? s.theoreticalAcceptTarget.toFixed(2) : '—'}</b></td>
              <td>{s.evalMask ? s.confidencePredProb.toFixed(2) : '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="widget-footnote">
        汇总加权：<code>0.9 × L1({trn.weightedL1Loss.toFixed(3)}) + 0.1 × CE({trn.weightedCeLoss.toFixed(3)}) + 1.0 × BCE({trn.weightedConfidenceBceLoss.toFixed(3)}) = </code><b>{trn.totalBackwardLoss.toFixed(4)}</b>。
      </p>
    </div>
  );
}

function DualBus5LayerWidget({
  preset,
  activeDraftLayer,
  onSelectDraftLayer,
}: {
  preset: DsparkModelPreset;
  activeDraftLayer: number;
  onSelectDraftLayer: (l: number) => void;
}) {
  return (
    <div className="dspark-widget" aria-label="5层双流异构拓扑解析">
      <div className="widget-title-row">
        <strong>为什么 5 层合并看 vs 单层看结构不同？</strong>
        <span>5 × Qwen3DSparkDecoderLayer</span>
      </div>
      <div className="slot-picker-tabs">
        {[0, 1, 2, 3, 4].map((l) => (
          <button
            key={l}
            type="button"
            aria-pressed={activeDraftLayer === l}
            onClick={() => onSelectDraftLayer(l)}
          >
            检视 Layer {l}
          </button>
        ))}
      </div>
      <table className="dspark-data-table">
        <thead>
          <tr>
            <th>计算算子</th>
            <th>草稿流 <code>h</code> (<code>q_len=7</code>)</th>
            <th>上下文母线 <code>C_target</code> (<code>ctx_len</code>)</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td>层外 <code>fc + hidden_norm</code></td>
            <td>不经过</td>
            <td><b>全局只算 1 次</b> ({preset.targetLayerIds.length * preset.hiddenSize}→{preset.hiddenSize})</td>
          </tr>
          <tr>
            <td>每层 <code>q_proj + q_norm</code></td>
            <td><b>✓ 每层计算</b> (仅 7 槽)</td>
            <td>✕ 绝不生成 Query</td>
          </tr>
          <tr>
            <td>每层 <code>k_proj / v_proj</code></td>
            <td><b>✓ 产出 <code>k_noise, v_noise</code></b></td>
            <td><b>✓ 并联广播注入产出 <code>k_ctx, v_ctx</code></b></td>
          </tr>
          <tr>
            <td>每层 <code>Qwen3MLP</code> (SwiGLU)</td>
            <td><b>✓ 每层仅算 7 槽</b> ({preset.intermediateSize} 维)</td>
            <td>✕ 绝不进入 MLP，也不做层间残差更新</td>
          </tr>
        </tbody>
      </table>
    </div>
  );
}

function TargetHooksWidget({ preset }: { preset: DsparkModelPreset }) {
  const total = preset.numTargetLayers;
  const tapped = new Set(preset.targetLayerIds);
  return (
    <div className="dspark-widget" aria-label="Target 模型多层特征抽取分布">
      <div className="widget-title-row">
        <strong>{preset.targetName} 跨深度 Hook 抽取层位</strong>
        <span>target_layer_ids = [{preset.targetLayerIds.join(', ')}]</span>
      </div>
      <div className="target-depth-grid">
        {Array.from({ length: total }, (_, idx) => {
          const isTap = tapped.has(idx);
          const isFinal = idx === total - 1;
          return (
            <span
              key={idx}
              className={`depth-cell ${isTap ? 'is-tapped' : ''} ${isFinal ? 'is-final-forbidden' : ''}`}
              title={
                isTap
                  ? `Layer ${idx}：抽取原始 Decoder 输出拼接进 target_hidden_states`
                  : isFinal
                    ? `末层 Layer ${idx}：assert_no_final_target_layer 禁用（HF output_hidden_states 在此存归一化输出）`
                    : `Layer ${idx}`
              }
            >
              {idx}
            </span>
          );
        })}
      </div>
      <p className="widget-footnote">
        高亮 5 层原始输出在最后一维拼接为 <code>5 × {preset.hiddenSize} = {5 * preset.hiddenSize}</code> 维；末层 <code>{total - 1}</code> 标红禁用以避免训练 Hook 与推理 <code>output_hidden_states</code> 归一化不一致。
      </p>
    </div>
  );
}

export default function DsparkInspector({
  model,
  spec,
  preset,
  inferenceCase,
  trainingCase,
  activeDraftLayer,
  onSelectDraftLayer,
  onSelectNode,
  onClose,
}: DsparkInspectorProps) {
  const incoming = [
    ...new Set(model.links.filter((l) => l.target === spec.id).map((l) => l.source)),
  ].filter((id) => model.items.has(id));
  const outgoing = [
    ...new Set(model.links.filter((l) => l.source === spec.id).map((l) => l.target)),
  ].filter((id) => model.items.has(id));

  return (
    <aside className="dspark-inspector" aria-label="源码与当前 Case 数据切面抽屉">
      <header className="dspark-inspector-header">
        <div>
          <span className="inspector-eyebrow">{spec.role}</span>
          <h2>{spec.title}</h2>
        </div>
        <button type="button" className="inspector-close" aria-label="关闭节点详情抽屉" onClick={onClose}>
          <X size={17} />
        </button>
      </header>

      <div className="dspark-inspector-body">
        <section className="inspector-section">
          <h3>
            <Eye size={14} /> 当前 Case 实时数据切面
          </h3>
          {spec.widgetKind === 'mask_matrix' && <AttentionMaskWidget trn={trainingCase} />}
          {spec.widgetKind === 'markov_shift' && (
            <MarkovShiftWidget mode={model.mode} inf={inferenceCase} trn={trainingCase} />
          )}
          {spec.widgetKind === 'confidence_cutoff' && <ConfidenceCutoffWidget inf={inferenceCase} />}
          {spec.widgetKind === 'rejection_verify' && <RejectionVerifyWidget inf={inferenceCase} />}
          {spec.widgetKind === 'dual_cache' && <DualCacheWidget inf={inferenceCase} />}
          {spec.widgetKind === 'loss_breakdown' && <LossBreakdownWidget trn={trainingCase} />}
          {spec.widgetKind === 'dual_bus_5layer' && (
            <DualBus5LayerWidget
              preset={preset}
              activeDraftLayer={activeDraftLayer}
              onSelectDraftLayer={onSelectDraftLayer}
            />
          )}
          {spec.widgetKind === 'target_hooks' && <TargetHooksWidget preset={preset} />}
        </section>

        <section className="inspector-section">
          <h3>
            <Code2 size={14} /> DeepSpec 源码锚点与张量维度绑定
          </h3>
          <div className="source-meta-bar">
            <code>{spec.source.file}</code>
            <span>{spec.source.symbol}</span>
          </div>

          <table className="dspark-data-table bindings-table">
            <thead>
              <tr>
                <th>源码变量</th>
                <th>生产形状 ({preset.id.toUpperCase()})</th>
                <th>当前 Case 取值</th>
              </tr>
            </thead>
            <tbody>
              {spec.source.bindings.map((b, i) => (
                <tr key={i}>
                  <td><code>{b.variable}</code></td>
                  <td><code>{b.prodShape}</code></td>
                  <td title={b.meaning}>{b.caseValue}</td>
                </tr>
              ))}
            </tbody>
          </table>

          <div className="inspector-code-wrap">
            <CodeBlock code={spec.source.snippet} language="python" />
          </div>
        </section>

        <section className="inspector-section">
          <h3>
            <Sigma size={14} /> 论文与算子精确公式
          </h3>
          <div className="inspector-formulas">
            {spec.formulas.map((f, i) => (
              <div key={i} className="inspector-formula-box">
                <Formula latex={f} />
              </div>
            ))}
          </div>
        </section>

        {(incoming.length > 0 || outgoing.length > 0) && (
          <section className="inspector-section">
            <h3>
              <Layers size={14} /> 上下游计算依赖跳转
            </h3>
            <div className="inspector-rel-grid">
              <div>
                <small>直接上游输入</small>
                {incoming.length ? (
                  incoming.map((id) => (
                    <button key={id} type="button" onClick={() => onSelectNode(id)}>
                      <ArrowUpLeft size={13} />
                      <span>{model.items.get(id)!.title}</span>
                    </button>
                  ))
                ) : (
                  <p className="rel-empty">起点模块</p>
                )}
              </div>
              <div>
                <small>直接下游消费</small>
                {outgoing.length ? (
                  outgoing.map((id) => (
                    <button key={id} type="button" onClick={() => onSelectNode(id)}>
                      <ArrowDownRight size={13} />
                      <span>{model.items.get(id)!.title}</span>
                    </button>
                  ))
                ) : (
                  <p className="rel-empty">终点模块</p>
                )}
              </div>
            </div>
          </section>
        )}
      </div>
    </aside>
  );
}
