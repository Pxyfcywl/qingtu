import type { NodeViewRenderer } from '@tiptap/core';
import { TextSelection } from '@tiptap/pm/state';
import katex from 'katex';
import { evaluateLatexPreview } from '../domain/latex-preview';

export interface MathEditorSession {
  anchor: HTMLElement;
  inline: boolean;
  initialLatex: string;
  initialHtml: string;
  onValidChange: (validLatex: string, renderedHtml: string) => void;
  onFinish: (finalValidLatex: string, restoreEditorFocus: boolean) => void;
  onDelete: () => void;
}

export function openMathEditorPopover(session: MathEditorSession): void {
  window.dispatchEvent(new CustomEvent<MathEditorSession>('qingtu-open-math-editor', { detail: session }));
}

function renderFallbackHtml(latex: string, inline: boolean): string {
  const trimmed = latex.trim();
  if (!trimmed) {
    return `<span class="math-empty">${inline ? 'Σ 公式' : 'Σ 点击输入 LaTeX 公式'}</span>`;
  }
  const checked = evaluateLatexPreview(latex, !inline);
  if (checked.valid && checked.html) return checked.html;
  return katex.renderToString(latex, {
    displayMode: !inline,
    throwOnError: false,
    trust: false,
    maxExpand: 500,
    maxSize: 20,
    strict: 'ignore',
  });
}

export const mathNodeView = (name: string, inline: boolean): NodeViewRenderer => ({ node, view, getPos }) => {
  let current = node;
  let live = true;

  const dom = document.createElement('span');
  dom.className = inline ? 'math-inline editor-math' : 'math-block editor-math';
  dom.setAttribute(`data-${name}`, '');
  dom.setAttribute('data-latex', String(current.attrs.latex ?? ''));
  dom.contentEditable = 'false';

  const preview = document.createElement('span');
  preview.className = 'math-live-preview';
  preview.setAttribute('aria-label', '公式实时预览');
  preview.title = '点击弹出悬浮框修改公式';
  dom.append(preview);

  const commitLatex = (nextLatex: string) => {
    if (view.isDestroyed) return;
    dom.setAttribute('data-latex', nextLatex);
    const pos = typeof getPos === 'function' ? getPos() : undefined;
    if (typeof pos === 'number' && nextLatex !== String(current.attrs.latex ?? '')) {
      view.dispatch(
        view.state.tr.setNodeMarkup(pos, undefined, {
          ...current.attrs,
          latex: nextLatex,
        })
      );
    }
  };

  const open = () => {
    if (!live || view.isDestroyed) return;
    const currentLatex = String(current.attrs.latex ?? '');
    const currentHtml = currentLatex.trim() ? preview.innerHTML : '';
    openMathEditorPopover({
      anchor: dom,
      inline,
      initialLatex: currentLatex,
      initialHtml: currentHtml,
      onValidChange(validLatex, renderedHtml) {
        preview.innerHTML = renderedHtml;
        commitLatex(validLatex);
      },
      onFinish(finalValidLatex, restoreEditorFocus) {
        if (view.isDestroyed) return;
        const pos = typeof getPos === 'function' ? getPos() : undefined;
        if (!finalValidLatex.trim()) {
          if (typeof pos === 'number') {
            view.dispatch(view.state.tr.delete(pos, pos + current.nodeSize));
          }
          if (restoreEditorFocus) view.focus();
          return;
        }
        preview.innerHTML = renderFallbackHtml(finalValidLatex, inline);
        commitLatex(finalValidLatex);
        if (restoreEditorFocus) {
          const nextPos = typeof getPos === 'function' ? getPos() : undefined;
          if (typeof nextPos === 'number') {
            const after = Math.min(view.state.doc.content.size, nextPos + current.nodeSize);
            view.dispatch(view.state.tr.setSelection(TextSelection.near(view.state.doc.resolve(after))));
          }
          view.focus();
        }
      },
      onDelete() {
        if (view.isDestroyed) return;
        const pos = typeof getPos === 'function' ? getPos() : undefined;
        if (typeof pos === 'number') {
          view.dispatch(view.state.tr.delete(pos, pos + current.nodeSize));
          view.focus();
        }
      },
    });
  };

  dom.addEventListener('click', event => {
    const sel = window.getSelection();
    if (sel && !sel.isCollapsed && sel.toString().trim().length > 0) return;
    event.preventDefault();
    event.stopPropagation();
    open();
  });

  dom.addEventListener('dblclick', event => {
    event.preventDefault();
    event.stopPropagation();
    open();
  });

  const initial = String(current.attrs.latex ?? '');
  preview.innerHTML = renderFallbackHtml(initial, inline);
  if (!initial.trim()) {
    queueMicrotask(() => {
      if (live && dom.isConnected) open();
    });
  }

  return {
    dom,
    ignoreMutation: mutation => mutation.type !== 'selection',
    update(next) {
      if (next.type.name !== name) return false;
      current = next;
      const nextLatex = String(next.attrs.latex ?? '');
      dom.setAttribute('data-latex', nextLatex);
      if (!dom.hasAttribute('data-math-active')) {
        preview.innerHTML = renderFallbackHtml(nextLatex, inline);
      }
      return true;
    },
    destroy() {
      live = false;
    },
  };
};
