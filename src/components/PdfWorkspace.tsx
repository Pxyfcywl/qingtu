import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowLeft,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  FileText,
  ListTree,
  LoaderCircle,
  Maximize2,
  Minus,
  Plus,
  Search,
  X,
} from 'lucide-react';
import { assetUrl } from '../bridge';
import type { MindNode } from '../domain/types';
import { loadPdfDocument, TextLayer, type PDFDocumentProxy } from './pdf-runtime';
import {
  computePdfScrollAnchor,
  getCachedPdfMeta,
  getPdfSession,
  makeNodeSessionKey,
  resolvePdfTargetScrollTop,
  savePdfSession,
  setCachedPdfMeta,
  type PdfReadingSession,
} from '../domain/workspace-session';
import '../styles-pdf.css';

type OutlineItem = { title: string; page: number; level: number };
type PageMetric = { page: number; width: number; height: number; top: number };
type SearchMatch = { page: number; itemIndex: number };

function PdfPageCanvas({
  pdfDoc,
  pageNumber,
  scale,
  width,
  height,
  active,
  searchQuery,
  activeMatchItemIndex,
}: {
  pdfDoc: PDFDocumentProxy;
  pageNumber: number;
  scale: number;
  width: number;
  height: number;
  active: boolean;
  searchQuery: string;
  activeMatchItemIndex: number | null;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const textLayerRef = useRef<HTMLDivElement>(null);
  const [textRenderedTick, setTextRenderedTick] = useState(0);

  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    let renderTask: { cancel: () => void; promise: Promise<unknown> } | null = null;
    let textLayer: TextLayer | null = null;

    const run = async () => {
      try {
        const page = await pdfDoc.getPage(pageNumber);
        if (cancelled) return;
        const viewport = page.getViewport({ scale });
        const canvas = canvasRef.current;
        const textContainer = textLayerRef.current;
        if (!canvas || !textContainer) return;

        const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
        canvas.width = Math.max(1, Math.floor(viewport.width * dpr));
        canvas.height = Math.max(1, Math.floor(viewport.height * dpr));
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, viewport.width, viewport.height);

        const task = page.render({ canvasContext: ctx, canvas, viewport });
        renderTask = task;
        await task.promise;
        if (cancelled) return;

        textContainer.replaceChildren();
        textContainer.style.setProperty('--scale-factor', String(scale));
        textContainer.style.setProperty('--total-scale-factor', String(scale));
        const textContent = await page.getTextContent();
        if (cancelled) return;
        textLayer = new TextLayer({
          textContentSource: textContent,
          container: textContainer,
          viewport,
        });
        await textLayer.render();
        if (!cancelled) setTextRenderedTick(v => v + 1);
      } catch {
        /* Cancelled or transient render during fast zoom/scroll */
      }
    };
    void run();

    return () => {
      cancelled = true;
      renderTask?.cancel();
      textLayer?.cancel();
    };
  }, [pdfDoc, pageNumber, scale, active]);

  useEffect(() => {
    if (!active) return;
    const container = textLayerRef.current;
    if (!container) return;
    const spans = Array.from(container.querySelectorAll<HTMLElement>('span'));
    const needle = searchQuery.trim().toLowerCase();
    spans.forEach(span => {
      span.classList.remove('pdf-search-hit', 'is-active-hit');
    });
    if (!needle) return;
    let matchCounter = 0;
    for (const span of spans) {
      const text = (span.textContent ?? '').toLowerCase();
      if (!text || !text.includes(needle)) continue;
      let idx = 0;
      let hitThisSpan = false;
      let activeThisSpan = false;
      while ((idx = text.indexOf(needle, idx)) !== -1) {
        hitThisSpan = true;
        if (activeMatchItemIndex !== null && matchCounter === activeMatchItemIndex) {
          activeThisSpan = true;
        }
        matchCounter++;
        idx += needle.length;
      }
      if (hitThisSpan) {
        span.classList.add('pdf-search-hit');
        if (activeThisSpan) span.classList.add('is-active-hit');
      }
    }
  }, [active, searchQuery, activeMatchItemIndex, textRenderedTick]);

  return (
    <div
      className="pdf-page-shell"
      data-pdf-page={pageNumber}
      style={{ width, height }}
    >
      {active && (
        <>
          <canvas ref={canvasRef} className="pdf-page-canvas" />
          <div ref={textLayerRef} className="textLayer" />
        </>
      )}
      <span className="pdf-page-number">{pageNumber}</span>
    </div>
  );
}

