import { buildWidgetDocument, isHtmlWidgetLanguage, isPreviewableHtmlBlock } from '../domain/html-widget';
import { mountWidgetFrame, unmountWidgetFrame } from '../bridge';

export { isHtmlWidgetLanguage, isPreviewableHtmlBlock };

let widgetSeq = 0;
function nextWidgetId(prefix = 'qw'): string {
  widgetSeq = (widgetSeq + 1) % 1_000_000;
  return `${prefix}-${Date.now().toString(36)}-${widgetSeq}`;
}

const widgetHeightCache = new Map<string, number>();

export function widgetSourceCacheKey(source: string): string {
  let hash = 2166136261 >>> 0;
  const step = Math.max(1, Math.floor(source.length / 256));
  for (let i = 0; i < source.length; i += step) {
    hash ^= source.charCodeAt(i);
    hash = Math.imul(hash, 16777619) >>> 0;
  }
  return `${source.length}:${hash.toString(36)}`;
}

export function rememberWidgetHeight(source: string, height: number): void {
  if (!Number.isFinite(height) || height < 48) return;
  const key = widgetSourceCacheKey(source);
  if (widgetHeightCache.has(key)) widgetHeightCache.delete(key);
  else if (widgetHeightCache.size >= 256) {
    const oldest = widgetHeightCache.keys().next().value;
    if (oldest !== undefined) widgetHeightCache.delete(oldest);
  }
  widgetHeightCache.set(key, height);
}

export function getRememberedWidgetHeight(source: string): number | undefined {
  return widgetHeightCache.get(widgetSourceCacheKey(source));
}

export function attachWidget(container: HTMLElement, initialSource: string) {
  let disposed = false;
  let activeId = '';
  let iframe: HTMLIFrameElement | null = null;
  let latestSource = initialSource;
  let currentHeight = getRememberedWidgetHeight(initialSource) ?? 260;
  let isMounted = false;
  let nearViewport = false;

  container.style.minHeight = `${currentHeight}px`;

  const renderHibernatedPlaceholder = () => {
    delete container.dataset.contentLoading;
    container.style.minHeight = `${currentHeight}px`;
    const box = document.createElement('div');
    box.className = 'widget-hibernated';
    box.textContent = '✦ 交互式组件已就绪 · 滚动至可视区自动激活';
    box.onclick = event => {
      event.preventDefault();
      event.stopPropagation();
      mountFrame(latestSource);
    };
    container.replaceChildren(box);
  };

  const hibernateFrame = () => {
    if (disposed || !isMounted) return;
    isMounted = false;
    iframe = null;
    if (activeId) {
      unmountWidgetFrame(activeId);
      activeId = '';
    }
    renderHibernatedPlaceholder();
  };

  const onMessage = (event: MessageEvent) => {
    if (disposed || !event.data || typeof event.data !== 'object') return;
    const msg = event.data as { type?: string; id?: string; height?: number };
    if (msg.type === 'qingtu-widget-resize' && msg.id === activeId && typeof msg.height === 'number' && Number.isFinite(msg.height)) {
      const clamped = Math.max(48, Math.min(3600, Math.ceil(msg.height)));
      rememberWidgetHeight(latestSource, clamped);
      if (Math.abs(clamped - currentHeight) >= 1) {
        currentHeight = clamped;
        container.style.minHeight = `${clamped}px`;
        if (iframe) iframe.style.height = `${clamped}px`;
      }
    }
  };
  window.addEventListener('message', onMessage);

  const mountFrame = (source: string) => {
    if (disposed) return;
    isMounted = true;
    if (activeId) unmountWidgetFrame(activeId);
    const id = nextWidgetId('qw');
    activeId = id;
    const cachedHeight = getRememberedWidgetHeight(source);
    if (cachedHeight && cachedHeight !== currentHeight) {
      currentHeight = cachedHeight;
    }
    container.style.minHeight = `${currentHeight}px`;
    container.dataset.contentLoading = 'true';

    const html = buildWidgetDocument(source, id, false);
    void mountWidgetFrame(id, html)
      .then(target => {
        if (disposed || !isMounted || activeId !== id) {
          unmountWidgetFrame(id);
          return;
        }
        const frame = document.createElement('iframe');
        frame.className = 'widget-iframe';
        frame.setAttribute('sandbox', 'allow-scripts');
        frame.setAttribute('scrolling', 'no');
        frame.setAttribute('referrerpolicy', 'no-referrer');
        frame.setAttribute('title', '交互式 HTML 组件');
        frame.style.height = `${currentHeight}px`;
        frame.onload = () => {
          if (!disposed && activeId === id) delete container.dataset.contentLoading;
        };
        if (target.src) frame.src = target.src;
        else if (target.srcDoc !== undefined) frame.srcdoc = target.srcDoc;
        iframe = frame;
        container.replaceChildren(frame);
      })
      .catch(() => {
        if (disposed || activeId !== id) return;
        delete container.dataset.contentLoading;
        container.textContent = '交互组件加载失败，请检查 HTML 源码。';
      });
  };

  const shouldForceEager = () =>
    typeof IntersectionObserver === 'undefined' ||
    Boolean(container.closest('.exporting,.presentation-slide'));

  let wakeObserver: IntersectionObserver | null = null;
  let keepAliveObserver: IntersectionObserver | null = null;

  const onExportPng = () => {
    if (!disposed && !isMounted && container.closest('.react-flow__viewport')) {
      mountFrame(latestSource);
    }
  };
  window.addEventListener('qingtu-export-png', onExportPng);

  if (shouldForceEager()) {
    nearViewport = true;
    mountFrame(initialSource);
  } else {
    renderHibernatedPlaceholder();
    wakeObserver = new IntersectionObserver(
      entries => {
        if (disposed) return;
        for (const entry of entries) {
          nearViewport = entry.isIntersecting;
          if (entry.isIntersecting && !isMounted) {
            mountFrame(latestSource);
          }
        }
      },
      { root: null, rootMargin: '900px 0px', threshold: 0 }
    );
    keepAliveObserver = new IntersectionObserver(
      entries => {
        if (disposed) return;
        for (const entry of entries) {
          if (!entry.isIntersecting && isMounted && !nearViewport && !shouldForceEager()) {
            hibernateFrame();
          }
        }
      },
      { root: null, rootMargin: '2200px 0px', threshold: 0 }
    );
    wakeObserver.observe(container);
    keepAliveObserver.observe(container);
  }

  return {
    update(nextSource: string) {
      latestSource = nextSource;
      const remembered = getRememberedWidgetHeight(nextSource);
      if (remembered) {
        currentHeight = remembered;
        container.style.minHeight = `${remembered}px`;
      }
      if (isMounted || nearViewport || shouldForceEager()) {
        mountFrame(nextSource);
      }
    },
    destroy() {
      disposed = true;
      wakeObserver?.disconnect();
      keepAliveObserver?.disconnect();
      window.removeEventListener('message', onMessage);
      window.removeEventListener('qingtu-export-png', onExportPng);
      if (activeId) {
        unmountWidgetFrame(activeId);
        activeId = '';
      }
      delete container.dataset.contentLoading;
    },
  };
}

