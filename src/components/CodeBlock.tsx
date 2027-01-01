import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { Braces, Check, Copy, Minimize2, Play, TextSelect, WrapText } from 'lucide-react';
import { writeClipboardText } from '../bridge';
import { CODE_PLAIN_CLIPBOARD_MIME } from './FormattedPaste';
import {
  canFormatStructuredCode,
  compactStructuredCode,
  isStructuredCodePretty,
  prettyFormatStructuredCode,
  recordInternalCodeCopy,
} from '../domain/code-format';
import { codeTree } from '../domain/code-highlight';
import type { RootContent } from 'hast';
import DiagramBlock from './DiagramBlock';
import { isMermaid } from './diagram-runtime';
import HtmlWidgetBlock from './HtmlWidgetBlock';
import { isHtmlWidgetLanguage, isPreviewableHtmlBlock } from '../domain/html-widget';

function token(node: RootContent, index: number): React.ReactNode {
  if (node.type === 'text') return node.value;
  if (node.type === 'element') {
    return (
      <span
        key={index}
        className={
          Array.isArray(node.properties.className)
            ? node.properties.className.join(' ')
            : undefined
        }
      >
        {node.children.map(token)}
      </span>
    );
  }
  return null;
}

export default memo(function CodeBlock({
  code,
  language,
}: {
  code: string;
  language?: string;
}) {
  const [copied, setCopied] = useState(false);
  const [wrap, setWrap] = useState(true); // Default ON per user preference: 自动换行一屏看全
  const [displayOverride, setDisplayOverride] = useState<string | null>(null);
  const [htmlPreview, setHtmlPreview] = useState(false);
  const preElRef = useRef<HTMLPreElement>(null);
  const codeElRef = useRef<HTMLElement>(null);

  useEffect(() => {
    setDisplayOverride(null);
  }, [code]);

  const activeCode = displayOverride ?? code;
  const isMermaidLang = isMermaid(language);
  const isWidgetLang = isHtmlWidgetLanguage(language);

  const canFormat = useMemo(
    () => !isMermaidLang && !isWidgetLang && canFormatStructuredCode(activeCode),
    [activeCode, isMermaidLang, isWidgetLang]
  );
  const isPretty = useMemo(
    () => (canFormat ? isStructuredCodePretty(activeCode) : false),
    [canFormat, activeCode]
  );

  const highlighted = useMemo(() => {
    if (isMermaidLang || isWidgetLang) return null;
    const tree = codeTree(activeCode, language);
    const detected = language || tree.data?.language || undefined;
    return { detected, nodes: tree.children.map(token) };
  }, [activeCode, language, isMermaidLang, isWidgetLang]);

  if (isMermaidLang) return <DiagramBlock code={code} />;
  if (isWidgetLang) return <HtmlWidgetBlock code={code} />;

  const detected = highlighted?.detected;
  const langLabel = language || detected || 'text';
  const canPreviewHtml = isPreviewableHtmlBlock(language || detected, activeCode);
  if (htmlPreview && canPreviewHtml) {
    return <HtmlWidgetBlock code={activeCode} onExitPreview={() => setHtmlPreview(false)} />;
  }

  const togglePretty = (event: React.MouseEvent) => {
    event.preventDefault();
    event.stopPropagation();
    const next = isPretty
      ? compactStructuredCode(activeCode)
      : prettyFormatStructuredCode(activeCode);
    if (next && next !== activeCode) {
      setDisplayOverride(next === code ? null : next);
    }
  };

  const selectAllInBlock = (event: React.MouseEvent) => {
    event.preventDefault();
    event.stopPropagation();
    if (!codeElRef.current) return;
    const range = document.createRange();
    range.selectNodeContents(codeElRef.current);
    const sel = window.getSelection();
    sel?.removeAllRanges();
    sel?.addRange(range);
  };

  const copy = (event: React.MouseEvent) => {
    event.preventDefault();
    event.stopPropagation();
    recordInternalCodeCopy(activeCode);
    void writeClipboardText(activeCode)
      .then(() => {
        setCopied(true);
        setTimeout(() => setCopied(false), 1600);
      })
      .catch(() => {});
  };

  const handlePreCopy = (event: React.ClipboardEvent<HTMLPreElement>) => {
    const pre = preElRef.current;
    const sel = window.getSelection();
    if (!pre || !sel || sel.rangeCount === 0 || sel.isCollapsed) return;
    const range = sel.getRangeAt(0);
    if (!pre.contains(range.commonAncestorContainer)) return;
    const selectedText = sel.toString();
    if (!selectedText) return;
    recordInternalCodeCopy(selectedText);
    event.clipboardData.clearData();
    event.clipboardData.setData('text/plain', selectedText);
    event.clipboardData.setData(CODE_PLAIN_CLIPBOARD_MIME, '1');
    event.preventDefault();
  };

  return (
    <div className="code-block-shell">
      <div
        className="code-block-header nodrag"
        aria-hidden="true"
        onDoubleClick={e => e.stopPropagation()}
      >
        <span className="code-lang-badge">{langLabel}</span>
        <div className="code-block-actions">
          {canFormat && (
            <button
              type="button"
              className={`code-copy-button ${isPretty ? 'is-active' : ''}`}
              title={
                isPretty
                  ? '压缩回单行紧凑格式'
                  : '将单行 JSON / Dict 展开为标准多行缩进打印'
              }
              aria-label={isPretty ? '压缩单行' : '美化格式'}
              onClick={togglePretty}
            >
              {isPretty ? <Minimize2 size={11} /> : <Braces size={11} />}
              {isPretty ? '压缩单行' : '美化格式'}
            </button>
          )}
          <button
            type="button"
            className={`code-copy-button ${wrap ? 'is-active' : ''}`}
            title={wrap ? '当前：自动换行 · 点击切换为横向滚动' : '当前：横向滚动 · 点击开启自动换行'}
            aria-label={wrap ? '切换为横向滚动' : '开启自动换行'}
            onClick={e => {
              e.preventDefault();
              e.stopPropagation();
              setWrap(v => !v);
            }}
          >
            <WrapText size={11} />
            {wrap ? '自动换行' : '横向滚动'}
          </button>
          {canPreviewHtml && (
            <button
              type="button"
              className="code-copy-button"
              title="以交互式组件运行此 HTML"
              aria-label="交互预览"
              onClick={e => {
                e.preventDefault();
                e.stopPropagation();
                setHtmlPreview(true);
              }}
            >
              <Play size={11} />
              交互预览
            </button>
          )}
          <button
            type="button"
            className="code-copy-button"
            title="全选此代码块内容"
            aria-label="全选代码"
            onClick={selectAllInBlock}
          >
            <TextSelect size={11} />
            全选
          </button>
          <button
            type="button"
            className="code-copy-button"
            title="复制纯代码文本（粘贴到正文时作为普通文字，不会自动套代码块）"
            aria-label="复制代码"
            onClick={copy}
          >
            {copied ? (
              <>
                <Check size={12} />
                已复制
              </>
            ) : (
              <>
                <Copy size={11} />
                复制
              </>
            )}
          </button>
        </div>
      </div>
      <pre
        ref={preElRef}
        data-language={detected}
        data-wrap={wrap ? 'true' : 'false'}
        onCopy={handlePreCopy}
      >
        <code
          ref={codeElRef}
          className={`hljs ${language ? 'language-' + language : ''}`}
        >
          {highlighted?.nodes}
        </code>
      </pre>
    </div>
  );
});
