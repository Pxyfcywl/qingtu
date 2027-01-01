import { Pause, Play, RotateCcw, SkipBack, SkipForward } from 'lucide-react';
import {
  INFERENCE_CASES,
  INFERENCE_STAGES,
  TRAINING_CASES,
  TRAINING_STAGES,
  type DsparkMode,
  type EvaluatedInferenceCase,
  type EvaluatedTrainingCase,
  type TrainingFlowOverlay,
} from '../../domain/dspark-cases';

export interface DsparkCasePanelProps {
  mode: DsparkMode;
  inferenceCaseId: string;
  onSelectInferenceCase: (id: string) => void;
  roundIndex: 0 | 1;
  onChangeRoundIndex: (round: 0 | 1) => void;
  threshold: number;
  onChangeThreshold: (thr: number) => void;
  temperature: 0 | 1;
  onChangeTemperature: (temp: 0 | 1) => void;
  trainingCaseId: string;
  onSelectTrainingCase: (id: string) => void;
  activeBlockIdx: 0 | 1;
  onChangeActiveBlockIdx: (idx: 0 | 1) => void;
  lossDecayGamma: number;
  onChangeLossDecayGamma: (gamma: number) => void;
  flowOverlay: TrainingFlowOverlay;
  onChangeFlowOverlay: (overlay: TrainingFlowOverlay) => void;
  activeStage: number | null;
  onChangeStage: (stage: number | null) => void;
  playing: boolean;
  onTogglePlay: () => void;
  evaluatedInference: EvaluatedInferenceCase;
  evaluatedTraining: EvaluatedTrainingCase;
}

