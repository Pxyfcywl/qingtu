import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronRight,
  Compass,
  CornerUpLeft,
  Crosshair,
  FileCode2,
  FolderTree,
  Link2,
  Maximize,
  Minimize2,
  Minus,
  PanelRightClose,
  PanelRightOpen,
  Pin,
  Plus,
  Search,
  Sparkles,
  Star,
  Target,
  Trash2,
  X,
} from 'lucide-react';
import { requestDeleteSelected } from '../actions';
import { savePng } from '../bridge';
import {
  addQuestionNode,
  buildNetworkDirectoryTree,
  buildObstacleAvoidingEdgePath,
  computeGlobalRadarLayout,
  computeSpotlightGraphState,
  connectNetworkNodes,
  countRichBodyWords,
  disconnectNetworkEdge,
  edgePairKey,
  ensureNetworkWorldPositions,
  findCenterFocusNodeAtViewport,
  layoutNetworkHoneycomb,
  MASTERY_META,
  needsInitialHoneycombLayout,
  NETWORK_COLOR_META,
  NETWORK_COLORS,
  resolveNetworkNodeColor,
  type RoutedNetworkEdge,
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

  // Ensure existing legacy (0,0)-stacked networks automatically expand onto Honeycomb coordinates
  useEffect(() => {
    if (doc && needsInitialHoneycombLayout(doc)) {
      editDocument(
        draft => {
          ensureNetworkWorldPositions(draft);
        },
        { history: false }
      );
    }
  }, [doc]);

  const initialCenterId = (() => {
    if (savedSession?.focusId && doc?.nodes[savedSession.focusId]) return savedSession.focusId;
    if (selectedId && doc?.nodes[selectedId]) return selectedId;
    return doc?.rootId ?? '';
  })();

  const [centerId, setCenterId] = useState<string>(initialCenterId);
  const [inspectedId, setInspectedId] = useState<string>(() => {
    if (savedSession?.inspectedId && doc?.nodes[savedSession.inspectedId]) {
      return savedSession.inspectedId;
    }
    return initialCenterId;
  });
  const [pinnedIds, setPinnedIds] = useState<Set<string>>(
    () => new Set((savedSession?.pinnedIds ?? []).filter(id => Boolean(doc?.nodes[id])))
  );
  const [prevFocusId, setPrevFocusId] = useState<string | null>(() => {
    const candidate = savedSession?.prevFocusId ?? null;
    return candidate && doc?.nodes[candidate] ? candidate : null;
  });
  const [treeOpen, setTreeOpen] = useState<boolean>(() => savedSession?.treeOpen ?? true);
  const [collapsedTreeIds, setCollapsedTreeIds] = useState<Set<string>>(
    () => new Set(savedSession?.collapsedTreeIds ?? [])
  );
  const [drawerOpen, setDrawerOpen] = useState<boolean>(() => savedSession?.drawerOpen ?? true);

  // Camera world coordinates currently aligned with the viewport center spotlight
  const [cam, setCam] = useState<{ x: number; y: number }>(() => {
    if (
      typeof savedSession?.camX === 'number' &&
      typeof savedSession?.camY === 'number' &&
      Number.isFinite(savedSession.camX) &&
      Number.isFinite(savedSession.camY)
    ) {
      return { x: savedSession.camX, y: savedSession.camY };
    }
    const target = doc?.nodes[initialCenterId] ?? (doc ? doc.nodes[doc.rootId] : undefined);
    return { x: target?.position.x ?? 0, y: target?.position.y ?? 0 };
  });
  const [zoom, setZoom] = useState<number>(() =>
    typeof savedSession?.zoom === 'number' && savedSession.zoom >= 0.35 && savedSession.zoom <= 1.85
      ? savedSession.zoom
      : 1
  );
  const [isGliding, setIsGliding] = useState(false);
  const [isPanning, setIsPanning] = useState(false);
  const [draggingNodeId, setDraggingNodeId] = useState<string | null>(null);
  const [linkMode, setLinkMode] = useState(false);
  const [hoverNodeId, setHoverNodeId] = useState<string | null>(null);
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null);

  const [finderOpen, setFinderOpen] = useState(false);
  const [finderQuery, setFinderQuery] = useState('');
  const [finderFilter, setFinderFilter] = useState<'all' | 'todo' | 'learning' | 'mastered'>(
    'all'
  );

  const stageRef = useRef<HTMLDivElement>(null);
  const titleInputRef = useRef<HTMLTextAreaElement>(null);
  const centerIdRef = useRef(centerId);
  centerIdRef.current = centerId;
  const camRef = useRef(cam);
  camRef.current = cam;
  const lastClickRef = useRef<{ nodeId: string; time: number } | null>(null);
  const dragStateRef = useRef<{
    kind: 'pan' | 'move-node';
    clickedNodeId?: string;
    startX: number;
    startY: number;
    lastX: number;
    lastY: number;
    moved: boolean;
  } | null>(null);

  useEffect(() => {
    onReady();
  }, [onReady]);

  // Keep centerId, inspectedId, prevFocusId, and pinnedIds valid after node deletions or undo
  useEffect(() => {
    if (!doc) return;
    if (!doc.nodes[centerId]) {
      const next = selectedId && doc.nodes[selectedId] ? selectedId : doc.rootId;
      setCenterId(next);
      const pos = doc.nodes[next]?.position ?? { x: 0, y: 0 };
      setCam({ x: pos.x, y: pos.y });
    }
    if (!doc.nodes[inspectedId]) {
      const fallback = doc.nodes[centerId] ? centerId : doc.rootId;
      setInspectedId(fallback);
    }
    if (prevFocusId && !doc.nodes[prevFocusId]) {
      setPrevFocusId(null);
    }
    setPinnedIds(prev => {
      let mutated = false;
      for (const id of prev) {
        if (!doc.nodes[id]) {
          mutated = true;
          break;
        }
      }
      if (!mutated) return prev;
      return new Set([...prev].filter(id => Boolean(doc.nodes[id])));
    });
  }, [doc, centerId, inspectedId, prevFocusId, selectedId]);

  // Persist complete spotlight viewport session across full-page Markdown & tab switches
  useEffect(() => {
    if (!docId || !centerId) return;
    saveNetworkViewSession(docId, {
      focusId: centerId,
      inspectedId,
      pinnedIds: [...pinnedIds],
      camX: cam.x,
      camY: cam.y,
      zoom,
      prevFocusId,
      treeOpen,
      collapsedTreeIds: [...collapsedTreeIds],
      drawerOpen,
    });
  }, [
    docId,
    centerId,
    inspectedId,
    pinnedIds,
    cam.x,
    cam.y,
    zoom,
    prevFocusId,
    treeOpen,
    collapsedTreeIds,
    drawerOpen,
  ]);

  const spotlight = useMemo(
    () =>
      doc
        ? computeSpotlightGraphState(doc, centerId, {
            pinnedIds,
            linkMode,
            prevFocusId,
          })
        : null,
    [doc, centerId, pinnedIds, linkMode, prevFocusId]
  );
  const spotlightRef = useRef(spotlight);
  spotlightRef.current = spotlight;

  const directoryTree = useMemo(
    () => (doc ? buildNetworkDirectoryTree(doc) : null),
    [doc]
  );

  // Auto-expand ancestor folders in Top-Left Directory Tree when centerId or inspectedId moves
  useEffect(() => {
    if (!directoryTree) return;
    const activeTarget = inspectedId || centerId;
    const ancestors: string[] = [];
    let cursor = directoryTree.itemsById[activeTarget]?.parentId ?? null;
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
  }, [centerId, inspectedId, directoryTree]);

  const radarPoints = useMemo(() => (doc ? computeGlobalRadarLayout(doc) : {}), [doc]);

  // Smoothly glide a target node into the exact center of the viewport
  const glideToNodeCenter = useCallback(
    (targetId: string, options: { resetZoom?: boolean } = {}) => {
      const latestDoc = getState().doc ?? doc;
      const target = latestDoc?.nodes[targetId];
      if (!latestDoc || !target) return;
      try {
        commitDrafts();
      } catch (error) {
        showError(error);
        return;
      }
      setSelectedEdgeId(null);
      setIsGliding(true);
      setCam({ x: target.position.x, y: target.position.y });
      if (options.resetZoom) setZoom(1);
      setPinnedIds(prev => {
        if (!prev.has(targetId)) return prev;
        const next = new Set(prev);
        next.delete(targetId);
        return next;
      });
      if (targetId !== centerIdRef.current && latestDoc.nodes[centerIdRef.current]) {
        setPrevFocusId(centerIdRef.current);
      }
      setCenterId(targetId);
      setInspectedId(targetId);
      setDrawerOpen(true);
      patchState({ selectedId: targetId, editingId: null, titleEditing: null });
    },
    [doc]
  );

  // Single-click: pin node at 100% clarity ("单击只是不变浅") and inspect in right card without jumping camera!
  const handleSingleClickNode = useCallback(
    (targetId: string) => {
      if (!doc?.nodes[targetId]) return;
      try {
        commitDrafts();
      } catch (error) {
        showError(error);
        return;
      }
      setSelectedEdgeId(null);
      setInspectedId(targetId);
      setDrawerOpen(true);
      patchState({ selectedId: targetId, editingId: null, titleEditing: null });

      if (targetId !== centerIdRef.current) {
        setPinnedIds(prev => {
          const next = new Set(prev);
          if (next.has(targetId) && inspectedId === targetId) {
            next.delete(targetId);
          } else {
            next.add(targetId);
          }
          return next;
        });
      }
    },
    [doc, inspectedId]
  );

  const handleRelayoutHoneycomb = useCallback(() => {
    if (!doc) return;
    try {
      commitDrafts();
      editDocument(draft => {
        layoutNetworkHoneycomb(draft);
      });
      const updated = getState().doc;
      const target = updated?.nodes[centerIdRef.current] ?? updated?.nodes[updated.rootId];
      if (target) {
        setIsGliding(true);
        setCam({ x: target.position.x, y: target.position.y });
      }
      patchState({ notice: '已按蜂窝网格自动整理节点分布' });
    } catch (error) {
      showError(error);
    }
  }, [doc]);

  const fitCurrentFocus = useCallback(() => {
    const target = doc?.nodes[centerIdRef.current] ?? (doc ? doc.nodes[doc.rootId] : undefined);
    if (!target) return;
    setIsGliding(true);
    setCam({ x: target.position.x, y: target.position.y });
    setZoom(1);
  }, [doc]);

  useEffect(() => {
    const onCanvasCmd = (event: Event) => {
      const cmd = (event as CustomEvent<string>).detail;
      if (cmd === 'fit') fitCurrentFocus();
      else if (cmd === 'layout') handleRelayoutHoneycomb();
      else if (cmd === 'in') setZoom(z => Math.min(1.85, Number((z * 1.15).toFixed(3))));
      else if (cmd === 'out') setZoom(z => Math.max(0.35, Number((z / 1.15).toFixed(3))));
    };
    window.addEventListener('qingtu-canvas', onCanvasCmd);
    return () => window.removeEventListener('qingtu-canvas', onCanvasCmd);
  }, [fitCurrentFocus, handleRelayoutHoneycomb]);

  // PNG Export of current visible Knowledge Network stage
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

  const centerNode = doc?.nodes[centerId] ?? (doc ? doc.nodes[doc.rootId] : undefined);
  const inspectedNode =
    doc?.nodes[inspectedId] ?? centerNode ?? (doc ? doc.nodes[doc.rootId] : undefined);

  useLayoutEffect(() => {
    const el = titleInputRef.current;
    if (!el) return;
    el.style.height = '0px';
    el.style.height = `${Math.max(36, el.scrollHeight)}px`;
  }, [inspectedNode?.title, inspectedNode?.id, drawerOpen]);

  useEffect(() => {
    if (!inspectedNode || titleEditing !== inspectedNode.id) return;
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
  }, [titleEditing, inspectedNode]);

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
        const baseId =
          anchorId && doc.nodes[anchorId]
            ? anchorId
            : doc.nodes[inspectedId]
              ? inspectedId
              : centerId;
        let createdId = '';
        editDocument(draft => {
          createdId = addQuestionNode(draft, baseId);
        });
        const updatedDoc = getState().doc;
        const createdNode = createdId ? updatedDoc?.nodes[createdId] : undefined;
        if (createdId && createdNode) {
          setLinkMode(false);
          setSelectedEdgeId(null);
          setDrawerOpen(true);
          setIsGliding(true);
          setCam({ x: createdNode.position.x, y: createdNode.position.y });
          if (doc.nodes[centerIdRef.current]) setPrevFocusId(centerIdRef.current);
          setCenterId(createdId);
          setInspectedId(createdId);
          patchState({ selectedId: createdId, titleEditing: createdId, editingId: null });
        }
      } catch (error) {
        showError(error);
      }
    },
    [doc, inspectedId, centerId]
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
          patchState({ notice: '已取消这两个节点之间的关联连线' });
        } else {
          editDocument(draft => {
            connectNetworkNodes(draft, nodeA, nodeB);
          });
          patchState({ notice: '已建立关联连线' });
        }
      } catch (error) {
        showError(error);
      }
    },
    [doc]
  );

  // Escape exits Link Mode or deselects edge; Delete disconnects selected edge
  useEffect(() => {
    if (!selectedEdgeId && !linkMode) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.isComposing || event.ctrlKey || event.metaKey || event.altKey) return;
      if (
        (event.target as Element)?.closest(
          'input,textarea,select,[contenteditable="true"]'
        ) ||
        document.querySelector('dialog[open],.modal-backdrop')
      ) {
        return;
      }
      if (event.key === 'Escape') {
        if (linkMode) {
          event.preventDefault();
          event.stopImmediatePropagation();
          setLinkMode(false);
          setHoverNodeId(null);
          return;
        }
        if (selectedEdgeId) {
          setSelectedEdgeId(null);
        }
      } else if ((event.key === 'Delete' || event.key === 'Backspace') && selectedEdgeId) {
        event.preventDefault();
        event.stopImmediatePropagation();
        editDocument(draft => disconnectNetworkEdge(draft, selectedEdgeId));
        setSelectedEdgeId(null);
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [selectedEdgeId, linkMode]);

  if (!doc || !spotlight || !centerNode || !inspectedNode || !directoryTree) {
    return <div className="canvas-empty" />;
  }

  const allNodes = Object.values(doc.nodes);
  const masteredCount = allNodes.filter(n => n.mastery === 'mastered').length;
  const inspectedColor = resolveNetworkNodeColor(inspectedNode);
  const inspectedMastery: QuestionMastery = inspectedNode.mastery ?? 'todo';
  const inspectedWords = countRichBodyWords(inspectedNode.body);

  const filteredFinderNodes = allNodes.filter(item => {
    const st = item.mastery ?? 'todo';
    if (finderFilter !== 'all' && st !== finderFilter) return false;
    if (!finderQuery.trim()) return true;
    return item.title.toLocaleLowerCase().includes(finderQuery.trim().toLocaleLowerCase());
  });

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

  // Pointer gestures:
  // - Drag anywhere (or Alt+Drag on a node to move that single node's world position) -> Pan viewport & auto-focus center node!
  // - Single-click node -> Pin node clear ("不变浅") & inspect in right panel (in Link Mode: toggle edge with centerId!)
  // - Double-click node -> Smoothly glide node to viewport center!
  const onStagePointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    const target = event.target as HTMLElement;
    if (target.closest('button,input,textarea,select,a,.network-edge-pill')) return;
    const cardEl = target.closest<HTMLElement>('[data-net-node-id]');
    const clickedNodeId = cardEl?.dataset.netNodeId;
    onPane();
    setFinderOpen(false);
    setIsGliding(false);

    if (clickedNodeId && event.altKey) {
      setDraggingNodeId(clickedNodeId);
      dragStateRef.current = {
        kind: 'move-node',
        clickedNodeId,
        startX: event.clientX,
        startY: event.clientY,
        lastX: event.clientX,
        lastY: event.clientY,
        moved: false,
      };
    } else {
      if (!clickedNodeId) setSelectedEdgeId(null);
      dragStateRef.current = {
        kind: 'pan',
        clickedNodeId,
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
      if (drag.kind === 'pan') setIsPanning(true);
    }
    if (!drag.moved) return;
    drag.lastX = event.clientX;
    drag.lastY = event.clientY;
    const scale = Math.max(0.25, zoom);

    if (drag.kind === 'move-node' && drag.clickedNodeId) {
      const moveId = drag.clickedNodeId;
      editDocument(
        draft => {
          const n = draft.nodes[moveId];
          if (!n) return;
          n.position = {
            x: Math.round(n.position.x + dx / scale),
            y: Math.round(n.position.y + dy / scale),
          };
        },
        { group: `net-pos:${moveId}` }
      );
      return;
    }

    // Panning viewport: shift camera and (when not in Link Mode) automatically focus the node entering screen center!
    const nextCam = {
      x: camRef.current.x - dx / scale,
      y: camRef.current.y - dy / scale,
    };
    camRef.current = nextCam;
    setCam(nextCam);

    if (!linkMode) {
      const nextCenter = findCenterFocusNodeAtViewport(
        doc,
        nextCam.x,
        nextCam.y,
        centerIdRef.current,
        spotlightRef.current?.nodes,
        28
      );
      if (nextCenter !== centerIdRef.current) {
        const oldCenter = centerIdRef.current;
        centerIdRef.current = nextCenter;
        if (doc.nodes[oldCenter]) setPrevFocusId(oldCenter);
        setCenterId(nextCenter);
        setInspectedId(nextCenter);
      }
    }
  };

  const onStagePointerUp = (event: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragStateRef.current;
    dragStateRef.current = null;
    setIsPanning(false);
    setDraggingNodeId(null);
    event.currentTarget.releasePointerCapture?.(event.pointerId);
    if (!drag) return;

    if (drag.moved) {
      if (drag.kind === 'pan' && !linkMode) {
        patchState({ selectedId: centerIdRef.current, editingId: null, titleEditing: null });
      }
      return;
    }

    // Stationary click (did not drag)
    const hitId = drag.clickedNodeId;
    if (!hitId) {
      // Clicked empty canvas background
      setSelectedEdgeId(null);
      if (!linkMode) {
        if (pinnedIds.size > 0) setPinnedIds(new Set());
        if (inspectedId !== centerIdRef.current) setInspectedId(centerIdRef.current);
      }
      return;
    }

    if (linkMode) {
      if (hitId !== centerIdRef.current) {
        handleToggleConnection(centerIdRef.current, hitId);
      }
      return;
    }

    const now = performance.now();
    const last = lastClickRef.current;
    if (last && last.nodeId === hitId && now - last.time < 320) {
      // Double-click -> smoothly glide node to viewport center!
      lastClickRef.current = null;
      glideToNodeCenter(hitId);
      return;
    }

    lastClickRef.current = { nodeId: hitId, time: now };
    handleSingleClickNode(hitId);
  };

  const onStageWheel = (event: React.WheelEvent<HTMLDivElement>) => {
    event.preventDefault();
    setIsGliding(false);
    const rate = event.ctrlKey || event.metaKey ? 0.0045 : 0.0014;
    const factor = Math.exp(-event.deltaY * rate);
    setZoom(z => Math.max(0.35, Math.min(1.85, Number((z * factor).toFixed(3)))));
  };

  // Visible edges sorted so crimson previous-question trail and center edges render on top
  const visibleEdges = (doc.networkEdges ?? [])
    .filter(edge => {
      const sA = spotlight.nodes[edge.source];
      const sB = spotlight.nodes[edge.target];
      if (!sA || !sB) return false;
      return linkMode || (sA.visible && sB.visible);
    })
    .sort((a, b) => {
      const aRed = spotlight.redEdgeIds.has(a.id) ? 2 : 0;
      const bRed = spotlight.redEdgeIds.has(b.id) ? 2 : 0;
      const aCenter = a.source === centerId || a.target === centerId ? 1 : 0;
      const bCenter = b.source === centerId || b.target === centerId ? 1 : 0;
      return aRed + aCenter - (bRed + bCenter);
    });

  // Route every visible edge so non-adjacent links cleanly curve around intermediate cards
  // instead of slicing straight behind a middle 2-hop card
  const visibleNodeObstacles = allNodes
    .filter(n => linkMode || Boolean(spotlight.nodes[n.id]?.visible))
    .map(n => ({ id: n.id, x: n.position.x, y: n.position.y }));

  const routedEdgeById = new Map<string, RoutedNetworkEdge>();
  for (const edge of visibleEdges) {
    const nA = doc.nodes[edge.source];
    const nB = doc.nodes[edge.target];
    if (!nA || !nB) continue;
    const obstacles = visibleNodeObstacles.filter(
      item => item.id !== edge.source && item.id !== edge.target
    );
    routedEdgeById.set(
      edge.id,
      buildObstacleAvoidingEdgePath(nA.position, nB.position, obstacles)
    );
  }

  return (
    <div className="network-workspace" aria-label="探照灯蜂窝知识网络工作区">
      <section ref={stageRef} className="network-graph-pane" aria-label="视野探照灯知识网络图谱">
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
                const isCentered = item.id === centerId;
                const isInspected = item.id === inspectedId && !isCentered;
                const nColor = resolveNetworkNodeColor(item);
                const st: QuestionMastery = item.mastery ?? 'todo';
                return (
                  <div
                    key={item.id}
                    className={`network-tree-row depth-${Math.min(row.depth, 6)} ${isCentered ? 'is-focused' : ''} ${isInspected ? 'is-inspected-row' : ''}`}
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
                      title={`${item.title}（点击居中聚焦）`}
                      onClick={() => glideToNodeCenter(item.id)}
                    >
                      {isRoot ? (
                        <Target size={13} color="#178e87" style={{ flexShrink: 0 }} />
                      ) : (
                        <span className={`net-color-dot color-${nColor}`} />
                      )}
                      <span className="network-tree-label">
                        {item.title || (isRoot ? '核心事项' : '未命名问题')}
                      </span>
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
            {centerId !== doc.rootId && (
              <button
                type="button"
                className="network-hud-btn"
                title="回到你做的核心事项起点"
                onClick={() => glideToNodeCenter(doc.rootId)}
              >
                <Target size={14} />
                <span>核心事项</span>
              </button>
            )}
          </div>
        )}

        {/* TOP-RIGHT: Quick Add, Full-Map Link Mode & Mastery Search */}
        <div className="network-top-right-hud">
          <button
            type="button"
            className="network-hud-btn is-primary"
            title="围绕当前选中/中心节点延展一个新的追问问题 (Tab)"
            onClick={() => handleCreateQuestion(inspectedNode.id)}
          >
            <Plus size={15} />
            <span>追问新问题</span>
          </button>
          <button
            type="button"
            aria-pressed={linkMode}
            className={`network-hud-btn ${linkMode ? 'is-linking' : ''}`}
            title="开启后全图所有节点全部可见并可自由拖动，点击任意节点即可与当前中间节点建立或取消连线"
            onClick={() => {
              setLinkMode(prev => !prev);
              setHoverNodeId(null);
            }}
          >
            <Link2 size={15} />
            <span>{linkMode ? '完成连线' : '连线'}</span>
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
                  spellCheck={false}
                  autoCorrect="off"
                  autoCapitalize="off"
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
                    className={`network-finder-item ${item.id === centerId ? 'is-active' : ''}`}
                    onClick={() => {
                      setFinderOpen(false);
                      glideToNodeCenter(item.id);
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

        {/* RIGHT: Compact Floating Knowledge Card (Title + 4 Colors + ✕/○/✓ + Expand Full-Text Button) */}
        {drawerOpen && (
          <aside className="network-card-drawer" aria-label="右侧问题知识卡片">
            <div className="network-card-topline">
              {inspectedNode.id === doc.rootId ? (
                <span className="network-card-kind-badge is-anchor">
                  <Target size={12} />
                  <span>核心事项</span>
                </span>
              ) : inspectedNode.id === centerId ? (
                <span className="network-card-kind-badge is-anchor">
                  <Crosshair size={12} />
                  <span>中心聚焦</span>
                </span>
              ) : (
                <span className="network-card-kind-badge">
                  <Sparkles size={12} />
                  <span>点亮预览</span>
                </span>
              )}

              <div className="network-card-top-actions">
                {inspectedNode.id !== centerId && (
                  <button
                    type="button"
                    className="network-icon-btn is-center-jump"
                    title="将此节点移到视野正中间成为聚焦中心（等同双击节点）"
                    onClick={() => glideToNodeCenter(inspectedNode.id)}
                  >
                    <Crosshair size={12} />
                    <span>移至中心</span>
                  </button>
                )}
                {prevFocusId && prevFocusId !== centerId && doc.nodes[prevFocusId] && (
                  <button
                    type="button"
                    className="network-icon-btn is-prev-jump"
                    title={`返回上一中心问题：${doc.nodes[prevFocusId].title}`}
                    onClick={() => glideToNodeCenter(prevFocusId)}
                  >
                    <CornerUpLeft size={13} />
                    <span>上一题</span>
                  </button>
                )}
                {inspectedNode.id !== doc.rootId && (
                  <button
                    type="button"
                    className="network-icon-btn is-danger"
                    title="删除此追问节点（不会误删相连的其它节点）"
                    aria-label="删除当前追问节点"
                    onClick={() => {
                      patchState({ selectedId: inspectedNode.id });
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
              spellCheck={false}
              autoCorrect="off"
              autoCapitalize="off"
              aria-label={inspectedNode.id === doc.rootId ? '核心事项标题' : '问题标题'}
              className="network-title-input"
              placeholder={
                inspectedNode.id === doc.rootId
                  ? '写下你做的核心事项…'
                  : '用问题形式写下追问…'
              }
              value={inspectedNode.title}
              onChange={e => {
                const value = e.target.value;
                editDocument(
                  draft => {
                    draft.nodes[inspectedNode.id].title = value;
                    if (inspectedNode.id === draft.rootId) {
                      draft.title = value.trim() || '未命名知识网络';
                    }
                  },
                  { group: `net-title:${inspectedNode.id}` }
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
                  const active = inspectedColor === c;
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
                          draft.nodes[inspectedNode.id].color = c;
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
                  const active = inspectedMastery === st;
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
                          draft.nodes[inspectedNode.id].mastery = st;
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
              onClick={() => openFullTextEditor(inspectedNode.id)}
            >
              <span className="network-expand-fulltext-left">
                <FileCode2 size={16} />
                <span>展开全文</span>
              </span>
              <span className="network-expand-fulltext-meta">
                {inspectedWords > 0 ? `已写 ${inspectedWords} 词 ↗` : '点击撰写 ↗'}
              </span>
            </button>
          </aside>
        )}

        {/* Subtle Screen-Center Spotlight Focus Reticle */}
        {!linkMode && <div className="network-spotlight-reticle" aria-hidden="true" />}

        {/* Honeycomb Spotlight Fog-of-War World Stage */}
        <div
          className={`network-stage-touch ${isPanning ? 'is-panning' : ''} ${linkMode ? 'is-linking-mode' : ''}`}
          onPointerDown={onStagePointerDown}
          onPointerMove={onStagePointerMove}
          onPointerUp={onStagePointerUp}
          onPointerCancel={onStagePointerUp}
          onWheel={onStageWheel}
        >
          <div
            className={`network-world ${isGliding && !isPanning ? 'is-gliding' : ''}`}
            style={{
              transform: `translate3d(${-cam.x * zoom}px, ${-cam.y * zoom}px, 0) scale(${zoom})`,
            }}
          >
            <svg className="network-svg-layer" viewBox="-8000 -8000 16000 16000">
              {/* Virtual red return guide arc when jumping across non-adjacent visible nodes */}
              {spotlight.needsVirtualRedArc &&
                prevFocusId &&
                doc.nodes[prevFocusId] &&
                (() => {
                  const a = centerNode.position;
                  const b = doc.nodes[prevFocusId].position;
                  const cx = (a.x + b.x) * 0.5 - (b.y - a.y) * 0.14;
                  const cy = (a.y + b.y) * 0.5 + (b.x - a.x) * 0.14;
                  return (
                    <path
                      className="network-virtual-prev-arc"
                      d={`M ${a.x} ${a.y} Q ${cx} ${cy} ${b.x} ${b.y}`}
                    />
                  );
                })()}

              {visibleEdges.map(edge => {
                const nA = doc.nodes[edge.source];
                const nB = doc.nodes[edge.target];
                const sA = spotlight.nodes[edge.source];
                const sB = spotlight.nodes[edge.target];
                if (!nA || !nB || !sA || !sB) return null;
                const touchesCenter = edge.source === centerId || edge.target === centerId;
                const isRedTrail = spotlight.redEdgeIds.has(edge.id);
                const edgeOpacity = linkMode
                  ? touchesCenter
                    ? 0.95
                    : 0.45
                  : Math.min(sA.opacity, sB.opacity);
                const isFadedDashed = !linkMode && !isRedTrail && (sA.dashed || sB.dashed);
                const routed = routedEdgeById.get(edge.id);
                const d =
                  routed?.path ??
                  `M ${nA.position.x} ${nA.position.y} L ${nB.position.x} ${nB.position.y}`;
                return (
                  <path
                    key={edge.id}
                    d={d}
                    data-curved={routed?.curved ? 'true' : undefined}
                    style={{ opacity: edgeOpacity }}
                    data-prev-trail={isRedTrail ? 'true' : undefined}
                    className={`network-edge-line ${touchesCenter ? 'is-primary' : ''} ${isFadedDashed ? 'is-chord' : ''} ${isRedTrail ? 'is-prev-trail' : ''} ${selectedEdgeId === edge.id ? 'is-selected' : ''}`}
                    onClick={e => {
                      e.stopPropagation();
                      setSelectedEdgeId(prev => (prev === edge.id ? null : edge.id));
                    }}
                  />
                );
              })}

              {/* Hover candidate preview line during Full-Map Link Mode */}
              {linkMode &&
                hoverNodeId &&
                hoverNodeId !== centerId &&
                doc.nodes[hoverNodeId] &&
                (() => {
                  const a = centerNode.position;
                  const b = doc.nodes[hoverNodeId].position;
                  const alreadyConnected = spotlight.directNeighborIds.has(hoverNodeId);
                  const previewRoute = buildObstacleAvoidingEdgePath(
                    a,
                    b,
                    visibleNodeObstacles.filter(
                      item => item.id !== centerId && item.id !== hoverNodeId
                    )
                  );
                  return (
                    <path
                      d={previewRoute.path}
                      className={`network-link-preview-line ${alreadyConnected ? 'is-disconnect' : 'is-connect'}`}
                    />
                  );
                })()}
            </svg>

            {/* Edge Relation Pills (only rendered for user-authored edge labels or active edge selection) */}
            {visibleEdges.map(edge => {
              if (!edge.label && selectedEdgeId !== edge.id) return null;
              const nA = doc.nodes[edge.source];
              const nB = doc.nodes[edge.target];
              const sA = spotlight.nodes[edge.source];
              const sB = spotlight.nodes[edge.target];
              if (!nA || !nB || !sA || !sB) return null;
              const edgeOpacity = linkMode ? 1 : Math.min(sA.opacity, sB.opacity);
              if (edgeOpacity < 0.25) return null;
              const routed = routedEdgeById.get(edge.id);
              const lx = routed?.labelX ?? (nA.position.x + nB.position.x) * 0.5;
              const ly = routed?.labelY ?? (nA.position.y + nB.position.y) * 0.5;
              const text =
                selectedEdgeId === edge.id
                  ? edge.label || '已选连线 · 按 Delete 断开'
                  : edge.label!;
              return (
                <button
                  key={`lbl-${edge.id}`}
                  type="button"
                  className={`network-edge-pill ${selectedEdgeId === edge.id ? 'is-selected' : ''}`}
                  style={{ left: `${lx}px`, top: `${ly}px`, opacity: edgeOpacity }}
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

            {/* Honeycomb World Node Cards with Hop-Distance Fog-of-War */}
            {allNodes.map(node => {
              const state = spotlight.nodes[node.id];
              if (!state) return null;
              const nColor = resolveNetworkNodeColor(node);
              const st: QuestionMastery = node.mastery ?? 'todo';
              const isRoot = node.id === doc.rootId;
              const isInspected = node.id === inspectedId && !state.isCenter;
              const hopClass =
                state.hop === null
                  ? 'hop-orphan'
                  : state.hop <= 4
                    ? `hop-${state.hop}`
                    : 'hop-hidden';

              return (
                <article
                  key={node.id}
                  data-net-node-id={node.id}
                  data-net-tier={state.tier}
                  data-net-hop={state.hop === null ? 'orphan' : String(state.hop)}
                  aria-hidden={!state.visible || undefined}
                  className={`network-node-card ${hopClass} tier-${state.tier} node-color-${nColor} ${isRoot ? 'is-root-anchor' : ''} ${isInspected ? 'is-inspected' : ''} ${state.dashed ? 'is-dashed-fade' : ''} ${linkMode && state.isConnectedToCenter ? 'is-linked-neighbor' : ''} ${draggingNodeId === node.id ? 'is-dragging' : ''}`}
                  style={{
                    left: `${node.position.x}px`,
                    top: `${node.position.y}px`,
                    opacity: state.opacity,
                    pointerEvents: state.visible ? 'auto' : 'none',
                  }}
                  onPointerEnter={() => {
                    if (linkMode) setHoverNodeId(node.id);
                  }}
                  onPointerLeave={() => {
                    if (linkMode) setHoverNodeId(prev => (prev === node.id ? null : prev));
                  }}
                >
                  <div className="network-node-meta">
                    <span className={`network-role-tag ${isRoot || state.isCenter ? 'is-anchor' : ''}`}>
                      {state.isCenter ? (
                        <span
                          className="network-center-focus-pill"
                          aria-label={linkMode ? '连线起点' : '当前聚焦'}
                          title={linkMode ? '当前连线起点' : isRoot ? '核心事项（当前聚焦）' : '当前聚焦'}
                        >
                          <Check size={12} strokeWidth={3} />
                        </span>
                      ) : isRoot ? (
                        <>
                          <Target size={12} />
                          <span>核心事项</span>
                        </>
                      ) : (
                        <span className={`net-color-dot color-${nColor}`} />
                      )}

                      {!state.isCenter && !linkMode && state.isPinned && (
                        <span className="network-pin-pill" title="已单击点亮保持清晰（再次单击可取消点亮）">
                          <Pin size={10} />
                          <span>点亮</span>
                        </span>
                      )}

                      {!state.isCenter && linkMode && (
                        <span
                          data-link-star={state.isConnectedToCenter ? 'lit' : 'dim'}
                          className={`network-link-star ${state.isConnectedToCenter ? 'is-lit' : 'is-dim'}`}
                          aria-label={state.isConnectedToCenter ? '已连线' : '未连线'}
                          title={
                            state.isConnectedToCenter
                              ? '已与中心节点连线（点击卡片断开）'
                              : '未连线（点击卡片建立连线）'
                          }
                        >
                          <Star size={14} strokeWidth={2.2} />
                        </span>
                      )}

                      {!linkMode && !state.isCenter && !state.isPinned && state.hop !== null && (
                        <span className="network-hop-num">{state.hop}层</span>
                      )}
                    </span>

                    <span className={`net-mastery-mark st-${st}`} title={MASTERY_META[st].label}>
                      {MASTERY_META[st].symbol}
                    </span>
                  </div>

                  <div className="network-node-title">
                    {node.title || (isRoot ? '写下你做的核心事项' : '未命名追问问题')}
                  </div>

                  {state.isCenter && !linkMode && (
                    <div className="network-node-actions">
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
                </article>
              );
            })}

            {allNodes.length === 1 && (
              <div className="network-empty-guide">
                在右侧写下<strong>你做的核心事项</strong>（点击<strong>「展开全文」</strong>编写详细笔记），再点右上角
                <strong>「+ 追问新问题」</strong>向外扩展；<strong>拖动视野</strong>自动聚焦屏幕中心节点，
                <strong>单击</strong>点亮不变浅，<strong>双击</strong>滑到视野中央。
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
              可见 {spotlight.visibleCount}/{allNodes.length}
            </span>
          </div>
          <svg className="network-radar-svg" viewBox="0 0 142 82">
            {(doc.networkEdges ?? []).map(edge => {
              const a = radarPoints[edge.source];
              const b = radarPoints[edge.target];
              if (!a || !b) return null;
              const isRed = spotlight.redEdgeIds.has(edge.id);
              const inView =
                Boolean(spotlight.nodes[edge.source]?.visible) &&
                Boolean(spotlight.nodes[edge.target]?.visible);
              return (
                <line
                  key={edge.id}
                  x1={a.nx * 142}
                  y1={a.ny * 82}
                  x2={b.nx * 142}
                  y2={b.ny * 82}
                  stroke={isRed ? '#e11d48' : inView ? '#4db6ac' : '#cfdbe2'}
                  strokeWidth={isRed ? 1.7 : inView ? 1.3 : 0.8}
                  opacity={inView || isRed ? 0.95 : 0.45}
                />
              );
            })}
            {allNodes.map(item => {
              const pt = radarPoints[item.id];
              if (!pt) return null;
              const vis = spotlight.nodes[item.id]?.visible;
              const isFocus = item.id === centerId;
              return (
                <circle
                  key={item.id}
                  cx={pt.nx * 142}
                  cy={pt.ny * 82}
                  r={isFocus ? 4.3 : vis ? 2.9 : 2}
                  fill={isFocus ? '#178e87' : vis ? '#2c485e' : '#b8c7d2'}
                  style={{ cursor: 'pointer' }}
                  onClick={() => glideToNodeCenter(item.id)}
                >
                  <title>{item.title}</title>
                </circle>
              );
            })}
          </svg>
        </aside>

        {spotlight.disconnectedIds.length > 0 && !linkMode && (
          <div className="network-orphan-tray" aria-label="暂未连线的独立问题">
            <span>未连线 ({spotlight.disconnectedIds.length})：</span>
            {spotlight.disconnectedIds.map(oid => (
              <button
                key={oid}
                type="button"
                className="network-orphan-chip"
                onClick={() => glideToNodeCenter(oid)}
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
          <button type="button" title="回到当前聚焦节点中心" onClick={fitCurrentFocus}>
            {Math.round(zoom * 100)}%
          </button>
          <button
            type="button"
            title="放大视野"
            onClick={() => setZoom(z => Math.min(1.85, Number((z * 1.15).toFixed(3))))}
          >
            <Plus size={14} />
          </button>
          <button type="button" title="按蜂窝网格整理全部节点位置" onClick={handleRelayoutHoneycomb}>
            <Maximize size={13} />
          </button>
        </div>
      </section>
    </div>
  );
}