export default function PdfWorkspace({
  documentId,
  node,
  onReturn,
  toolbarContainer,
}: {
  documentId: string;
  node: MindNode;
  onReturn: () => void;
  toolbarContainer: HTMLElement | null;
}) {
  const sessionKey = makeNodeSessionKey(documentId, node.id);
  const initialSavedRef = useRef<PdfReadingSession | undefined>(getPdfSession(sessionKey));
  const saved = initialSavedRef.current;

  const [pdfDoc, setPdfDoc] = useState<PDFDocumentProxy | null>(null);
  const [baseSizes, setBaseSizes] = useState<{ width: number; height: number }[]>(
    () => (node.assetId ? getCachedPdfMeta(node.assetId)?.baseSizes ?? [] : [])
  );
  const [outline, setOutline] = useState<OutlineItem[]>(
    () => (node.assetId ? getCachedPdfMeta(node.assetId)?.outline ?? [] : [])
  );
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [scale, setScale] = useState(saved?.scale ?? 1.25);
  const [fitWidth, setFitWidth] = useState(saved?.fitWidth ?? true);
  const [stageWidth, setStageWidth] = useState(0);
  const [currentPage, setCurrentPage] = useState(saved?.page ?? 1);
  const [pageInput, setPageInput] = useState(String(saved?.page ?? 1));
  const [sidebarOpen, setSidebarOpen] = useState(saved?.sidebarOpen ?? true);
  const [sidebarTab, setSidebarTab] = useState<'outline' | 'pages'>(saved?.sidebarTab ?? 'outline');

  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchMatches, setSearchMatches] = useState<SearchMatch[]>([]);
  const [activeMatchIdx, setActiveMatchIdx] = useState(0);
  const [searching, setSearching] = useState(false);

  const stageRef = useRef<HTMLDivElement>(null);
  const sidebarListRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const restoredSessionRef = useRef(false);
  const pageTextsRef = useRef<string[] | null>(null);
  const metricsRef = useRef<PageMetric[]>([]);

  useEffect(() => {
    setPageInput(String(currentPage));
    const activeItem = sidebarListRef.current?.querySelector<HTMLElement>('.is-current');
    activeItem?.scrollIntoView({ block: 'nearest' });
  }, [currentPage, sidebarOpen, sidebarTab]);

  // Persist non-scroll UI preferences without ever clobbering saved page / scroll offset
  useEffect(() => {
    savePdfSession(sessionKey, {
      scale,
      fitWidth,
      sidebarOpen,
      sidebarTab,
    });
  }, [sessionKey, scale, fitWidth, sidebarOpen, sidebarTab]);

  // Load PDF document, using cached page dimensions & outline when switching back to tab
  useEffect(() => {
    if (!node.assetId) {
      setError('当前节点尚未选择 PDF 文件');
      setLoading(false);
      return;
    }
    const assetId = node.assetId;
    const controller = new AbortController();
    let loadedDoc: PDFDocumentProxy | null = null;
    initialSavedRef.current = getPdfSession(sessionKey);
    restoredSessionRef.current = false;
    pageTextsRef.current = null;
    setLoading(true);
    setError('');
    setPdfDoc(null);

    const load = async () => {
      try {
        const url = await assetUrl(assetId);
        controller.signal.throwIfAborted();
        const doc = await loadPdfDocument(url, controller.signal);
        loadedDoc = doc;

        const cachedMeta = getCachedPdfMeta(assetId);
        let sizes: { width: number; height: number }[];
        let extractedOutline: OutlineItem[];

        if (cachedMeta && cachedMeta.baseSizes.length === doc.numPages) {
          sizes = cachedMeta.baseSizes;
          extractedOutline = cachedMeta.outline;
        } else {
          sizes = [];
          for (let i = 1; i <= doc.numPages; i++) {
            const page = await doc.getPage(i);
            controller.signal.throwIfAborted();
            const vp = page.getViewport({ scale: 1 });
            sizes.push({ width: vp.width, height: vp.height });
            page.cleanup();
          }

          extractedOutline = [];
          try {
            const rawOutline = await doc.getOutline();
            const resolveDestPage = async (dest: unknown): Promise<number | null> => {
              const explicit =
                typeof dest === 'string'
                  ? await doc.getDestination(dest)
                  : Array.isArray(dest)
                    ? dest
                    : null;
              if (!explicit || !explicit[0]) return null;
              try {
                const ref = explicit[0];
                if (typeof ref === 'number') return ref + 1;
                const idx = await doc.getPageIndex(ref);
                return idx + 1;
              } catch {
                return null;
              }
            };
            const walk = async (items: NonNullable<typeof rawOutline>, level: number) => {
              for (const item of items) {
                const page = await resolveDestPage(item.dest);
                if (page && page >= 1 && page <= doc.numPages) {
                  extractedOutline.push({
                    title: item.title?.trim() || `第 ${page} 页`,
                    page,
                    level,
                  });
                }
                if (item.items?.length) await walk(item.items, Math.min(level + 1, 4));
              }
            };
            if (rawOutline?.length) await walk(rawOutline, 0);
          } catch {
            /* Outline is optional in PDFs */
          }

          setCachedPdfMeta(assetId, { baseSizes: sizes, outline: extractedOutline });
        }

        controller.signal.throwIfAborted();
        setBaseSizes(sizes);
        setOutline(extractedOutline);
        if (!initialSavedRef.current) {
          setSidebarTab(extractedOutline.length > 0 ? 'outline' : 'pages');
        }
        setPdfDoc(doc);
        setLoading(false);
      } catch (reason) {
        if (!controller.signal.aborted) {
          setError(String(reason).replace(/^Error:\s*/, '') || '无法加载此 PDF 文件');
          setLoading(false);
        }
      }
    };
    void load();

    return () => {
      controller.abort();
      if (loadedDoc) void loadedDoc.destroy();
    };
  }, [node.assetId, sessionKey]);

  // Measure real stage width synchronously before first paint so metrics match actual viewport
  useLayoutEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const measure = () => {
      if (stage.clientWidth > 0) {
        setStageWidth(Math.max(320, stage.clientWidth));
      }
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(stage);
    return () => observer.disconnect();
  }, [loading, sidebarOpen]);

  const maxBaseWidth = useMemo(
    () => (baseSizes.length ? Math.max(...baseSizes.map(s => s.width)) : 612),
    [baseSizes]
  );

  const effectiveScale = useMemo(() => {
    const activeWidth = stageWidth > 0 ? stageWidth : 900;
    if (!fitWidth) return scale;
    return Math.max(0.4, Math.min(2.6, (activeWidth - 64) / maxBaseWidth));
  }, [fitWidth, scale, stageWidth, maxBaseWidth]);

  const metrics = useMemo<PageMetric[]>(() => {
    let top = 26;
    const gap = 20;
    return baseSizes.map((s, idx) => {
      const width = Math.round(s.width * effectiveScale);
      const height = Math.round(s.height * effectiveScale);
      const item = { page: idx + 1, width, height, top };
      top += height + gap;
      return item;
    });
  }, [baseSizes, effectiveScale]);
  metricsRef.current = metrics;

  const jumpToPage = useCallback(
    (targetPage: number, smooth = false) => {
      if (!metrics.length || !stageRef.current) return;
      const clamped = Math.max(1, Math.min(metrics.length, Math.floor(targetPage)));
      const metric = metrics[clamped - 1];
      const stage = stageRef.current;
      const nextTop = Math.max(0, metric.top - 16);
      setCurrentPage(clamped);
      stage.scrollTo({
        top: nextTop,
        behavior: smooth ? 'smooth' : 'auto',
      });
      const maxScroll = Math.max(1, stage.scrollHeight - stage.clientHeight);
      savePdfSession(sessionKey, {
        page: clamped,
        pageOffsetRatio: 0,
        scrollRatio: Math.max(0, Math.min(1, nextTop / maxScroll)),
      });
    },
    [metrics, sessionKey]
  );

  // Restore exact saved page & intra-page scroll offset synchronously before paint
  // once real stageWidth and metrics are ready — zero flash of Page 1 and zero overwrite!
  useLayoutEffect(() => {
    if (
      restoredSessionRef.current ||
      loading ||
      !pdfDoc ||
      stageWidth <= 0 ||
      !metrics.length ||
      !stageRef.current
    ) {
      return;
    }
    const stage = stageRef.current;
    const realWidth = Math.max(320, stage.clientWidth);
    if (stage.clientWidth > 0 && Math.abs(realWidth - stageWidth) > 1) {
      setStageWidth(realWidth);
      return;
    }

    const session = initialSavedRef.current;
    if (session && (session.page > 1 || session.pageOffsetRatio > 0 || session.scrollRatio > 0)) {
      const clampedPage = Math.max(1, Math.min(metrics.length, Math.floor(session.page)));
      const targetTop = resolvePdfTargetScrollTop(
        metrics,
        session,
        stage.clientHeight,
        stage.scrollHeight
      );
      stage.scrollTop = targetTop;
      setCurrentPage(clampedPage);
    }
    restoredSessionRef.current = true;
  }, [loading, pdfDoc, stageWidth, metrics]);

  // Snapshot exact page & scroll offset right before DOM detachment on tab switch
  useLayoutEffect(() => {
    return () => {
      if (!restoredSessionRef.current) return;
      const stage = stageRef.current;
      if (!stage || !metricsRef.current.length || stage.clientHeight <= 0) return;
      const anchor = computePdfScrollAnchor(
        metricsRef.current,
        stage.scrollTop,
        stage.clientHeight,
        stage.scrollHeight
      );
      savePdfSession(sessionKey, anchor);
    };
  }, [sessionKey]);

  // Track current visible page on scroll (gated until restoration is complete)
  const scrollFrame = useRef(0);
  const handleScroll = useCallback(() => {
    if (!restoredSessionRef.current) return;
    if (scrollFrame.current) cancelAnimationFrame(scrollFrame.current);
    scrollFrame.current = requestAnimationFrame(() => {
      if (!restoredSessionRef.current) return;
      const stage = stageRef.current;
      if (!stage || !metrics.length || !stage.isConnected || stage.clientHeight <= 0) return;
      const anchor = computePdfScrollAnchor(
        metrics,
        stage.scrollTop,
        stage.clientHeight,
        stage.scrollHeight
      );
      setCurrentPage(prev => (prev === anchor.page ? prev : anchor.page));
      savePdfSession(sessionKey, anchor);
    });
  }, [metrics, sessionKey]);

  useEffect(() => () => cancelAnimationFrame(scrollFrame.current), []);

  const adjustZoom = useCallback(
    (factor: number) => {
      const next = Math.max(0.4, Math.min(3.5, Math.round(effectiveScale * factor * 100) / 100));
      setFitWidth(false);
      setScale(next);
    },
    [effectiveScale]
  );

  // Cmd/Ctrl + wheel zoom on stage
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const onWheel = (event: WheelEvent) => {
      if (!(event.ctrlKey || event.metaKey)) return;
      event.preventDefault();
      adjustZoom(event.deltaY < 0 ? 1.12 : 1 / 1.12);
    };
    stage.addEventListener('wheel', onWheel, { passive: false });
    return () => stage.removeEventListener('wheel', onWheel);
  }, [adjustZoom]);

  // Full-text search across PDF pages
  useEffect(() => {
    const needle = searchQuery.trim().toLowerCase();
    if (!needle || !pdfDoc) {
      setSearchMatches([]);
      setActiveMatchIdx(0);
      setSearching(false);
      return;
    }
    let cancelled = false;
    setSearching(true);
    const runSearch = async () => {
      try {
        if (!pageTextsRef.current) {
          const texts: string[] = [];
          for (let i = 1; i <= pdfDoc.numPages; i++) {
            const page = await pdfDoc.getPage(i);
            if (cancelled) return;
            const content = await page.getTextContent();
            const spansText = content.items
              .map(item => ('str' in item ? item.str : ''))
              .filter(Boolean)
              .join('\n');
            texts.push(spansText.toLowerCase());
            page.cleanup();
          }
          pageTextsRef.current = texts;
        }
        if (cancelled) return;
        const matches: SearchMatch[] = [];
        pageTextsRef.current.forEach((pageText, pageIdx) => {
          const lines = pageText.split('\n');
          let pageHitIndex = 0;
          for (const line of lines) {
            if (!line.includes(needle)) continue;
            let pos = 0;
            while ((pos = line.indexOf(needle, pos)) !== -1) {
              matches.push({ page: pageIdx + 1, itemIndex: pageHitIndex++ });
              pos += needle.length;
            }
          }
        });
        if (cancelled) return;
        setSearchMatches(matches);
        setActiveMatchIdx(0);
        setSearching(false);
        if (matches.length > 0) {
          jumpToPage(matches[0].page, false);
        }
      } catch {
        if (!cancelled) setSearching(false);
      }
    };
    const timer = setTimeout(() => void runSearch(), 160);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [searchQuery, pdfDoc, jumpToPage]);

  const stepSearch = (delta: 1 | -1) => {
    if (!searchMatches.length) return;
    const next = (activeMatchIdx + delta + searchMatches.length) % searchMatches.length;
    setActiveMatchIdx(next);
    jumpToPage(searchMatches[next].page, true);
  };

  const activeSearchMatch = searchMatches[activeMatchIdx] ?? null;

  return (
    <section
      className="pdf-workspace"
      aria-label="PDF 阅读工作区"
      tabIndex={-1}
      onKeyDown={event => {
        if (event.nativeEvent.isComposing) return;
        if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'f') {
          event.preventDefault();
          event.stopPropagation();
          setSearchOpen(true);
          requestAnimationFrame(() => searchInputRef.current?.select());
          return;
        }
        if ((event.ctrlKey || event.metaKey) && (event.key === '=' || event.key === '+')) {
          event.preventDefault();
          adjustZoom(1.2);
          return;
        }
        if ((event.ctrlKey || event.metaKey) && event.key === '-') {
          event.preventDefault();
          adjustZoom(1 / 1.2);
          return;
        }
        if (event.key === 'Escape') {
          event.stopPropagation();
          if (searchOpen) {
            setSearchOpen(false);
            setSearchQuery('');
          } else {
            onReturn();
          }
        }
      }}
    >
      {toolbarContainer &&
        createPortal(
          <div className="pdf-navigation-controls" aria-label="PDF 阅读导航">
            <div className="pdf-control-group" aria-label="缩放控制">
              <button aria-label="缩小 PDF" title="缩小" onClick={() => adjustZoom(1 / 1.2)} disabled={!pdfDoc}>
                <Minus size={15} />
              </button>
              <span className="pdf-zoom-readout">{Math.round(effectiveScale * 100)}%</span>
              <button aria-label="放大 PDF" title="放大" onClick={() => adjustZoom(1.2)} disabled={!pdfDoc}>
                <Plus size={15} />
              </button>
              <button
                aria-label="适应页宽"
                title="适应页宽"
                aria-pressed={fitWidth}
                onClick={() => setFitWidth(v => !v)}
                disabled={!pdfDoc}
              >
                <Maximize2 size={14} />
                <span>适应宽度</span>
              </button>
            </div>

            <div className="pdf-control-group" aria-label="页码跳转">
              <button
                aria-label="上一页"
                title="上一页"
                disabled={!pdfDoc || currentPage <= 1}
                onClick={() => jumpToPage(currentPage - 1, true)}
              >
                <ChevronLeft size={15} />
              </button>
              <form
                className="pdf-page-jump"
                onSubmit={event => {
                  event.preventDefault();
                  const parsed = Number(pageInput);
                  if (Number.isFinite(parsed)) jumpToPage(parsed, false);
                }}
              >
                <input
                  aria-label="当前页码"
                  value={pageInput}
                  disabled={!pdfDoc}
                  onChange={e => setPageInput(e.target.value)}
                  onBlur={() => setPageInput(String(currentPage))}
                />
                <span>/ {pdfDoc?.numPages ?? '-'}</span>
              </form>
              <button
                aria-label="下一页"
                title="下一页"
                disabled={!pdfDoc || currentPage >= (pdfDoc?.numPages ?? 1)}
                onClick={() => jumpToPage(currentPage + 1, true)}
              >
                <ChevronRight size={15} />
              </button>
            </div>

            <div className="pdf-view-actions">
              <button
                aria-label="在 PDF 中搜索"
                title="搜索全文 (Cmd/Ctrl+F)"
                aria-pressed={searchOpen}
                disabled={!pdfDoc}
                onClick={() => {
                  const next = !searchOpen;
                  setSearchOpen(next);
                  if (next) requestAnimationFrame(() => searchInputRef.current?.focus());
                  else setSearchQuery('');
                }}
              >
                <Search size={16} />
                <span>搜索</span>
              </button>
              <button
                aria-label="切换 PDF 目录"
                title="切换目录与页码栏"
                aria-pressed={sidebarOpen}
                onClick={() => setSidebarOpen(v => !v)}
              >
                <ListTree size={17} />
              </button>
              <button aria-label="返回导图" title="返回导图 (Esc)" onClick={onReturn}>
                <ArrowLeft size={16} />
                <span>返回导图</span>
              </button>
            </div>
          </div>,
          toolbarContainer
        )}

      <div className={`pdf-workspace-layout ${sidebarOpen ? '' : 'without-sidebar'}`}>
        {sidebarOpen && (
          <aside className="pdf-sidebar" aria-label="PDF 目录与页面导航">
            <div className="pdf-sidebar-tabs">
              <button
                className={sidebarTab === 'outline' ? 'active' : ''}
                onClick={() => setSidebarTab('outline')}
              >
                文档目录{outline.length ? ` (${outline.length})` : ''}
              </button>
              <button
                className={sidebarTab === 'pages' ? 'active' : ''}
                onClick={() => setSidebarTab('pages')}
              >
                页码列表{pdfDoc ? ` (${pdfDoc.numPages})` : ''}
              </button>
            </div>
            <div ref={sidebarListRef} className="pdf-sidebar-list">
              {sidebarTab === 'outline' ? (
                outline.length ? (
                  outline.map((item, idx) => (
                    <button
                      key={`${idx}:${item.page}`}
                      className={currentPage === item.page ? 'is-current' : ''}
                      style={{ paddingLeft: 10 + item.level * 12 }}
                      onClick={() => jumpToPage(item.page, false)}
                    >
                      <span>{item.title}</span>
                      <small>{item.page}</small>
                    </button>
                  ))
                ) : (
                  <p className="pdf-sidebar-empty">
                    该 PDF 未嵌入书签目录。可切换到上方「页码列表」快速跳页，或使用 Cmd/Ctrl+F 搜索章节标题。
                  </p>
                )
              ) : (
                metrics.map(m => (
                  <button
                    key={m.page}
                    className={currentPage === m.page ? 'is-current' : ''}
                    onClick={() => jumpToPage(m.page, false)}
                  >
                    <span>第 {m.page} 页</span>
                    <small>{m.page}</small>
                  </button>
                ))
              )}
            </div>
          </aside>
        )}

        <div className="pdf-stage-wrap">
          {searchOpen && (
            <div className="pdf-search-bar" role="search" aria-label="PDF 全文搜索">
              <Search size={15} />
              <input
                ref={searchInputRef}
                aria-label="搜索 PDF 关键词"
                spellCheck={false}
                autoCorrect="off"
                autoCapitalize="off"
                placeholder="搜索论文关键词…"
                value={searchQuery}
                onChange={e => setSearchQuery(e.target.value)}
                onKeyDown={e => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    stepSearch(e.shiftKey ? -1 : 1);
                  } else if (e.key === 'Escape') {
                    e.preventDefault();
                    e.stopPropagation();
                    setSearchOpen(false);
                    setSearchQuery('');
                  }
                }}
              />
              <span className="pdf-search-count">
                {!searchQuery.trim()
                  ? ''
                  : searching
                    ? '搜索中…'
                    : searchMatches.length
                      ? `${activeMatchIdx + 1} / ${searchMatches.length}`
                      : '无匹配'}
              </span>
              <button
                aria-label="上一个匹配"
                title="上一个 (Shift+Enter)"
                disabled={!searchMatches.length}
                onClick={() => stepSearch(-1)}
              >
                <ChevronUp size={15} />
              </button>
              <button
                aria-label="下一个匹配"
                title="下一个 (Enter)"
                disabled={!searchMatches.length}
                onClick={() => stepSearch(1)}
              >
                <ChevronDown size={15} />
              </button>
              <button
                aria-label="关闭搜索"
                title="关闭搜索 (Esc)"
                onClick={() => {
                  setSearchOpen(false);
                  setSearchQuery('');
                }}
              >
                <X size={15} />
              </button>
            </div>
          )}

          {loading ? (
            <div className="pdf-status-view" role="status">
              <LoaderCircle size={30} className="spin" />
              <span>正在打开 PDF 文档…</span>
            </div>
          ) : error ? (
            <div className="pdf-status-view" role="alert">
              <FileText size={34} />
              <span>{error}</span>
            </div>
          ) : (
            <div ref={stageRef} className="pdf-scroll-stage" onScroll={handleScroll}>
              {pdfDoc &&
                metrics.map(m => {
                  const isVisibleRange = Math.abs(m.page - currentPage) <= 2;
                  return (
                    <PdfPageCanvas
                      key={m.page}
                      pdfDoc={pdfDoc}
                      pageNumber={m.page}
                      scale={effectiveScale}
                      width={m.width}
                      height={m.height}
                      active={isVisibleRange}
                      searchQuery={searchOpen ? searchQuery : ''}
                      activeMatchItemIndex={
                        activeSearchMatch?.page === m.page ? activeSearchMatch.itemIndex : null
                      }
                    />
                  );
                })}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
