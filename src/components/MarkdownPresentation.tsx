import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Clock,
  Crosshair,
  FileCode2,
  FileText,
  Film,
  GitBranch,
  Grid,
  Image as ImageIcon,
  LayoutTemplate,
  ListTree,
  Maximize,
  MessageSquareQuote,
  Minimize,
  Pause,
  Play,
  RotateCcw,
  Sparkles,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { Asset, MindDocument, NodeKind, RichNode } from '../domain/types';
import {
  buildPresentationCacheKey,
  countSubtreeNodes,
  getCachedPresentationPages,
  getSlideSize,
  mindmapPresentationSections,
  paginatePresentation,
  plainTitleSegments,
  presentationSections,
  prunePresentationCache,
  setCachedPresentationPages,
  type PresentationPage,
  type PresentationRoadmapItem,
  type PresentationTheme,
  type SlideAspect,
} from '../domain/presentation';
import { COMMENT_COLOR_META } from '../domain/comment';
import { parseCommentMarkdown } from '../domain/comment-markdown';
import {
  getPresentationPageSession,
  setPresentationPageSession,
} from '../domain/workspace-session';
import {
  createPresentationFullscreenController,
  type PresentationFullscreenController,
} from '../domain/presentation-fullscreen';
import { desktop, getWindowFullscreen, setWindowFullscreen } from '../bridge';
import { presentationMeasurer } from './presentation-measure';
import { fitPresentationWideElements } from './presentation-fit';
import { PresentationBodyView, RichSlideTitle } from './PresentationBodyView';
import { RichContent } from './RichContent';
import '../styles-presentation.css';

export type PresentationScope = 'card' | 'branch' | 'document';

const THEME_STORAGE_KEY = 'qingtu-presentation-theme';
const ASPECT_STORAGE_KEY = 'qingtu-presentation-aspect';
const EMPTY_ASSETS: readonly Asset[] = [];

const THEMES: { id: PresentationTheme; label: string; dot: string; hint: string }[] = [
  { id: 'qingtu', label: '青岚', dot: '#169c89', hint: '现代青岚 · Gamma 卡片质感（T 键零延迟切换）' },
  { id: 'academic', label: '学术', dot: '#2d4b73', hint: '学术论文 · 衬线组会排版（T 键零延迟切换）' },
  { id: 'dark', label: '暗夜', dot: '#38bdf8', hint: '深邃暗夜 · 投影高对比（T 键零延迟切换）' },
  { id: 'editorial', label: '暖调', dot: '#c25934', hint: '暖调讲义 · 柔和人文纸感（T 键零延迟切换）' },
];

const VARIANT_LABELS: Record<string, string> = {
  cover: '封面',
  roadmap: '分支总览',
  divider: '章节过渡',
  bento: 'Bento 矩阵',
  split: '图文双栏',
  focus: '主体聚焦',
  statement: '核心观点',
};

function readStoredTheme(): PresentationTheme {
  try {
    const raw = localStorage.getItem(THEME_STORAGE_KEY);
    if (raw === 'qingtu' || raw === 'academic' || raw === 'dark' || raw === 'editorial') {
      return raw;
    }
  } catch {
    // ignore storage errors
  }
  return 'qingtu';
}

function readStoredAspect(): SlideAspect {
  try {
    const raw = localStorage.getItem(ASPECT_STORAGE_KEY);
    if (raw === '16:9' || raw === '16:10') return raw;
  } catch {
    // ignore storage errors
  }
  return '16:9';
}

