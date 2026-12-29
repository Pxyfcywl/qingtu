import { useEffect, useRef, useState } from 'react';
import { Check, Code2, Copy, Maximize2, RotateCcw, Sparkles } from 'lucide-react';
import { attachWidget, openWidgetFullscreen } from './widget-runtime';
import '../styles-widgets.css';

export default function HtmlWidgetBlock({
  code,
  onExitPreview,
}: {
  code: string;
  onExitPreview?: () => void;
}) {
  const surfaceRef = useRef<HTMLDivElement>(null);
  const widgetRef = useRef<ReturnType<typeof attachWidget> | null>(null);
  const closeFullscreenRef = useRef<(() => void) | undefined>(undefined);
  const [copied, setCopied] = useState(false);
  const [sourceOpen, setSourceOpen] = useState(false);

  useEffect(() => {
    if (!surfaceRef.current) return;
    const mounted = attachWidget(surfaceRef.current, code);
    widgetRef.current = mounted;
    return () => {
      mounted.destroy();
      widgetRef.current = null;
    };
  }, [code]);

  useEffect(() => () => closeFullscreenRef.current?.(), []);

  const copySource = (event: React.MouseEvent) => {
    event.preventDefault();
    event.stopPropagation();
    void navigator.clipboard
      ?.writeText(code)
      .then(() => {
        setCopied(true);
        setTimeout(() => setCopied(false), 1600);
      })
      .catch(() => {});
  };

  const resetWidget = (event: React.MouseEvent) => {
    event.preventDefault();
    event.stopPropagation();
    widgetRef.current?.update(code);
  };

  const expandFullscreen = (event: React.MouseEvent) => {
    event.preventDefault();
    event.stopPropagation();
    closeFullscreenRef.current?.();
    closeFullscreenRef.current = openWidgetFullscreen(code);
  };

  return (
    <figure className="widget-block nodrag nopan" onDoubleClick={e => e.stopPropagation()}>
      <figcaption className="widget-tools">
        <span className="widget-badge">
          <Sparkles size={13} />
          交互式组件
        </span>
        <div className="widget-actions">
          {onExitPreview && (
            <button
              type="button"
              onClick={e => {
                e.stopPropagation();
                onExitPreview();
              }}
              title="返回代码高亮视图"
            >
              <Code2 size={12} />
              返回代码
            </button>
          )}
          <button type="button" onClick={resetWidget} title="重置组件交互状态">
            <RotateCcw size={12} />
            重置
          </button>
          <button type="button" onClick={copySource} title="复制 HTML 组件源码">
            {copied ? <Check size={12} /> : <Copy size={12} />}
            {copied ? '已复制' : '复制源码'}
          </button>
          <button type="button" className="widget-primary-btn" onClick={expandFullscreen} title="全窗口放大交互">
            <Maximize2 size={12} />
            全屏交互
          </button>
        </div>
      </figcaption>
      <div ref={surfaceRef} className="widget-surface" />
      <details
        className="widget-source"
        onToggle={e => setSourceOpen(e.currentTarget.open)}
      >
        <summary onDoubleClick={e => e.stopPropagation()}>查看 HTML 组件源码（{code.length.toLocaleString()} 字符）</summary>
        {sourceOpen && (
          <pre data-language="html-widget">
            <code>{code}</code>
          </pre>
        )}
      </details>
    </figure>
  );
}
