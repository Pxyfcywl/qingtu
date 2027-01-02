import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Background,
  BackgroundVariant,
  Controls,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
} from '@xyflow/react';
import { RotateCcw } from 'lucide-react';
import '@xyflow/react/dist/style.css';
import '../styles-dspark.css';
import type { DsparkMode } from '../domain/dspark-cases';
import {
  buildDsparkInferenceTensorModel,
  buildDsparkTrainingTensorModel,
  descendants,
  projectTensorModel,
  type ExplorerFlowEdge,
  type ExplorerFlowNode,
} from '../domain/dspark-graph';
import DsparkNode, { TensorInteraction } from './dspark/DsparkNode';
import DsparkEdge from './dspark/DsparkEdge';

const nodeTypes = { tensorItem: DsparkNode };
const edgeTypes = { tensorLink: DsparkEdge };

interface Props {
  onReturnHome?: () => void;
}

interface ModeSession {
  expanded: string[];
  selected: string | null;
  activeLayer: number;
  activeStep: number;
  unrollLayers: boolean;
}

const modeSessions: Record<DsparkMode, ModeSession> = {
  inference: { expanded: [], selected: null, activeLayer: 1, activeStep: 1, unrollLayers: false },
  training: { expanded: [], selected: null, activeLayer: 1, activeStep: 1, unrollLayers: false },
};
let persistedMode: DsparkMode = 'inference';
let persistedPreset: 'qwen3-8b' | 'qwen3-14b' = 'qwen3-14b';

