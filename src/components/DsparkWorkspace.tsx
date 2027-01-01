import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Background,
  BackgroundVariant,
  Controls,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import {
  ArrowLeft,
  Cpu,
  Focus,
  Layers,
  Maximize2,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRightOpen,
  RotateCcw,
} from 'lucide-react';
import {
  DSPARK_MODEL_PRESETS,
  INFERENCE_CASES,
  INFERENCE_STAGES,
  TRAINING_STAGES,
  displayToken,
  evaluateInferenceCase,
  evaluateTrainingCase,
  type DsparkMode,
  type DsparkModelPresetId,
  type TrainingFlowOverlay,
} from '../domain/dspark-cases';
import {
  buildInferenceGraph,
  buildTrainingGraph,
  projectDsparkGraph,
  type DsparkFlowEdge,
  type DsparkFlowNode,
} from '../domain/dspark-graph';
import DsparkNode, { DsparkInteractionContext } from './dspark/DsparkNode';
import DsparkEdge from './dspark/DsparkEdge';
import DsparkCasePanel from './dspark/DsparkCasePanel';
import DsparkInspector from './dspark/DsparkInspector';
import '../styles-dspark.css';

const nodeTypes = { dsparkNode: DsparkNode };
const edgeTypes = { dsparkEdge: DsparkEdge };

export interface DsparkWorkspaceProps {
  onReturnHome: () => void;
}

export default function DsparkWorkspace(props: DsparkWorkspaceProps) {
  return (
    <ReactFlowProvider>
      <DsparkStudioInner {...props} />
    </ReactFlowProvider>
  );
}

