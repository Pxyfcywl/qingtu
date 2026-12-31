import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronRight,
  Compass,
  CornerUpLeft,
  FileCode2,
  FolderTree,
  Link2,
  Maximize,
  Minimize2,
  Minus,
  PanelRightClose,
  PanelRightOpen,
  Plus,
  Search,
  Sparkles,
  Target,
  Trash2,
  X,
} from 'lucide-react';
import { requestDeleteSelected } from '../actions';
import { savePng } from '../bridge';
import {
  addQuestionNode,
  buildNetworkDirectoryTree,
  computeConcentricNeighborhood,
  computeGlobalRadarLayout,
  connectNetworkNodes,
  countRichBodyWords,
  disconnectNetworkEdge,
  edgePairKey,
  MASTERY_META,
  NETWORK_COLOR_META,
  NETWORK_COLORS,
  resolveNetworkNodeColor,
  resolvePreviousFocusTrail,
} from '../domain/network';
import type { NetworkNodeColor, QuestionMastery } from '../domain/types';
import { getNetworkViewSession, saveNetworkViewSession } from '../domain/workspace-session';
import { commitDrafts, openMarkdownCard } from '../editing';
import { cancelOperations, startOperation } from '../operations';
import { editDocument, getState, patchState, showError, useApp } from '../state';
import '../styles-network.css';