export function openWidgetFullscreen(source: string): () => void {
  const dialog = document.createElement('dialog');
  dialog.className = 'widget-viewer';
  dialog.setAttribute('aria-label', '交互式组件全屏视图');

  const bar = document.createElement('div');
  bar.className = 'widget-viewer-tools';

  const title = document.createElement('strong');
  title.textContent = '✦ 交互式组件 · 全屏视图';

  const hint = document.createElement('span');
  hint.textContent = '沙盒安全隔离 · 按 Esc 退出全屏';

  const resetBtn = document.createElement('button');
  resetBtn.type = 'button';
  resetBtn.textContent = '重置状态';

  const copyBtn = document.createElement('button');
  copyBtn.type = 'button';
  copyBtn.textContent = '复制源码';
  copyBtn.onclick = () => {
    void navigator.clipboard?.writeText(source).then(() => {
      copyBtn.textContent = '已复制';
      setTimeout(() => { copyBtn.textContent = '复制源码'; }, 1500);
    }).catch(() => {});
  };

  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.textContent = '退出全屏';

  bar.append(title, hint, resetBtn, copyBtn, closeBtn);

  const stage = document.createElement('div');
  stage.className = 'widget-viewer-stage';
  dialog.append(bar, stage);
  document.body.append(dialog);

  let activeId = '';
  let closed = false;

  const mountFull = () => {
    if (closed) return;
    if (activeId) unmountWidgetFrame(activeId);
    const id = nextWidgetId('qwfs');
    activeId = id;
    const html = buildWidgetDocument(source, id, true);
    void mountWidgetFrame(id, html).then(target => {
      if (closed || activeId !== id) {
        unmountWidgetFrame(id);
        return;
      }
      const frame = document.createElement('iframe');
      frame.className = 'widget-viewer-iframe';
      frame.setAttribute('sandbox', 'allow-scripts');
      frame.setAttribute('referrerpolicy', 'no-referrer');
      frame.setAttribute('title', '全屏交互式 HTML 组件');
      if (target.src) frame.src = target.src;
      else if (target.srcDoc !== undefined) frame.srcdoc = target.srcDoc;
      stage.replaceChildren(frame);
    });
  };

  const cleanup = () => {
    if (closed) return;
    closed = true;
    window.removeEventListener('message', onMessage);
    if (activeId) {
      unmountWidgetFrame(activeId);
      activeId = '';
    }
    if (dialog.open) dialog.close();
    dialog.remove();
  };

  const onMessage = (event: MessageEvent) => {
    if (closed || !event.data || typeof event.data !== 'object') return;
    const msg = event.data as { type?: string; id?: string };
    if (msg.type === 'qingtu-widget-escape' && msg.id === activeId) cleanup();
  };
  window.addEventListener('message', onMessage);

  resetBtn.onclick = () => mountFull();
  closeBtn.onclick = () => cleanup();
  dialog.addEventListener('close', cleanup);
  dialog.showModal();
  mountFull();

  return cleanup;
}