function formatTimer(seconds: number): string {
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function RoadmapKindIcon({ kind }: { kind: NodeKind }) {
  switch (kind) {
    case 'card':
      return <FileCode2 size={16} />;
    case 'image':
      return <ImageIcon size={16} />;
    case 'video':
      return <Film size={16} />;
    case 'pdf':
      return <FileText size={16} />;
    default:
      return <GitBranch size={16} />;
  }
}

function collectRichDocFocusItems(richDoc: HTMLElement, out: HTMLElement[]) {
  const pushFromParent = (parent: HTMLElement) => {
    for (const child of Array.from(parent.children) as HTMLElement[]) {
      if (child.classList.contains('rich-columns')) {
        for (const col of Array.from(child.children) as HTMLElement[]) {
          pushFromParent(col);
        }
        continue;
      }
      if (child.tagName === 'UL' || child.tagName === 'OL') {
        const items = Array.from(child.querySelectorAll<HTMLElement>(':scope > li'));
        if (items.length > 0) {
          out.push(...items);
          continue;
        }
      }
      if (child.classList.contains('table-shell')) {
        const allRows = Array.from(child.querySelectorAll<HTMLElement>('tbody > tr'));
        const dataRows = allRows.filter(tr => !tr.querySelector('th'));
        if (dataRows.length >= 2 && dataRows.length <= 12) {
          out.push(...dataRows);
          continue;
        }
      }
      if (child.tagName !== 'HR' && child.tagName !== 'BR') {
        out.push(child);
      }
    }
  };
  pushFromParent(richDoc);
}

function collectFocusTargets(container: HTMLElement | null): HTMLElement[] {
  if (!container) return [];
  const roadmapCards = Array.from(
    container.querySelectorAll<HTMLElement>('.presentation-roadmap-card')
  );
  if (roadmapCards.length >= 2) return roadmapCards;

  const bentoCards = Array.from(
    container.querySelectorAll<HTMLElement>('.presentation-bento-card')
  );
  if (bentoCards.length >= 2) return bentoCards;

  const splitGrid = container.querySelector<HTMLElement>('.presentation-split-grid');
  if (splitGrid) {
    const targets: HTMLElement[] = [];
    for (const pane of Array.from(splitGrid.children) as HTMLElement[]) {
      const docEl = pane.querySelector<HTMLElement>(':scope > .rich-doc');
      if (docEl) collectRichDocFocusItems(docEl, targets);
    }
    return targets;
  }

  const richDoc = container.querySelector<HTMLElement>(':scope > .rich-doc');
  if (!richDoc) return [];

  const targets: HTMLElement[] = [];
  collectRichDocFocusItems(richDoc, targets);
  return targets;
}

function resolveDocForSubContainer(
  subKey: string | null,
  page: PresentationPage
): RichNode | undefined {
  if (!subKey) return page.body;
  if (subKey === 'bento-lead') return page.bento?.lead;
  if (subKey.startsWith('bento-')) {
    const idx = Number(subKey.slice(6));
    return page.bento?.cards[idx]?.body;
  }
  if (subKey === 'split-narrative') return page.split?.narrativeBody;
  if (subKey === 'split-visual') return page.split?.visualBody;
  return page.body;
}

function resolveZoomableRichBlock(
  target: HTMLElement,
  bodyEl: HTMLElement,
  page: PresentationPage
): { node: RichNode; label: string } | null {
  if (
    target.closest(
      'button,a,input,textarea,select,video,audio,iframe,.html-widget-block,.diagram-tools'
    )
  ) {
    return null;
  }
  const zoomMatch = target.closest<HTMLElement>(
    '.table-shell,.math-block,.code-block-shell,pre,.asset-image,blockquote,.rich-callout'
  );
  if (!zoomMatch || !bodyEl.contains(zoomMatch)) return null;

  const subHolder = zoomMatch.closest<HTMLElement>('[data-subdoc]');
  const subKey =
    subHolder && bodyEl.contains(subHolder) ? subHolder.getAttribute('data-subdoc') : null;
  const activeDoc = resolveDocForSubContainer(subKey, page);
  const richDoc = (subHolder ?? bodyEl).querySelector<HTMLElement>(':scope > .rich-doc');
  if (!richDoc || !activeDoc?.content?.length) return null;

  const columnEl = zoomMatch.closest<HTMLElement>('.rich-column');
  const columnsEl = zoomMatch.closest<HTMLElement>('.rich-columns');
  if (columnEl && columnsEl && columnsEl.parentElement === richDoc) {
    const topIdx = Array.from(richDoc.children).indexOf(columnsEl);
    const colIdx = Array.from(columnsEl.children).indexOf(columnEl);
    const topNode = activeDoc.content[topIdx];
    const colNode = topNode?.content?.[colIdx];
    if (colNode?.content) {
      let directInCol: HTMLElement | null = zoomMatch;
      while (directInCol && directInCol.parentElement !== columnEl) {
        directInCol = directInCol.parentElement;
      }
      if (directInCol) {
        const innerIdx = Array.from(columnEl.children).indexOf(directInCol);
        const found = colNode.content[innerIdx];
        if (found) return { node: found, label: describeZoomLabel(found) };
      }
    }
  }

  let topChild: HTMLElement | null = zoomMatch;
  while (topChild && topChild.parentElement !== richDoc) {
    topChild = topChild.parentElement;
  }
  if (!topChild) return null;
  const idx = Array.from(richDoc.children).indexOf(topChild);
  const node = activeDoc.content[idx];
  if (!node) return null;
  return { node, label: describeZoomLabel(node) };
}

function describeZoomLabel(node: RichNode): string {
  switch (node.type) {
    case 'table':
      return '表格高清检视';
    case 'mathBlock':
      return '数学公式高清检视';
    case 'codeBlock':
      return `代码块检视${node.attrs?.language ? ' · ' + String(node.attrs.language) : ''}`;
    case 'assetImage':
      return String(node.attrs?.alt || '图片高清检视');
    case 'callout':
      return '提示卡片检视';
    case 'blockquote':
      return '引用内容检视';
    default:
      return '局部放大检视';
  }
}

function ZoomCalloutDialog({
  target,
  theme,
  onClose,
}: {
  target: { node: RichNode; label: string };
  theme: PresentationTheme;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [zoom, setZoom] = useState(1.25);
  const zoomedNode = useMemo<RichNode>(() => {
    if (target.node.type === 'table' && target.node.attrs?.flat) {
      return { ...target.node, attrs: { ...target.node.attrs, flat: false } };
    }
    return target.node;
  }, [target.node]);

  useLayoutEffect(() => {
    const dialog = ref.current!;
    const previous = document.activeElement as HTMLElement | null;
    dialog.showModal();
    return () => {
      dialog.close();
      if (previous?.isConnected) previous.focus();
    };
  }, []);

  return (
    <dialog
      ref={ref}
      className="presentation-zoom-dialog"
      data-theme={theme}
      aria-label="局部放大检视"
      onCancel={event => {
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }}
      onKeyDown={event => {
        event.stopPropagation();
        if (event.key === '+' || event.key === '=') {
          event.preventDefault();
          setZoom(z => Math.min(2.5, +(z + 0.25).toFixed(2)));
        } else if (event.key === '-') {
          event.preventDefault();
          setZoom(z => Math.max(0.75, +(z - 0.25).toFixed(2)));
        } else if (event.key === '0') {
          event.preventDefault();
          setZoom(1.25);
        }
      }}
    >
      <header className="presentation-zoom-header">
        <strong>{target.label}</strong>
        <div className="presentation-zoom-controls">
          <button
            type="button"
            aria-label="缩小检视"
            disabled={zoom <= 0.75}
            onClick={() => setZoom(z => Math.max(0.75, +(z - 0.25).toFixed(2)))}
          >
            <ZoomOut size={15} />
          </button>
          <button
            type="button"
            className="zoom-percent-btn"
            title="点击重置缩放"
            onClick={() => setZoom(1.25)}
          >
            {Math.round(zoom * 100)}%
          </button>
          <button
            type="button"
            aria-label="放大检视"
            disabled={zoom >= 2.5}
            onClick={() => setZoom(z => Math.min(2.5, +(z + 0.25).toFixed(2)))}
          >
            <ZoomIn size={15} />
          </button>
          <button type="button" className="zoom-close-btn" onClick={onClose}>
            <X size={17} />
            关闭检视
          </button>
        </div>
      </header>
      <div className="presentation-zoom-stage">
        <div
          className="presentation-zoom-content presentation-body"
          data-theme={theme}
          style={{ fontSize: `${Math.round(24 * zoom)}px` }}
        >
          <RichContent body={{ type: 'doc', content: [zoomedNode] }} />
        </div>
      </div>
    </dialog>
  );
}

function LaserPointerCanvas({
  active,
  stageRef,
}: {
  active: boolean;
  stageRef: React.RefObject<HTMLDivElement | null>;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    if (!active) return;
    const stage = stageRef.current;
    const canvas = canvasRef.current;
    if (!stage || !canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let raf = 0;
    const pointer = { x: -200, y: -200, visible: false, pressed: false };
    const trail: { x: number; y: number; t: number }[] = [];

    const syncSize = () => {
      const dpr = window.devicePixelRatio || 1;
      const rect = stage.getBoundingClientRect();
      canvas.width = Math.max(1, Math.round(rect.width * dpr));
      canvas.height = Math.max(1, Math.round(rect.height * dpr));
      canvas.style.width = `${rect.width}px`;
      canvas.style.height = `${rect.height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    syncSize();
    const ro = new ResizeObserver(syncSize);
    ro.observe(stage);

    const renderLoop = () => {
      raf = 0;
      const now = performance.now();
      const rect = stage.getBoundingClientRect();
      ctx.clearRect(0, 0, rect.width, rect.height);

      while (trail.length > 0 && now - trail[0].t > 170) {
        trail.shift();
      }

      if (trail.length > 1) {
        for (let i = 1; i < trail.length; i++) {
          const p0 = trail[i - 1];
          const p1 = trail[i];
          const age = 1 - (now - p1.t) / 170;
          if (age <= 0) continue;
          ctx.beginPath();
          ctx.moveTo(p0.x, p0.y);
          ctx.lineTo(p1.x, p1.y);
          ctx.strokeStyle = `rgba(244, 63, 94, ${0.42 * age})`;
          ctx.lineWidth = 4.5 * age;
          ctx.lineCap = 'round';
          ctx.stroke();
        }
      }

      if (pointer.visible) {
        const radius = pointer.pressed ? 10 : 6.5;
        const glowRadius = pointer.pressed ? 28 : 19;
        const grad = ctx.createRadialGradient(
          pointer.x,
          pointer.y,
          1,
          pointer.x,
          pointer.y,
          glowRadius
        );
        grad.addColorStop(0, 'rgba(255, 56, 92, 0.95)');
        grad.addColorStop(0.38, 'rgba(244, 63, 94, 0.42)');
        grad.addColorStop(1, 'rgba(244, 63, 94, 0)');
        ctx.beginPath();
        ctx.arc(pointer.x, pointer.y, glowRadius, 0, Math.PI * 2);
        ctx.fillStyle = grad;
        ctx.fill();

        ctx.beginPath();
        ctx.arc(pointer.x, pointer.y, radius, 0, Math.PI * 2);
        ctx.fillStyle = '#ff2a55';
        ctx.fill();

        ctx.beginPath();
        ctx.arc(pointer.x, pointer.y, radius * 0.44, 0, Math.PI * 2);
        ctx.fillStyle = '#fff5f7';
        ctx.fill();
      }

      if (trail.length > 0) {
        raf = requestAnimationFrame(renderLoop);
      }
    };

    const kick = () => {
      if (!raf) raf = requestAnimationFrame(renderLoop);
    };

    const onMove = (e: PointerEvent) => {
      const rect = stage.getBoundingClientRect();
      pointer.x = e.clientX - rect.left;
      pointer.y = e.clientY - rect.top;
      pointer.visible = true;
      trail.push({ x: pointer.x, y: pointer.y, t: performance.now() });
      if (trail.length > 24) trail.shift();
      kick();
    };
    const onDown = (e: PointerEvent) => {
      pointer.pressed = true;
      onMove(e);
    };
    const onUp = () => {
      pointer.pressed = false;
      kick();
    };
    const onLeave = () => {
      pointer.visible = false;
      pointer.pressed = false;
      kick();
    };

    stage.addEventListener('pointermove', onMove);
    stage.addEventListener('pointerdown', onDown);
    window.addEventListener('pointerup', onUp);
    stage.addEventListener('pointerleave', onLeave);

    return () => {
      ro.disconnect();
      if (raf) cancelAnimationFrame(raf);
      stage.removeEventListener('pointermove', onMove);
      stage.removeEventListener('pointerdown', onDown);
      window.removeEventListener('pointerup', onUp);
      stage.removeEventListener('pointerleave', onLeave);
    };
  }, [active, stageRef]);

  if (!active) return null;
  return <canvas ref={canvasRef} className="presentation-laser-canvas" aria-hidden="true" />;
}

export default function MarkdownPresentation({
  body,
  title,
  documentTitle,
  doc,
  startNodeId,
  assets,
  initialScope = 'card',
  onClose,
}: {
  body?: RichNode;
  title: string;
  documentTitle: string;
  doc?: MindDocument;
  startNodeId?: string;
  assets?: readonly Asset[];
  initialScope?: PresentationScope;
  onClose: () => void;
}) {
  const safeAssets = assets ?? EMPTY_ASSETS;
  const dialog = useRef<HTMLDialogElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const navigationAnchor = useRef<HTMLButtonElement>(null);

  const totalDocNodes = doc ? Object.keys(doc.nodes).length : 0;
  const branchNodeId = startNodeId && doc?.nodes[startNodeId] ? startNodeId : doc?.rootId;
  const branchSubtreeCount = useMemo(
    () => (doc && branchNodeId ? countSubtreeNodes(doc, branchNodeId) : 0),
    [doc, branchNodeId]
  );
  const canPresentBranch = Boolean(
    doc && branchNodeId && branchNodeId !== doc.rootId && branchSubtreeCount > 1
  );
  const canPresentDocument = Boolean(doc && totalDocNodes > 1);

  const [scope, setScope] = useState<PresentationScope>(() => {
    if (initialScope === 'document' && canPresentDocument) return 'document';
    if (initialScope === 'branch' && doc && branchNodeId) return 'branch';
    if (!body && doc) return branchNodeId !== doc.rootId ? 'branch' : 'document';
    return 'card';
  });

  const [theme, setTheme] = useState<PresentationTheme>(readStoredTheme);
  const [aspect, setAspect] = useState<SlideAspect>(readStoredAspect);
  const dims = useMemo(() => getSlideSize(aspect), [aspect]);

  const activeTitle = useMemo(() => {
    if (scope === 'document' && doc) return doc.title || '未命名思维导图';
    if (scope === 'branch' && doc && branchNodeId) {
      return doc.nodes[branchNodeId]?.title || title || doc.title || '分支演示';
    }
    return title;
  }, [scope, doc, branchNodeId, title]);

  const cacheKey = useMemo(
    () =>
      buildPresentationCacheKey({
        scope,
        aspect,
        startNodeId: branchNodeId,
        title: activeTitle,
        body,
        doc,
      }),
    [scope, aspect, branchNodeId, activeTitle, body, doc]
  );

  const presSessionKey = useMemo(
    () =>
      `${doc?.id ?? 'single'}:${scope}:${
        scope === 'document' ? (doc?.rootId ?? 'root') : (branchNodeId ?? title)
      }`,
    [doc?.id, doc?.rootId, scope, branchNodeId, title]
  );

  const [pages, setPages] = useState<PresentationPage[]>(
    () => getCachedPresentationPages(cacheKey) ?? []
  );
  const [paginating, setPaginating] = useState(() => pages.length === 0);
  const [current, setCurrent] = useState(() => {
    const savedIdx = getPresentationPageSession(presSessionKey);
    return pages.length > 0 ? Math.min(savedIdx, pages.length - 1) : savedIdx;
  });
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState('');
  const [outline, setOutline] = useState(() => window.innerWidth >= 1100);
  const [scale, setScale] = useState(0.7);
  const [controls, setControls] = useState(true);
  const [fullscreen, setFullscreen] = useState(
    () => !desktop && typeof document !== 'undefined' && !!document.fullscreenElement
  );

  const [focusMode, setFocusMode] = useState(false);
  const [focusStep, setFocusStep] = useState(0);
  const [focusTotal, setFocusTotal] = useState(0);
  const pendingStepLast = useRef(false);

  const [laserMode, setLaserMode] = useState(false);
  const [overviewOpen, setOverviewOpen] = useState(false);
  const [notesOpen, setNotesOpen] = useState(false);
  const [zoomTarget, setZoomTarget] = useState<{ node: RichNode; label: string } | null>(null);

  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [timerRunning, setTimerRunning] = useState(true);

  const outlineRef = useRef(outline);
  outlineRef.current = outline;
  const fullscreenController = useRef<PresentationFullscreenController | null>(null);
  const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const updateTheme = useCallback((next: PresentationTheme) => {
    setTheme(next);
    try {
      localStorage.setItem(THEME_STORAGE_KEY, next);
    } catch {
      // ignore
    }
  }, []);

  const cycleTheme = useCallback(() => {
    setTheme(prev => {
      const idx = THEMES.findIndex(t => t.id === prev);
      const next = THEMES[(idx + 1) % THEMES.length].id;
      try {
        localStorage.setItem(THEME_STORAGE_KEY, next);
      } catch {
        // ignore
      }
      return next;
    });
  }, []);

  const toggleAspect = useCallback(() => {
    setAspect(prev => {
      const next: SlideAspect = prev === '16:9' ? '16:10' : '16:9';
      try {
        localStorage.setItem(ASPECT_STORAGE_KEY, next);
      } catch {
        // ignore
      }
      return next;
    });
  }, []);

  const sections = useMemo(() => {
    if (scope === 'document' && doc) {
      return mindmapPresentationSections(doc, doc.rootId, safeAssets);
    }
    if (scope === 'branch' && doc && branchNodeId) {
      return mindmapPresentationSections(doc, branchNodeId, safeAssets);
    }
    return presentationSections(body ?? { type: 'doc', content: [] }, title);
  }, [scope, doc, branchNodeId, safeAssets, body, title]);

  const page = pages[current];

  const reveal = useCallback(() => {
    setControls(true);
    if (hideTimer.current) clearTimeout(hideTimer.current);
    hideTimer.current = setTimeout(() => setControls(false), 2400);
  }, []);

  const go = useCallback(
    (index: number, landOnLastFocusStep = false) => {
      if (!pages.length) return;
      const clamped = Math.max(0, Math.min(pages.length - 1, index));
      pendingStepLast.current = landOnLastFocusStep;
      setCurrent(clamped);
      if (!landOnLastFocusStep) setFocusStep(0);
      navigationAnchor.current?.focus({ preventScroll: true });
      reveal();
    },
    [pages.length, reveal]
  );

  const stepNext = useCallback(() => {
    if (!pages.length) return;
    if (focusMode && focusTotal > 1 && focusStep < focusTotal - 1) {
      setFocusStep(s => s + 1);
      reveal();
      return;
    }
    if (current < pages.length - 1) {
      go(current + 1, false);
    }
  }, [pages.length, focusMode, focusTotal, focusStep, current, go, reveal]);

  const stepPrev = useCallback(() => {
    if (!pages.length) return;
    if (focusMode && focusTotal > 1 && focusStep > 0) {
      setFocusStep(s => s - 1);
      reveal();
      return;
    }
    if (current > 0) {
      go(current - 1, focusMode);
    }
  }, [pages.length, focusMode, focusTotal, focusStep, current, go, reveal]);

  useEffect(() => {
    if (!timerRunning) return;
    const id = setInterval(() => setElapsedSeconds(s => s + 1), 1000);
    return () => clearInterval(id);
  }, [timerRunning]);

  useEffect(() => {
    const target = dialog.current!;
    const previous = document.activeElement as HTMLElement | null;
    target.showModal();

    const controller = createPresentationFullscreenController({
      isDesktop: desktop,
      getFullscreen: getWindowFullscreen,
      setFullscreen: setWindowFullscreen,
      onStateChange: setFullscreen,
      onOutlineChange: setOutline,
    });
    fullscreenController.current = controller;
    void controller.syncInitial().catch(() => {});

    let resizeTimer: ReturnType<typeof setTimeout> | null = null;
    const resize = () => {
      if (innerWidth < 1100) setOutline(false);
      if (desktop) {
        if (resizeTimer) clearTimeout(resizeTimer);
        resizeTimer = setTimeout(() => {
          void controller.syncFromExternal().catch(() => {});
        }, 140);
      }
    };
    window.addEventListener('resize', resize);

    const fullscreenChange = () => {
      if (!desktop) {
        void controller.syncFromExternal().catch(() => {});
      }
    };
    document.addEventListener('fullscreenchange', fullscreenChange);

    return () => {
      prunePresentationCache();
      window.removeEventListener('resize', resize);
      document.removeEventListener('fullscreenchange', fullscreenChange);
      if (resizeTimer) clearTimeout(resizeTimer);
      if (hideTimer.current) clearTimeout(hideTimer.current);
      controller.dispose();
      fullscreenController.current = null;
      target.close();
      previous?.focus();
    };
  }, []);

  useEffect(() => {
    if (pages.length > 0 && current >= 0 && current < pages.length) {
      setPresentationPageSession(presSessionKey, current);
    }
  }, [presSessionKey, current, pages.length]);

  // Fast cached pagination (theme-independent — switching themes never re-paginates!)
  useEffect(() => {
    setError('');
    const savedIdx = getPresentationPageSession(presSessionKey);
    const cached = getCachedPresentationPages(cacheKey);
    if (cached) {
      setPages(cached);
      setPaginating(false);
      setCurrent(cached.length > 0 ? Math.min(savedIdx, cached.length - 1) : 0);
      setFocusStep(0);
      return;
    }

    const controller = new AbortController();
    const measure = presentationMeasurer(controller.signal, aspect);
    let prefetchTimer: ReturnType<typeof setTimeout> | null = null;
    let prefetchController: AbortController | null = null;
    let prefetchMeasure: ReturnType<typeof presentationMeasurer> | null = null;

    setPaginating(true);
    setProgress(0);

    void Promise.resolve()
      .then(() =>
        paginatePresentation(
          sections,
          measure.measure,
          controller.signal,
          count => setProgress(count),
          dims.bodyHeight
        )
      )
      .then(value => {
        if (controller.signal.aborted) return;
        setCachedPresentationPages(cacheKey, value);
        setPages(value);
        setPaginating(false);
        setCurrent(value.length > 0 ? Math.min(savedIdx, value.length - 1) : 0);
        setFocusStep(0);

        // Lightweight idle prefetch of the alternate aspect ratio (bounded by 6-entry LRU + 5-min TTL)
        // so clicking 16:9 <-> 16:10 swaps in 0ms! Only prefetch for moderate decks (<= 45 slides).
        if (value.length <= 45) {
          const altAspect: SlideAspect = aspect === '16:9' ? '16:10' : '16:9';
          const altKey = buildPresentationCacheKey({
            scope,
            aspect: altAspect,
            startNodeId: branchNodeId,
            title: activeTitle,
            body,
            doc,
          });
          if (!getCachedPresentationPages(altKey)) {
            prefetchTimer = setTimeout(() => {
              if (controller.signal.aborted) return;
              const altDims = getSlideSize(altAspect);
              prefetchController = new AbortController();
              prefetchMeasure = presentationMeasurer(prefetchController.signal, altAspect);
              void paginatePresentation(
                sections,
                prefetchMeasure.measure,
                prefetchController.signal,
                undefined,
                altDims.bodyHeight
              )
                .then(altPages => {
                  if (!prefetchController?.signal.aborted) {
                    setCachedPresentationPages(altKey, altPages);
                  }
                })
                .catch(() => {})
                .finally(() => prefetchMeasure?.dispose());
            }, 220);
          }
        }
      })
      .catch(reason => {
        if (!controller.signal.aborted) {
          setPaginating(false);
          setError(String(reason).replace(/^Error:\s*/, ''));
        }
      })
      .finally(() => measure.dispose());

    return () => {
      controller.abort();
      if (prefetchTimer) clearTimeout(prefetchTimer);
      prefetchController?.abort();
      prefetchMeasure?.dispose();
    };
  }, [cacheKey, presSessionKey, sections, aspect, dims.bodyHeight, scope, branchNodeId, activeTitle, body, doc]);

  useLayoutEffect(() => {
    const target = stage.current;
    if (!target) return;
    const padX = fullscreen ? 24 : 40;
    const padY = fullscreen ? 48 : 64;
    const resize = () =>
      setScale(
        Math.max(
          0.1,
          Math.min((target.clientWidth - padX) / dims.width, (target.clientHeight - padY) / dims.height)
        )
      );
    const observer = new ResizeObserver(resize);
    observer.observe(target);
    resize();
    return () => observer.disconnect();
  }, [outline, notesOpen, fullscreen, pages.length, dims.width, dims.height]);

  // Proportionally scale wide display/inline math formulas, wide tables, and
  // moderately tall single-block content so nothing clips or requires horizontal dragging
  useLayoutEffect(() => {
    const target = content.current;
    if (!target) return;
    const applyFit = () => fitPresentationWideElements(target, { fitVertical: true });
    applyFit();
    let frame = 0;
    const scheduleFit = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(applyFit);
    };
    const observer = new ResizeObserver(scheduleFit);
    const mutation = new MutationObserver(scheduleFit);
    observer.observe(target);
    if (target.firstElementChild) observer.observe(target.firstElementChild);
    mutation.observe(target, { subtree: true, childList: true });
    target.scrollTop = 0;
    target.scrollLeft = 0;
    return () => {
      observer.disconnect();
      mutation.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [page]);

  useEffect(() => {
    const target = content.current;
    if (!target) {
      setFocusTotal(0);
      return;
    }

    const clearClasses = () => {
      target
        .querySelectorAll('.is-focus-target,.is-focus-active,.is-focus-dimmed')
        .forEach(el => {
          el.classList.remove('is-focus-target', 'is-focus-active', 'is-focus-dimmed');
        });
    };

    if (!focusMode) {
      clearClasses();
      setFocusTotal(0);
      return;
    }

    const items = collectFocusTargets(target);
    setFocusTotal(items.length);
    if (items.length < 2) {
      clearClasses();
      return;
    }

    if (pendingStepLast.current) {
      pendingStepLast.current = false;
      setFocusStep(items.length - 1);
      return;
    }

    const clamped = Math.max(0, Math.min(items.length - 1, focusStep));
    if (clamped !== focusStep) {
      setFocusStep(clamped);
      return;
    }

    clearClasses();
    items.forEach((el, idx) => {
      el.classList.add('is-focus-target');
      if (idx === clamped) {
        el.classList.add('is-focus-active');
      } else {
        el.classList.add('is-focus-dimmed');
      }
    });
    items[clamped]?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });

    return clearClasses;
  }, [focusMode, focusStep, page]);

  const toggleFullscreen = useCallback(async () => {
    try {
      setError('');
      await fullscreenController.current?.toggle(outlineRef.current);
    } catch {
      setError('当前窗口无法进入系统全屏，可继续在演示窗口播放');
    }
  }, []);

  const jumpToRoadmapItem = (item: PresentationRoadmapItem) => {
    const idx = pages.findIndex(
      (p, i) => i > current && (p.nodeId === item.nodeId || p.title === item.title)
    );
    if (idx >= 0) go(idx);
  };

  const handleSlideBodyClick = (event: React.MouseEvent<HTMLDivElement>) => {
    if (!focusMode || focusTotal < 2 || !content.current) return;
    const targetEl = event.target as HTMLElement;
    if (targetEl.closest('button,a,input,video,iframe,.html-widget-block')) return;
    const items = collectFocusTargets(content.current);
    const hitIndex = items.findIndex(el => el.contains(targetEl));
    if (hitIndex >= 0 && hitIndex !== focusStep) {
      setFocusStep(hitIndex);
    }
  };

  const handleSlideBodyDoubleClick = (event: React.MouseEvent<HTMLDivElement>) => {
    if (!page || !content.current) return;
    const resolved = resolveZoomableRichBlock(
      event.target as HTMLElement,
      content.current,
      page
    );
    if (resolved) {
      event.preventDefault();
      event.stopPropagation();
      setZoomTarget(resolved);
    }
  };

  const deckProgressPercent = useMemo(() => {
    if (!pages.length) return 0;
    const subFraction =
      focusMode && focusTotal > 1 ? focusStep / focusTotal / pages.length : 0;
    return Math.min(100, Math.round(((current + 1) / pages.length + subFraction) * 100));
  }, [pages.length, current, focusMode, focusTotal, focusStep]);

  const currentNotes = page?.notes ?? [];
  const variant = page?.variant ?? 'standard';
  const density = page?.density ?? 'normal';
  const showHeroEmptyLayout =
    variant === 'cover' || variant === 'divider' || variant === 'roadmap';
  const hasCoverSubtitleBody =
    variant === 'cover' && Boolean(page?.body.content?.length);

  return (
    <dialog
      ref={dialog}
      className="markdown-presentation"
      data-theme={theme}
      data-aspect={aspect}
      data-fullscreen={fullscreen ? 'true' : undefined}
      data-laser={laserMode ? 'true' : undefined}
      aria-label="Markdown 演示"
      onCancel={event => {
        event.preventDefault();
        if (event.target !== event.currentTarget) return;
        if (overviewOpen) {
          setOverviewOpen(false);
          return;
        }
        if (desktop && fullscreen && fullscreenController.current?.isOwnedFullscreen()) {
          void fullscreenController.current.handleEscape(outlineRef.current);
          return;
        }
        onClose();
      }}
      onPointerMove={reveal}
      onFocusCapture={reveal}
      onKeyDown={event => {
        event.stopPropagation();
        if (
          event.nativeEvent.isComposing ||
          event.ctrlKey ||
          event.metaKey ||
          event.altKey ||
          document.activeElement?.closest('video,input,textarea,select,[contenteditable=true]')
        ) {
          return;
        }
        const key = event.key;
        if (overviewOpen) {
          if (key === 'Escape' || key === 'o' || key === 'O' || key === 'g' || key === 'G') {
            event.preventDefault();
            setOverviewOpen(false);
          } else if (key === 'ArrowRight' || key === 'ArrowDown') {
            event.preventDefault();
            go(current + 1);
          } else if (key === 'ArrowLeft' || key === 'ArrowUp') {
            event.preventDefault();
            go(current - 1);
          } else if (key === 'Enter') {
            event.preventDefault();
            setOverviewOpen(false);
          }
          return;
        }

        if (['ArrowRight', 'PageDown', ' ', 'ArrowDown'].includes(key)) {
          event.preventDefault();
          stepNext();
        } else if (['ArrowLeft', 'PageUp', 'ArrowUp'].includes(key)) {
          event.preventDefault();
          stepPrev();
        } else if (key === 'Home') {
          event.preventDefault();
          go(0);
        } else if (key === 'End') {
          event.preventDefault();
          go(pages.length - 1);
        } else if (key === 'f' || key === 'F') {
          event.preventDefault();
          setFocusMode(v => !v);
        } else if (key === 'l' || key === 'L') {
          event.preventDefault();
          setLaserMode(v => !v);
        } else if (key === 'o' || key === 'O' || key === 'g' || key === 'G') {
          event.preventDefault();
          if (pages.length > 0) setOverviewOpen(true);
        } else if (key === 'n' || key === 'N') {
          event.preventDefault();
          setNotesOpen(v => !v);
        } else if (key === 't' || key === 'T') {
          event.preventDefault();
          cycleTheme();
        } else if (key === 'F11') {
          event.preventDefault();
          void toggleFullscreen();
        } else if (
          key === 'Escape' &&
          desktop &&
          fullscreen &&
          fullscreenController.current?.isOwnedFullscreen()
        ) {
          event.preventDefault();
          void fullscreenController.current.handleEscape(outlineRef.current);
        }
      }}
    >
      <div className="presentation-shell">
        <header className="presentation-topbar">
          <div className="presentation-brand-group">
            <strong>轻图 · 演示</strong>
            {(canPresentDocument || canPresentBranch) && (
              <div className="presentation-scope-pills" role="group" aria-label="演示范围">
                {body && (
                  <button
                    type="button"
                    className={scope === 'card' ? 'is-active' : ''}
                    aria-pressed={scope === 'card'}
                    onClick={() => {
                      setScope('card');
                      setCurrent(0);
                    }}
                  >
                    单卡片
                  </button>
                )}
                {canPresentBranch && (
                  <button
                    type="button"
                    className={scope === 'branch' ? 'is-active' : ''}
                    aria-pressed={scope === 'branch'}
                    title={`串联当前选中分支（共 ${branchSubtreeCount} 个节点）`}
                    onClick={() => {
                      setScope('branch');
                      setCurrent(0);
                    }}
                  >
                    当前分支 ({branchSubtreeCount})
                  </button>
                )}
                {canPresentDocument && (
                  <button
                    type="button"
                    className={scope === 'document' ? 'is-active' : ''}
                    aria-pressed={scope === 'document'}
                    title={`串联整张思维导图（共 ${totalDocNodes} 个节点）`}
                    onClick={() => {
                      setScope('document');
                      setCurrent(0);
                    }}
                  >
                    整张导图 ({totalDocNodes})
                  </button>
                )}
              </div>
            )}
          </div>

          <span className="presentation-topbar-title">{activeTitle}</span>

          <div className="presentation-topbar-actions">
            <div className="presentation-timer-pill" title="演讲计时器">
              <button
                type="button"
                aria-label={timerRunning ? '暂停计时' : '继续计时'}
                onClick={() => setTimerRunning(r => !r)}
              >
                <Clock size={13} />
                <span>{formatTimer(elapsedSeconds)}</span>
                {timerRunning ? <Pause size={11} /> : <Play size={11} />}
              </button>
              {elapsedSeconds > 0 && (
                <button
                  type="button"
                  className="timer-reset-btn"
                  aria-label="重置计时"
                  title="重置计时"
                  onClick={() => setElapsedSeconds(0)}
                >
                  <RotateCcw size={11} />
                </button>
              )}
            </div>

            <div className="presentation-theme-pills" role="group" aria-label="演示主题">
              {THEMES.map(item => (
                <button
                  key={item.id}
                  type="button"
                  className={theme === item.id ? 'is-active' : ''}
                  aria-pressed={theme === item.id}
                  title={item.hint}
                  onClick={() => updateTheme(item.id)}
                >
                  <i style={{ background: item.dot }} aria-hidden="true" />
                  <span>{item.label}</span>
                </button>
              ))}
            </div>

            <button
              type="button"
              className="presentation-tool-toggle"
              aria-label="切换幻灯片画幅"
              title={`当前画幅 ${aspect}（已预热缓存，点击即刻切换）`}
              onClick={toggleAspect}
            >
              <LayoutTemplate size={15} />
              <span>{aspect}</span>
            </button>

            <button
              type="button"
              className={`presentation-tool-toggle ${focusMode ? 'is-active' : ''}`}
              aria-label="逐条聚焦"
              aria-pressed={focusMode}
              title="逐条聚焦揭示 (快捷键 F)：按方向键逐条点亮卡片、列表、公式与表格行"
              onClick={() => setFocusMode(v => !v)}
            >
              <Sparkles size={15} />
              <span>聚焦</span>
            </button>

            <button
              type="button"
              className={`presentation-tool-toggle ${laserMode ? 'is-active is-laser' : ''}`}
              aria-label="激光笔"
              aria-pressed={laserMode}
              title="高对比红色激光笔 (快捷键 L)：按住鼠标可脉冲强调"
              onClick={() => setLaserMode(v => !v)}
            >
              <Crosshair size={15} />
              <span>激光笔</span>
            </button>

            <button
              type="button"
              className={`presentation-tool-toggle ${overviewOpen ? 'is-active' : ''}`}
              aria-label="九宫格总览"
              aria-pressed={overviewOpen}
              disabled={!pages.length}
              title="幻灯片九宫格鸟瞰总览 (快捷键 O / G)"
              onClick={() => setOverviewOpen(v => !v)}
            >
              <Grid size={15} />
              <span>总览</span>
            </button>

            <button
              type="button"
              className={`presentation-tool-toggle ${notesOpen ? 'is-active' : ''}`}
              aria-label="演讲备注"
              aria-pressed={notesOpen}
              title="演讲者私密批注提词栏 (快捷键 N)"
              onClick={() => setNotesOpen(v => !v)}
            >
              <MessageSquareQuote size={15} />
              <span>备注</span>
              {currentNotes.length > 0 && (
                <b className="presentation-note-count">{currentNotes.length}</b>
              )}
            </button>

            <button
              ref={navigationAnchor}
              type="button"
              className={`presentation-tool-toggle ${outline ? 'is-active' : ''}`}
              aria-label="切换演示目录"
              aria-pressed={outline}
              title="切换左侧章节目录"
              onClick={() => setOutline(!outline)}
            >
              <ListTree size={16} />
            </button>

            <button type="button" onClick={() => void toggleFullscreen()}>
              {fullscreen ? <Minimize size={16} /> : <Maximize size={16} />}
              <span>{fullscreen ? '退出全屏' : '全屏'}</span>
            </button>

            <button type="button" onClick={onClose}>
              <X size={17} />
              退出演示
            </button>
          </div>
        </header>

        <div className={`presentation-layout ${outline ? 'with-directory' : ''}`}>
          {outline && (
            <aside className="presentation-directory" aria-label="演示目录">
              <h2>演示目录</h2>
              {pages.map((entry, index) => {
                const vBadge =
                  entry.variant && entry.variant !== 'standard'
                    ? VARIANT_LABELS[entry.variant]
                    : '';
                return (
                  <button
                    key={index}
                    className={index === current ? 'is-current' : ''}
                    aria-current={index === current ? 'page' : undefined}
                    data-accent={entry.accentColor || undefined}
                    onClick={() => {
                      go(index);
                      if (innerWidth < 1100) setOutline(false);
                    }}
                  >
                    <small>{String(index + 1).padStart(2, '0')}</small>
                    <span>
                      <em>{entry.trail.at(-1) || documentTitle}</em>
                      <strong>
                        <RichSlideTitle
                          segments={entry.titleSegments ?? plainTitleSegments(entry.title)}
                        />
                        {entry.continuation ? '（续）' : ''}
                      </strong>
                      {vBadge || (entry.badges && entry.badges.length > 0) ? (
                        <div className="directory-badge-row">
                          {vBadge && <u className="is-layout-tag">{vBadge}</u>}
                          {(entry.badges ?? []).slice(0, 2).map(b => (
                            <u key={b}>{b}</u>
                          ))}
                        </div>
                      ) : (
                        <i className="presentation-thumbnail-lines" />
                      )}
                    </span>
                  </button>
                );
              })}
            </aside>
          )}

          <div className="presentation-main-column">
            <div ref={stage} className="presentation-stage">
              {!page ? (
                <div className="presentation-loading" role="status">
                  {error || `正在排版${progress ? ' · 已完成 ' + progress + ' 页' : '…'}`}
                </div>
              ) : (
                <div
                  className="presentation-page-frame"
                  style={{
                    width: dims.width * scale,
                    height: dims.height * scale,
                    opacity: paginating ? 0.72 : 1,
                    transition: 'opacity 0.14s ease',
                  }}
                >
                  <article
                    className="presentation-slide"
                    aria-label={`演示第 ${current + 1} 页`}
                    style={
                      {
                        width: `${dims.width}px`,
                        height: `${dims.height}px`,
                        '--slide-body-height': `${dims.bodyHeight}px`,
                        transform: `scale(${scale})`,
                      } as React.CSSProperties
                    }
                    data-page={current + 1}
                    data-variant={variant}
                    data-density={density}
                    data-accent={page.accentColor || undefined}
                    data-notes-visible={notesOpen ? 'true' : undefined}
                    data-oversize={page.oversize}
                  >
                    <div className="presentation-slide-accent-bar" aria-hidden="true" />

                    <div className="presentation-slide-context">
                      <span title={[documentTitle, ...page.trail].join(' / ')}>
                        {[documentTitle, ...page.trail]
                          .filter((value, index, array) => value && array.indexOf(value) === index)
                          .join(' / ')}
                      </span>
                      <span>
                        {String(current + 1).padStart(2, '0')} /{' '}
                        {String(pages.length).padStart(2, '0')}
                      </span>
                    </div>

                    {showHeroEmptyLayout ? (
                      <div className="presentation-hero-center">
                        {variant === 'divider' && (
                          <span className="presentation-section-index" aria-hidden="true">
                            SECTION {String(page.section + 1).padStart(2, '0')}
                          </span>
                        )}
                        {variant === 'cover' && documentTitle && documentTitle !== page.title && (
                          <span className="presentation-cover-kicker">{documentTitle}</span>
                        )}
                        <div className="presentation-slide-heading">
                          <h1
                            title={page.title}
                            style={{ fontSize: page.title.length > 34 ? 44 : 58 }}
                          >
                            <RichSlideTitle
                              segments={page.titleSegments ?? plainTitleSegments(page.title)}
                            />
                          </h1>
                        </div>
                        <div
                          ref={content}
                          className={`presentation-body presentation-slide-body is-hero-body ${
                            hasCoverSubtitleBody ? 'is-cover-lead' : ''
                          }`}
                          key={current}
                          onClick={handleSlideBodyClick}
                        >
                          {page.roadmapItems && page.roadmapItems.length > 0 ? (
                            <div
                              className={`presentation-roadmap-grid cols-${
                                page.roadmapItems.length <= 2
                                  ? 1
                                  : page.roadmapItems.length <= 6
                                    ? 2
                                    : 3
                              }`}
                            >
                              {page.roadmapItems.map(item => (
                                <button
                                  key={item.nodeId + ':' + item.index}
                                  type="button"
                                  className="presentation-roadmap-card"
                                  data-branch-color={item.color}
                                  onClick={() => jumpToRoadmapItem(item)}
                                >
                                  <span className="roadmap-num">
                                    {String(item.index).padStart(2, '0')}
                                  </span>
                                  <div className="roadmap-text">
                                    <strong>
                                      <RoadmapKindIcon kind={item.kind} />
                                      <span>{item.title}</span>
                                    </strong>
                                    {item.subtitle && <small>{item.subtitle}</small>}
                                  </div>
                                </button>
                              ))}
                            </div>
                          ) : hasCoverSubtitleBody ? (
                            <>
                              <div className="presentation-hero-divider-rule" aria-hidden="true" />
                              <div className="presentation-cover-subtitle">
                                <RichContent body={page.body} />
                              </div>
                            </>
                          ) : (
                            <div className="presentation-hero-divider-rule" aria-hidden="true" />
                          )}
                        </div>
                      </div>
                    ) : (
                      <>
                        <div className="presentation-slide-heading">
                          <h1
                            title={page.title}
                            style={{
                              fontSize:
                                page.title.length > 46
                                  ? 21
                                  : page.title.length > 30
                                    ? 25
                                    : 30,
                            }}
                          >
                            <RichSlideTitle
                              segments={page.titleSegments ?? plainTitleSegments(page.title)}
                            />
                          </h1>
                          {page.continuation > 0 && (
                            <span className="presentation-continuation">续页</span>
                          )}
                        </div>
                        <div
                          ref={content}
                          className="presentation-body presentation-slide-body"
                          key={current}
                          onClick={handleSlideBodyClick}
                          onDoubleClick={handleSlideBodyDoubleClick}
                        >
                          <PresentationBodyView
                            body={page.body}
                            bento={page.bento}
                            split={page.split}
                          />
                        </div>
                      </>
                    )}

                    <div className="presentation-next">
                      <span>
                        {pages[current + 1]
                          ? `下一页：${[...pages[current + 1].trail, pages[current + 1].title].join(' · ')}${pages[current + 1].continuation ? '（续）' : ''}`
                          : '演示结束'}
                      </span>
                    </div>
                  </article>
                </div>
              )}

              <LaserPointerCanvas active={laserMode} stageRef={stage} />

              {page && (
                <nav
                  className="presentation-controls"
                  aria-label="演示翻页"
                  data-hidden={!controls}
                >
                  <button
                    type="button"
                    aria-label="上一页"
                    disabled={current === 0 && !(focusMode && focusTotal > 1 && focusStep > 0)}
                    onClick={stepPrev}
                  >
                    <ArrowLeft size={18} />
                  </button>
                  <button type="button" onClick={() => setOutline(!outline)}>
                    目录
                  </button>
                  <button type="button" onClick={() => setOverviewOpen(true)}>
                    总览
                  </button>
                  <span aria-live="polite">
                    {current + 1} / {pages.length}
                    {focusMode && focusTotal > 1 ? ` · 步 ${focusStep + 1}/${focusTotal}` : ''}
                  </span>
                  <button
                    type="button"
                    aria-label="下一页"
                    disabled={
                      current === pages.length - 1 &&
                      !(focusMode && focusTotal > 1 && focusStep < focusTotal - 1)
                    }
                    onClick={stepNext}
                  >
                    <ArrowRight size={18} />
                  </button>
                </nav>
              )}

              {pages.length > 0 && (
                <div className="presentation-progress-track" aria-hidden="true">
                  <div
                    className="presentation-progress-fill"
                    style={{ width: `${deckProgressPercent}%` }}
                  />
                </div>
              )}
            </div>

            {notesOpen && page && (
              <aside className="presentation-notes-drawer" aria-label="演讲者提词备注">
                <div className="notes-drawer-header">
                  <strong>
                    <MessageSquareQuote size={15} />
                    演讲者提词备注（第 {current + 1} 页）
                  </strong>
                  <span className="notes-drawer-next">
                    {pages[current + 1]
                      ? `下页预告：${pages[current + 1].title}${pages[current + 1].continuation ? '（续）' : ''}`
                      : '已是最后一页'}
                  </span>
                  <button
                    type="button"
                    aria-label="关闭演讲备注"
                    onClick={() => setNotesOpen(false)}
                  >
                    <X size={15} />
                  </button>
                </div>
                {currentNotes.length > 0 ? (
                  <div className="notes-drawer-list">
                    {currentNotes.map(note => (
                      <div key={note.id} className="notes-drawer-card">
                        <span
                          className="notes-color-dot"
                          style={{ background: COMMENT_COLOR_META[note.color].dot }}
                        />
                        <div>
                          {note.anchor && <q className="notes-anchor-quote">{note.anchor}</q>}
                          <div className="notes-markdown-body">
                            <RichContent body={parseCommentMarkdown(note.text)} />
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="notes-drawer-empty">
                    当前页暂无批注提词。在正文中为词句添加右键「评论」（<code>[原文]&#123;&gt;&gt;备注&lt;&lt;&#125;</code>），演示时即可在此作为私密提词卡展示。
                  </p>
                )}
              </aside>
            )}
          </div>
        </div>

        {overviewOpen && pages.length > 0 && (
          <div
            className="presentation-overview-backdrop"
            role="dialog"
            aria-label="幻灯片鸟瞰总览"
            onClick={() => setOverviewOpen(false)}
          >
            <div
              className="presentation-overview-panel"
              onClick={e => e.stopPropagation()}
            >
              <header className="presentation-overview-header">
                <div>
                  <strong>幻灯片鸟瞰总览</strong>
                  <span>
                    共 {pages.length} 页 · 当前第 {current + 1} 页 · 按 ESC 或 O 关闭
                  </span>
                </div>
                <button type="button" onClick={() => setOverviewOpen(false)}>
                  <X size={17} />
                  返回当前页
                </button>
              </header>
              <div className="presentation-overview-grid">
                {pages.map((entry, idx) => {
                  const variantLabel =
                    entry.variant && entry.variant !== 'standard'
                      ? VARIANT_LABELS[entry.variant] ?? ''
                      : entry.continuation > 0
                        ? '续页'
                        : '';
                  return (
                    <button
                      key={idx}
                      type="button"
                      className={`presentation-overview-card ${idx === current ? 'is-current' : ''}`}
                      data-accent={entry.accentColor || undefined}
                      onClick={() => {
                        go(idx);
                        setOverviewOpen(false);
                      }}
                    >
                      <div className="overview-card-top">
                        <span className="overview-page-num">
                          {String(idx + 1).padStart(2, '0')}
                        </span>
                        <span className="overview-trail">
                          {entry.trail.at(-1) || documentTitle}
                        </span>
                        {variantLabel && <em className="overview-variant-tag">{variantLabel}</em>}
                      </div>
                      <h3>
                        <RichSlideTitle
                          segments={entry.titleSegments ?? plainTitleSegments(entry.title)}
                        />
                      </h3>
                      {entry.roadmapItems && entry.roadmapItems.length > 0 ? (
                        <div className="overview-roadmap-mini">
                          {entry.roadmapItems.slice(0, 4).map(r => (
                            <span key={r.nodeId + ':' + r.index}>
                              {String(r.index).padStart(2, '0')} {r.title}
                            </span>
                          ))}
                        </div>
                      ) : entry.bento && entry.bento.cards.length > 0 ? (
                        <div className="overview-roadmap-mini">
                          {entry.bento.cards.slice(0, 4).map(c => (
                            <span key={c.index}>
                              {String(c.index).padStart(2, '0')} {c.title}
                            </span>
                          ))}
                        </div>
                      ) : (
                        <p className="overview-summary">
                          {entry.summary || '章节标题过渡页'}
                        </p>
                      )}
                      <div className="overview-card-footer">
                        <div className="overview-badges">
                          {(entry.badges ?? []).map(b => (
                            <span key={b}>{b}</span>
                          ))}
                        </div>
                        {entry.notes && entry.notes.length > 0 && (
                          <span className="overview-note-tag">
                            备注 {entry.notes.length}
                          </span>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        )}

        {error && page && (
          <div className="presentation-message" role="status">
            {error}
          </div>
        )}
      </div>

      {zoomTarget && (
        <ZoomCalloutDialog
          target={zoomTarget}
          theme={theme}
          onClose={() => setZoomTarget(null)}
        />
      )}
    </dialog>
  );
}
