import { Mark, mergeAttributes, type Editor } from '@tiptap/core';
import type { EditorState, Transaction } from '@tiptap/pm/state';
import {
  createCommentId,
  normalizeCommentColor,
  type CommentAttrs,
  type CommentColor,
} from '../domain/comment';
import { patchState } from '../state';

export interface OpenCommentEventDetail {
  kind: 'create-editor' | 'edit-existing';
  nodeId: string;
  from?: number;
  to?: number;
  snippet?: string;
  commentId?: string;
  text?: string;
  color?: CommentColor;
  topRect: { top: number; bottom: number; left: number; right: number; width: number; height: number };
  bottomRect: { top: number; bottom: number; left: number; right: number; width: number; height: number };
}

const activeEditors = new Map<string, Editor>();
const editorNodeIds = new WeakMap<Editor, string>();
let activeCommentEditorInstance: Editor | null = null;

export function setActiveCommentEditor(editor: Editor | null): void {
  activeCommentEditorInstance = editor;
}

export function getActiveCommentEditor(): Editor | null {
  return activeCommentEditorInstance && !activeCommentEditorInstance.isDestroyed
    ? activeCommentEditorInstance
    : null;
}

export function tryHandleCommentEditorHistory(action: 'undo' | 'redo'): boolean {
  const ed = getActiveCommentEditor();
  if (!ed) return false;
  const active = typeof document !== 'undefined' ? document.activeElement : null;
  if (!active || !active.closest('.comment-popover')) return false;
  if (action === 'redo') ed.commands.redo();
  else ed.commands.undo();
  return true;
}

export function registerActiveBodyEditor(nodeId: string, editor: Editor): () => void {
  activeEditors.set(nodeId, editor);
  editorNodeIds.set(editor, nodeId);
  return () => {
    if (activeEditors.get(nodeId) === editor) {
      activeEditors.delete(nodeId);
    }
  };
}

export function getActiveBodyEditor(nodeId: string): Editor | undefined {
  const editor = activeEditors.get(nodeId);
  return editor && !editor.isDestroyed ? editor : undefined;
}

function rectLike(r: { top: number; bottom: number; left: number; right: number }) {
  return {
    top: r.top,
    bottom: r.bottom,
    left: r.left,
    right: r.right,
    width: Math.max(1, r.right - r.left),
    height: Math.max(1, r.bottom - r.top),
  };
}

function measureEditorRangeRects(editor: Editor, from: number, to: number) {
  const sel = typeof window !== 'undefined' ? window.getSelection() : null;
  if (sel && sel.rangeCount > 0 && !sel.isCollapsed) {
    const range = sel.getRangeAt(0);
    if (editor.view.dom.contains(range.commonAncestorContainer)) {
      const clientRects = Array.from(range.getClientRects()).filter(r => r.width > 0 || r.height > 0);
      if (clientRects.length > 0) {
        return {
          topRect: rectLike(clientRects[0]),
          bottomRect: rectLike(clientRects[clientRects.length - 1]),
        };
      }
      const bounding = range.getBoundingClientRect();
      if (bounding.width > 0 || bounding.height > 0) {
        return { topRect: rectLike(bounding), bottomRect: rectLike(bounding) };
      }
    }
  }
  const start = editor.view.coordsAtPos(from);
  const end = editor.view.coordsAtPos(to);
  const sameLine = Math.abs(start.top - end.top) < 8;
  const topRect = rectLike({
    top: start.top,
    bottom: start.bottom,
    left: start.left,
    right: sameLine ? Math.max(start.left + 12, end.right) : Math.max(start.left + 24, start.right),
  });
  const bottomRect = sameLine
    ? topRect
    : rectLike({
        top: end.top,
        bottom: end.bottom,
        left: Math.min(start.left, end.left),
        right: Math.max(end.left + 12, end.right),
      });
  return { topRect, bottomRect };
}

export function measureCommentElementsRects(elements: HTMLElement[]) {
  const rects: DOMRect[] = [];
  for (const el of elements) {
    for (const r of Array.from(el.getClientRects())) {
      if (r.width > 0 || r.height > 0) rects.push(r);
    }
  }
  if (!rects.length && elements[0]) {
    const fallback = elements[0].getBoundingClientRect();
    return { topRect: rectLike(fallback), bottomRect: rectLike(fallback) };
  }
  if (!rects.length) return null;
  rects.sort((a, b) => a.top - b.top || a.left - b.left);
  const firstTop = rects[0].top;
  const firstLine = rects.filter(r => Math.abs(r.top - firstTop) < 6);
  const lastTop = rects[rects.length - 1].top;
  const lastLine = rects.filter(r => Math.abs(r.top - lastTop) < 6);
  const mergeLine = (line: DOMRect[]) =>
    rectLike({
      top: Math.min(...line.map(r => r.top)),
      bottom: Math.max(...line.map(r => r.bottom)),
      left: Math.min(...line.map(r => r.left)),
      right: Math.max(...line.map(r => r.right)),
    });
  return {
    topRect: mergeLine(firstLine),
    bottomRect: mergeLine(lastLine),
  };
}

