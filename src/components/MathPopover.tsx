import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AlertTriangle, Check, Sparkles, Trash2, X } from 'lucide-react';
import type { MathEditorSession } from './math-node-view';
import { autoCorrectLatexInput, evaluateLatexPreview } from '../domain/latex-preview';
import { useAppValue } from '../state';

interface BubbleLayout {
  top: number;
  left: number;
  arrowLeft: number;
  placement: 'above' | 'below';
}

function computeMathBubbleLayout(anchor: HTMLElement, width: number, height: number): BubbleLayout {
  const rect = anchor.getBoundingClientRect();
  const gap = 11;
  const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
  const vh = typeof window !== 'undefined' ? window.innerHeight : 800;

  let placement: 'above' | 'below' = 'above';
  let top = rect.top - height - gap;
  if (top < 54 && rect.bottom + gap + height <= vh - 12) {
    placement = 'below';
    top = rect.bottom + gap;
  } else if (top < 54) {
    if (vh - rect.bottom > rect.top) {
      placement = 'below';
      top = Math.max(54, Math.min(vh - height - 12, rect.bottom + gap));
    } else {
      top = Math.max(12, top);
    }
  }

  // Align left column above the formula and let the right live-preview column extend cleanly to the right.
  const anchorCenterX = rect.left + Math.min(rect.width / 2, 160);
  const idealLeft = Math.min(rect.left, anchorCenterX - width * 0.24);
  const left = Math.max(12, Math.min(idealLeft, vw - width - 12));
  const arrowTargetX = Math.max(rect.left + 16, Math.min(rect.right - 16, anchorCenterX));
  const arrowLeft = Math.max(20, Math.min(width - 20, arrowTargetX - left));

  return { top, left, arrowLeft, placement };
}

