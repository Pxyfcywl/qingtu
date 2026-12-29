import { buildWidgetDocument, isHtmlWidgetLanguage, isPreviewableHtmlBlock } from '../domain/html-widget';
import { mountWidgetFrame, unmountWidgetFrame } from '../bridge';

export { isHtmlWidgetLanguage, isPreviewableHtmlBlock };

let widgetSeq = 0;
function nextWidgetId(prefix = 'qw'): string {
  widgetSeq = (widgetSeq + 1) % 1_000_000;
  return `${prefix}-${Date.now().toString(36)}-${widgetSeq}`;
}

export function attachWidget(container: HTMLElement, initialSource: string) {
  let disposed = false;
  let activeId = '';
  let iframe: HTMLIFrameElement | null = null;
  let currentHeight = 260;

  const onMessage = (event: MessageEvent) => {
    if (disposed || !event.data || typeof event.data !== 'object') return;
    const msg = event.data as { type?: string; id?: string; height?: number };
    if (msg.type === 'qingtu-widget-resize' && msg.id === activeId && typeof msg.height === 'number' && Number.isFinite(msg.height)) {
      const clamped = Math.max(48, Math.min(3600, Math.ceil(msg.height)));
      if (iframe && Math.abs(clamped - currentHeight) >= 1) {
        currentHeight = clamped;
        iframe.style.height = `${clamped}px`;
      }
    }
  };
  window.addEventListener('message', onMessage);

  const render = (source: string) => {
    if (disposed) return;
    if (activeId) unmountWidgetFrame(activeId);
    const id = nextWidgetId('qw');
    activeId = id;
    container.dataset.contentLoading = 'true';

    const html = buildWidgetDocument(source, id, false);
    void mountWidgetFrame(id, html)
      .then(target => {
        if (disposed || activeId !== id) {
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

  render(initialSource);

  return {
    update(nextSource: string) {
      render(nextSource);
    },
    destroy() {
      disposed = true;
      window.removeEventListener('message', onMessage);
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
