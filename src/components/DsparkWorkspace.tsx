import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Background,
  BackgroundVariant,
  Controls,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
} from '@xyflow/react';
import { Maximize2, ScanSearch, X } from 'lucide-react';
import '@xyflow/react/dist/style.css';
import '../styles-dspark.css';
import type { DsparkMode } from '../domain/dspark-cases';
import {
  buildDsparkInferenceSchematic,
  buildDsparkTrainingSchematic,
  highlightDsparkSchematic,
  type DsparkFlowEdge,
  type DsparkFlowNode,
  type DsparkModalDetail,
} from '../domain/dspark-graph';
import {
  FormulaCardNode,
  LoopFrameNode,
  SchematicInteraction,
  SchematicMath,
  StageOvalNode,
  VarCardNode,
} from './dspark/DsparkNode';
import DsparkEdge from './dspark/DsparkEdge';

const nodeTypes = {
  stageOval: StageOvalNode,
  loopFrame: LoopFrameNode,
  varCard: VarCardNode,
  formulaCard: FormulaCardNode,
};
const edgeTypes = {
  dsparkEdge: DsparkEdge,
};

interface Props {
  onReturnHome?: () => void;
}

type ViewFitMode = 'reading' | 'overview';

let persistedMode: DsparkMode = 'inference';
let persistedPreset: 'qwen3-8b' | 'qwen3-14b' = 'qwen3-14b';

