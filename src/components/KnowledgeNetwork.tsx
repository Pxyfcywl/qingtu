import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Compass,
  FileCode2,
  Link2,
  Maximize,
  Minus,
  PanelRightClose,
  PanelRightOpen,
  Pencil,
  Plus,
  Search,
  Sparkles,
  Target,
  Trash2,
  X,
} from 'lucide-react';
import BodyEditor from './Editor';
import { RichContent, toggleBodyTableFlatAtPath, toggleBodyTaskAtPath } from './RichContent';
import { requestDeleteSelected } from '../actions';
import { savePng } from '../bridge';
import {
  addQuestionNode,
  computeConcentricNeighborhood,
  computeGlobalRadarLayout,
  connectNetworkNodes,
  countRichBodyWords,
  DIFFICULTY_META,
  disconnectNetworkEdge,
  edgePairKey,
  encodeBodyTargetId,
  getNodeVariantBody,
  MASTERY_META,
  MAX_BRIEF_WORDS,
  setNodeVariantBody,
  updateNetworkEdgeLabel,
} from '../domain/network';
import type {
  CardBodyVariant,
  QuestionDifficulty,
  QuestionMastery,
  RichNode,
} from '../domain/types';
import { getNetworkViewSession, saveNetworkViewSession } from '../domain/workspace-session';
import { commitDrafts, openMarkdownCard, recordBodyEditPoint } from '../editing';
import { cancelOperations, startOperation } from '../operations';
import { editDocument, getState, patchState, showError, useApp } from '../state';
import '../styles-network.css';

function isRichBodyEmpty(body: RichNode | undefined): boolean {
  if (!body || !body.content?.length) return true;
  if (body.content.length === 1 && body.content[0].type === 'paragraph') {
    return !body.content[0].content?.length;
  }
  return false;
}

