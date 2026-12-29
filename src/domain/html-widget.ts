const WIDGET_LANGUAGES = new Set(['html-widget', 'widget', 'interactive', 'gemini']);

export function isHtmlWidgetLanguage(language?: string | null): boolean {
  if (!language) return false;
  return WIDGET_LANGUAGES.has(language.trim().toLowerCase());
}

export function isPreviewableHtmlBlock(language?: string | null, code = ''): boolean {
  if (!language || language.trim().toLowerCase() !== 'html') return false;
  return /<(?:!doctype|html|style|svg|canvas|button|div|section|article|main|table)\b/i.test(code);
}

/**
 * Detects when a user copies standalone HTML widget source directly from
 * Gemini Canvas ("复制代码") or browser DevTools ("Copy outerHTML") without
 * surrounding Markdown ``` fences and pastes it onto a paragraph in rich editor.
 */
export function looksLikeStandaloneHtmlWidget(raw: string): boolean {
  const trimmed = raw.trim();
  if (trimmed.length < 48) return false;
  if (/^<!doctype\s+html\b/i.test(trimmed) || /^<html[\s>]/i.test(trimmed)) {
    return /<\/html>\s*$/i.test(trimmed) || /<(?:body|style|script|svg|div)\b/i.test(trimmed);
  }
  if (!trimmed.includes('\n')) return false;
  if (/^<(?:style|div|section|svg)\b/i.test(trimmed)) {
    const hasInteractiveOrStyled = /<(?:style|script|svg|button|canvas)\b/i.test(trimmed);
    const hasClosing = /<\/(?:div|section|script|svg|style)>\s*$/i.test(trimmed);
    return hasInteractiveOrStyled && hasClosing;
  }
  return false;
}

const GEMINI_COMPAT_STYLE = `<style data-qingtu-widget-base>
:where(:root) {
  --background: #0d1117;
  --content: #131822;
  --card: #161b26;
  --sidebar: #11161f;
  --card-border: rgba(148, 163, 184, 0.18);
  --border: rgba(148, 163, 184, 0.2);
  --foreground: #e6edf3;
  --muted-foreground: #94a3b8;
  --placeholder: #64748b;
  --code-foreground: #cbd5e1;
  --primary: #3b82f6;
  --primary-foreground: #ffffff;
  --secondary: #1e293b;
  --secondary-foreground: #e2e8f0;
  --accent: #2563eb;
  --link: #60a5fa;
  --success: #10b981;
  --warning: #f59e0b;
  --error: #ef4444;
  --chart-1: #60a5fa;
  --chart-2: #34d399;
  --chart-3: #f59e0b;
  --chart-4: #a78bfa;
  --chart-5: #f472b6;
  --chart-6: #38bdf8;
  font-family: -apple-system, BlinkMacSystemFont, "Inter", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif;
}
:where(*, *::before, *::after) { box-sizing: border-box; }
:where(body) { margin: 0; padding: 0; -webkit-font-smoothing: antialiased; }
html[data-qingtu-inline="true"], html[data-qingtu-inline="true"] body {
  min-height: 0 !important;
  height: auto !important;
  overflow-y: hidden !important;
  overscroll-behavior: none;
}
html[data-qingtu-inline="true"] body {
  display: flow-root !important;
}
</style>`;