export default function DsparkCasePanel(props: DsparkCasePanelProps) {
  const {
    mode,
    activeStage,
    onChangeStage,
    playing,
    onTogglePlay,
    evaluatedInference: inf,
    evaluatedTraining: trn,
  } = props;

  const totalStages = mode === 'inference' ? INFERENCE_STAGES.length : TRAINING_STAGES.length;

  const stepPrev = () => {
    if (activeStage === null) onChangeStage(totalStages - 1);
    else onChangeStage((activeStage - 1 + totalStages) % totalStages);
  };
  const stepNext = () => {
    if (activeStage === null) onChangeStage(0);
    else onChangeStage((activeStage + 1) % totalStages);
  };

  return (
    <aside className="dspark-case-panel" aria-label="具体 Case 剧本与步进控制台">
      <section className="dspark-panel-block">
        <div className="dspark-panel-heading">
          <h3>1. 选择真实 Case 剧本</h3>
          <span>{mode === 'inference' ? '推理闭环' : '训练全链路'}</span>
        </div>

        {mode === 'inference' ? (
          <>
            <div className="dspark-case-cards">
              {INFERENCE_CASES.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  className={`dspark-case-card ${props.inferenceCaseId === c.id ? 'is-active' : ''}`}
                  aria-pressed={props.inferenceCaseId === c.id}
                  onClick={() => props.onSelectInferenceCase(c.id)}
                >
                  <div className="case-card-top">
                    <strong>{c.title}</strong>
                    <em>{c.badge}</em>
                  </div>
                  <p>{c.summary}</p>
                </button>
              ))}
            </div>

            <div className="dspark-sub-toggle" role="group" aria-label="推演轮次切换">
              {([0, 1] as const).map((r) => (
                <button
                  key={r}
                  type="button"
                  aria-pressed={props.roundIndex === r}
                  onClick={() => props.onChangeRoundIndex(r)}
                >
                  {r === 0 ? '第 1 轮 (Prefill 起步)' : '第 2 轮 (承接上轮 Cache)'}
                </button>
              ))}
            </div>
          </>
        ) : (
          <>
            <div className="dspark-case-cards">
              {TRAINING_CASES.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  className={`dspark-case-card ${props.trainingCaseId === c.id ? 'is-active' : ''}`}
                  aria-pressed={props.trainingCaseId === c.id}
                  onClick={() => props.onSelectTrainingCase(c.id)}
                >
                  <div className="case-card-top">
                    <strong>{c.title}</strong>
                    <em>{c.badge}</em>
                  </div>
                  <p>{c.summary}</p>
                </button>
              ))}
            </div>

            <div className="dspark-sub-toggle" role="group" aria-label="检视锚点块切换">
              {([0, 1] as const).map((b) => (
                <button
                  key={b}
                  type="button"
                  aria-pressed={props.activeBlockIdx === b}
                  onClick={() => props.onChangeActiveBlockIdx(b)}
                >
                  {b === 0
                    ? `Block 0 (anchor=${trn.sampledAnchorPositions[0]} 常规块)`
                    : `Block 1 (anchor=${trn.sampledAnchorPositions[1]} 边界截断)`}
                </button>
              ))}
            </div>
          </>
        )}
      </section>

      <section className="dspark-panel-block">
        <div className="dspark-panel-heading">
          <h3>2. 实时算子参数联动</h3>
          <span>实时重算全图</span>
        </div>

        {mode === 'inference' ? (
          <div className="dspark-knobs">
            <label className="dspark-slider-field">
              <div className="knob-label-row">
                <span>置信度截断阈值 <code>confidence_threshold</code></span>
                <strong>{props.threshold.toFixed(2)}</strong>
              </div>
              <input
                type="range"
                aria-label="置信度截断阈值"
                min={0}
                max={0.85}
                step={0.05}
                value={props.threshold}
                onChange={(e) => props.onChangeThreshold(Number(e.target.value))}
              />
              <div className="knob-presets">
                {[0, 0.4, 0.5, 0.75].map((val) => (
                  <button
                    key={val}
                    type="button"
                    aria-pressed={Math.abs(props.threshold - val) < 1e-3}
                    onClick={() => props.onChangeThreshold(val)}
                  >
                    {val === 0 ? '0.0 不截断' : val.toFixed(2)}
                  </button>
                ))}
              </div>
            </label>

            <div className="dspark-knob-group">
              <span>采样温度模式 <code>temperature</code></span>
              <div className="dspark-sub-toggle">
                <button
                  type="button"
                  aria-pressed={props.temperature === 0}
                  onClick={() => props.onChangeTemperature(0)}
                >
                  0.0 贪心解码
                </button>
                <button
                  type="button"
                  aria-pressed={props.temperature === 1}
                  onClick={() => props.onChangeTemperature(1)}
                >
                  1.0 无损拒绝采样
                </button>
              </div>
            </div>
          </div>
        ) : (
          <div className="dspark-knobs">
            <div className="dspark-knob-group">
              <span>数据流 / 梯度流叠层</span>
              <div className="dspark-sub-toggle">
                <button
                  type="button"
                  aria-pressed={props.flowOverlay === 'forward'}
                  onClick={() => props.onChangeFlowOverlay('forward')}
                >
                  → 前向计算流
                </button>
                <button
                  type="button"
                  className="is-grad-toggle"
                  aria-pressed={props.flowOverlay === 'backward'}
                  onClick={() => props.onChangeFlowOverlay('backward')}
                >
                  ← 反向梯度流 ∂L/∂θ
                </button>
              </div>
            </div>

            <label className="dspark-slider-field">
              <div className="knob-label-row">
                <span>位置损失衰减 <code>loss_decay_gamma</code></span>
                <strong>γ = {props.lossDecayGamma.toFixed(1)}</strong>
              </div>
              <input
                type="range"
                aria-label="位置损失衰减系数"
                min={1}
                max={8}
                step={0.5}
                value={props.lossDecayGamma}
                onChange={(e) => props.onChangeLossDecayGamma(Number(e.target.value))}
              />
            </label>
          </div>
        )}
      </section>

      <section className="dspark-panel-block dspark-timeline-block">
        <div className="dspark-panel-heading">
          <h3>3. 分步流向状态机</h3>
          <div className="dspark-player-btns">
            <button type="button" title="上一步" aria-label="上一步阶段" onClick={stepPrev}>
              <SkipBack size={13} />
            </button>
            <button
              type="button"
              className={playing ? 'is-playing' : ''}
              title={playing ? '暂停自动步进' : '自动分步播放流向'}
              aria-label={playing ? '暂停播放' : '自动播放'}
              onClick={onTogglePlay}
            >
              {playing ? <Pause size={13} /> : <Play size={13} />}
              <span>{playing ? '暂停' : '播放'}</span>
            </button>
            <button type="button" title="下一步" aria-label="下一步阶段" onClick={stepNext}>
              <SkipForward size={13} />
            </button>
            <button
              type="button"
              title="显示全部阶段总览"
              aria-label="全部阶段总览"
              disabled={activeStage === null && !playing}
              onClick={() => onChangeStage(null)}
            >
              <RotateCcw size={13} />
            </button>
          </div>
        </div>

        <div className="dspark-stage-list" role="list">
          {(mode === 'inference' ? INFERENCE_STAGES : TRAINING_STAGES).map((st) => {
            const current = activeStage === st.index;
            const summaryText =
              mode === 'inference'
                ? INFERENCE_STAGES[st.index].summary(inf)
                : TRAINING_STAGES[st.index].summary(trn);
            return (
              <button
                key={st.index}
                type="button"
                className={`dspark-stage-item ${current ? 'is-current' : ''}`}
                aria-pressed={current}
                onClick={() => onChangeStage(current ? null : st.index)}
              >
                <div className="stage-item-head">
                  <span className="stage-num">Step {st.index}</span>
                  <strong>{st.title}</strong>
                </div>
                <code className="stage-code-ref">{st.codeAnchor}</code>
                <p>{summaryText}</p>
              </button>
            );
          })}
        </div>
      </section>
    </aside>
  );
}
