import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  Background,
  BackgroundVariant,
  Controls,
  ReactFlow,
  ReactFlowProvider,
  type Viewport,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import {
  ArrowLeft,
  ChevronDown,
  ChevronRight,
  Code2,
  Cpu,
  FoldVertical,
  Layers,
  Maximize2,
  UnfoldVertical,
  X,
} from 'lucide-react';
import {
  DSPARK_MODEL_PRESETS,
  type DsparkMode,
  type DsparkModelPresetId,
} from '../domain/dspark-cases';
import {
  buildDsparkInferenceModel,
  buildDsparkTrainingModel,
  getAncestorChain,
  projectDsparkModel,
  type DsparkFlowEdge,
  type DsparkFlowNode,
} from '../domain/dspark-graph';
import DsparkNode, { DsparkInteractionContext } from './dspark/DsparkNode';
import DsparkEdge from './dspark/DsparkEdge';
import DsparkDetailPage from './dspark/DsparkInspector';
import '../styles-dspark.css';

const nodeTypes = { dsparkNode: DsparkNode };
const edgeTypes = { dsparkEdge: DsparkEdge };

export interface DsparkWorkspaceProps {
  onReturnHome: () => void;
}

function computeFittedViewport(
  nodes: DsparkFlowNode[],
  edges: DsparkFlowEdge[],
  paneWidth: number,
  paneHeight: number
): Viewport {
  if (!nodes.length || paneWidth <= 0 || paneHeight <= 0) {
    return { x: 0, y: 0, zoom: 1 };
  }
  const topNodes = nodes.filter((n) => !n.parentId);
  const rects = (topNodes.length ? topNodes : nodes).map((n) => ({
    x: n.position.x,
    y: n.position.y,
    w: Number(n.style?.width ?? 316),
    h: Number(n.style?.height ?? 92),
  }));

  const cycleLanes = edges
    .filter((e) => e.data?.isCycleBack && e.data.laneX !== undefined)
    .map((e) => e.data!.laneX! - 58);
  const rightLanes = edges
    .filter((e) => !e.data?.isCycleBack && e.data?.laneX !== undefined)
    .map((e) => e.data!.laneX! + 72);

  const minX = Math.min(...rects.map((r) => r.x), ...cycleLanes) - 42;
  const minY = Math.min(...rects.map((r) => r.y)) - 32;
  const maxX = Math.max(...rects.map((r) => r.x + r.w), ...rightLanes) + 46;
  const maxY = Math.max(...rects.map((r) => r.y + r.h)) + 56;
  const w = Math.max(1, maxX - minX);
  const h = Math.max(1, maxY - minY);
  const zoom = Math.max(0.22, Math.min(1.04, paneWidth / w, paneHeight / h));
  return {
    x: paneWidth / 2 - (minX + w / 2) * zoom,
    y: paneHeight / 2 - (minY + h / 2) * zoom,
    zoom,
  };
}

export default function DsparkWorkspace(props: DsparkWorkspaceProps) {
  return (
    <ReactFlowProvider>
      <DsparkExplorerInner {...props} />
    </ReactFlowProvider>
  );
}