export default function KnowledgeNetwork({
  onPane,
  onReady,
}: {
  onPane: () => void;
  onReady: () => void;
}) {
  const { doc, selectedId, titleEditing } = useApp();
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
  const [prevFocusId, setPrevFocusId] = useState<string | null>(() => {
    const candidate = savedSession?.prevFocusId ?? null;
    return candidate && doc?.nodes[candidate] ? candidate : null;
  });
  const [treeOpen, setTreeOpen] = useState<boolean>(() => savedSession?.treeOpen ?? true);
  const [collapsedTreeIds, setCollapsedTreeIds] = useState<Set<string>>(
    () => new Set(savedSession?.collapsedTreeIds ?? [])
  );
  const [drawerOpen, setDrawerOpen] = useState<boolean>(() => savedSession?.drawerOpen ?? true);

  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [zoom, setZoom] = useState<number>(1);
  const [nudges, setNudges] = useState<Record<string, { dx: number; dy: number }>>({});
  const [draggingNodeId, setDraggingNodeId] = useState<string | null>(null);
  const [isPanning, setIsPanning] = useState(false);
  const [linkingSourceId, setLinkingSourceId] = useState<string | null>(null);
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null);

  const [finderOpen, setFinderOpen] = useState(false);
  const [finderQuery, setFinderQuery] = useState('');
  const [finderFilter, setFinderFilter] = useState<'all' | 'todo' | 'learning' | 'mastered'>(
    'all'
  );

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

  // Keep focusId and prevFocusId valid if nodes are deleted or undone
  useEffect(() => {
    if (!doc) return;
    if (!doc.nodes[focusId]) {
      const next = selectedId && doc.nodes[selectedId] ? selectedId : doc.rootId;
      setFocusId(next);
    }
    if (prevFocusId && (!doc.nodes[prevFocusId] || prevFocusId === focusId)) {
      if (!doc.nodes[prevFocusId]) setPrevFocusId(null);
    }
  }, [doc, focusId, prevFocusId, selectedId]);

  useEffect(() => {
    if (!doc || !selectedId || !doc.nodes[selectedId]) return;
    if (selectedId !== focusId) {
      setPrevFocusId(prev => (doc.nodes[focusId] ? focusId : prev));
      setFocusId(selectedId);
    }
  }, [selectedId]); // eslint-disable-line react-hooks/exhaustive-deps

  // Persist session state across tab & full-page Markdown switches
  useEffect(() => {
    if (!docId || !focusId) return;
    saveNetworkViewSession(docId, {
      focusId,
      prevFocusId,
      treeOpen,
      collapsedTreeIds: [...collapsedTreeIds],
      drawerOpen,
    });
  }, [docId, focusId, prevFocusId, treeOpen, collapsedTreeIds, drawerOpen]);

  const neighborhood = useMemo(
    () => (doc ? computeConcentricNeighborhood(doc, focusId, 2) : null),
    [doc, focusId]
  );

  const prevTrail = useMemo(
    () =>
      neighborhood
        ? resolvePreviousFocusTrail(neighborhood, prevFocusId)
        : { redEdgeIds: new Set<string>(), isPrevVisible: false, needsVirtualRedArc: false },
    [neighborhood, prevFocusId]
  );

  const directoryTree = useMemo(
    () => (doc ? buildNetworkDirectoryTree(doc) : null),
    [doc]
  );

  // Auto-expand ancestor branches in directory tree whenever focusId moves so active item is visible
  useEffect(() => {
    if (!directoryTree) return;
    const ancestors: string[] = [];
    let cursor = directoryTree.itemsById[focusId]?.parentId ?? null;
    while (cursor) {
      ancestors.push(cursor);
      cursor = directoryTree.itemsById[cursor]?.parentId ?? null;
    }
    if (!ancestors.length) return;
    setCollapsedTreeIds(prev => {
      if (!ancestors.some(a => prev.has(a))) return prev;
      const next = new Set(prev);
      for (const a of ancestors) next.delete(a);
      return next;
    });
  }, [focusId, directoryTree]);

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
        ? neighborhood.outerRadiusX + 135
        : hasHop1
          ? neighborhood.innerRadiusX + 145
          : 260;
      const maxRY = hasHop2
        ? neighborhood.outerRadiusY + 115
        : hasHop1
          ? neighborhood.innerRadiusY + 120
          : 220;
      const leftReserve = treeOpen ? 290 : 40;
      const rightReserve = drawerOpen ? 340 : 40;
      const availW = Math.max(300, pane.clientWidth - leftReserve - rightReserve);
      const availH = Math.max(260, pane.clientHeight - 105);
      const targetZoom = Math.min(1.06, availW / (maxRX * 2), availH / (maxRY * 2));
      setZoom(Math.max(0.42, Number(targetZoom.toFixed(3))));
    },
    [neighborhood, treeOpen, drawerOpen]
  );

  useLayoutEffect(() => {
    fitViewport(false);
  }, [focusId]); // eslint-disable-line react-hooks/exhaustive-deps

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

  // PNG Export of visible 2-Hop Concentric Knowledge Network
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
                el.matches(
                  '.network-top-right-hud,.network-tree-panel,.network-tree-minimized,.network-finder-popover,.network-zoom-bar,.network-drawer-reopen,.network-card-drawer'
                )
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

  useLayoutEffect(() => {
    const el = titleInputRef.current;
    if (!el) return;
    el.style.height = '0px';
    el.style.height = `${Math.max(36, el.scrollHeight)}px`;
  }, [focusNode?.title, focusNode?.id, drawerOpen]);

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
    (targetId: string) => {
      if (!doc?.nodes[targetId]) return;
      try {
        commitDrafts();
      } catch (error) {
        showError(error);
        return;
      }
      setSelectedEdgeId(null);
      setNudges({});
      if (targetId !== focusId && doc.nodes[focusId]) {
        setPrevFocusId(focusId);
      }
      setFocusId(targetId);
      setDrawerOpen(true);
      patchState({ selectedId: targetId, editingId: null, titleEditing: null });
    },
    [doc, focusId]
  );

  const openFullTextEditor = useCallback(
    (nodeId: string) => {
      if (!doc?.nodes[nodeId]) return;
      try {
        openMarkdownCard(nodeId);
      } catch (error) {
        showError(error);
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
          setDrawerOpen(true);
          if (doc.nodes[baseId]) setPrevFocusId(baseId);
          setFocusId(createdId);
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

  if (!doc || !neighborhood || !focusNode || !directoryTree) {
    return <div className="canvas-empty" />;
  }

  const allNodes = Object.values(doc.nodes);
  const masteredCount = allNodes.filter(n => n.mastery === 'mastered').length;
  const focusColor = resolveNetworkNodeColor(focusNode);
  const focusMastery: QuestionMastery = focusNode.mastery ?? 'todo';
  const focusWords = countRichBodyWords(focusNode.body);

  const filteredFinderNodes = allNodes.filter(item => {
    const st = item.mastery ?? 'todo';
    if (finderFilter !== 'all' && st !== finderFilter) return false;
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

  const directConnections = neighborhood.adjacency[focusNode.id] ?? [];
  const connectedSet = new Set([
    focusNode.id,
    ...directConnections.map(item => item.neighborId),
  ]);

  // Flatten visible rows of the Top-Left Directory Tree respecting collapsed folders
  const visibleTreeRows: { id: string; depth: number; hasChildren: boolean; collapsed: boolean }[] =
    [];
  const walkTree = (id: string) => {
    const entry = directoryTree.itemsById[id];
    if (!entry || !doc.nodes[id]) return;
    const hasChildren = entry.childIds.length > 0;
    const collapsed = hasChildren && collapsedTreeIds.has(id);
    visibleTreeRows.push({
      id,
      depth: entry.depth,
      hasChildren,
      collapsed,
    });
    if (!collapsed) {
      for (const childId of entry.childIds) walkTree(childId);
    }
  };
  walkTree(directoryTree.rootId);
  for (const orphanId of directoryTree.orphanIds) {
    if (doc.nodes[orphanId]) {
      visibleTreeRows.push({
        id: orphanId,
        depth: 0,
        hasChildren: false,
        collapsed: false,
      });
    }
  }

  const collapsibleParentIds = Object.values(directoryTree.itemsById)
    .filter(item => item.childIds.length > 0)
    .map(item => item.id);
  const allSubCollapsed =
    collapsibleParentIds.filter(id => id !== doc.rootId).length > 0 &&
    collapsibleParentIds
      .filter(id => id !== doc.rootId)
      .every(id => collapsedTreeIds.has(id));

  const toggleAllSubTree = () => {
    const subParents = collapsibleParentIds.filter(id => id !== doc.rootId);
    if (!subParents.length) return;
    if (allSubCollapsed) {
      setCollapsedTreeIds(new Set());
    } else {
      setCollapsedTreeIds(new Set(subParents));
    }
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
      navigateToNode(drag.nodeId);
    } else if (!drag.moved && drag.kind === 'pan' && linkingSourceId) {
      setLinkingSourceId(null);
    }
    event.currentTarget.releasePointerCapture?.(event.pointerId);
  };

  const onStageWheel = (event: React.WheelEvent<HTMLDivElement>) => {
    event.preventDefault();
    const rate = event.ctrlKey || event.metaKey ? 0.0045 : 0.0014;
    const factor = Math.exp(-event.deltaY * rate);
    setZoom(z => Math.max(0.35, Math.min(1.85, Number((z * factor).toFixed(3)))));
  };

  const hasInnerRing = neighborhood.placements.some(p => p.hop === 1);
  const hasOuterRing = neighborhood.placements.some(p => p.hop === 2);

  // Order edges so the crimson red previous-question trail always renders on top
  const orderedEdges = [...neighborhood.visibleEdges].sort((a, b) => {
    const aRed = prevTrail.redEdgeIds.has(a.id) ? 1 : 0;
    const bRed = prevTrail.redEdgeIds.has(b.id) ? 1 : 0;
    return aRed - bRed;
  });

  return (
    <div className="network-workspace" aria-label="同心双环知识网络工作区">
      <section ref={stageRef} className="network-graph-pane" aria-label="2层同心双环知识网络图谱">
        {/* TOP-LEFT: Collapsible / Expandable Directory Tree */}
        {treeOpen ? (
          <aside className="network-tree-panel" aria-label="知识网络目录树">
            <div className="network-tree-header">
              <div className="network-tree-title">
                <FolderTree size={15} color="#178e87" />
                <span>目录树</span>
                <span className="network-tree-count">{allNodes.length}</span>
              </div>
              <div className="network-tree-tools">
                {collapsibleParentIds.length > 1 && (
                  <button
                    type="button"
                    className="network-tree-tool-btn"
                    title={allSubCollapsed ? '展开全部子级' : '折叠子级目录'}
                    onClick={toggleAllSubTree}
                  >
                    {allSubCollapsed ? <ChevronRight size={14} /> : <ChevronDown size={14} />}
                  </button>
                )}
                <button
                  type="button"
                  className="network-tree-tool-btn"
                  aria-label="最小化目录树"
                  title="最小化目录树"
                  onClick={() => setTreeOpen(false)}
                >
                  <Minimize2 size={13} />
                </button>
              </div>
            </div>

            <div className="network-tree-body">
              {visibleTreeRows.map(row => {
                const item = doc.nodes[row.id];
                if (!item) return null;
                const isRoot = item.id === doc.rootId;
                const isFocused = item.id === focusId;
                const isPrev = item.id === prevFocusId && item.id !== focusId;
                const nColor = resolveNetworkNodeColor(item);
                const st: QuestionMastery = item.mastery ?? 'todo';
                return (
                  <div
                    key={item.id}
                    className={`network-tree-row depth-${Math.min(row.depth, 6)} ${isFocused ? 'is-focused' : ''} ${isPrev ? 'is-prev-focus' : ''}`}
                    style={{ '--tree-depth': row.depth } as React.CSSProperties}
                  >
                    {row.hasChildren ? (
                      <button
                        type="button"
                        className="network-tree-fold"
                        aria-label={row.collapsed ? '展开子问题' : '折叠子问题'}
                        onClick={() =>
                          setCollapsedTreeIds(prev => {
                            const next = new Set(prev);
                            if (next.has(item.id)) next.delete(item.id);
                            else next.add(item.id);
                            return next;
                          })
                        }
                      >
                        {row.collapsed ? <ChevronRight size={12} /> : <ChevronDown size={12} />}
                      </button>
                    ) : (
                      <span className="network-tree-fold-spacer" />
                    )}

                    <button
                      type="button"
                      className="network-tree-item-btn"
                      title={item.title}
                      onClick={() => navigateToNode(item.id)}
                    >
                      {isRoot ? (
                        <Target size={13} color="#178e87" style={{ flexShrink: 0 }} />
                      ) : (
                        <span className={`net-color-dot color-${nColor}`} />
                      )}
                      <span className="network-tree-label">
                        {item.title || (isRoot ? '核心事项' : '未命名问题')}
                      </span>
                      {isPrev && <span className="network-tree-prev-tag">↩</span>}
                      <span
                        className={`net-mastery-mark st-${st}`}
                        title={MASTERY_META[st].label}
                      >
                        {MASTERY_META[st].symbol}
                      </span>
                    </button>
                  </div>
                );
              })}
            </div>
          </aside>
        ) : (
          <div className="network-tree-minimized">
            <button
              type="button"
              className="network-hud-btn"
              aria-label="展开目录树"
              title="展开左上角知识网络目录树"
              onClick={() => setTreeOpen(true)}
            >
              <FolderTree size={15} color="#178e87" />
              <span>目录树 ({allNodes.length})</span>
            </button>
            {focusId !== doc.rootId && (
              <button
                type="button"
                className="network-hud-btn"
                title="回到你做的核心事项起点"
                onClick={() => navigateToNode(doc.rootId)}
              >
                <Target size={14} />
                <span>核心事项</span>
              </button>
            )}
          </div>
        )}

        {/* TOP-RIGHT: Quick Add, Link Mode & Mastery Search */}
        <div className="network-top-right-hud">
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
            <span>{linkingSourceId ? '点目标节点连线…' : '连线'}</span>
          </button>
          <button
            type="button"
            className="network-mastery-pill"
            title="搜索全网问题或按 ✕ / ○ / ✓ 筛选"
            onClick={() => setFinderOpen(open => !open)}
          >
            <Search size={13} />
            <span>
              ✓ {masteredCount}/{allNodes.length}
            </span>
          </button>
        </div>

        {/* Global Question Finder */}
        {finderOpen && (
          <div className="network-finder-popover" role="dialog" aria-label="全网问题检索与状态筛选">
            <div className="network-finder-head">
              <div className="network-finder-input">
                <Search size={15} color="#7c8f9f" />
                <input
                  autoFocus
                  placeholder={`在全部 ${allNodes.length} 个节点中搜索…`}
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
                    [
                      'todo',
                      `✕ (${allNodes.filter(n => (n.mastery ?? 'todo') === 'todo').length})`,
                    ],
                    [
                      'learning',
                      `○ (${allNodes.filter(n => n.mastery === 'learning').length})`,
                    ],
                    ['mastered', `✓ (${masteredCount})`],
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
                const nColor = resolveNetworkNodeColor(item);
                const st: QuestionMastery = item.mastery ?? 'todo';
                return (
                  <button
                    key={item.id}
                    type="button"
                    className={`network-finder-item ${item.id === focusId ? 'is-active' : ''}`}
                    onClick={() => {
                      setFinderOpen(false);
                      navigateToNode(item.id);
                    }}
                  >
                    {isRoot ? (
                      <Target size={14} color="#178e87" />
                    ) : (
                      <span className={`net-color-dot color-${nColor}`} />
                    )}
                    <span className="finder-title">
                      {item.title || (isRoot ? '核心事项' : '未命名问题')}
                    </span>
                    <span className={`net-mastery-mark st-${st}`}>
                      {MASTERY_META[st].symbol}
                    </span>
                  </button>
                );
              })}
              {!filteredFinderNodes.length && (
                <div
                  style={{
                    padding: '18px 12px',
                    textAlign: 'center',
                    color: '#8a9ba8',
                    fontSize: 12.5,
                  }}
                >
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
            <span>展开卡片</span>
          </button>
        )}

        {/* RIGHT: Compact Floating Knowledge Card (Option 3: Title + 4 Colors + ✕/○/✓ + Expand Full-Text Button) */}
        {drawerOpen && (
          <aside className="network-card-drawer" aria-label="右侧问题知识卡片">
            <div className="network-card-topline">
              {focusNode.id === doc.rootId ? (
                <span className="network-card-kind-badge is-anchor">
                  <Target size={12} />
                  <span>核心事项</span>
                </span>
              ) : (
                <span className="network-card-kind-badge">
                  <Sparkles size={12} />
                  <span>追问卡片</span>
                </span>
              )}

              <div className="network-card-top-actions">
                {prevFocusId && prevFocusId !== focusNode.id && doc.nodes[prevFocusId] && (
                  <button
                    type="button"
                    className="network-icon-btn is-prev-jump"
                    title={`返回上一问题：${doc.nodes[prevFocusId].title}`}
                    onClick={() => navigateToNode(prevFocusId)}
                  >
                    <CornerUpLeft size={13} />
                    <span>上一题</span>
                  </button>
                )}
                {focusNode.id !== doc.rootId && (
                  <button
                    type="button"
                    className="network-icon-btn is-danger"
                    title="删除此追问节点（不会误删相连的其它节点）"
                    aria-label="删除当前追问节点"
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
                  aria-label="收起右侧知识卡片"
                  onClick={() => setDrawerOpen(false)}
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
                  ? '写下你做的核心事项…'
                  : '用问题形式写下追问…'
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
                }
              }}
            />

            {/* Pure 4-Color Swatches (Green/Orange/Red/Purple) + ✕ / ○ / ✓ Icons */}
            <div className="network-compact-controls">
              <div className="network-color-swatches" role="radiogroup" aria-label="节点颜色标记">
                {NETWORK_COLORS.map((c: NetworkNodeColor) => {
                  const active = focusColor === c;
                  return (
                    <button
                      key={c}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      aria-label={`颜色：${NETWORK_COLOR_META[c].label}`}
                      title={`标记为${NETWORK_COLOR_META[c].label}`}
                      className={`network-color-swatch swatch-${c} ${active ? 'is-active' : ''}`}
                      onClick={() =>
                        editDocument(draft => {
                          draft.nodes[focusNode.id].color = c;
                        })
                      }
                    >
                      {active && <Check size={11} color="#ffffff" strokeWidth={3} />}
                    </button>
                  );
                })}
              </div>

              <div className="network-status-icons" role="radiogroup" aria-label="掌握程度符号">
                {(['todo', 'learning', 'mastered'] as QuestionMastery[]).map(st => {
                  const active = focusMastery === st;
                  return (
                    <button
                      key={st}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      aria-label={MASTERY_META[st].label}
                      title={MASTERY_META[st].label}
                      className={`network-status-btn st-${st} ${active ? 'is-active' : ''}`}
                      onClick={() =>
                        editDocument(draft => {
                          draft.nodes[focusNode.id].mastery = st;
                        })
                      }
                    >
                      {MASTERY_META[st].symbol}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Single Primary Button: Expand Full-Text in Full-Page Markdown Workspace */}
            <button
              type="button"
              className="network-expand-fulltext-btn"
              onClick={() => openFullTextEditor(focusNode.id)}
            >
              <span className="network-expand-fulltext-left">
                <FileCode2 size={16} />
                <span>展开全文</span>
              </span>
              <span className="network-expand-fulltext-meta">
                {focusWords > 0 ? `已写 ${focusWords} 词 ↗` : '点击撰写 ↗'}
              </span>
            </button>
          </aside>
        )}

        {/* Pan & Zoom Concentric Dual-Ring Stage */}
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
                    x={-Math.round(neighborhood.innerRadiusX * 0.72)}
                    y={-Math.round(neighborhood.innerRadiusY * 0.72) - 8}
                    textAnchor="end"
                  >
                    1 层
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
                    x={-Math.round(neighborhood.outerRadiusX * 0.72)}
                    y={-Math.round(neighborhood.outerRadiusY * 0.72) - 8}
                    textAnchor="end"
                  >
                    2 层
                  </text>
                </>
              )}

              {/* Virtual red return guide arc when jumping across non-adjacent visible nodes */}
              {prevTrail.needsVirtualRedArc &&
                prevFocusId &&
                neighborhood.placementById[prevFocusId] &&
                (() => {
                  const a = getEffectiveCoords(focusId);
                  const b = getEffectiveCoords(prevFocusId);
                  const cx = (a.x + b.x) * 0.5 - (b.y - a.y) * 0.18;
                  const cy = (a.y + b.y) * 0.5 + (b.x - a.x) * 0.18;
                  return (
                    <path
                      className="network-virtual-prev-arc"
                      d={`M ${a.x} ${a.y} Q ${cx} ${cy} ${b.x} ${b.y}`}
                    />
                  );
                })()}

              {orderedEdges.map(edge => {
                const pA = neighborhood.placementById[edge.source];
                const pB = neighborhood.placementById[edge.target];
                if (!pA || !pB) return null;
                const a = getEffectiveCoords(edge.source);
                const b = getEffectiveCoords(edge.target);
                const touchesCenter = pA.hop === 0 || pB.hop === 0;
                const sameRingChord = pA.hop === pB.hop && pA.hop > 0;
                const isRedTrail = prevTrail.redEdgeIds.has(edge.id);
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
                    data-prev-trail={isRedTrail ? 'true' : undefined}
                    className={`network-edge-line ${touchesCenter ? 'is-primary' : ''} ${sameRingChord ? 'is-chord' : ''} ${isRedTrail ? 'is-prev-trail' : ''} ${selectedEdgeId === edge.id ? 'is-selected' : ''}`}
                    onClick={e => {
                      e.stopPropagation();
                      setSelectedEdgeId(prev => (prev === edge.id ? null : edge.id));
                    }}
                  />
                );
              })}
            </svg>

            {/* Edge Relation Pills */}
            {orderedEdges.map(edge => {
              const isRedTrail = prevTrail.redEdgeIds.has(edge.id);
              if (!edge.label && selectedEdgeId !== edge.id && !isRedTrail) return null;
              const pA = neighborhood.placementById[edge.source];
              const pB = neighborhood.placementById[edge.target];
              if (!pA || !pB) return null;
              const a = getEffectiveCoords(edge.source);
              const b = getEffectiveCoords(edge.target);
              const sameRingChord = pA.hop === pB.hop && pA.hop > 0;
              const pull = sameRingChord ? 0.82 : 0.94;
              const lx = (a.x + b.x) * 0.5 * pull;
              const ly = (a.y + b.y) * 0.5 * pull;
              const text =
                selectedEdgeId === edge.id
                  ? edge.label || '已选连线 · 按 Delete 断开'
                  : edge.label
                    ? isRedTrail
                      ? `↩ ${edge.label}`
                      : edge.label
                    : '↩ 上一路径';
              return (
                <button
                  key={`lbl-${edge.id}`}
                  type="button"
                  className={`network-edge-pill ${isRedTrail ? 'is-prev-pill' : ''} ${selectedEdgeId === edge.id ? 'is-selected' : ''}`}
                  style={{ left: `${lx}px`, top: `${ly}px` }}
                  title="点击选中此连线（按 Delete 可断开）"
                  onClick={e => {
                    e.stopPropagation();
                    setSelectedEdgeId(prev => (prev === edge.id ? null : edge.id));
                  }}
                >
                  {text}
                </button>
              );
            })}

            {/* Concentric 0 / 1 / 2 Hop Node Cards */}
            {neighborhood.placements.map(placement => {
              const node = doc.nodes[placement.id];
              if (!node) return null;
              const coords = getEffectiveCoords(node.id);
              const nColor = resolveNetworkNodeColor(node);
              const st: QuestionMastery = node.mastery ?? 'todo';
              const isRoot = placement.isRootAnchor;
              const isPrev = node.id === prevFocusId && node.id !== focusId;
              return (
                <article
                  key={node.id}
                  data-net-node-id={node.id}
                  className={`network-node-card hop-${placement.hop} node-color-${nColor} ${isRoot ? 'is-root-anchor' : ''} ${isPrev ? 'is-prev-node' : ''} ${draggingNodeId === node.id ? 'is-dragging' : ''}`}
                  style={{ left: `${coords.x}px`, top: `${coords.y}px` }}
                  onDoubleClick={e => {
                    e.stopPropagation();
                    navigateToNode(node.id);
                    openFullTextEditor(node.id);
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
                    <span className={`network-role-tag ${isRoot ? 'is-anchor' : ''}`}>
                      {isRoot ? (
                        <>
                          <Target size={12} />
                          <span>核心事项</span>
                        </>
                      ) : (
                        <span className={`net-color-dot color-${nColor}`} />
                      )}
                      {isPrev && <span className="network-prev-badge">↩ 上一题</span>}
                    </span>

                    <span className={`net-mastery-mark st-${st}`} title={MASTERY_META[st].label}>
                      {MASTERY_META[st].symbol}
                    </span>
                  </div>

                  <div className="network-node-title">
                    {node.title || (isRoot ? '写下你做的核心事项' : '未命名追问问题')}
                  </div>

                  {placement.hop === 0 && (
                    <div className="network-node-actions">
                      <span style={{ fontSize: 11, color: '#7d90a0' }}>
                        直连 {directConnections.length} 项
                        {neighborhood.hiddenTotalCount > 0
                          ? ` · 深层 +${neighborhood.hiddenTotalCount}`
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
                          : '点击与当前中心节点直接连线'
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

            {allNodes.length === 1 && (
              <div className="network-empty-guide">
                在右侧写下<strong>你做的核心事项</strong>（点击<strong>「展开全文」</strong>编写详细笔记），再按{' '}
                <kbd>Tab</kbd> 或点右上角<strong>「+ 追问新问题」</strong>逐层向外扩展。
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
              const isRed = prevTrail.redEdgeIds.has(edge.id);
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
                  stroke={isRed ? '#e11d48' : inView ? '#4db6ac' : '#cfdbe2'}
                  strokeWidth={isRed ? 1.7 : inView ? 1.3 : 0.8}
                  opacity={inView || isRed ? 0.95 : 0.5}
                />
              );
            })}
            {allNodes.map(item => {
              const pt = radarPoints[item.id];
              if (!pt) return null;
              const p = neighborhood.placementById[item.id];
              const isFocus = item.id === focusId;
              const isPrev = item.id === prevFocusId && item.id !== focusId;
              return (
                <circle
                  key={item.id}
                  cx={pt.nx * 142}
                  cy={pt.ny * 82}
                  r={isFocus ? 4.3 : isPrev ? 3.6 : p ? 2.9 : 2}
                  fill={
                    isFocus
                      ? '#178e87'
                      : isPrev
                        ? '#e11d48'
                        : p
                          ? '#2c485e'
                          : '#b2c2cd'
                  }
                  style={{ cursor: 'pointer' }}
                  onClick={() => navigateToNode(item.id)}
                >
                  <title>{item.title}</title>
                </circle>
              );
            })}
          </svg>
        </aside>

        {neighborhood.disconnectedIds.length > 0 && (
          <div className="network-orphan-tray" aria-label="暂未连线的独立问题">
            <span>未连线 ({neighborhood.disconnectedIds.length})：</span>
            {neighborhood.disconnectedIds.map(oid => (
              <button
                key={oid}
                type="button"
                className="network-orphan-chip"
                onClick={() => navigateToNode(oid)}
              >
                {doc.nodes[oid]?.title || '未命名问题'}
              </button>
            ))}
          </div>
        )}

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
    </div>
  );
}