function DsparkStudioInner({ onReturnHome }: DsparkWorkspaceProps) {
  const flow = useReactFlow<DsparkFlowNode, DsparkFlowEdge>();
  const stageContainerRef = useRef<HTMLDivElement>(null);

  const [mode, setMode] = useState<DsparkMode>('inference');
  const [presetId, setPresetId] = useState<DsparkModelPresetId>('qwen3-14b');
  const [activeDraftLayer, setActiveDraftLayer] = useState(0);

  // Inference case state
  const [inferenceCaseId, setInferenceCaseId] = useState('code_fib');
  const [roundIndex, setRoundIndex] = useState<0 | 1>(0);
  const [threshold, setThreshold] = useState(0.4);
  const [temperature, setTemperature] = useState<0 | 1>(1);

  // Training case state
  const [trainingCaseId, setTrainingCaseId] = useState('train_math_blocks');
  const [activeBlockIdx, setActiveBlockIdx] = useState<0 | 1>(0);
  const [lossDecayGamma, setLossDecayGamma] = useState(4.0);
  const [flowOverlay, setFlowOverlay] = useState<TrainingFlowOverlay>('forward');

  // Graph UI state
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const [selectedId, setSelectedId] = useState<string | null>('inf/backbone');
  const [inspectorOpen, setInspectorOpen] = useState(true);
  const [leftPanelOpen, setLeftPanelOpen] = useState(true);
  const [activeStage, setActiveStage] = useState<number | null>(null);
  const [playing, setPlaying] = useState(false);

  const preset = DSPARK_MODEL_PRESETS[presetId];

  const evaluatedInference = useMemo(
    () => evaluateInferenceCase(inferenceCaseId, roundIndex, threshold, temperature),
    [inferenceCaseId, roundIndex, threshold, temperature]
  );

  const evaluatedTraining = useMemo(
    () => evaluateTrainingCase(trainingCaseId, activeBlockIdx, lossDecayGamma),
    [trainingCaseId, activeBlockIdx, lossDecayGamma]
  );

  const graphModel = useMemo(
    () =>
      mode === 'inference'
        ? buildInferenceGraph(preset, evaluatedInference, activeDraftLayer)
        : buildTrainingGraph(preset, evaluatedTraining, activeDraftLayer),
    [mode, preset, evaluatedInference, evaluatedTraining, activeDraftLayer]
  );

  const projected = useMemo(
    () =>
      projectDsparkGraph(
        graphModel,
        expanded,
        selectedId,
        activeStage,
        mode === 'training' ? flowOverlay : 'forward',
        evaluatedInference,
        evaluatedTraining
      ),
    [graphModel, expanded, selectedId, activeStage, mode, flowOverlay, evaluatedInference, evaluatedTraining]
  );

  const fitCanvas = useCallback(
    (targetIds?: string[]) => {
      const pane = stageContainerRef.current?.querySelector('.react-flow') as HTMLElement | null;
      if (!pane || !projected.nodes.length) return;
      const byId = new Map(projected.nodes.map((n) => [n.id, n]));
      const absPos = (id: string): { x: number; y: number } => {
        const n = byId.get(id)!;
        if (!n.parentId || !byId.has(n.parentId)) return n.position;
        const p = absPos(n.parentId);
        return { x: p.x + n.position.x, y: p.y + n.position.y };
      };
      const candidates = (targetIds?.length ? targetIds : projected.nodes.filter((n) => !n.parentId).map((n) => n.id))
        .map((id) => byId.get(projected.visibleFor.get(id) ?? id))
        .filter((n): n is DsparkFlowNode => !!n);
      if (!candidates.length) return;

      const rects = candidates.map((n) => ({ ...absPos(n.id), w: n.data.width, h: n.data.height }));
      const minX = Math.min(...rects.map((r) => r.x));
      const minY = Math.min(...rects.map((r) => r.y));
      const maxX = Math.max(...rects.map((r) => r.x + r.w));
      const maxY = Math.max(...rects.map((r) => r.y + r.h));
      const w = Math.max(1, maxX - minX);
      const h = Math.max(1, maxY - minY);
      const maxZoom = targetIds?.length === 1 ? 0.96 : 0.88;
      const zoom = Math.max(0.22, Math.min(maxZoom, pane.clientWidth / (w * 1.14), pane.clientHeight / (h * 1.14)));
      void flow.setViewport(
        {
          x: pane.clientWidth / 2 - (minX + w / 2) * zoom,
          y: pane.clientHeight / 2 - (minY + h / 2) * zoom,
          zoom,
        },
        { duration: 220 }
      );
    },
    [flow, projected.nodes, projected.visibleFor]
  );

  // Fit canvas on mode switch or expansion change
  useEffect(() => {
    const timer = setTimeout(() => fitCanvas(), 70);
    return () => clearTimeout(timer);
  }, [mode, expanded.size]);

  // Auto-play timer for Flight Recorder
  useEffect(() => {
    if (!playing) return;
    const total = mode === 'inference' ? INFERENCE_STAGES.length : TRAINING_STAGES.length;
    const timer = setInterval(() => {
      setActiveStage((prev) => (prev === null ? 0 : (prev + 1) % total));
    }, 2400);
    return () => clearInterval(timer);
  }, [playing, mode]);

  const switchMode = (nextMode: DsparkMode) => {
    setPlaying(false);
    setActiveStage(null);
    setMode(nextMode);
    setExpanded(new Set());
    setSelectedId(nextMode === 'inference' ? 'inf/backbone' : 'trn/backbone');
  };

  const selectInferenceCase = (id: string) => {
    const found = INFERENCE_CASES.find((c) => c.id === id);
    setInferenceCaseId(id);
    setRoundIndex(0);
    if (found) {
      setThreshold(found.defaultThreshold);
      setTemperature(found.defaultTemperature);
    }
  };

  const handleSelectNode = useCallback(
    (id: string) => {
      if (!graphModel.items.has(id)) return;
      const spec = graphModel.items.get(id)!;
      if (spec.parent) {
        setExpanded((prev) => (prev.has(spec.parent!) ? prev : new Set([...prev, spec.parent!])));
      }
      setSelectedId(id);
      setInspectorOpen(true);
    },
    [graphModel]
  );

  const handleToggleExpand = useCallback((id: string) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
    setSelectedId(id);
  }, []);

  const drillIntoSubmodule = (targetId: string) => {
    const spec = graphModel.items.get(targetId);
    if (!spec) return;
    if (spec.children?.length) {
      setExpanded((prev) => new Set([...prev, targetId]));
    }
    setSelectedId(targetId);
    setInspectorOpen(true);
    setTimeout(() => fitCanvas([targetId]), 90);
  };

  const selectedSpec = selectedId ? graphModel.items.get(selectedId) : undefined;

  return (
    <div className="dspark-workspace" aria-label="DSpark 训练与推理源码架构工作台">
      <header className="dspark-topbar">
        <button type="button" className="dspark-back-btn" onClick={onReturnHome}>
          <ArrowLeft size={16} />
          <span>首页</span>
        </button>

        <div className="dspark-brand-title">
          <Cpu size={19} />
          <strong>DSpark 架构图</strong>
          <small>arXiv:2607.05147 · DeepSpec 源码对齐</small>
        </div>

        <div className="dspark-mode-switch" role="tablist" aria-label="训练与推理主图切换">
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'inference'}
            onClick={() => switchMode('inference')}
          >
            推理闭环架构 (Inference)
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'training'}
            onClick={() => switchMode('training')}
          >
            训练全链路架构 (Training)
          </button>
        </div>

        <div className="dspark-quick-drills" aria-label="核心子文件结构速达">
          {mode === 'inference' ? (
            <>
              <button type="button" onClick={() => drillIntoSubmodule('inf/backbone')}>
                <Layers size={13} /> 5 层双流主干
              </button>
              <button type="button" onClick={() => drillIntoSubmodule('inf/markov_head')}>
                VanillaMarkov
              </button>
              <button type="button" onClick={() => drillIntoSubmodule('inf/verify_module')}>
                拒绝采样与双 Cache
              </button>
            </>
          ) : (
            <>
              <button type="button" onClick={() => drillIntoSubmodule('trn/anchor_mask')}>
                BlockMask 矩阵
              </button>
              <button type="button" onClick={() => drillIntoSubmodule('trn/backbone')}>
                <Layers size={13} /> 5 层双流主干
              </button>
              <button type="button" onClick={() => drillIntoSubmodule('trn/loss_module')}>
                0.9·L1 + 0.1·CE + BCE
              </button>
            </>
          )}
        </div>

        <div className="dspark-topbar-right">
          <select
            aria-label="目标模型配置规格"
            value={presetId}
            onChange={(e) => setPresetId(e.target.value as DsparkModelPresetId)}
          >
            <option value="qwen3-8b">Qwen3-8B (D=4096, 5L)</option>
            <option value="qwen3-14b">Qwen3-14B (D=5120, 5L)</option>
          </select>
          <button
            type="button"
            title={leftPanelOpen ? '收起左侧 Case 控制台' : '展开左侧 Case 控制台'}
            aria-label="切换左侧面板"
            onClick={() => setLeftPanelOpen((v) => !v)}
          >
            {leftPanelOpen ? <PanelLeftClose size={16} /> : <PanelLeftOpen size={16} />}
          </button>
          {!inspectorOpen && selectedSpec && (
            <button
              type="button"
              title="打开右侧源码与数据切面抽屉"
              aria-label="打开右侧详情抽屉"
              onClick={() => setInspectorOpen(true)}
            >
              <PanelRightOpen size={16} />
              <span>源码切面</span>
            </button>
          )}
        </div>
      </header>

      {/* Live Token Tape right above the canvas */}
      <div className="dspark-token-tape" aria-label="当前 Case 实时 Token 磁带">
        {mode === 'inference' ? (
          <>
            <div className="tape-tokens">
              <span className="tape-group-label">前文 Context</span>
              {evaluatedInference.prefixTokens.map((tok, idx) => (
                <span key={`p-${idx}`} className="tape-chip is-context" title={`Context pos=${idx}`}>
                  <small>{idx}</small>
                  {displayToken(tok)}
                </span>
              ))}
              <span className="tape-group-label">锚点</span>
              <span className="tape-chip is-anchor" title={`Anchor pos=${evaluatedInference.startPos}`}>
                <small>{evaluatedInference.startPos}</small>
                {displayToken(evaluatedInference.anchorToken)}
              </span>
              <span className="tape-group-label">7 槽草稿块 → 验证结果</span>
              {evaluatedInference.slots.map((s) => (
                <span
                  key={`s-${s.slotIdx}`}
                  className={`tape-chip outcome-${s.outcome}`}
                  title={`槽 ${s.slotIdx}: 采样 ${displayToken(s.sampledToken)} · σ(c)=${s.stepConfidence.toFixed(2)}`}
                >
                  <small>+{s.slotIdx + 1}</small>
                  {displayToken(s.sampledToken)}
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
              <span className="tape-chip outcome-bonus" title="Target 保底残差修正词 / 免费 Bonus 词">
                <small>next</small>
                {displayToken(evaluatedInference.nextToken)}
                <i>★</i>
              </span>
            </div>
            <div className="tape-metrics">
              <span>送检 <b>m={evaluatedInference.scheduledLength}</b>/7</span>
              <span>接受 <b>a={evaluatedInference.acceptedDraftTokens}</b></span>
              <span className="is-highlight">本轮推进 <b>τ={evaluatedInference.acceptanceLengthTau}</b></span>
              <span>利用率 <b>{(evaluatedInference.verifyRate * 100).toFixed(1)}%</b></span>
            </div>
          </>
        ) : (
          <>
            <div className="tape-tokens">
              <span className="tape-group-label">训练序列 S={evaluatedTraining.seqLen}</span>
              {evaluatedTraining.caseDef.tokens.map((t) => {
                const isAnchor0 = t.pos === evaluatedTraining.sampledAnchorPositions[0];
                const isAnchor1 = t.pos === evaluatedTraining.sampledAnchorPositions[1];
                const isActiveAnchor =
                  t.pos === evaluatedTraining.sampledAnchorPositions[evaluatedTraining.activeBlockIdx];
                return (
                  <span
                    key={t.pos}
                    className={[
                      'tape-chip',
                      t.lossMask === 1 ? 'is-loss-on' : 'is-loss-off',
                      isAnchor0 || isAnchor1 ? 'is-sampled-anchor' : '',
                      isActiveAnchor ? 'is-active-anchor' : '',
                    ]
                      .filter(Boolean)
                      .join(' ')}
                    title={`pos=${t.pos} · loss_mask=${t.lossMask}${isAnchor0 ? ' · Block 0 锚点' : ''}${isAnchor1 ? ' · Block 1 锚点' : ''}`}
                  >
                    <small>{t.pos}</small>
                    {displayToken(t.token)}
                    {(isAnchor0 || isAnchor1) && <i>A{isAnchor0 ? 0 : 1}</i>}
                  </span>
                );
              })}
            </div>
            <div className="tape-metrics">
              <span>检视块有效 <b>{evaluatedTraining.activeSlots.filter((s) => s.evalMask).length}</b>/7</span>
              <span>期望推进 <b>E[τ]={evaluatedTraining.expectedTauActiveBlock.toFixed(2)}</b></span>
              <span className="is-highlight">总损失 <b>L={evaluatedTraining.totalBackwardLoss.toFixed(3)}</b></span>
            </div>
          </>
        )}
      </div>

      <div className="dspark-body">
        {leftPanelOpen && (
          <DsparkCasePanel
            mode={mode}
            inferenceCaseId={inferenceCaseId}
            onSelectInferenceCase={selectInferenceCase}
            roundIndex={roundIndex}
            onChangeRoundIndex={setRoundIndex}
            threshold={threshold}
            onChangeThreshold={setThreshold}
            temperature={temperature}
            onChangeTemperature={setTemperature}
            trainingCaseId={trainingCaseId}
            onSelectTrainingCase={(id) => {
              setTrainingCaseId(id);
              setActiveBlockIdx(0);
            }}
            activeBlockIdx={activeBlockIdx}
            onChangeActiveBlockIdx={setActiveBlockIdx}
            lossDecayGamma={lossDecayGamma}
            onChangeLossDecayGamma={setLossDecayGamma}
            flowOverlay={flowOverlay}
            onChangeFlowOverlay={setFlowOverlay}
            activeStage={activeStage}
            onChangeStage={(s) => {
              setPlaying(false);
              setActiveStage(s);
            }}
            playing={playing}
            onTogglePlay={() =>
              setPlaying((p) => {
                if (!p && activeStage === null) setActiveStage(0);
                return !p;
              })
            }
            evaluatedInference={evaluatedInference}
            evaluatedTraining={evaluatedTraining}
          />
        )}

        <main className="dspark-stage" ref={stageContainerRef}>
          <div className="dspark-stage-header">
            <div className="dspark-swimlane-strip" aria-hidden="true">
              <span className="swim-pill is-target">❄️ Target LLM 泳道</span>
              <span className="swim-pill is-bridge">⇄ 跨模型共享权重与闭环桥</span>
              <span className="swim-pill is-draft">🔥 DSpark Drafter 泳道 (5层双流 + Markov + 置信度头)</span>
            </div>

            <div className="dspark-canvas-tools">
              <button type="button" title="适应整张架构图" onClick={() => fitCanvas()}>
                <Maximize2 size={14} /> 总览
              </button>
              <button
                type="button"
                disabled={!selectedId}
                title="聚焦当前选中模块"
                onClick={() => selectedId && fitCanvas([selectedId])}
              >
                <Focus size={14} /> 定位选中
              </button>
              <button
                type="button"
                disabled={expanded.size === 0}
                title="收起全部已展开子模块"
                onClick={() => setExpanded(new Set())}
              >
                <RotateCcw size={14} /> 全部收起
              </button>
            </div>
          </div>

          <DsparkInteractionContext.Provider
            value={{
              select: handleSelectNode,
              toggleExpand: handleToggleExpand,
              selectDraftLayer: setActiveDraftLayer,
            }}
          >
            <ReactFlow<DsparkFlowNode, DsparkFlowEdge>
              nodes={projected.nodes}
              edges={projected.edges}
              nodeTypes={nodeTypes}
              edgeTypes={edgeTypes}
              nodesDraggable={false}
              nodesConnectable={false}
              elementsSelectable={false}
              edgesReconnectable={false}
              zoomOnDoubleClick={false}
              deleteKeyCode={null}
              minZoom={0.18}
              maxZoom={1.55}
              onNodeClick={(_, n) => handleSelectNode(n.id)}
              onNodeDoubleClick={(_, n) => {
                if (n.data.group) handleToggleExpand(n.id);
              }}
              onPaneClick={() => setSelectedId(null)}
              proOptions={{ hideAttribution: true }}
            >
              <Background variant={BackgroundVariant.Dots} gap={20} size={1.1} color="#d3dee8" />
              <Controls showInteractive={false} />
            </ReactFlow>
          </DsparkInteractionContext.Provider>

          <footer className="dspark-stage-footer">
            <span>
              <i className="legend-dot is-up" /> 上游来源
              <i className="legend-dot is-down" /> 下游去向
              <i className="legend-dot is-bus" /> C_target 母线广播
              {mode === 'training' && flowOverlay === 'backward' && (
                <>
                  <i className="legend-dot is-grad" /> ∂L/∂θ 反向梯度流
                </>
              )}
            </span>
            <span>单击任意节点在右侧抽屉查看真实 Case 切面与源码 · 点击「展开」或双击模块原地拆解内部子图</span>
          </footer>
        </main>

        {inspectorOpen && selectedSpec && (
          <DsparkInspector
            key={selectedSpec.id}
            model={graphModel}
            spec={selectedSpec}
            preset={preset}
            inferenceCase={evaluatedInference}
            trainingCase={evaluatedTraining}
            activeDraftLayer={activeDraftLayer}
            onSelectDraftLayer={setActiveDraftLayer}
            onSelectNode={(id) => {
              handleSelectNode(id);
              setTimeout(() => fitCanvas([id]), 60);
            }}
            onClose={() => setInspectorOpen(false)}
          />
        )}
      </div>
    </div>
  );
}