function buildBridgeScript(instanceId: string, fullscreen: boolean): string {
  const safeId = JSON.stringify(instanceId);
  const inlineFlag = fullscreen ? 'false' : 'true';
  return `<script data-qingtu-widget-bridge>
(function(){
  var WIDGET_ID = ${safeId};
  var INLINE = ${inlineFlag};
  if (INLINE && document.documentElement) {
    document.documentElement.setAttribute('data-qingtu-inline', 'true');
  }
  var lastHeight = 0;
  var raf = 0;
  function measureHeight() {
    raf = 0;
    if (!INLINE) return;
    var body = document.body;
    var docEl = document.documentElement;
    if (!body || !docEl) return;
    var style = getComputedStyle(body);
    var margin = (parseFloat(style.marginTop) || 0) + (parseFloat(style.marginBottom) || 0);
    var bRect = body.getBoundingClientRect();
    var rectH = bRect.height + margin;
    var childMax = 0;
    for (var i = 0; i < body.children.length; i++) {
      var el = body.children[i];
      if (el.tagName === 'SCRIPT' || el.tagName === 'STYLE') continue;
      var r = el.getBoundingClientRect();
      var elMb = parseFloat(getComputedStyle(el).marginBottom) || 0;
      var bottom = (r.bottom - bRect.top) + elMb + (parseFloat(style.paddingBottom) || 0) + margin;
      if (bottom > childMax) childMax = bottom;
    }
    var h = Math.ceil(Math.max(rectH, childMax, body.offsetHeight + margin, 48));
    if (h > 3600) h = 3600;
    if (Math.abs(h - lastHeight) >= 1) {
      lastHeight = h;
      parent.postMessage({ type: 'qingtu-widget-resize', id: WIDGET_ID, height: h }, '*');
    }
  }
  function schedule() {
    if (!INLINE || raf) return;
    raf = requestAnimationFrame(measureHeight);
  }
  window.addEventListener('DOMContentLoaded', schedule);
  window.addEventListener('load', function() { schedule(); setTimeout(schedule, 80); setTimeout(schedule, 300); });
  window.addEventListener('resize', schedule);
  document.addEventListener('click', function() { setTimeout(schedule, 16); setTimeout(schedule, 120); }, true);
  if (typeof ResizeObserver !== 'undefined') {
    var ro = new ResizeObserver(schedule);
    var observeTargets = function() {
      if (document.documentElement) ro.observe(document.documentElement);
      if (document.body) ro.observe(document.body);
    };
    if (document.body) observeTargets();
    else window.addEventListener('DOMContentLoaded', observeTargets);
  }
  if (typeof MutationObserver !== 'undefined') {
    window.addEventListener('DOMContentLoaded', function() {
      if (document.body) {
        new MutationObserver(schedule).observe(document.body, { childList: true, subtree: true, attributes: true, characterData: true });
      }
    });
  }
  window.addEventListener('keydown', function(e) {
    if (e.key === 'Escape') {
      parent.postMessage({ type: 'qingtu-widget-escape', id: WIDGET_ID }, '*');
    }
  });
  setTimeout(schedule, 0);
})();
</script>`;
}

export function buildWidgetDocument(rawCode: string, instanceId: string, fullscreen = false): string {
  const trimmed = rawCode.trim();
  const bridge = buildBridgeScript(instanceId, fullscreen);
  if (!trimmed) {
    return `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8">${GEMINI_COMPAT_STYLE}${bridge}</head><body style="padding:18px;color:#7b8c9e;font-size:13px;background:#f8fafb;">在上方代码块粘贴来自 Gemini 的 HTML 交互组件源码，此处将实时渲染可点击预览。</body></html>`;
  }
  const hasHtmlRoot = /<!doctype\s+html\b/i.test(trimmed) || /<html[\s>]/i.test(trimmed);
  if (hasHtmlRoot) {
    let doc = trimmed;
    if (!/<meta[^>]+charset=/i.test(doc)) {
      if (/<head[\s>]/i.test(doc)) doc = doc.replace(/<head([^>]*)>/i, `<head$1><meta charset="utf-8">`);
      else doc = `<meta charset="utf-8">` + doc;
    }
    if (/<head[\s>]/i.test(doc)) {
      doc = doc.replace(/<head([^>]*)>/i, `<head$1>${GEMINI_COMPAT_STYLE}`);
    } else {
      doc = doc.replace(/<html([^>]*)>/i, `<html$1><head>${GEMINI_COMPAT_STYLE}</head>`);
    }
    if (/<\/body>/i.test(doc)) {
      doc = doc.replace(/<\/body>/i, `${bridge}</body>`);
    } else if (/<\/html>/i.test(doc)) {
      doc = doc.replace(/<\/html>/i, `${bridge}</html>`);
    } else {
      doc += bridge;
    }
    return doc;
  }
  return `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">${GEMINI_COMPAT_STYLE}</head><body>${trimmed}${bridge}</body></html>`;
}