function DsparkModalDialog({
  detail,
  onClose,
  onJumpByName,
}: {
  detail: DsparkModalDetail;
  onClose: () => void;
  onJumpByName: (varName: string) => void;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose]);

  return (
    <div
      className="dspark-modal-backdrop"
      role="presentation"
      onClick={onClose}
    >
      <div
        className="dspark-modal-card"
        role="dialog"
        aria-modal="true"
        aria-label={detail.name}
        onClick={(e) => e.stopPropagation()}
      >
        <header className="dspark-modal-header">
          <div className="dspark-modal-title-group">
            <span className={`dspark-modal-stage tone-${detail.stageTone}`}>
              {detail.stageTitle}
            </span>
            <div className="dspark-modal-heading-row">
              <h3>
                <code>{detail.name}</code>
                {detail.aliasTo && (
                  <span className="dspark-modal-alias">
                    ┄▸ <code>{detail.aliasTo}</code>
                  </span>
                )}
              </h3>
              <span className="dspark-modal-shape">
                <SchematicMath latex={detail.shapeLatex} display={false} />
              </span>
            </div>
          </div>
          <button
            type="button"
            className="dspark-modal-close"
            aria-label="关闭说明卡片"
            onClick={onClose}
          >
            <X size={16} />
          </button>
        </header>

        <div className="dspark-modal-body">
          <p className="dspark-modal-summary">{detail.summary}</p>

          {detail.upperMathLatex && (
            <section className="dspark-modal-section">
              <h4>纯数学计算表达式</h4>
              <div className="dspark-modal-formula-box">
                <div className="dspark-modal-formula-upper">
                  <SchematicMath latex={detail.upperMathLatex} display={true} />
                </div>
                {detail.lowerParamLatex && (
                  <div className="dspark-modal-formula-lower">
                    <SchematicMath latex={detail.lowerParamLatex} display={false} />
                  </div>
                )}
              </div>
            </section>
          )}

          {detail.axes.length > 0 && (
            <section className="dspark-modal-section">
              <h4>各维轴物理含义</h4>
              <table className="dspark-modal-axes-table">
                <thead>
                  <tr>
                    <th>维度轴</th>
                    <th>当前数值</th>
                    <th>含义说明</th>
                  </tr>
                </thead>
                <tbody>
                  {detail.axes.map((axis, idx) => (
                    <tr key={`${axis.symbol}-${idx}`}>
                      <td>
                        <code>{axis.symbol}</code>
                      </td>
                      <td>
                        <SchematicMath latex={String(axis.size)} display={false} />
                      </td>
                      <td>{axis.meaning}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          )}

          {(detail.upstreamNames.length > 0 || detail.downstreamNames.length > 0) && (
            <section className="dspark-modal-section dspark-modal-flow-grid">
              <div>
                <h4>上游输入变量</h4>
                <div className="dspark-modal-chips">
                  {detail.upstreamNames.length ? (
                    detail.upstreamNames.map((n) => (
                      <button
                        key={n}
                        type="button"
                        className="dspark-modal-chip is-up"
                        onClick={() => onJumpByName(n)}
                      >
                        <code>{n}</code>
                      </button>
                    ))
                  ) : (
                    <span className="dspark-modal-empty">本轮起点输入 / 冻结权重</span>
                  )}
                </div>
              </div>
              <div>
                <h4>下游去向变量</h4>
                <div className="dspark-modal-chips">
                  {detail.downstreamNames.length ? (
                    detail.downstreamNames.map((n) => (
                      <button
                        key={n}
                        type="button"
                        className="dspark-modal-chip is-down"
                        onClick={() => onJumpByName(n)}
                      >
                        <code>{n}</code>
                      </button>
                    ))
                  ) : (
                    <span className="dspark-modal-empty">本轮终点输出 / 交接下一轮</span>
                  )}
                </div>
              </div>
            </section>
          )}
        </div>

        <footer className="dspark-modal-footer">
          <span>DeepSpec 源码定位：</span>
          <code>{detail.sourceFile}</code>
          <span>·</span>
          <code>{detail.sourceSymbol}</code>
        </footer>
      </div>
    </div>
  );
}

function DsparkSchematicInner() {
  const [mode, setMode] = useState<DsparkMode>(persistedMode);
  const [presetId, setPresetId] = useState<'qwen3-8b' | 'qwen3-14b'>(persistedPreset);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [modalId, setModalId] = useState<string | null>(null);
  const [fitMode, setFitMode] = useState<ViewFitMode>('reading');
  const [fitTrigger, setFitTrigger] = useState<number>(1);

  const stageRef = useRef<HTMLElement>(null);
  const flow = useReactFlow<DsparkFlowNode, DsparkFlowEdge>();

  useEffect(() => {
    persistedMode = mode;
    persistedPreset = presetId;
  }, [mode, presetId]);

  const schematic = useMemo(
    () =>
      mode === 'inference'
        ? buildDsparkInferenceSchematic(presetId)
        : buildDsparkTrainingSchematic(presetId),
    [mode, presetId]
  );

  const highlighted = useMemo(
    () => highlightDsparkSchematic(schematic, selectedId),
    [schematic, selectedId]
  );

  const applyViewportFit = useCallback(
    (targetMode: ViewFitMode, duration = 0) => {
      const pane = stageRef.current?.querySelector('.react-flow') as HTMLElement | null;
      if (!pane || pane.clientWidth <= 0 || pane.clientHeight <= 0) return;
      const { width, height } = schematic.bounds;

      if (targetMode === 'overview') {
        const zoom = Math.max(
          0.08,
          Math.min(1, (pane.clientWidth - 44) / width, (pane.clientHeight - 64) / height)
        );
        void flow.setViewport(
          {
            x: (pane.clientWidth - width * zoom) / 2,
            y: (pane.clientHeight - height * zoom) / 2 - 8,
            zoom,
          },
          { duration }
        );
      } else {
        // Comfortable left-to-right reading zoom: fit full height cleanly, anchor at Column 0
        const zoom = Math.max(0.58, Math.min(0.92, (pane.clientHeight - 56) / height));
        void flow.setViewport(
          {
            x: 20,
            y: Math.max(12, (pane.clientHeight - height * zoom) / 2 - 8),
            zoom,
          },
          { duration }
        );
      }
    },
    [schematic.bounds, flow]
  );

  useEffect(() => {
    const timer = setTimeout(() => {
      applyViewportFit(fitMode, fitTrigger > 1 ? 180 : 0);
    }, 24);
    return () => clearTimeout(timer);
  }, [schematic.id, fitMode, fitTrigger, applyViewportFit]);

  const onSelect = useCallback((id: string) => {
    setSelectedId((prev) => (prev === id ? null : id));
  }, []);

  const onOpenModal = useCallback((id: string) => {
    setSelectedId(id);
    setModalId(id);
  }, []);

  const switchMode = useCallback(
    (next: DsparkMode) => {
      if (next === mode) return;
      setMode(next);
      setSelectedId(null);
      setModalId(null);
      setFitMode('reading');
      setFitTrigger((n) => n + 1);
    },
    [mode]
  );

  const jumpModalByVarName = useCallback(
    (varName: string) => {
      for (const [id, det] of schematic.details) {
        if (det.kind === 'variable' && (det.name === varName || det.aliasTo === varName)) {
          setSelectedId(id);
          setModalId(id);
          return;
        }
      }
    },
    [schematic.details]
  );

  const modalDetail = modalId ? schematic.details.get(modalId) ?? null : null;

  return (
    <div className="architecture-explorer dspark-workspace" aria-label="DSpark 从左往右数学架构图">
      <main className="tensor-stage" ref={stageRef}>
        <SchematicInteraction.Provider value={{ onSelect, onOpenModal }}>
          <ReactFlow<DsparkFlowNode, DsparkFlowEdge>
            nodes={highlighted.nodes}
            edges={highlighted.edges}
            nodeTypes={nodeTypes}
            edgeTypes={edgeTypes}
            nodesDraggable={false}
            nodesConnectable={false}
            elementsSelectable={false}
            edgesReconnectable={false}
            deleteKeyCode={null}
            zoomOnDoubleClick={false}
            autoPanOnNodeFocus={false}
            panOnScroll={true}
            minZoom={0.07}
            maxZoom={1.75}
            onPaneClick={() => setSelectedId(null)}
            onEdgeClick={(_, edge) => {
              if (edge.data?.sourceVarId) onSelect(edge.data.sourceVarId);
            }}
            proOptions={{ hideAttribution: true }}
          >
            <Background variant={BackgroundVariant.Dots} gap={22} size={1} color="#d9e3ed" />
            <Controls showInteractive={false} />
          </ReactFlow>
        </SchematicInteraction.Provider>

        {/* Minimal bottom-left pill: Mode + Model Size + Reading/Overview Fit Toggle */}
        <div className="dspark-corner-pill" role="group" aria-label="DSpark 视图切换">
          <div className="dspark-corner-tabs" role="tablist" aria-label="训练与推理切换">
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'inference'}
              onClick={() => switchMode('inference')}
            >
              推理
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'training'}
              onClick={() => switchMode('training')}
            >
              训练
            </button>
          </div>
          <select
            aria-label="模型尺寸"
            value={presetId}
            onChange={(e) => {
              setPresetId(e.target.value as 'qwen3-8b' | 'qwen3-14b');
              setSelectedId(null);
              setModalId(null);
            }}
          >
            <option value="qwen3-14b">Qwen3-14B</option>
            <option value="qwen3-8b">Qwen3-8B</option>
          </select>
          <button
            type="button"
            className="dspark-corner-fit"
            title={fitMode === 'reading' ? '缩放到一屏查看全图' : '放大回左起清晰阅读比例'}
            onClick={() => {
              setFitMode((prev) => (prev === 'reading' ? 'overview' : 'reading'));
              setFitTrigger((n) => n + 1);
            }}
          >
            {fitMode === 'reading' ? (
              <>
                <Maximize2 size={12} />
                <span>全局总览</span>
              </>
            ) : (
              <>
                <ScanSearch size={12} />
                <span>阅读比例</span>
              </>
            )}
          </button>
        </div>

        {modalDetail && (
          <DsparkModalDialog
            detail={modalDetail}
            onClose={() => setModalId(null)}
            onJumpByName={jumpModalByVarName}
          />
        )}
      </main>
    </div>
  );
}

export default function DsparkWorkspace(_props: Props) {
  return (
    <ReactFlowProvider>
      <DsparkSchematicInner />
    </ReactFlowProvider>
  );
}