export function requestEditorComment(nodeId: string, editor: Editor): boolean {
  if (editor.isDestroyed) return false;
  if (editor.isActive('codeBlock')) {
    patchState({ notice: '代码块内暂不支持行内批注，请在正文段落中添加' });
    return true;
  }
  const { from, to, empty, $from } = editor.state.selection;
  if (!empty) {
    const snippet = editor.state.doc.textBetween(from, to, ' ').trim();
    if (!snippet) {
      patchState({ notice: '请先选中一段文字，再添加批注' });
      return true;
    }
    const { topRect, bottomRect } = measureEditorRangeRects(editor, from, to);
    window.dispatchEvent(
      new CustomEvent<OpenCommentEventDetail>('qingtu-open-comment', {
        detail: {
          kind: 'create-editor',
          nodeId,
          from,
          to,
          snippet,
          topRect,
          bottomRect,
        },
      })
    );
    return true;
  }

  const existing = $from.marks().find(mark => mark.type.name === 'comment');
  if (existing) {
    const commentId = String(existing.attrs.id ?? '');
    const text = String(existing.attrs.text ?? '');
    const color = normalizeCommentColor(existing.attrs.color, text);
    const spans = commentId
      ? Array.from(
          editor.view.dom.querySelectorAll<HTMLElement>(`[data-comment-id="${CSS.escape(commentId)}"]`)
        )
      : [];
    const measured = measureCommentElementsRects(spans) ?? measureEditorRangeRects(editor, from, to);
    window.dispatchEvent(
      new CustomEvent<OpenCommentEventDetail>('qingtu-open-comment', {
        detail: {
          kind: 'edit-existing',
          nodeId,
          commentId,
          text,
          color,
          topRect: measured.topRect,
          bottomRect: measured.bottomRect,
        },
      })
    );
    return true;
  }

  patchState({ notice: '请先选中一段文字，再按 ⌘⇧M 添加批注' });
  return true;
}

export function buildApplyCommentTr(
  state: EditorState,
  from: number,
  to: number,
  attrs: CommentAttrs
): Transaction | null {
  const markType = state.schema.marks.comment;
  const docSize = state.doc.content.size;
  const safeFrom = Math.max(0, Math.min(docSize, from));
  const safeTo = Math.max(safeFrom, Math.min(docSize, to));
  if (!markType || safeTo <= safeFrom) return null;
  return state.tr.removeMark(safeFrom, safeTo, markType).addMark(safeFrom, safeTo, markType.create(attrs));
}

export function buildUpdateCommentTr(
  state: EditorState,
  commentId: string,
  patch: { text?: string; color?: CommentColor }
): Transaction | null {
  if (!commentId) return null;
  const markType = state.schema.marks.comment;
  if (!markType) return null;
  const tr = state.tr;
  let changed = false;
  state.doc.descendants((node, pos) => {
    if (!node.isText) return true;
    const match = node.marks.find(mark => mark.type === markType && String(mark.attrs.id ?? '') === commentId);
    if (!match) return true;
    const nextText = patch.text !== undefined ? patch.text : String(match.attrs.text ?? '');
    const nextColor = patch.color !== undefined ? patch.color : normalizeCommentColor(match.attrs.color, nextText);
    tr.removeMark(pos, pos + node.nodeSize, markType);
    tr.addMark(pos, pos + node.nodeSize, markType.create({ id: commentId, text: nextText, color: nextColor }));
    changed = true;
    return true;
  });
  return changed ? tr : null;
}

export function buildRemoveCommentTr(state: EditorState, commentId: string): Transaction | null {
  if (!commentId) return null;
  const markType = state.schema.marks.comment;
  if (!markType) return null;
  const tr = state.tr;
  let changed = false;
  state.doc.descendants((node, pos) => {
    if (!node.isText) return true;
    const match = node.marks.find(mark => mark.type === markType && String(mark.attrs.id ?? '') === commentId);
    if (!match) return true;
    tr.removeMark(pos, pos + node.nodeSize, markType);
    changed = true;
    return true;
  });
  return changed ? tr : null;
}

export function applyCommentInEditor(editor: Editor, from: number, to: number, attrs: CommentAttrs): boolean {
  if (editor.isDestroyed) return false;
  const tr = buildApplyCommentTr(editor.state, from, to, attrs);
  if (!tr) return false;
  editor.view.dispatch(tr);
  return true;
}

export function updateCommentInEditor(
  editor: Editor,
  commentId: string,
  patch: { text?: string; color?: CommentColor }
): boolean {
  if (editor.isDestroyed) return false;
  const tr = buildUpdateCommentTr(editor.state, commentId, patch);
  if (!tr) return false;
  editor.view.dispatch(tr);
  return true;
}

export function removeCommentInEditor(editor: Editor, commentId: string): boolean {
  if (editor.isDestroyed) return false;
  const tr = buildRemoveCommentTr(editor.state, commentId);
  if (!tr) return false;
  editor.view.dispatch(tr);
  return true;
}

export const CommentMark = Mark.create({
  name: 'comment',
  inclusive: false,
  excludes: '',
  addAttributes() {
    return {
      id: {
        default: null,
        parseHTML: element => element.getAttribute('data-comment-id') || createCommentId(),
      },
      text: {
        default: '',
        parseHTML: element => element.getAttribute('data-comment-text') ?? '',
      },
      color: {
        default: 'yellow',
        parseHTML: element =>
          normalizeCommentColor(
            element.getAttribute('data-comment-color'),
            element.getAttribute('data-comment-text') ?? ''
          ),
      },
    };
  },
  parseHTML() {
    return [{ tag: 'span[data-comment-text]' }];
  },
  renderHTML({ HTMLAttributes }) {
    const text = String(HTMLAttributes.text ?? '');
    const color = normalizeCommentColor(HTMLAttributes.color, text);
    const id = String(HTMLAttributes.id || createCommentId());
    return [
      'span',
      mergeAttributes({
        class: `rich-comment comment-color-${color}`,
        'data-comment-id': id,
        'data-comment-color': color,
        'data-comment-text': text,
      }),
      0,
    ];
  },
  addKeyboardShortcuts() {
    return {
      'Mod-Shift-m': () => {
        const nodeId = editorNodeIds.get(this.editor);
        return nodeId ? requestEditorComment(nodeId, this.editor) : false;
      },
    };
  },
});