function DsparkExplorerInner() {
  const [mode, setMode] = useState<DsparkMode>(persistedMode);
  const [presetId, setPresetId] = useState<'qwen3-8b' | 'qwen3-14b'>(persistedPreset);
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set(modeSessions[persistedMode].expanded));
  const [selected, setSelected] = useState<string | null>(modeSessions[persistedMode].selected);
  const [activeLayer, setActiveLayer] = useState<number>(modeSessions[persistedMode].activeLayer);
  const [activeStep, setActiveStep] = useState<number>(modeSessions[persistedMode].activeStep);
  const [unrollLayers, setUnrollLayers] = useState<boolean>(modeSessions[persistedMode].unrollLayers);
  const [focusTarget, setFocusTarget] = useState<string>('@all');

  const stageRef = useRef<HTMLElement>(null);
  const flow = useReactFlow<ExplorerFlowNode, ExplorerFlowEdge>();

  useEffect(() => {
    persistedMode = mode;
    persistedPreset = presetId;
    modeSessions[mode] = {
      expanded: [...expanded],
      selected,
      activeLayer,
      activeStep,
      unrollLayers,
    };
  }, [mode, presetId, expanded, selected, activeLayer, activeStep, unrollLayers]);

  const model = useMemo(() => {
    const opts = { presetId, requested: expanded, activeLayer, activeStep, unrollLayers };
    return mode === 'inference'
      ? buildDsparkInferenceTensorModel(opts)
      : buildDsparkTrainingTensorModel(opts);
  }, [mode, presetId, expanded, activeLayer, activeStep, unrollLayers]);

  const projected = useMemo(
    () => projectTensorModel(model, expanded, selected),
    [model, expanded, selected]
  );

  const fitNodes = useCallback(
    (ids: string[], minZoom = 0.08, maxZoom = 1, duration = 180) => {
      const pane = stageRef.current?.querySelector('.react-flow') as HTMLElement | null;
      if (!pane || pane.clientWidth <= 0 || pane.clientHeight <= 0) return;
      const lookup = new Map(projected.nodes.map((n) => [n.id, n]));
      const absolute = (id: string): { x: number; y: number } => {
        const n = lookup.get(id)!;
        if (!n.parentId || !lookup.has(n.parentId)) return n.position;
        const p = absolute(n.parentId);
        return { x: p.x + n.position.x, y: p.y + n.position.y };
      };
      const boxes = ids
        .map((id) => lookup.get(id))
        .filter((n): n is ExplorerFlowNode => !!n)
        .map((n) => ({ ...absolute(n.id), width: n.data.width, height: n.data.height }));
      if (!boxes.length) return;
      const x = Math.min(...boxes.map((b) => b.x));
      const y = Math.min(...boxes.map((b) => b.y));
      let maxRight = Math.max(...boxes.map((b) => b.x + b.width));
      if (ids.length > 1) {
        for (const e of projected.edges) {
          if (e.data?.lane !== undefined) maxRight = Math.max(maxRight, e.data.lane + 18);
        }
      }
      const width = maxRight - x;
      const height = Math.max(...boxes.map((b) => b.y + b.height)) - y;
      const zoom = Math.max(
        minZoom,
        Math.min(maxZoom, pane.clientWidth / (width * 1.14), pane.clientHeight / (height * 1.14))
      );
      void flow.setViewport(
        {
          x: pane.clientWidth / 2 - (x + width / 2) * zoom,
          y: pane.clientHeight / 2 - (y + height / 2) * zoom,
          zoom,
        },
        { duration }
      );
    },
    [projected.nodes, projected.edges, flow]
  );

  useEffect(() => {
    if (!focusTarget) return;
    const timer = setTimeout(() => {
      if (focusTarget === '@all') {
        fitNodes(model.roots, 0.08, 1, 0);
      } else {
        const visId = projected.visibleFor.get(focusTarget) ?? focusTarget;
        fitNodes([visId], 0.24, 0.92, 180);
      }
      setFocusTarget('');
    }, 30);
    return () => clearTimeout(timer);
  }, [focusTarget, model.roots, projected.visibleFor, fitNodes]);

  const switchMode = useCallback((next: DsparkMode) => {
    if (next === mode) return;
    const saved = modeSessions[next];
    setMode(next);
    setExpanded(new Set(saved.expanded));
    setSelected(saved.selected);
    setActiveLayer(saved.activeLayer);
    setActiveStep(saved.activeStep);
    setUnrollLayers(saved.unrollLayers);
    setFocusTarget('@all');
  }, [mode]);

  const select = useCallback((id: string) => setSelected(id), []);

  const toggle = useCallback(
    (id: string) => {
      setExpanded((before) => {
        const next = new Set(before);
        if (next.has(id)) next.delete(id);
        else next.add(id);
        return next;
      });
      if (!selected || !descendants(model, id).has(selected)) {
        setSelected(id);
      }
      setFocusTarget(id);
    },
    [model, selected]
  );

  const iteration = useCallback(
    (id: string, nextVal: number) => {
      const isStep = id.endsWith('/markov');
      const keyWord = isStep ? 'step' : 'layer';
      const oldVal = isStep ? activeStep : activeLayer;
      const oldPrefix = `${id}/${keyWord}${oldVal}`;
      const nextPrefix = `${id}/${keyWord}${nextVal}`;

      if (isStep) setActiveStep(nextVal);
      else setActiveLayer(nextVal);

      setExpanded((before) => {
        const mapped = [...before].map((p) =>
          p === oldPrefix || p.startsWith(oldPrefix + '/')
            ? nextPrefix + p.slice(oldPrefix.length)
            : p
        );
        return new Set(mapped);
      });
      if (selected === oldPrefix || selected?.startsWith(oldPrefix + '/')) {
        setSelected(nextPrefix + selected.slice(oldPrefix.length));
      }
      setFocusTarget(id);
    },
    [activeLayer, activeStep, selected]
  );

  const toggleUnroll = useCallback((id: string) => {
    setUnrollLayers((prev) => !prev);
    setFocusTarget(id);
  }, []);

  return (
    <div className="architecture-explorer dspark-workspace" aria-label="DSpark 变量流架构图">
      {/* Pure full-bleed center stage: NO left sidebar, NO top toolbar */}
      <main className="tensor-stage" ref={stageRef}>
        <TensorInteraction.Provider value={{ select, toggle, iteration, toggleUnroll }}>
          <ReactFlow<ExplorerFlowNode, ExplorerFlowEdge>
            nodes={projected.nodes}
            edges={projected.edges}
            nodeTypes={nodeTypes}
            edgeTypes={edgeTypes}
            nodesDraggable={false}
            nodesConnectable={false}
            elementsSelectable={false}
            edgesReconnectable={false}
            deleteKeyCode={null}
            zoomOnDoubleClick={false}
            autoPanOnNodeFocus={false}
            minZoom={0.06}
            maxZoom={1.6}
            onNodeClick={(_, n) => select(n.id)}
            onPaneClick={() => setSelected(null)}
            onEdgeClick={(_, e) => {
              if (e.data?.tensorId) select(e.data.tensorId);
            }}
            proOptions={{ hideAttribution: true }}
          >
            <Background variant={BackgroundVariant.Dots} gap={22} size={1} color="#d9e3ed" />
            <Controls showInteractive={false} />
          </ReactFlow>
        </TensorInteraction.Provider>

        {/* Minimal corner switch symmetric with bottom-right ReactFlow Controls (0 left bar, 0 top bar) */}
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
            onChange={(e) => setPresetId(e.target.value as 'qwen3-8b' | 'qwen3-14b')}
          >
            <option value="qwen3-14b">Qwen3-14B</option>
            <option value="qwen3-8b">Qwen3-8B</option>
          </select>
          {expanded.size > 0 && (
            <button
              type="button"
              className="dspark-corner-reset"
              title="收起全部展开模块"
              aria-label="收起全部模块"
              onClick={() => {
                setExpanded(new Set());
                setSelected(null);
                setFocusTarget('@all');
              }}
            >
              <RotateCcw size={13} />
            </button>
          )}
        </div>
      </main>
    </div>
  );
}

export default function DsparkWorkspace(_props: Props) {
  return (
    <ReactFlowProvider>
      <DsparkExplorerInner />
    </ReactFlowProvider>
  );
}