function DsparkExplorerInner({ onReturnHome }: DsparkWorkspaceProps) {
  const stageRef = useRef<HTMLDivElement>(null);
  const [paneSize, setPaneSize] = useState<{ w: number; h: number }>({
    w: typeof window !== 'undefined' ? window.innerWidth : 1440,
    h: typeof window !== 'undefined' ? Math.max(480, window.innerHeight - 90) : 820,
  });

  const [mode, setMode] = useState<DsparkMode>('inference');
  const [presetId, setPresetId] = useState<DsparkModelPresetId>('qwen3-14b');

  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const [focusScopeId, setFocusScopeId] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detailNodeId, setDetailNodeId] = useState<string | null>(null);

  const [activeLayer, setActiveLayer] = useState(0);
  const [unroll5Layers, setUnroll5Layers] = useState(false);
  const [markovStep, setMarkovStep] = useState(0);

  const preset = DSPARK_MODEL_PRESETS[presetId];

  const model = useMemo(() => {
    const opts = { activeLayer, unroll5Layers, markovStep };
    return mode === 'inference'
      ? buildDsparkInferenceModel(preset, opts)
      : buildDsparkTrainingModel(preset, opts);
  }, [mode, preset, activeLayer, unroll5Layers, markovStep]);

  const projected = useMemo(
    () => projectDsparkModel(model, expanded, selectedId, focusScopeId),
    [model, expanded, selectedId, focusScopeId]
  );

  const expandedKey = useMemo(() => [...expanded].sort().join('|'), [expanded]);
  const layoutKey = `${model.id}::${expandedKey}::${focusScopeId ?? 'root'}`;

  // Synchronously track stage dimensions and compute exact zero-flicker fitted viewport on structural changes
  useLayoutEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const measure = () => {
      if (el.clientWidth > 0 && el.clientHeight > 0) {
        setPaneSize((prev) =>
          prev.w === el.clientWidth && prev.h === el.clientHeight
            ? prev
            : { w: el.clientWidth, h: el.clientHeight }
        );
      }
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [detailNodeId]);

  const autoViewport = useMemo(
    () => computeFittedViewport(projected.nodes, projected.edges, paneSize.w, paneSize.h),
    // Recompute default fitted viewport only when graph structure or pane size changes (never on node selection!)
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [layoutKey, paneSize.w, paneSize.h]
  );

  const [userViewport, setUserViewport] = useState<{ key: string; vp: Viewport } | null>(null);
  const activeViewport = userViewport && userViewport.key === layoutKey ? userViewport.vp : autoViewport;

  const fitCanvas = useCallback(() => {
    const w = stageRef.current?.clientWidth || paneSize.w;
    const h = stageRef.current?.clientHeight || paneSize.h;
    setUserViewport({
      key: layoutKey,
      vp: computeFittedViewport(projected.nodes, projected.edges, w, h),
    });
  }, [layoutKey, paneSize.h, paneSize.w, projected.edges, projected.nodes]);

  const switchMode = (next: DsparkMode) => {
    setMode(next);
    setExpanded(new Set());
    setFocusScopeId(null);
    setSelectedId(null);
    setDetailNodeId(null);
    setUnroll5Layers(false);
  };

  const toggleExpand = useCallback((id: string) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        for (const k of [...next]) {
          if (k === id || k.startsWith(`${id}/`)) next.delete(k);
        }
      } else {
        next.add(id);
      }
      return next;
    });
    setSelectedId(id);
  }, []);

  const expandOneLevel = () => {
    const visibleCollapsedGroups = projected.nodes
      .filter((n) => n.data.group && !n.data.open)
      .map((n) => n.id);
    if (!visibleCollapsedGroups.length) return;
    setExpanded((prev) => {
      const next = new Set(prev);
      for (const id of visibleCollapsedGroups) next.add(id);
      return next;
    });
  };

  const collapseAll = () => {
    setExpanded(new Set());
    setFocusScopeId(null);
    setSelectedId(null);
  };

  const focusScope = useCallback((id: string) => {
    setDetailNodeId(null);
    setFocusScopeId(id);
    setSelectedId(null);
  }, []);

  const openDetail = useCallback((id: string) => {
    setSelectedId(id);
    setDetailNodeId(id);
  }, []);

  const setIteration = useCallback((unit: '层' | '步', idx: number) => {
    if (unit === '层') setActiveLayer(idx);
    else setMarkovStep(idx);
  }, []);

  const toggleUnroll5Layers = useCallback(() => {
    setUnroll5Layers((u) => !u);
  }, []);

  const focusCrumbs = useMemo(
    () => getAncestorChain(model, focusScopeId),
    [model, focusScopeId]
  );

  const selectedItem = selectedId ? model.items.get(selectedId) : undefined;
  const detailItem = detailNodeId ? model.items.get(detailNodeId) : undefined;

  return (
    <div className="dspark-workspace" aria-label="DSpark 核心架构画布">
      <header className="dspark-topbar">
        <button type="button" className="dspark-back-btn" onClick={onReturnHome}>
          <ArrowLeft size={15} />
          <span>首页</span>
        </button>

        <div className="dspark-brand-title">
          <Cpu size={17} />
          <strong>DSpark</strong>
        </div>

        <div className="dspark-mode-switch" role="tablist" aria-label="DSpark 训练与推理切换">
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'inference'}
            onClick={() => switchMode('inference')}
          >
            推理架构
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'training'}
            onClick={() => switchMode('training')}
          >
            训练架构
          </button>
        </div>

        {focusCrumbs.length > 0 && !detailItem && (
          <nav className="dspark-inline-crumbs" aria-label="聚焦层级面包屑">
            <button type="button" onClick={() => setFocusScopeId(null)}>
              全局总览
            </button>
            {focusCrumbs.map((c) => (
              <span key={c.id} className="crumb-seg">
                <ChevronRight size={13} />
                <button
                  type="button"
                  className={c.id === focusScopeId ? 'is-current' : ''}
                  onClick={() => setFocusScopeId(c.id)}
                >
                  {c.title}
                </button>
              </span>
            ))}
          </nav>
        )}

        <div className="dspark-topbar-right">
          {!detailItem && (
            <div className="axis-color-legend" aria-label="维度轴配色">
              <span className="ax-b">B 批</span>
              <span className="ax-h">H 头</span>
              <span className="ax-t">S/T 序列</span>
              <span className="ax-d">D/r 通道</span>
              <span className="ax-v">V 词表</span>
            </div>
          )}

          <select
            aria-label="模型配置规格"
            value={presetId}
            onChange={(e) => setPresetId(e.target.value as DsparkModelPresetId)}
          >
            <option value="qwen3-8b">Qwen3-8B</option>
            <option value="qwen3-14b">Qwen3-14B</option>
          </select>

          {!detailItem && (
            <>
              <button type="button" onClick={expandOneLevel} title="将当前可见模块再展开一层">
                <UnfoldVertical size={13} />
                <span>展开一层</span>
              </button>
              <button
                type="button"
                onClick={collapseAll}
                disabled={expanded.size === 0 && !focusScopeId}
                title="收起全部已展开模块"
              >
                <FoldVertical size={13} />
                <span>全部收起</span>
              </button>
              <button type="button" onClick={fitCanvas} title="适应窗口">
                <Maximize2 size={13} />
                <span>适应画布</span>
              </button>
            </>
          )}
        </div>
      </header>

      {detailItem ? (
        <DsparkDetailPage
          model={model}
          item={detailItem}
          preset={preset}
          onJumpToItem={(targetId) => setDetailNodeId(targetId)}
          onBackToCanvas={() => setDetailNodeId(null)}
        />
      ) : (
        <main className="dspark-stage" ref={stageRef}>
          <DsparkInteractionContext.Provider
            value={{
              select: setSelectedId,
              toggleExpand,
              focusScope,
              openDetail,
              setIteration,
              toggleUnroll5Layers,
            }}
          >
            <ReactFlow<DsparkFlowNode, DsparkFlowEdge>
              key={`${mode}:${focusScopeId ?? 'root'}`}
              nodes={projected.nodes}
              edges={projected.edges}
              nodeTypes={nodeTypes}
              edgeTypes={edgeTypes}
              viewport={activeViewport}
              onViewportChange={(vp) => setUserViewport({ key: layoutKey, vp })}
              nodesDraggable={false}
              nodesConnectable={false}
              elementsSelectable={false}
              edgesReconnectable={false}
              zoomOnDoubleClick={false}
              deleteKeyCode={null}
              minZoom={0.18}
              maxZoom={1.55}
              onPaneClick={() => setSelectedId(null)}
              proOptions={{ hideAttribution: true }}
            >
              <Background variant={BackgroundVariant.Dots} gap={22} size={1} color="#dce5ef" />
              <Controls showInteractive={false} />
            </ReactFlow>
          </DsparkInteractionContext.Provider>

          {selectedItem && (
            <div className="dspark-selection-pill" role="region" aria-label="选中节点操作栏">
              <code className="pill-tensor">{selectedItem.tensorName}</code>
              <strong>{selectedItem.title}</strong>

              {!!selectedItem.children?.length && (
                <>
                  <button type="button" onClick={() => toggleExpand(selectedItem.id)}>
                    {expanded.has(selectedItem.id) ? (
                      <>
                        <ChevronDown size={14} /> 收起模块
                      </>
                    ) : (
                      <>
                        <ChevronRight size={14} /> 原地展开
                      </>
                    )}
                  </button>
                  <button type="button" onClick={() => focusScope(selectedItem.id)}>
                    <Layers size={13} /> 聚焦子图
                  </button>
                </>
              )}

              <button type="button" className="is-primary" onClick={() => openDetail(selectedItem.id)}>
                <Code2 size={14} /> 源码与公式
              </button>

              <button
                type="button"
                className="pill-dismiss"
                aria-label="取消选中"
                onClick={() => setSelectedId(null)}
              >
                <X size={14} />
              </button>
            </div>
          )}
        </main>
      )}
    </div>
  );
}