export default function KnowledgeNetwork({
  onPane,
  onReady,
}: {
  onPane: () => void;
  onReady: () => void;
}) {
  const { doc, selectedId, editingId, titleEditing } = useApp();
  const docId = doc?.id ?? '';
  const savedSession = useMemo(
    () => (docId ? getNetworkViewSession(docId) : undefined),
    [docId]
  );

  const [focusId, setFocusId] = useState<string>(() => {
    if (savedSession?.focusId && doc?.nodes[savedSession.focusId]) return savedSession.focusId;
    if (selectedId && doc?.nodes[selectedId]) return selectedId;
    return doc?.rootId ?? '';
  });
  const [history, setHistory] = useState<string[]>(() =>
    savedSession?.history?.length
      ? savedSession.history.filter(id => Boolean(doc?.nodes[id]))
      : doc?.rootId
        ? [doc.rootId]
        : []
  );
  const [cardVariant, setCardVariant] = useState<CardBodyVariant>(
    () => savedSession?.cardVariant ?? 'brief'
  );
  const [drawerOpen, setDrawerOpen] = useState<boolean>(() => savedSession?.drawerOpen ?? true);
  const [drawerWidth, setDrawerWidth] = useState<number>(() => savedSession?.drawerWidth ?? 520);
  const [resizingDrawer, setResizingDrawer] = useState(false);

  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [zoom, setZoom] = useState<number>(1);
  const [nudges, setNudges] = useState<Record<string, { dx: number; dy: number }>>({});
  const [draggingNodeId, setDraggingNodeId] = useState<string | null>(null);
  const [isPanning, setIsPanning] = useState(false);
  const [linkingSourceId, setLinkingSourceId] = useState<string | null>(null);
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null);

  const [finderOpen, setFinderOpen] = useState(false);
  const [finderQuery, setFinderQuery] = useState('');
  const [finderFilter, setFinderFilter] = useState<'all' | 'unmastered' | 'deep'>('all');
  const [liveBriefWords, setLiveBriefWords] = useState<number | null>(null);

  const stageRef = useRef<HTMLDivElement>(null);
  const titleInputRef = useRef<HTMLTextAreaElement>(null);
  const dragStateRef = useRef<{
    kind: 'pan' | 'node';
    nodeId?: string;
    startX: number;
    startY: number;
    lastX: number;
    lastY: number;
    moved: boolean;
  } | null>(null);

  useEffect(() => {
    onReady();
  }, [onReady]);

  // Keep focusId valid if nodes are deleted or undone
  useEffect(() => {
    if (!doc) return;
    if (!doc.nodes[focusId]) {
      const next = selectedId && doc.nodes[selectedId] ? selectedId : doc.rootId;
      setFocusId(next);
    }
  }, [doc, focusId, selectedId]);

  // Sync external selectedId changes (e.g. after node deletion fallback or undo)
  useEffect(() => {
    if (!doc || !selectedId || !doc.nodes[selectedId]) return;
    if (selectedId !== focusId) {
      setFocusId(selectedId);
    }
  }, [selectedId]); // eslint-disable-line react-hooks/exhaustive-deps

  // Persist session across tab switches
  useEffect(() => {
    if (!docId || !focusId) return;
    saveNetworkViewSession(docId, {
      focusId,
      history,
      cardVariant,
      drawerOpen,
      drawerWidth,
    });
  }, [docId, focusId, history, cardVariant, drawerOpen, drawerWidth]);

  const neighborhood = useMemo(
    () => (doc ? computeConcentricNeighborhood(doc, focusId, 2) : null),
    [doc, focusId]
  );

  const radarPoints = useMemo(() => (doc ? computeGlobalRadarLayout(doc) : {}), [doc]);

  const fitViewport = useCallback(
    (resetNudges = false) => {
      if (resetNudges) setNudges({});
      setPan({ x: 0, y: 0 });
      const pane = stageRef.current;
      if (!pane || !neighborhood) {
        setZoom(1);
        return;
      }
      const hasHop2 = neighborhood.placements.some(p => p.hop === 2);
      const hasHop1 = neighborhood.placements.some(p => p.hop === 1);
      const maxRX = hasHop2
        ? neighborhood.outerRadiusX + 130
        : hasHop1
          ? neighborhood.innerRadiusX + 140
          : 260;
      const maxRY = hasHop2
        ? neighborhood.outerRadiusY + 115
        : hasHop1
          ? neighborhood.innerRadiusY + 120
          : 220;
      const availW = Math.max(280, pane.clientWidth - 48);
      const availH = Math.max(260, pane.clientHeight - 110);
      const targetZoom = Math.min(1.08, availW / (maxRX * 2), availH / (maxRY * 2));
      setZoom(Math.max(0.42, Number(targetZoom.toFixed(3))));
    },
    [neighborhood]
  );

  // Auto-fit cleanly whenever focusId or ring count changes so 2-hop view is never clipped
  useLayoutEffect(() => {
    fitViewport(false);
  }, [focusId, drawerOpen]); // eslint-disable-line react-hooks/exhaustive-deps

  // Listen to topbar "布局" and bottom "适应画布" canvasAction events
  useEffect(() => {
    const onCanvasCmd = (event: Event) => {
      const cmd = (event as CustomEvent<string>).detail;
      if (cmd === 'fit') fitViewport(false);
      else if (cmd === 'layout') fitViewport(true);
      else if (cmd === 'in') setZoom(z => Math.min(1.85, Number((z * 1.15).toFixed(3))));
      else if (cmd === 'out') setZoom(z => Math.max(0.35, Number((z / 1.15).toFixed(3))));
    };
    window.addEventListener('qingtu-canvas', onCanvasCmd);
    return () => window.removeEventListener('qingtu-canvas', onCanvasCmd);
  }, [fitViewport]);

  // Support PNG Export of visible 2-Hop Concentric Knowledge Network
  useEffect(() => {
    const onExportPng = (event: Event) => {
      const current = getState().doc;
      const pane = stageRef.current;
      if (!current || !pane) return;
      const path = (event as CustomEvent<string>).detail;
      const op = startOperation('png-export');
      void (async () => {
        let clearCache: (() => void) | undefined;
        try {
          await document.fonts.ready;
          await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
          op.signal.throwIfAborted();
          const width = Math.max(640, pane.clientWidth);
          const height = Math.max(480, pane.clientHeight);
          const pixelRatio = Math.min(2, 8192 / Math.max(width, height));
          const { toBlob, clearResourceCache } = await import('../vendor/html-to-image');
          clearCache = clearResourceCache;
          const blob = await toBlob(pane, {
            backgroundColor: '#f8fbfb',
            width,
            height,
            pixelRatio,
            filter: el =>
              !(
                el instanceof HTMLElement &&
                el.matches('.network-top-hud,.network-finder-popover,.network-zoom-bar,.network-drawer-reopen')
              ),
          });
          if (!blob || blob.size < 100) throw new Error('图片导出为空');
          const bytes = await blob.arrayBuffer();
          op.signal.throwIfAborted();
          await savePng(path, bytes);
          patchState({ busy: '', notice: '知识网络图片已导出' });
        } catch (error) {
          if (!op.signal.aborted) showError(error);
        } finally {
          clearCache?.();
          if (getState().busy === '正在生成导图图片…') patchState({ busy: '' });
          op.finish();
        }
      })();
    };
    window.addEventListener('qingtu-export-png', onExportPng);
    return () => {
      window.removeEventListener('qingtu-export-png', onExportPng);
      cancelOperations('png-export');
    };
  }, []);

  const focusNode = doc?.nodes[focusId] ?? (doc ? doc.nodes[doc.rootId] : undefined);
  const targetBodyId = useMemo(
    () => (focusNode ? encodeBodyTargetId(focusNode.id, cardVariant) : ''),
    [focusNode, cardVariant]
  );
  const activeBody = useMemo(
    () => (focusNode ? getNodeVariantBody(focusNode, cardVariant) : undefined),
    [focusNode, cardVariant]
  );

  useEffect(() => {
    setLiveBriefWords(null);
  }, [focusNode?.id, cardVariant, focusNode?.briefBody]);

  // Auto-resize & focus title textarea when creating a new question node
  useLayoutEffect(() => {
    const el = titleInputRef.current;
    if (!el) return;
    el.style.height = '0px';
    el.style.height = `${Math.max(32, el.scrollHeight)}px`;
  }, [focusNode?.title, focusNode?.id, drawerWidth, drawerOpen]);

  useEffect(() => {
    if (!focusNode || titleEditing !== focusNode.id) return;
    setDrawerOpen(true);
    const frame = requestAnimationFrame(() => {
      const el = titleInputRef.current;
      if (el) {
        el.focus();
        el.select();
      }
      patchState({ titleEditing: null });
    });
    return () => cancelAnimationFrame(frame);
  }, [titleEditing, focusNode]);

  const navigateToNode = useCallback(
    (targetId: string, recordTrail = true) => {
      if (!doc?.nodes[targetId]) return;
      try {
        commitDrafts();
      } catch (error) {
        showError(error);
        return;
      }
      setSelectedEdgeId(null);
      setNudges({});
      setFocusId(targetId);
      setDrawerOpen(true);
      patchState({ selectedId: targetId, editingId: null, titleEditing: null });
      if (recordTrail) {
        setHistory(prev => {
          if (prev[prev.length - 1] === targetId) return prev;
          const filtered = prev.filter(id => id !== targetId && Boolean(doc.nodes[id]));
          const next = [...filtered, targetId];
          return next.length > 10 ? next.slice(next.length - 10) : next;
        });
      }
    },
    [doc]
  );

  const handleCreateQuestion = useCallback(
    (anchorId?: string) => {
      if (!doc) return;
      try {
        commitDrafts();
        const baseId = anchorId && doc.nodes[anchorId] ? anchorId : focusId;
        let createdId = '';
        editDocument(draft => {
          createdId = addQuestionNode(draft, baseId);
        });
        if (createdId) {
          setLinkingSourceId(null);
          setSelectedEdgeId(null);
          setCardVariant('brief');
          setDrawerOpen(true);
          setFocusId(createdId);
          setHistory(prev => [...prev.filter(id => id !== createdId), createdId].slice(-10));
          patchState({ selectedId: createdId, titleEditing: createdId, editingId: null });
        }
      } catch (error) {
        showError(error);
      }
    },
    [doc, focusId]
  );

  const handleToggleConnection = useCallback(
    (nodeA: string, nodeB: string) => {
      if (!doc || nodeA === nodeB) return;
      try {
        commitDrafts();
        const pair = edgePairKey(nodeA, nodeB);
        const existing = (doc.networkEdges ?? []).find(
          e => edgePairKey(e.source, e.target) === pair
        );
        if (existing) {
          editDocument(draft => disconnectNetworkEdge(draft, existing.id));
          patchState({ notice: '已断开这两个节点之间的关联连线' });
        } else {
          editDocument(draft => {
            connectNetworkNodes(draft, nodeA, nodeB);
          });
          patchState({ notice: '已建立网状关联连线' });
        }
      } catch (error) {
        showError(error);
      }
    },
    [doc]
  );

  // Delete selected edge via Delete/Backspace when an edge is selected
  useEffect(() => {
    if (!selectedEdgeId) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.isComposing || event.ctrlKey || event.metaKey || event.altKey) return;
      if (
        (event.target as Element)?.closest(
          'input,textarea,select,button,[contenteditable="true"]'
        ) ||
        document.querySelector('dialog[open],.modal-backdrop')
      ) {
        return;
      }
      if (event.key === 'Delete' || event.key === 'Backspace') {
        event.preventDefault();
        event.stopImmediatePropagation();
        editDocument(draft => disconnectNetworkEdge(draft, selectedEdgeId));
        setSelectedEdgeId(null);
      } else if (event.key === 'Escape') {
        setSelectedEdgeId(null);
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [selectedEdgeId]);

  // Resizable right drawer pointer tracking
  useEffect(() => {
    if (!resizingDrawer) return;
    const onMove = (event: PointerEvent) => {
      const nextW = window.innerWidth - event.clientX;
      setDrawerWidth(Math.max(380, Math.min(820, Math.round(nextW))));
    };
    const onUp = () => setResizingDrawer(false);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
  }, [resizingDrawer]);

  if (!doc || !neighborhood || !focusNode || !activeBody) {
    return <div className="canvas-empty" />;
  }

  const allNodes = Object.values(doc.nodes);
  const questionNodes = allNodes.filter(n => n.id !== doc.rootId);
  const masteredCount = allNodes.filter(n => n.mastery === 'mastered').length;

  const filteredFinderNodes = allNodes.filter(item => {
    if (finderFilter === 'unmastered' && item.mastery === 'mastered') return false;
    if (finderFilter === 'deep' && item.difficulty !== 'deep') return false;
    if (!finderQuery.trim()) return true;
    return item.title.toLocaleLowerCase().includes(finderQuery.trim().toLocaleLowerCase());
  });

  const getEffectiveCoords = (nodeId: string): { x: number; y: number } => {
    const base = neighborhood.placementById[nodeId];
    if (!base) return { x: 0, y: 0 };
    const delta = nudges[nodeId];
    return {
      x: base.x + (delta?.dx ?? 0),
      y: base.y + (delta?.dy ?? 0),
    };
  };

  const committedBriefWords = countRichBodyWords(focusNode.briefBody);
  const displayedBriefWords = liveBriefWords ?? committedBriefWords;
  const fullWords = countRichBodyWords(focusNode.body);
  const briefOverLimit = cardVariant === 'brief' && displayedBriefWords > MAX_BRIEF_WORDS;
  const briefWarn = cardVariant === 'brief' && displayedBriefWords > 850 && !briefOverLimit;
  const briefPct = Math.min(100, Math.round((displayedBriefWords / MAX_BRIEF_WORDS) * 100));

  const isEditingBody = editingId === targetBodyId;
  const directConnections = neighborhood.adjacency[focusNode.id] ?? [];
  const connectedSet = new Set([
    focusNode.id,
    ...directConnections.map(item => item.neighborId),
  ]);
  const linkableCandidates = allNodes.filter(n => !connectedSet.has(n.id));

  const switchVariant = (next: CardBodyVariant) => {
    if (next === cardVariant) return;
    try {
      commitDrafts();
      setCardVariant(next);
      patchState({ editingId: null });
    } catch (error) {
      showError(error);
    }
  };

  const moveBriefOverflowToFull = () => {
    const briefSource = focusNode.briefBody;
    editDocument(draft => {
      const target = draft.nodes[focusNode.id];
      if (!target) return;
      const appendix = briefSource?.content ?? [];
      if (appendix.length) {
        target.body = {
          type: 'doc',
          content: [...(target.body.content ?? []), ...structuredClone(appendix)],
        };
      }
    });
    setLiveBriefWords(null);
    setCardVariant('full');
    patchState({
      editingId: encodeBodyTargetId(focusNode.id, 'full'),
      notice: '已将省流版已保存内容复制到完整版，可继续自由扩展',
    });
  };

  const onStagePointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    const target = event.target as HTMLElement;
    if (target.closest('button,input,textarea,select,a,.network-edge-pill')) return;
    const cardEl = target.closest<HTMLElement>('[data-net-node-id]');
    onPane();
    setFinderOpen(false);
    if (cardEl) {
      const nodeId = cardEl.dataset.netNodeId!;
      dragStateRef.current = {
        kind: 'node',
        nodeId,
        startX: event.clientX,
        startY: event.clientY,
        lastX: event.clientX,
        lastY: event.clientY,
        moved: false,
      };
    } else {
      setSelectedEdgeId(null);
      setIsPanning(true);
      dragStateRef.current = {
        kind: 'pan',
        startX: event.clientX,
        startY: event.clientY,
        lastX: event.clientX,
        lastY: event.clientY,
        moved: false,
      };
    }
    event.currentTarget.setPointerCapture?.(event.pointerId);
  };

  const onStagePointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragStateRef.current;
    if (!drag) return;
    const dx = event.clientX - drag.lastX;
    const dy = event.clientY - drag.lastY;
    if (
      !drag.moved &&
      Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) > 5
    ) {
      drag.moved = true;
      if (drag.kind === 'node' && drag.nodeId) setDraggingNodeId(drag.nodeId);
    }
    if (!drag.moved) return;
    drag.lastX = event.clientX;
    drag.lastY = event.clientY;
    if (drag.kind === 'pan') {
      setPan(prev => ({ x: prev.x + dx, y: prev.y + dy }));
    } else if (drag.kind === 'node' && drag.nodeId) {
      const scale = Math.max(0.25, zoom);
      const id = drag.nodeId;
      setNudges(prev => ({
        ...prev,
        [id]: {
          dx: (prev[id]?.dx ?? 0) + dx / scale,
          dy: (prev[id]?.dy ?? 0) + dy / scale,
        },
      }));
    }
  };

  const onStagePointerUp = (event: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragStateRef.current;
    dragStateRef.current = null;
    setIsPanning(false);
    setDraggingNodeId(null);
    if (!drag) return;
    if (!drag.moved && drag.kind === 'node' && drag.nodeId) {
      if (linkingSourceId) {
        if (drag.nodeId !== linkingSourceId) {
          handleToggleConnection(linkingSourceId, drag.nodeId);
        }
        setLinkingSourceId(null);
        return;
      }
      navigateToNode(drag.nodeId, true);
    } else if (!drag.moved && drag.kind === 'pan' && linkingSourceId) {
      setLinkingSourceId(null);
    }
    event.currentTarget.releasePointerCapture?.(event.pointerId);
  };

  const onStageWheel = (event: React.WheelEvent<HTMLDivElement>) => {
    event.preventDefault();
    if (event.ctrlKey || event.metaKey) {
      const factor = Math.exp(-event.deltaY * 0.0045);
      setZoom(z => Math.max(0.35, Math.min(1.85, Number((z * factor).toFixed(3)))));
    } else {
      const factor = Math.exp(-event.deltaY * 0.0014);
      setZoom(z => Math.max(0.35, Math.min(1.85, Number((z * factor).toFixed(3)))));
    }
  };

  const hasInnerRing = neighborhood.placements.some(p => p.hop === 1);
  const hasOuterRing = neighborhood.placements.some(p => p.hop === 2);

  return (
    <div className="network-workspace" aria-label="同心双环知识网络工作区">
      {/* LEFT: Type ② Concentric Dual-Ring 2-Hop Ego Graph */}
      <section ref={stageRef} className="network-graph-pane" aria-label="2层同心双环知识网络图谱">
        <div className="network-top-hud">
          <div className="network-hud-group">
            <button
              type="button"
              className="network-hud-btn"
              disabled={focusId === doc.rootId}
              title="一键回到你做的核心事项起点"
              onClick={() => navigateToNode(doc.rootId, true)}
            >
              <Target size={15} />
              <span>核心事项</span>
            </button>
            {history.length > 1 && (
              <div className="network-breadcrumbs" aria-label="漫游路径">
                {history.map((hid, idx) => {
                  const item = doc.nodes[hid];
                  if (!item) return null;
                  const isCurrent = hid === focusId && idx === history.length - 1;
                  return (
                    <span key={`${hid}-${idx}`} style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                      {idx > 0 && <span className="network-crumb-sep">›</span>}
                      <button
                        type="button"
                        className={`network-crumb ${isCurrent ? 'is-current' : ''}`}
                        title={item.title}
                        onClick={() => navigateToNode(hid, false)}
                      >
                        {hid === doc.rootId ? `🎯 ${item.title || '核心事项'}` : item.title || '未命名问题'}
                      </button>
                    </span>
                  );
                })}
              </div>
            )}
          </div>

          <div className="network-hud-group">
            <button
              type="button"
              className="network-hud-btn is-primary"
              title="围绕当前焦点延展一个新的追问问题 (Tab)"
              onClick={() => handleCreateQuestion(focusId)}
            >
              <Plus size={15} />
              <span>追问新问题</span>
            </button>
            <button
              type="button"
              className={`network-hud-btn ${linkingSourceId ? 'is-linking' : ''}`}
              title="点击开启连线模式，再点击画布任一节点即可建立/断开网状关联"
              onClick={() => setLinkingSourceId(prev => (prev ? null : focusId))}
            >
              <Link2 size={15} />
              <span>{linkingSourceId ? '点击目标节点连线… (Esc取消)' : '连线'}</span>
            </button>
            <button
              type="button"
              className="network-mastery-pill"
              title="搜索全网问题或筛选尚未讲透的细节"
              onClick={() => setFinderOpen(open => !open)}
            >
              <Search size={13} />
              <span>
                已讲透 {masteredCount}/{allNodes.length}
              </span>
            </button>
          </div>
        </div>

        {/* Global Question Finder & Daily Drill Filter */}
        {finderOpen && (
          <div className="network-finder-popover" role="dialog" aria-label="全网问题检索与掌握度筛选">
            <div className="network-finder-head">
              <div className="network-finder-input">
                <Search size={15} color="#7c8f9f" />
                <input
                  autoFocus
                  placeholder={`在全部 ${allNodes.length} 个节点中搜索词条或问题…`}
                  value={finderQuery}
                  onChange={e => setFinderQuery(e.target.value)}
                />
                {finderQuery && (
                  <button type="button" aria-label="清空搜索" onClick={() => setFinderQuery('')}>
                    <X size={14} />
                  </button>
                )}
              </div>
              <div className="network-finder-filters">
                {(
                  [
                    ['all', `全部 (${allNodes.length})`],
                    ['unmastered', `待讲透 (${allNodes.length - masteredCount})`],
                    [
                      'deep',
                      `源码与实验深水区 (${questionNodes.filter(n => n.difficulty === 'deep').length})`,
                    ],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    className={`network-filter-chip ${finderFilter === key ? 'is-active' : ''}`}
                    onClick={() => setFinderFilter(key)}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
            <div className="network-finder-list">
              {filteredFinderNodes.map(item => {
                const isRoot = item.id === doc.rootId;
                return (
                  <button
                    key={item.id}
                    type="button"
                    className={`network-finder-item ${item.id === focusId ? 'is-active' : ''}`}
                    onClick={() => {
                      setFinderOpen(false);
                      navigateToNode(item.id, true);
                    }}
                  >
                    {isRoot ? (
                      <Target size={14} color="#178e87" />
                    ) : (
                      <span
                        className={`network-diff-dot diff-${item.difficulty ?? 'basic'}`}
                      />
                    )}
                    <span>{item.title || (isRoot ? '核心事项' : '未命名问题')}</span>
                    <small>
                      {item.mastery === 'mastered'
                        ? '✓ 已讲透'
                        : isRoot
                          ? '核心事项'
                          : DIFFICULTY_META[item.difficulty ?? 'basic'].shortLabel}
                    </small>
                  </button>
                );
              })}
              {!filteredFinderNodes.length && (
                <div style={{ padding: '18px 12px', textAlign: 'center', color: '#8a9ba8', fontSize: 12.5 }}>
                  没有匹配的节点
                </div>
              )}
            </div>
          </div>
        )}

        {!drawerOpen && (
          <button
            type="button"
            className="network-drawer-reopen"
            onClick={() => setDrawerOpen(true)}
          >
            <PanelRightOpen size={16} />
            <span>展开知识卡片</span>
          </button>
        )}

        {/* Pan & Zoom Interactive Stage */}
        <div
          className={`network-stage-touch ${isPanning ? 'is-panning' : ''} ${linkingSourceId ? 'is-linking-mode' : ''}`}
          onPointerDown={onStagePointerDown}
          onPointerMove={onStagePointerMove}
          onPointerUp={onStagePointerUp}
          onPointerCancel={onStagePointerUp}
          onWheel={onStageWheel}
        >
          <div
            className="network-world"
            style={{
              transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${zoom})`,
            }}
          >
            {/* Concentric Dual-Ring Guide Ellipses & Bezier Edges */}
            <svg className="network-svg-layer" viewBox="-2400 -2400 4800 4800">
              {hasInnerRing && (
                <>
                  <ellipse
                    className="network-ring-ellipse is-inner"
                    cx={0}
                    cy={0}
                    rx={neighborhood.innerRadiusX}
                    ry={neighborhood.innerRadiusY}
                  />
                  <text
                    className="network-ring-tag"
                    x={0}
                    y={-neighborhood.innerRadiusY - 10}
                    textAnchor="middle"
                  >
                    1 层 · 直连追问
                  </text>
                </>
              )}
              {hasOuterRing && (
                <>
                  <ellipse
                    className="network-ring-ellipse"
                    cx={0}
                    cy={0}
                    rx={neighborhood.outerRadiusX}
                    ry={neighborhood.outerRadiusY}
                  />
                  <text
                    className="network-ring-tag"
                    x={0}
                    y={-neighborhood.outerRadiusY - 10}
                    textAnchor="middle"
                  >
                    2 层 · 延伸视野（更深层自动折叠为 +N）
                  </text>
                </>
              )}

              {neighborhood.visibleEdges.map(edge => {
                const pA = neighborhood.placementById[edge.source];
                const pB = neighborhood.placementById[edge.target];
                if (!pA || !pB) return null;
                const a = getEffectiveCoords(edge.source);
                const b = getEffectiveCoords(edge.target);
                const touchesCenter = pA.hop === 0 || pB.hop === 0;
                const sameRingChord = pA.hop === pB.hop && pA.hop > 0;
                const mx = (a.x + b.x) * 0.5;
                const my = (a.y + b.y) * 0.5;
                const pull = sameRingChord ? 0.76 : 0.92;
                const cx = mx * pull;
                const cy = my * pull;
                const d = `M ${a.x} ${a.y} Q ${cx} ${cy} ${b.x} ${b.y}`;
                return (
                  <path
                    key={edge.id}
                    d={d}
                    className={`network-edge-line ${touchesCenter ? 'is-primary' : ''} ${sameRingChord ? 'is-chord' : ''} ${selectedEdgeId === edge.id ? 'is-selected' : ''}`}
                    onClick={e => {
                      e.stopPropagation();
                      setSelectedEdgeId(prev => (prev === edge.id ? null : edge.id));
                    }}
                  />
                );
              })}
            </svg>

            {/* Edge Relation Pills */}
            {neighborhood.visibleEdges.map(edge => {
              if (!edge.label && selectedEdgeId !== edge.id) return null;
              const pA = neighborhood.placementById[edge.source];
              const pB = neighborhood.placementById[edge.target];
              if (!pA || !pB) return null;
              const a = getEffectiveCoords(edge.source);
              const b = getEffectiveCoords(edge.target);
              const sameRingChord = pA.hop === pB.hop && pA.hop > 0;
              const pull = sameRingChord ? 0.82 : 0.94;
              const lx = ((a.x + b.x) * 0.5) * pull;
              const ly = ((a.y + b.y) * 0.5) * pull;
              return (
                <button
                  key={`lbl-${edge.id}`}
                  type="button"
                  className={`network-edge-pill ${selectedEdgeId === edge.id ? 'is-selected' : ''}`}
                  style={{ left: `${lx}px`, top: `${ly}px` }}
                  title="点击选中此连线（按 Delete 可断开，也可在右侧卡片底部修改关系词）"
                  onClick={e => {
                    e.stopPropagation();
                    setSelectedEdgeId(prev => (prev === edge.id ? null : edge.id));
                  }}
                >
                  {edge.label || '已选连线 · 按 Delete 断开'}
                </button>
              );
            })}

            {/* Concentric 0 / 1 / 2 Hop Node Cards */}
            {neighborhood.placements.map(placement => {
              const node = doc.nodes[placement.id];
              if (!node) return null;
              const coords = getEffectiveCoords(node.id);
              const diff: QuestionDifficulty = node.difficulty ?? 'basic';
              const isRoot = placement.isRootAnchor;
              return (
                <article
                  key={node.id}
                  data-net-node-id={node.id}
                  className={`network-node-card hop-${placement.hop} ${isRoot ? 'is-root-anchor' : ''} ${draggingNodeId === node.id ? 'is-dragging' : ''}`}
                  style={{ left: `${coords.x}px`, top: `${coords.y}px` }}
                  onDoubleClick={e => {
                    e.stopPropagation();
                    navigateToNode(node.id, true);
                    patchState({
                      selectedId: node.id,
                      editingId: encodeBodyTargetId(node.id, cardVariant),
                      titleEditing: null,
                    });
                  }}
                >
                  {placement.hiddenDeeperCount > 0 && (
                    <span
                      className="network-hidden-hop-badge"
                      title={`该节点往外还关联 ${placement.hiddenDeeperCount} 个第 3+ 层深层节点，点击聚焦即可展开`}
                    >
                      +{placement.hiddenDeeperCount}
                    </span>
                  )}

                  <div className="network-node-meta">
                    {isRoot ? (
                      <span className="network-role-tag is-anchor">
                        <Target size={12} />
                        <span>我做的核心事项</span>
                      </span>
                    ) : (
                      <span className="network-role-tag">
                        <span className={`network-diff-dot diff-${diff}`} />
                        <span>{DIFFICULTY_META[diff].shortLabel}问题</span>
                      </span>
                    )}
                    {node.mastery === 'mastered' && (
                      <span className="network-mastered-check">
                        <Check size={11} />
                        讲透
                      </span>
                    )}
                  </div>

                  <div className="network-node-title">
                    {node.title || (isRoot ? '写下你做的核心事项' : '未命名追问问题')}
                  </div>

                  {placement.hop === 0 && (
                    <div className="network-node-actions">
                      <span style={{ fontSize: 11, color: '#7d90a0' }}>
                        直连 {directConnections.length} 项
                        {neighborhood.hiddenTotalCount > 0
                          ? ` · 折叠深层 ${neighborhood.hiddenTotalCount} 项`
                          : ''}
                      </span>
                      <button
                        type="button"
                        className="network-mini-action"
                        onClick={e => {
                          e.stopPropagation();
                          handleCreateQuestion(node.id);
                        }}
                      >
                        <Plus size={12} />
                        <span>{isRoot ? '延展追问' : '继续追问'}</span>
                      </button>
                    </div>
                  )}

                  {placement.hop > 0 && (
                    <button
                      type="button"
                      className="network-quick-link-btn"
                      title={
                        connectedSet.has(node.id)
                          ? '点击断开与当前中心节点的直连'
                          : '点击与当前中心节点直接连线（构建球网关联）'
                      }
                      onClick={e => {
                        e.stopPropagation();
                        handleToggleConnection(focusId, node.id);
                      }}
                    >
                      <Link2 size={12} />
                    </button>
                  )}
                </article>
              );
            })}

            {/* First-time Clean Onboarding Guide when 0 questions exist yet */}
            {allNodes.length === 1 && (
              <div className="network-empty-guide">
                先在右侧把<strong>「你做了什么事」</strong>写清楚，再点击上方
                <strong>「+ 追问新问题」</strong>（或按 <kbd>Tab</kbd>）把里面的每一个术语、公式与实验细节逐层展开成同心知识网。
              </div>
            )}
          </div>
        </div>

        {/* Bottom-Left Global Network Radar Minimap */}
        <aside className="network-radar-card" aria-label="全局知识网络位置雷达">
          <div className="network-radar-head">
            <span>
              <Compass size={11} style={{ verticalAlign: '-1px', marginRight: 3 }} />
              全局网络雷达
            </span>
            <span>
              视野 {neighborhood.placements.length}/{allNodes.length}
            </span>
          </div>
          <svg className="network-radar-svg" viewBox="0 0 142 82">
            {(doc.networkEdges ?? []).map(edge => {
              const a = radarPoints[edge.source];
              const b = radarPoints[edge.target];
              if (!a || !b) return null;
              const inView =
                Boolean(neighborhood.placementById[edge.source]) &&
                Boolean(neighborhood.placementById[edge.target]);
              return (
                <line
                  key={edge.id}
                  x1={a.nx * 142}
                  y1={a.ny * 82}
                  x2={b.nx * 142}
                  y2={b.ny * 82}
                  stroke={inView ? '#4db6ac' : '#cfdbe2'}
                  strokeWidth={inView ? 1.3 : 0.8}
                  opacity={inView ? 0.9 : 0.5}
                />
              );
            })}
            {allNodes.map(item => {
              const pt = radarPoints[item.id];
              if (!pt) return null;
              const p = neighborhood.placementById[item.id];
              const isFocus = item.id === focusId;
              return (
                <circle
                  key={item.id}
                  cx={pt.nx * 142}
                  cy={pt.ny * 82}
                  r={isFocus ? 4.2 : p ? 2.9 : 2}
                  fill={isFocus ? '#178e87' : p ? '#2c485e' : '#b2c2cd'}
                  style={{ cursor: 'pointer' }}
                  onClick={() => navigateToNode(item.id, true)}
                >
                  <title>{item.title}</title>
                </circle>
              );
            })}
          </svg>
        </aside>

        {/* Disconnected Unlinked Nodes Safety Tray (ensures 0 nodes ever become unreachable) */}
        {neighborhood.disconnectedIds.length > 0 && (
          <div className="network-orphan-tray" aria-label="暂未连线的独立问题">
            <span>未连线 ({neighborhood.disconnectedIds.length})：</span>
            {neighborhood.disconnectedIds.map(oid => (
              <button
                key={oid}
                type="button"
                className="network-orphan-chip"
                onClick={() => navigateToNode(oid, true)}
              >
                {doc.nodes[oid]?.title || '未命名问题'}
              </button>
            ))}
          </div>
        )}

        {/* Bottom-Right Zoom & Fit Controls */}
        <div className="network-zoom-bar" aria-label="视野缩放控制">
          <button
            type="button"
            title="缩小视野"
            onClick={() => setZoom(z => Math.max(0.35, Number((z / 1.15).toFixed(3))))}
          >
            <Minus size={14} />
          </button>
          <button type="button" title="重置缩放" onClick={() => fitViewport(false)}>
            {Math.round(zoom * 100)}%
          </button>
          <button
            type="button"
            title="放大视野"
            onClick={() => setZoom(z => Math.min(1.85, Number((z * 1.15).toFixed(3))))}
          >
            <Plus size={14} />
          </button>
          <button type="button" title="适应同心环视野" onClick={() => fitViewport(true)}>
            <Maximize size={13} />
          </button>
        </div>
      </section>

      {/* RIGHT: Dual-Version Knowledge Card Drawer (省流版 <= 1000 words + 完整版 unlimited Markdown) */}
      {drawerOpen && (
        <aside
          className="network-card-drawer"
          style={{ width: `${drawerWidth}px` }}
          aria-label="右侧双版本知识卡片"
        >
          <div
            className={`network-drawer-resizer ${resizingDrawer ? 'is-resizing' : ''}`}
            title="拖动调节知识卡片面板宽度"
            onPointerDown={e => {
              e.preventDefault();
              setResizingDrawer(true);
            }}
          />

          <header className="network-card-header">
            <div className="network-card-topline">
              {focusNode.id === doc.rootId ? (
                <span className="network-card-kind-badge is-anchor">
                  <Target size={13} />
                  <span>核心事项 · 你做了什么事情</span>
                </span>
              ) : (
                <span className="network-card-kind-badge">
                  <Sparkles size={13} />
                  <span>追问卡片 · 讲清每个词与细节变化</span>
                </span>
              )}

              <div className="network-card-top-actions">
                <button
                  type="button"
                  className="network-icon-btn"
                  title="在顶部全页 Markdown 工作区中打开当前版本（支持大纲、源码、分屏与幻灯片演示）"
                  onClick={() => {
                    try {
                      openMarkdownCard(targetBodyId);
                    } catch (error) {
                      showError(error);
                    }
                  }}
                >
                  <FileCode2 size={14} />
                  <span>全页编辑</span>
                </button>
                {focusNode.id !== doc.rootId && (
                  <button
                    type="button"
                    className="network-icon-btn is-danger"
                    title="删除此追问节点（不会误删相连的其它节点）"
                    onClick={() => {
                      patchState({ selectedId: focusNode.id });
                      requestDeleteSelected();
                    }}
                  >
                    <Trash2 size={14} />
                  </button>
                )}
                <button
                  type="button"
                  className="network-icon-btn"
                  title="收起右侧知识卡片"
                  onClick={() => {
                    try {
                      commitDrafts();
                      setDrawerOpen(false);
                    } catch (error) {
                      showError(error);
                    }
                  }}
                >
                  <PanelRightClose size={15} />
                </button>
              </div>
            </div>

            <textarea
              ref={titleInputRef}
              rows={1}
              aria-label={focusNode.id === doc.rootId ? '核心事项标题' : '问题标题'}
              className="network-title-input"
              placeholder={
                focusNode.id === doc.rootId
                  ? '写下你做的核心事项，例如：训练并评测 dspark 投机解码模型'
                  : '用问题形式写下追问，例如：BF16、FP8、INT8 的差异在哪，怎么影响推理与 Verify？'
              }
              value={focusNode.title}
              onChange={e => {
                const value = e.target.value;
                editDocument(
                  draft => {
                    draft.nodes[focusNode.id].title = value;
                    if (focusNode.id === draft.rootId) {
                      draft.title = value.trim() || '未命名知识网络';
                    }
                  },
                  { group: `net-title:${focusNode.id}` }
                );
              }}
              onKeyDown={e => {
                if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  e.currentTarget.blur();
                  patchState({ editingId: targetBodyId });
                }
              }}
            />

            <div className="network-meta-controls">
              {focusNode.id !== doc.rootId ? (
                <div className="network-pill-group" role="radiogroup" aria-label="问题难度">
                  {(['basic', 'medium', 'deep'] as QuestionDifficulty[]).map(level => (
                    <button
                      key={level}
                      type="button"
                      className={`network-pill-opt ${(focusNode.difficulty ?? 'basic') === level ? 'is-active' : ''}`}
                      title={DIFFICULTY_META[level].hint}
                      onClick={() =>
                        editDocument(draft => {
                          draft.nodes[focusNode.id].difficulty = level;
                        })
                      }
                    >
                      {DIFFICULTY_META[level].label}
                    </button>
                  ))}
                </div>
              ) : (
                <span style={{ fontSize: 12, color: '#7b8e9d' }}>
                  建议：省流版写 500 字横向对比，完整版写 1000+ 字全链路文档
                </span>
              )}

              <div className="network-pill-group" role="radiogroup" aria-label="每日自测掌握状态">
                {(['todo', 'learning', 'mastered'] as QuestionMastery[]).map(st => (
                  <button
                    key={st}
                    type="button"
                    className={`network-pill-opt ${(focusNode.mastery ?? 'todo') === st ? 'is-active' : ''}`}
                    onClick={() =>
                      editDocument(draft => {
                        draft.nodes[focusNode.id].mastery = st;
                      })
                    }
                  >
                    {st === 'mastered' ? '✓ ' : ''}
                    {MASTERY_META[st].label}
                  </button>
                ))}
              </div>
            </div>
          </header>

          {/* Dual-Version Bar: 省流版 (<= 1000 words) vs 完整版 (Unlimited) */}
          <div className="network-version-strip">
            <div className="network-version-tabs" role="tablist" aria-label="知识卡片版本切换">
              <button
                type="button"
                role="tab"
                aria-selected={cardVariant === 'brief'}
                className={`network-version-tab ${cardVariant === 'brief' ? 'is-active' : ''}`}
                onClick={() => switchVariant('brief')}
              >
                <span>⚡ 省流版</span>
                <small style={{ opacity: 0.72, fontWeight: 500 }}>≤1000词</small>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={cardVariant === 'full'}
                className={`network-version-tab ${cardVariant === 'full' ? 'is-active' : ''}`}
                onClick={() => switchVariant('full')}
              >
                <span>📖 完整版</span>
                <small style={{ opacity: 0.72, fontWeight: 500 }}>无限制</small>
              </button>
            </div>

            <div className="network-word-budget">
              {cardVariant === 'brief' ? (
                <>
                  <div className="network-budget-bar" aria-hidden="true">
                    <div
                      className={`network-budget-fill ${briefOverLimit ? 'is-over' : briefWarn ? 'is-warn' : ''}`}
                      style={{ width: `${briefPct}%` }}
                    />
                  </div>
                  <span
                    style={{
                      color: briefOverLimit ? '#c24336' : briefWarn ? '#c97b16' : '#5e7385',
                      fontWeight: 600,
                    }}
                  >
                    {displayedBriefWords} / {MAX_BRIEF_WORDS} 词
                  </span>
                </>
              ) : (
                <span>{fullWords} 词 · 无上限</span>
              )}

              <button
                type="button"
                className="network-icon-btn"
                onClick={() => {
                  try {
                    if (isEditingBody) {
                      commitDrafts();
                      patchState({ editingId: null });
                    } else {
                      commitDrafts();
                      patchState({ editingId: targetBodyId, selectedId: focusNode.id });
                    }
                  } catch (error) {
                    showError(error);
                  }
                }}
              >
                {isEditingBody ? (
                  <>
                    <Check size={14} />
                    <span>完成</span>
                  </>
                ) : (
                  <>
                    <Pencil size={13} />
                    <span>编辑</span>
                  </>
                )}
              </button>
            </div>
          </div>

          {briefOverLimit && (
            <div className="network-overlimit-alert" role="alert">
              <span>
                已超出省流版 {MAX_BRIEF_WORDS} 词硬上限（当前 {displayedBriefWords} 词），请精简{' '}
                {displayedBriefWords - MAX_BRIEF_WORDS} 词后再保存。
              </span>
              <button type="button" onClick={moveBriefOverflowToFull}>
                移入完整版
              </button>
            </div>
          )}

          {/* Rich Markdown Body (100% full Qingtu Markdown support: formulas, flat tables, code, Mermaid, widgets, comments, media) */}
          <div className="network-card-scroll" data-comment-node-id={targetBodyId}>
            {isEditingBody ? (
              <BodyEditor
                key={targetBodyId}
                id={targetBodyId}
                body={activeBody}
                inlineTools
                onFinish={() => patchState({ editingId: null })}
                onWordCountChange={
                  cardVariant === 'brief' ? words => setLiveBriefWords(words) : undefined
                }
              />
            ) : (
              <div
                className="network-card-browse"
                onClick={event => {
                  const target = event.target as HTMLElement;
                  if (
                    target.closest(
                      'a,button,input,label,.rich-comment,.table-floating-tools,.editor-asset,.video-asset,.html-widget-shell'
                    )
                  ) {
                    return;
                  }
                  const sel = window.getSelection();
                  if (sel && !sel.isCollapsed && sel.toString().trim().length > 0) return;
                  recordBodyEditPoint(targetBodyId, { x: event.clientX, y: event.clientY });
                  patchState({ selectedId: focusNode.id, editingId: targetBodyId });
                }}
              >
                {isRichBodyEmpty(activeBody) ? (
                  <div className="network-card-placeholder">
                    {cardVariant === 'brief' ? (
                      <>
                        <strong>⚡ 点击此处撰写「省流版」（最多 1000 词）</strong>
                        {focusNode.id === doc.rootId
                          ? '用 500 字以内概括你做了什么、核心流程与横向对比差异，逼自己做到字字能解释。'
                          : '用最精炼的话写出这个问题的直觉定义、核心公式与参数变化规律，方便每天 30 秒快速自测。'}
                      </>
                    ) : (
                      <>
                        <strong>📖 点击此处撰写「完整版」（无字数上限，支持完整 Markdown）</strong>
                        支持双栏公式 <code>$$</code>、扁平化微缩表 <code>|a|b|</code>、代码块、
                        <code>```mermaid</code> 图表、<code>```widget</code> 交互组件、无损原图粘贴及右键彩虹评论。
                      </>
                    )}
                  </div>
                ) : (
                  <RichContent
                    body={activeBody}
                    onToggleTask={(path, checked) =>
                      editDocument(draft => {
                        const target = draft.nodes[focusNode.id];
                        if (!target) return;
                        const next = structuredClone(getNodeVariantBody(target, cardVariant));
                        toggleBodyTaskAtPath(next, path, checked);
                        setNodeVariantBody(target, cardVariant, next);
                      })
                    }
                    onToggleTableFlat={(path, flat) =>
                      editDocument(draft => {
                        const target = draft.nodes[focusNode.id];
                        if (!target) return;
                        const next = structuredClone(getNodeVariantBody(target, cardVariant));
                        toggleBodyTableFlatAtPath(next, path, flat);
                        setNodeVariantBody(target, cardVariant, next);
                      })
                    }
                  />
                )}
              </div>
            )}
          </div>

          {/* Footer: Direct Network Connections & Cross-Layer Mesh Linker */}
          <footer className="network-links-footer" aria-label="网状关联节点管理">
            <div className="network-links-head">
              <span>🔗 直连节点（{directConnections.length}）</span>
              <button
                type="button"
                className="network-mini-action"
                onClick={() => handleCreateQuestion(focusNode.id)}
              >
                <Plus size={12} />
                <span>延展新追问</span>
              </button>
            </div>

            {linkableCandidates.length > 0 && (
              <div className="network-links-add-row">
                <select
                  aria-label="关联已有节点"
                  value=""
                  onChange={e => {
                    const targetId = e.target.value;
                    if (!targetId) return;
                    handleToggleConnection(focusNode.id, targetId);
                  }}
                >
                  <option value="">+ 与已有节点建立跨层/网状连线…</option>
                  {linkableCandidates.map(cand => (
                    <option key={cand.id} value={cand.id}>
                      {cand.id === doc.rootId ? '🎯 ' : '❓ '}
                      {cand.title || '未命名节点'}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {directConnections.length > 0 && (
              <div className="network-edge-list">
                {directConnections.map(({ neighborId, edge }) => {
                  const nb = doc.nodes[neighborId];
                  if (!nb) return null;
                  return (
                    <div key={edge.id} className="network-edge-item">
                      <button
                        type="button"
                        className="network-edge-jump"
                        title={`聚焦到：${nb.title}`}
                        onClick={() => navigateToNode(nb.id, true)}
                      >
                        {nb.id === doc.rootId ? (
                          <Target size={12} color="#178e87" />
                        ) : (
                          <span
                            className={`network-diff-dot diff-${nb.difficulty ?? 'basic'}`}
                          />
                        )}
                        <span>{nb.title || '未命名节点'}</span>
                      </button>
                      <input
                        aria-label="连线关系说明"
                        className="network-edge-label-input"
                        placeholder="关系说明(可选)"
                        value={edge.label ?? ''}
                        onChange={e => {
                          const val = e.target.value;
                          editDocument(
                            draft => updateNetworkEdgeLabel(draft, edge.id, val),
                            { group: `edge-lbl:${edge.id}` }
                          );
                        }}
                      />
                      <button
                        type="button"
                        className="network-edge-unlink"
                        title="断开此连线（保留节点）"
                        aria-label={`断开与 ${nb.title} 的连线`}
                        onClick={() =>
                          editDocument(draft => disconnectNetworkEdge(draft, edge.id))
                        }
                      >
                        <X size={13} />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </footer>
        </aside>
      )}
    </div>
  );
}