export default function MathPopover() {
  const docId = useAppValue(s => s.doc?.id ?? '');
  const [session, setSession] = useState<MathEditorSession | null>(null);
  const [draft, setDraft] = useState('');
  const [frozenHtml, setFrozenHtml] = useState('');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [autoFixedNotice, setAutoFixedNotice] = useState(false);
  const [shakeError, setShakeError] = useState(false);
  const [layout, setLayout] = useState<BubbleLayout | null>(null);

  const bubbleRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const composingRef = useRef(false);
  const sessionRef = useRef<MathEditorSession | null>(null);
  sessionRef.current = session;
  const lastValidLatexRef = useRef('');
  const draftRef = useRef('');
  draftRef.current = draft;

  const syncTextareaHeight = useCallback(() => {
    const field = textareaRef.current;
    if (!field) return;
    field.style.height = '0px';
    const nextHeight = Math.min(280, Math.max(92, field.scrollHeight + 4));
    field.style.height = `${nextHeight}px`;
  }, []);

  const finishAndClose = useCallback((restoreEditorFocus: boolean) => {
    const active = sessionRef.current;
    if (!active) return;
    sessionRef.current = null;
    active.anchor.removeAttribute('data-math-active');
    // If user cleared the entire input, delete empty formula; otherwise commit the last valid LaTeX so broken half-typed syntax never corrupts the formula.
    const rawTrimmed = draftRef.current.trim();
    const finalLatex = !rawTrimmed ? '' : lastValidLatexRef.current;
    setSession(null);
    setLayout(null);
    setErrorMessage(null);
    setAutoFixedNotice(false);
    active.onFinish(finalLatex, restoreEditorFocus);
  }, []);

  const tryConfirmByEnter = useCallback(() => {
    const active = sessionRef.current;
    if (!active) return;
    const raw = draftRef.current;
    if (!raw.trim()) {
      finishAndClose(true);
      return;
    }
    const evalResult = evaluateLatexPreview(raw, !active.inline);
    if (!evalResult.valid) {
      setErrorMessage(evalResult.errorMessage ?? 'LaTeX 语法有误');
      setShakeError(false);
      requestAnimationFrame(() => setShakeError(true));
      return;
    }
    if (evalResult.html) {
      lastValidLatexRef.current = raw;
      active.onValidChange(raw, evalResult.html);
    }
    finishAndClose(true);
  }, [finishAndClose]);

  const deleteAndClose = useCallback(() => {
    const active = sessionRef.current;
    if (!active) return;
    sessionRef.current = null;
    active.anchor.removeAttribute('data-math-active');
    setSession(null);
    setLayout(null);
    active.onDelete();
  }, []);

  useEffect(() => {
    if (sessionRef.current) finishAndClose(false);
  }, [docId, finishAndClose]);

  useEffect(() => {
    const onOpen = (event: Event) => {
      const next = (event as CustomEvent<MathEditorSession>).detail;
      if (sessionRef.current && sessionRef.current.anchor !== next.anchor) {
        sessionRef.current.anchor.removeAttribute('data-math-active');
        const prevFinal = !draftRef.current.trim() ? '' : lastValidLatexRef.current;
        sessionRef.current.onFinish(prevFinal, false);
      }
      next.anchor.setAttribute('data-math-active', 'true');
      composingRef.current = false;

      const initialEval = next.initialLatex.trim()
        ? evaluateLatexPreview(next.initialLatex, !next.inline)
        : { valid: false };

      draftRef.current = next.initialLatex;
      lastValidLatexRef.current = next.initialLatex;
      setDraft(next.initialLatex);
      setFrozenHtml((initialEval.valid && initialEval.html) || next.initialHtml || '');
      setErrorMessage(next.initialLatex.trim() && !initialEval.valid ? initialEval.errorMessage ?? null : null);
      setAutoFixedNotice(false);
      setShakeError(false);
      setSession(next);
    };
    window.addEventListener('qingtu-open-math-editor', onOpen);
    return () => window.removeEventListener('qingtu-open-math-editor', onOpen);
  }, []);

  useEffect(() => {
    if (!autoFixedNotice) return;
    const t = setTimeout(() => setAutoFixedNotice(false), 2400);
    return () => clearTimeout(t);
  }, [autoFixedNotice]);

  useEffect(() => {
    return () => {
      sessionRef.current?.anchor.removeAttribute('data-math-active');
    };
  }, []);

  // Auto-expand textarea height AND compute floating bubble layout before paint.
  useLayoutEffect(() => {
    if (!session || !session.anchor.isConnected) {
      setLayout(null);
      return;
    }
    syncTextareaHeight();
    const el = bubbleRef.current;
    const width = el?.offsetWidth || 660;
    const height = el?.offsetHeight || 190;
    setLayout(computeMathBubbleLayout(session.anchor, width, height));
  }, [session, draft, errorMessage, syncTextareaHeight]);

  useEffect(() => {
    if (!session) return;
    const frame = requestAnimationFrame(() => {
      const field = textareaRef.current;
      if (!field) return;
      syncTextareaHeight();
      field.focus({ preventScroll: true });
      const end = field.value.length;
      field.setSelectionRange(end, end);
    });
    return () => cancelAnimationFrame(frame);
  }, [session, syncTextareaHeight]);

  const processInput = useCallback(
    (rawValue: string, caretStart: number | null, caretEnd: number | null, isComposing: boolean) => {
      const active = sessionRef.current;
      if (!active) return;

      let value = rawValue;
      if (!isComposing) {
        const fixed = autoCorrectLatexInput(rawValue);
        if (fixed.corrected) {
          value = fixed.text;
          setAutoFixedNotice(true);
          if (caretStart !== null && caretEnd !== null) {
            requestAnimationFrame(() => {
              const field = textareaRef.current;
              if (field && document.activeElement === field) {
                field.setSelectionRange(caretStart, caretEnd);
              }
            });
          }
        }
      }

      draftRef.current = value;
      setDraft(value);
      setShakeError(false);

      if (!value.trim()) {
        setErrorMessage(null);
        return;
      }

      const evaluated = evaluateLatexPreview(value, !active.inline);
      if (evaluated.valid && evaluated.html) {
        lastValidLatexRef.current = value;
        setFrozenHtml(evaluated.html);
        setErrorMessage(null);
        if (!isComposing) {
          active.onValidChange(value, evaluated.html);
        }
      } else {
        // Formula has an incomplete command or syntax error: freeze both right-side preview and in-document formula!
        setErrorMessage(evaluated.errorMessage ?? '公式待补全');
      }
    },
    []
  );

  useEffect(() => {
    if (!session) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Element | null;
      if (!target) return;
      if (target.closest('.math-popover')) return;
      if (session.anchor.contains(target)) return;
      finishAndClose(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.isComposing || composingRef.current) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopImmediatePropagation();
        finishAndClose(true);
      }
    };
    let raf = 0;
    const syncPosition = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        const active = sessionRef.current;
        if (!active || !active.anchor.isConnected) {
          finishAndClose(false);
          return;
        }
        const rect = active.anchor.getBoundingClientRect();
        if (
          rect.bottom < 40 ||
          rect.top > window.innerHeight - 16 ||
          rect.right < 0 ||
          rect.left > window.innerWidth
        ) {
          finishAndClose(false);
          return;
        }
        const el = bubbleRef.current;
        setLayout(computeMathBubbleLayout(active.anchor, el?.offsetWidth || 660, el?.offsetHeight || 190));
      });
    };

    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('scroll', syncPosition, true);
    window.addEventListener('resize', syncPosition);
    window.addEventListener('wheel', syncPosition, { passive: true, capture: true });
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('scroll', syncPosition, true);
      window.removeEventListener('resize', syncPosition);
      window.removeEventListener('wheel', syncPosition, true);
    };
  }, [session, finishAndClose]);

  if (!session || !session.anchor.isConnected) return null;

  const pos = layout ?? computeMathBubbleLayout(session.anchor, 660, 190);

  return createPortal(
    <div
      ref={bubbleRef}
      role="dialog"
      aria-label="编辑数学公式"
      className={`math-popover is-${pos.placement}`}
      style={
        {
          top: pos.top,
          left: pos.left,
          '--math-arrow-left': `${pos.arrowLeft}px`,
        } as React.CSSProperties
      }
      onPointerDown={e => e.stopPropagation()}
      onClick={e => e.stopPropagation()}
      onDoubleClick={e => e.stopPropagation()}
      onKeyDown={e => {
        if (!((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's')) {
          e.stopPropagation();
        }
      }}
    >
      <span className="math-popover-arrow" aria-hidden="true" />
      <header className="math-popover-header">
        <div className="math-popover-title-group">
          <span className="math-popover-badge">
            <strong>Σ</strong>
            {session.inline ? '行内公式 ($)' : '独立公式 ($$)'}
          </span>
          {autoFixedNotice && (
            <span className="math-popover-autofix" role="status">
              <Sparkles size={12} />
              已自动纠错中文符号 (、→ \)
            </span>
          )}
        </div>
        <div className="math-popover-actions">
          <button
            type="button"
            className="math-popover-icon is-danger"
            title="删除此公式"
            aria-label="删除公式"
            onClick={deleteAndClose}
          >
            <Trash2 size={13} />
          </button>
          <button
            type="button"
            className="math-popover-icon"
            title="关闭 (Esc)"
            aria-label="关闭公式编辑框"
            onClick={() => finishAndClose(true)}
          >
            <X size={14} />
          </button>
        </div>
      </header>

      <div className="math-popover-grid">
        <div className="math-popover-input-pane">
          <textarea
            ref={textareaRef}
            aria-label="LaTeX 公式"
            spellCheck={false}
            autoCorrect="off"
            autoCapitalize="off"
            placeholder={session.inline ? '例如 \\frac{a}{b}（支持 、frac 自动纠错）' : '例如 \\frac{x}{y} + z'}
            value={draft}
            onChange={e =>
              processInput(
                e.target.value,
                e.target.selectionStart,
                e.target.selectionEnd,
                composingRef.current
              )
            }
            onCompositionStart={() => {
              composingRef.current = true;
            }}
            onCompositionEnd={e => {
              composingRef.current = false;
              processInput(
                e.currentTarget.value,
                e.currentTarget.selectionStart,
                e.currentTarget.selectionEnd,
                false
              );
            }}
            onKeyDown={e => {
              if (e.key === 'Escape' && !e.nativeEvent.isComposing && !composingRef.current) {
                e.preventDefault();
                e.stopPropagation();
                finishAndClose(true);
                return;
              }
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && !composingRef.current) {
                e.preventDefault();
                e.stopPropagation();
                tryConfirmByEnter();
              }
            }}
          />
        </div>

        <div className={`math-popover-preview-pane ${errorMessage ? 'is-frozen' : ''}`}>
          <div className="math-popover-preview-bar">
            <span>实时预览</span>
            {errorMessage ? (
              <em className={shakeError ? 'is-shaking' : ''}>
                <AlertTriangle size={11} />
                保持原样 · {errorMessage}
              </em>
            ) : (
              draft.trim() && <small>✓ 同步更新</small>
            )}
          </div>
          <div className="math-popover-preview-stage">
            {frozenHtml ? (
              <div
                className="math-popover-preview-render"
                dangerouslySetInnerHTML={{ __html: frozenHtml }}
              />
            ) : (
              <span className="math-popover-preview-placeholder">输入合法 LaTeX 后在此实时渲染</span>
            )}
          </div>
        </div>
      </div>

      <footer className="math-popover-footer">
        <span>Enter 完成 · Shift+Enter 换行 · Esc 关闭（语法未完成时自动保留上一正确公式）</span>
        <button type="button" className="math-popover-done" onClick={tryConfirmByEnter}>
          <Check size={13} />
          <span>完成</span>
        </button>
      </footer>
    </div>,
    document.body
  );
}
