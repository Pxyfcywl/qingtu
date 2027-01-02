import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ClipboardPaste, Copy, MessageSquarePlus, Pencil, Trash2, X } from 'lucide-react';
import { NodeSelection, TextSelection } from '@tiptap/pm/state';
import type { RichNode } from '../domain/types';
import { decodeBodyTargetId, getNodeVariantBody, setNodeVariantBody } from '../domain/network';
import {
  applyCommentToBody,
  COMMENT_COLOR_META,
  COMMENT_COLORS,
  createCommentId,
  formatCommentMarkdownToken,
  normalizeCommentColor,
  randomCommentColor,
  removeCommentFromBody,
  updateCommentInBody,
  type CommentColor,
  type TextSlice,
} from '../domain/comment';
import {
  parseCommentMarkdown,
  serializeCommentMarkdown,
} from '../domain/comment-markdown';
import {
  applyCommentInEditor,
  getActiveBodyEditor,
  getActiveCommentEditor,
  measureCommentElementsRects,
  removeCommentInEditor,
  updateCommentInEditor,
  type OpenCommentEventDetail,
} from './CommentExtension';
import type { CommentMarkdownEditorHandle } from './CommentMarkdownEditor';
import { RichContent, toggleBodyTaskAtPath } from './RichContent';
import { insertClipboardTextIntoEditor, pasteClipboardPayloadIntoEditor } from './FormattedPaste';

const LazyCommentMarkdownEditor = lazy(() => import('./CommentMarkdownEditor'));

function prewarmCommentRuntime() {
  void import('./Formula');
  void import('./CommentMarkdownEditor');
}
import { recordInternalCodeCopy } from '../domain/code-format';
import { copyAssetImageToClipboard, pasteSystemClipboardImage, readClipboardHtml, readClipboardText, writeClipboardText } from '../bridge';
import { commitDrafts, queuePendingBodyNode, queuePendingBodyPaste, recordBodyEditPoint } from '../editing';
import { addAsset, editDocument, getState, patchState, showError, useAppValue } from '../state';
import '../styles-comments.css';

type RectBox = { top: number; bottom: number; left: number; right: number; width: number; height: number };

interface BrowseSelectionState {
  nodeId: string;
  slices: TextSlice[];
  snippet: string;
  rawText: string;
  topRect: RectBox;
  bottomRect: RectBox;
  rangeClone: Range;
}

interface ExistingCommentHit {
  nodeId: string;
  commentId: string;
  text: string;
  color: CommentColor;
  topRect: RectBox;
  bottomRect: RectBox;
}

type ContextMenuTarget =
  | {
      kind: 'editor';
      nodeId: string;
      from: number;
      to: number;
      selectedText: string;
      imageAssetId?: string;
      inCodeBlock: boolean;
      topRect: RectBox;
      bottomRect: RectBox;
      existingComment: ExistingCommentHit | null;
    }
  | {
      kind: 'browse';
      nodeId: string;
      clickPoint: { x: number; y: number };
      canPasteIntoCard: boolean;
      selectedText: string;
      imageAssetId?: string;
      inCodeBlock?: boolean;
      browseSelection: BrowseSelectionState | null;
      existingComment: ExistingCommentHit | null;
    }
  | {
      kind: 'image-node';
      nodeId: string;
      selectedText: string;
      imageAssetId: string;
    }
  | {
      kind: 'textarea';
      textarea: HTMLTextAreaElement;
      start: number;
      end: number;
      selectedText: string;
      topRect: RectBox;
      bottomRect: RectBox;
    }
  | {
      kind: 'comment-editor';
      selectedText: string;
      inCodeBlock: boolean;
    };

interface ContextMenuState {
  x: number;
  y: number;
  target: ContextMenuTarget;
}

type PreRightClickSnapshot =
  | {
      kind: 'editor';
      nodeId: string;
      from: number;
      to: number;
      selectedText: string;
      imageAssetId?: string;
      inCodeBlock: boolean;
      topRect: RectBox;
      bottomRect: RectBox;
    }
  | {
      kind: 'browse';
      nodeId: string;
      rawText: string;
      browseSelection: BrowseSelectionState | null;
    }
  | {
      kind: 'textarea';
      textarea: HTMLTextAreaElement;
      start: number;
      end: number;
      selectedText: string;
    }
  | {
      kind: 'comment-editor';
      from: number;
      to: number;
      selectedText: string;
      inCodeBlock: boolean;
    };

type PopoverState =
  | {
      mode: 'view';
      nodeId: string | null;
      commentId: string;
      text: string;
      color: CommentColor;
      topRect: RectBox;
      bottomRect: RectBox;
    }
  | {
      mode: 'create';
      target:
        | { kind: 'browse'; nodeId: string; slices: TextSlice[]; rangeClone: Range }
        | { kind: 'editor'; nodeId: string; from: number; to: number }
        | { kind: 'textarea'; textarea: HTMLTextAreaElement; start: number; end: number; selectedText: string };
      snippet: string;
      color: CommentColor;
      topRect: RectBox;
      bottomRect: RectBox;
    }
  | {
      mode: 'edit';
      nodeId: string;
      commentId: string;
      initialText: string;
      color: CommentColor;
      topRect: RectBox;
      bottomRect: RectBox;
    };

function toRectBox(r: { top: number; bottom: number; left: number; right: number }): RectBox {
  return {
    top: r.top,
    bottom: r.bottom,
    left: r.left,
    right: r.right,
    width: Math.max(1, r.right - r.left),
    height: Math.max(1, r.bottom - r.top),
  };
}

function pointRectBox(x: number, y: number): RectBox {
  return { top: y - 10, bottom: y + 10, left: x, right: x + 24, width: 24, height: 20 };
}

export function resolveCommentNodeId(element: Element | null): string | null {
  if (!element) return null;
  const flowNode = element.closest<HTMLElement>('[data-node-id]');
  if (flowNode?.dataset.nodeId) return flowNode.dataset.nodeId;
  const mdWorkspace = element.closest<HTMLElement>('[data-comment-node-id]');
  if (mdWorkspace?.dataset.commentNodeId) return mdWorkspace.dataset.commentNodeId;
  return null;
}

export function collectSelectedRichSpans(startDoc: HTMLElement, range: Range): HTMLElement[] {
  const ancestor = range.commonAncestorContainer;
  const ancestorEl = ancestor instanceof HTMLElement ? ancestor : ancestor.parentElement;
  if (ancestorEl) {
    const singleSpan = ancestorEl.closest<HTMLElement>('span[data-rich-path]');
    if (singleSpan && startDoc.contains(singleSpan)) {
      return range.intersectsNode(singleSpan) ? [singleSpan] : [];
    }
  }
  const scopeRoot = ancestorEl && startDoc.contains(ancestorEl) ? ancestorEl : startDoc;
  const walker = document.createTreeWalker(scopeRoot, NodeFilter.SHOW_ELEMENT);
  const matched: HTMLElement[] = [];
  let current = walker.nextNode() as HTMLElement | null;
  while (current) {
    if (current.tagName === 'SPAN' && current.hasAttribute('data-rich-path')) {
      try {
        // comparePoint(el, 0) > 0 means the element starts strictly after the range end; stop immediately.
        if (range.comparePoint(current, 0) > 0) break;
      } catch {
        // Ignore transient detached node boundary error and fall back to intersectsNode
      }
      if (range.intersectsNode(current)) {
        matched.push(current);
      }
    }
    current = walker.nextNode() as HTMLElement | null;
  }
  return matched;
}

export function extractBrowseSelection(selection: Selection | null): BrowseSelectionState | null {
  if (!selection || selection.rangeCount === 0 || selection.isCollapsed) return null;
  const range = selection.getRangeAt(0);
  const rawString = selection.toString();
  const trimmed = rawString.trim();
  if (!trimmed) return null;

  const startEl =
    range.startContainer instanceof Element ? range.startContainer : range.startContainer.parentElement;
  const endEl = range.endContainer instanceof Element ? range.endContainer : range.endContainer.parentElement;
  const startDoc = startEl?.closest<HTMLElement>('.rich-doc');
  const endDoc = endEl?.closest<HTMLElement>('.rich-doc');
  if (!startDoc || startDoc !== endDoc || startDoc.isContentEditable || startDoc.closest('[contenteditable="true"]')) {
    return null;
  }
  const nodeId = resolveCommentNodeId(startDoc);
  const parsedTarget = nodeId ? decodeBodyTargetId(nodeId) : null;
  if (!nodeId || !parsedTarget || getState().doc?.nodes[parsedTarget.nodeId]?.kind !== 'card') return null;

  const spans = collectSelectedRichSpans(startDoc, range);
  const slices: TextSlice[] = [];
  for (const span of spans) {
    const rawPath = span.dataset.richPath;
    if (!rawPath) continue;
    const spanRange = document.createRange();
    spanRange.selectNodeContents(span);

    const fromRange = document.createRange();
    fromRange.setStart(span, 0);
    if (range.compareBoundaryPoints(Range.START_TO_START, spanRange) > 0) {
      fromRange.setEnd(range.startContainer, range.startOffset);
    } else {
      fromRange.setEnd(span, 0);
    }
    const from = fromRange.toString().length;

    const toRange = document.createRange();
    toRange.setStart(span, 0);
    if (range.compareBoundaryPoints(Range.END_TO_END, spanRange) < 0) {
      toRange.setEnd(range.endContainer, range.endOffset);
    } else {
      toRange.selectNodeContents(span);
    }
    const to = toRange.toString().length;

    if (to > from) {
      slices.push({
        path: rawPath.split('.').map(Number),
        from,
        to,
      });
    }
  }

  if (!slices.length) return null;

  const clientRects = Array.from(range.getClientRects()).filter(r => r.width > 0 || r.height > 0);
  const bounding = range.getBoundingClientRect();
  if (!clientRects.length && bounding.width === 0 && bounding.height === 0) return null;
  const topRect = clientRects.length ? toRectBox(clientRects[0]) : toRectBox(bounding);
  const bottomRect = clientRects.length ? toRectBox(clientRects[clientRects.length - 1]) : toRectBox(bounding);

  return {
    nodeId,
    slices,
    snippet: trimmed.replace(/\s+/g, ' ').slice(0, 60),
    rawText: rawString,
    topRect,
    bottomRect,
    rangeClone: range.cloneRange(),
  };
}

function measureEditorSelectionRects(nodeId: string, from: number, to: number): { topRect: RectBox; bottomRect: RectBox } {
  const editor = getActiveBodyEditor(nodeId);
  if (!editor) return { topRect: pointRectBox(240, 200), bottomRect: pointRectBox(240, 200) };
  const sel = window.getSelection();
  if (sel && sel.rangeCount > 0 && !sel.isCollapsed) {
    const range = sel.getRangeAt(0);
    if (editor.view.dom.contains(range.commonAncestorContainer)) {
      const rects = Array.from(range.getClientRects()).filter(r => r.width > 0 || r.height > 0);
      if (rects.length) {
        return { topRect: toRectBox(rects[0]), bottomRect: toRectBox(rects[rects.length - 1]) };
      }
    }
  }
  const start = editor.view.coordsAtPos(from);
  const end = editor.view.coordsAtPos(to);
  const sameLine = Math.abs(start.top - end.top) < 8;
  const topRect = toRectBox({
    top: start.top,
    bottom: start.bottom,
    left: start.left,
    right: sameLine ? Math.max(start.left + 14, end.right) : Math.max(start.left + 24, start.right),
  });
  const bottomRect = sameLine
    ? topRect
    : toRectBox({
        top: end.top,
        bottom: end.bottom,
        left: Math.min(start.left, end.left),
        right: Math.max(end.left + 14, end.right),
      });
  return { topRect, bottomRect };
}

function inspectExistingCommentSpan(target: Element | null, nodeId: string | null): ExistingCommentHit | null {
  if (!target || !nodeId) return null;
  const span = target.closest<HTMLElement>('.rich-comment[data-comment-id]');
  if (!span) return null;
  const commentId = span.dataset.commentId ?? '';
  const text = span.dataset.commentText ?? '';
  if (!commentId || !text) return null;
  const color = normalizeCommentColor(span.dataset.commentColor, text);
  const scope = span.closest('.rich-doc') ?? span.parentElement ?? span;
  const peers = Array.from(
    scope.querySelectorAll<HTMLElement>(`.rich-comment[data-comment-id="${CSS.escape(commentId)}"]`)
  );
  const measured = measureCommentElementsRects(peers.length ? peers : [span]);
  if (!measured) return null;
  return {
    nodeId,
    commentId,
    text,
    color,
    topRect: measured.topRect,
    bottomRect: measured.bottomRect,
  };
}

function computeBubblePosition(
  topRect: RectBox,
  bottomRect: RectBox,
  width: number,
  height: number
): { top: number; left: number; arrowLeft: number; placement: 'above' | 'below' } {
  const gap = 11;
  const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
  const vh = typeof window !== 'undefined' ? window.innerHeight : 800;

  let placement: 'above' | 'below' = 'above';
  let top = topRect.top - height - gap;
  if (top < 54 && bottomRect.bottom + gap + height <= vh - 12) {
    placement = 'below';
    top = bottomRect.bottom + gap;
  } else if (top < 12) {
    if (vh - bottomRect.bottom > topRect.top) {
      placement = 'below';
      top = Math.min(vh - height - 12, bottomRect.bottom + gap);
    } else {
      top = 12;
    }
  }

  const refRect = placement === 'above' ? topRect : bottomRect;
  const anchorX = refRect.left + Math.min(refRect.width * 0.55, Math.max(refRect.width * 0.5, 28));
  const idealLeft = anchorX - width * 0.42;
  const left = Math.max(12, Math.min(idealLeft, vw - width - 12));
  const arrowLeft = Math.max(18, Math.min(width - 18, anchorX - left));

  return { top, left, arrowLeft, placement };
}

function clampContextMenuCoords(x: number, y: number, menuWidth = 176, menuHeight = 134) {
  const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
  const vh = typeof window !== 'undefined' ? window.innerHeight : 800;
  return {
    x: Math.max(8, Math.min(x, vw - menuWidth - 8)),
    y: Math.max(8, Math.min(y, vh - menuHeight - 8)),
  };
}

function setReactTextareaValue(textarea: HTMLTextAreaElement, nextValue: string, caret: number) {
  const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value')?.set;
  if (setter) setter.call(textarea, nextValue);
  else textarea.value = nextValue;
  textarea.dispatchEvent(new Event('input', { bubbles: true }));
  requestAnimationFrame(() => {
    textarea.focus();
    textarea.setSelectionRange(caret, caret);
  });
}

function setPendingRangeHighlight(range: Range | null) {
  if (typeof CSS === 'undefined' || !('highlights' in CSS)) return;
  const registry = (CSS as unknown as { highlights: Map<string, unknown> }).highlights;
  const HighlightCtor = (globalThis as unknown as { Highlight?: new (...ranges: Range[]) => unknown }).Highlight;
  if (!registry || !HighlightCtor) return;
  if (range) registry.set('qingtu-pending-comment', new HighlightCtor(range));
  else registry.delete('qingtu-pending-comment');
}

export default function CommentOverlay() {
  const docId = useAppValue(s => s.doc?.id ?? '');
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const [popover, setPopover] = useState<PopoverState | null>(null);
  const [draftEmpty, setDraftEmpty] = useState(true);
  const [createNonce, setCreateNonce] = useState(0);
  const [layout, setLayout] = useState<{
    top: number;
    left: number;
    arrowLeft: number;
    placement: 'above' | 'below';
  } | null>(null);

  const bubbleRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const commentEditorRef = useRef<CommentMarkdownEditorHandle>(null);
  const lastColorRef = useRef<CommentColor | undefined>(undefined);
  const preRightClickRef = useRef<PreRightClickSnapshot | null>(null);
  const popoverRef = useRef<PopoverState | null>(null);
  popoverRef.current = popover;
  const contextMenuRef = useRef<ContextMenuState | null>(null);
  contextMenuRef.current = contextMenu;

  const closePopover = useCallback(() => {
    setPopover(null);
    setDraftEmpty(true);
    setLayout(null);
    setPendingRangeHighlight(null);
  }, []);

  const closeContextMenu = useCallback(() => {
    setContextMenu(null);
  }, []);

  useEffect(() => {
    closePopover();
    closeContextMenu();
  }, [docId, closePopover, closeContextMenu]);

  // Highlight active commented spans in DOM whenever viewing/editing an existing comment.
  useEffect(() => {
    const activeId =
      popover && (popover.mode === 'view' || popover.mode === 'edit') ? popover.commentId : null;
    if (!activeId) return;
    const selector = `[data-comment-id="${CSS.escape(activeId)}"]`;
    const matches = Array.from(document.querySelectorAll<HTMLElement>(selector));
    matches.forEach(el => el.setAttribute('data-comment-active', 'true'));
    return () => {
      matches.forEach(el => el.removeAttribute('data-comment-active'));
    };
  }, [popover]);

  // Keep pending browse-selection highlight visible while typing a new comment or while context menu is open.
  useEffect(() => {
    if (popover?.mode === 'create' && popover.target.kind === 'browse') {
      setPendingRangeHighlight(popover.target.rangeClone);
      return () => setPendingRangeHighlight(null);
    }
    if (contextMenu?.target.kind === 'browse' && contextMenu.target.browseSelection) {
      setPendingRangeHighlight(contextMenu.target.browseSelection.rangeClone);
      return () => setPendingRangeHighlight(null);
    }
    setPendingRangeHighlight(null);
  }, [popover, contextMenu]);

  // Prewarm Formula & CommentMarkdownEditor chunks as soon as context menu or comment popover opens.
  useEffect(() => {
    if (popover || contextMenu) prewarmCommentRuntime();
  }, [Boolean(popover), Boolean(contextMenu)]);

  // Measure bubble & keep position anchored when Markdown content or formulas resize dynamically.
  useLayoutEffect(() => {
    if (!popover) {
      setLayout(null);
      return;
    }
    const updateBubbleLayout = () => {
      const cur = popoverRef.current;
      if (!cur) return;
      const el = bubbleRef.current;
      const width = el?.offsetWidth || 356;
      const height = el?.offsetHeight || (cur.mode === 'view' ? 96 : 168);
      setLayout(computeBubblePosition(cur.topRect, cur.bottomRect, width, height));
    };
    updateBubbleLayout();
    const el = bubbleRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => updateBubbleLayout());
    ro.observe(el);
    return () => ro.disconnect();
  }, [popover]);

  // Listen to BodyEditor's Cmd+Shift+M keyboard shortcut event as well.
  useEffect(() => {
    const onOpenFromEditor = (event: Event) => {
      const detail = (event as CustomEvent<OpenCommentEventDetail>).detail;
      closeContextMenu();
      if (detail.kind === 'create-editor' && detail.from !== undefined && detail.to !== undefined) {
        const nextColor = randomCommentColor(lastColorRef.current);
        lastColorRef.current = nextColor;
        setDraftEmpty(true);
        setCreateNonce(n => n + 1);
        setPopover({
          mode: 'create',
          target: { kind: 'editor', nodeId: detail.nodeId, from: detail.from, to: detail.to },
          snippet: (detail.snippet ?? '').replace(/\s+/g, ' ').slice(0, 60),
          color: nextColor,
          topRect: detail.topRect,
          bottomRect: detail.bottomRect,
        });
      } else if (detail.kind === 'edit-existing' && detail.commentId) {
        const initialText = detail.text ?? '';
        setDraftEmpty(!initialText.trim());
        setPopover({
          mode: 'edit',
          nodeId: detail.nodeId,
          commentId: detail.commentId,
          initialText,
          color: detail.color ?? normalizeCommentColor(undefined, initialText),
          topRect: detail.topRect,
          bottomRect: detail.bottomRect,
        });
      }
    };
    window.addEventListener('qingtu-open-comment', onOpenFromEditor);
    return () => window.removeEventListener('qingtu-open-comment', onOpenFromEditor);
  }, [closeContextMenu]);

  // Capture selection right BEFORE macOS WebKit processes right-click mousedown (so right-clicking
  // slightly beside a selected phrase never accidentally collapses the user's selection!),
  // and open custom Right-Click Menu (`复制 / 粘贴 / 评论`) on `contextmenu`.
  useEffect(() => {
    const captureBeforeRightClick = (event: MouseEvent) => {
      const isSecondary = event.button === 2 || (event.button === 0 && event.ctrlKey);
      if (!isSecondary) return;
      const target = event.target as Element | null;
      if (!target || target.closest('.qingtu-context-menu,.math-popover')) return;
      if (target.closest('.comment-popover')) {
        const cmEditor = target.closest('.comment-md-shell') ? getActiveCommentEditor() : null;
        if (cmEditor && !cmEditor.state.selection.empty) {
          const { from, to } = cmEditor.state.selection;
          preRightClickRef.current = {
            kind: 'comment-editor',
            from,
            to,
            selectedText: cmEditor.state.doc.textBetween(from, to, '\n'),
            inCodeBlock: cmEditor.isActive('codeBlock'),
          };
        } else {
          preRightClickRef.current = null;
        }
        return;
      }
      const scope = target.closest('.card-body,.markdown-workspace-document,.media-card-body');
      if (!scope) {
        preRightClickRef.current = null;
        return;
      }

      const textarea = target.closest('textarea');
      if (textarea instanceof HTMLTextAreaElement) {
        const start = textarea.selectionStart ?? 0;
        const end = textarea.selectionEnd ?? 0;
        preRightClickRef.current =
          end > start
            ? {
                kind: 'textarea',
                textarea,
                start,
                end,
                selectedText: textarea.value.slice(start, end),
              }
            : null;
        return;
      }

      const nodeId = resolveCommentNodeId(target);
      if (!nodeId) {
        preRightClickRef.current = null;
        return;
      }

      const editableDoc = target.closest<HTMLElement>('.rich-doc[contenteditable="true"],.body-editor');
      const editor = editableDoc ? getActiveBodyEditor(nodeId) : undefined;
      if (editor) {
        const { selection } = editor.state;
        const { from, to, empty } = selection;
        const selectedImageId =
          selection instanceof NodeSelection && selection.node.type.name === 'assetImage'
            ? String(selection.node.attrs.assetId ?? '')
            : '';
        if (!empty) {
          const selectedText = selectedImageId ? '' : editor.state.doc.textBetween(from, to, '\n');
          const rects = measureEditorSelectionRects(nodeId, from, to);
          preRightClickRef.current = {
            kind: 'editor',
            nodeId,
            from,
            to,
            selectedText,
            imageAssetId: selectedImageId || undefined,
            inCodeBlock: editor.isActive('codeBlock'),
            topRect: rects.topRect,
            bottomRect: rects.bottomRect,
          };
        } else {
          preRightClickRef.current = null;
        }
        return;
      }

      const sel = window.getSelection();
      if (sel && !sel.isCollapsed && sel.toString().length > 0) {
        const anchorEl = sel.anchorNode instanceof Element ? sel.anchorNode : sel.anchorNode?.parentElement;
        if (anchorEl && resolveCommentNodeId(anchorEl) === nodeId) {
          preRightClickRef.current = {
            kind: 'browse',
            nodeId,
            rawText: sel.toString(),
            browseSelection: extractBrowseSelection(sel),
          };
          return;
        }
      }
      preRightClickRef.current = null;
    };

    const onContextMenu = (event: MouseEvent) => {
      const target = event.target as Element | null;
      if (!target) return;
      if (target.closest('.qingtu-context-menu')) {
        event.preventDefault();
        return;
      }
      if (target.closest('.math-popover')) return;
      if (target.closest('.comment-popover')) {
        const cmEditor = target.closest('.comment-md-shell') ? getActiveCommentEditor() : null;
        if (!cmEditor) return;
        event.preventDefault();
        event.stopPropagation();
        const snap = preRightClickRef.current;
        preRightClickRef.current = null;
        let { from, to, empty } = cmEditor.state.selection;
        let selectedText = empty ? '' : cmEditor.state.doc.textBetween(from, to, '\n');
        let inCodeBlock = cmEditor.isActive('codeBlock');
        if (empty && snap?.kind === 'comment-editor') {
          const docSize = cmEditor.state.doc.content.size;
          from = snap.from;
          to = snap.to;
          selectedText = snap.selectedText;
          inCodeBlock = snap.inCodeBlock;
          if (from >= 0 && to <= docSize && to > from) {
            cmEditor.view.dispatch(
              cmEditor.state.tr.setSelection(TextSelection.create(cmEditor.state.doc, from, to))
            );
          }
        } else if (empty) {
          const hitPos = cmEditor.view.posAtCoords({ left: event.clientX, top: event.clientY });
          if (hitPos) {
            cmEditor.view.dispatch(
              cmEditor.state.tr.setSelection(
                TextSelection.near(cmEditor.state.doc.resolve(hitPos.pos))
              )
            );
            inCodeBlock = cmEditor.isActive('codeBlock');
          }
        }
        const coords = clampContextMenuCoords(event.clientX, event.clientY, 176, 86);
        setContextMenu({
          x: coords.x,
          y: coords.y,
          target: {
            kind: 'comment-editor',
            selectedText,
            inCodeBlock,
          },
        });
        return;
      }
      if (document.querySelector('dialog[open],.modal-backdrop,.parent-connect-hint')) return;

      const scope = target.closest('.card-body,.markdown-workspace-document,.media-card-body');
      if (!scope) {
        closeContextMenu();
        return;
      }
      // Skip embedded interactive widget iframes, PDF previews, or video controls
      if (target.closest('video,audio,.html-widget-shell,.pdf-card-preview,.pdf-empty,.video-empty,.video-cover,.image-empty')) return;

      const snapshot = preRightClickRef.current;
      preRightClickRef.current = null;

      const textarea = target.closest('textarea');
      if (textarea instanceof HTMLTextAreaElement) {
        event.preventDefault();
        event.stopPropagation();
        closePopover();
        let start = textarea.selectionStart ?? 0;
        let end = textarea.selectionEnd ?? 0;
        let selectedText = textarea.value.slice(start, end);
        if (end <= start && snapshot?.kind === 'textarea' && snapshot.textarea === textarea) {
          start = snapshot.start;
          end = snapshot.end;
          selectedText = snapshot.selectedText;
          textarea.setSelectionRange(start, end);
        }
        const pt = pointRectBox(event.clientX, event.clientY);
        const coords = clampContextMenuCoords(event.clientX, event.clientY);
        setContextMenu({
          x: coords.x,
          y: coords.y,
          target: {
            kind: 'textarea',
            textarea,
            start,
            end,
            selectedText,
            topRect: pt,
            bottomRect: pt,
          },
        });
        return;
      }

      const nodeId = resolveCommentNodeId(target);
      const parsedTarget = nodeId ? decodeBodyTargetId(nodeId) : null;
      const node = parsedTarget ? getState().doc?.nodes[parsedTarget.nodeId] : undefined;
      if (!nodeId || !node) return;
      if (node.kind === 'image') {
        if (!node.assetId) return;
        event.preventDefault();
        event.stopPropagation();
        closePopover();
        patchState({ selectedId: nodeId });
        const coords = clampContextMenuCoords(event.clientX, event.clientY);
        setContextMenu({
          x: coords.x,
          y: coords.y,
          target: {
            kind: 'image-node',
            nodeId,
            selectedText: '',
            imageAssetId: node.assetId,
          },
        });
        return;
      }
      if (node.kind !== 'card') return;

      event.preventDefault();
      event.stopPropagation();
      closePopover();

      const hitImageEl = target.closest<HTMLElement>('.editor-asset[data-asset-id],img.asset-image[data-asset-id]');
      const domImageAssetId = hitImageEl?.dataset.assetId || '';

      const editableDoc = target.closest<HTMLElement>('.rich-doc[contenteditable="true"],.body-editor');
      const editor = editableDoc ? getActiveBodyEditor(nodeId) : undefined;
      if (editor) {
        const hitFigure = target.closest<HTMLElement>('.editor-asset[data-asset-id]');
        if (hitFigure && editor.view.dom.contains(hitFigure)) {
          try {
            const domPos = editor.view.posAtDOM(hitFigure, 0);
            const candidate = editor.state.doc.nodeAt(domPos)
              ? domPos
              : editor.state.doc.nodeAt(Math.max(0, domPos - 1))?.type.name === 'assetImage'
                ? Math.max(0, domPos - 1)
                : -1;
            if (candidate >= 0 && editor.state.doc.nodeAt(candidate)?.type.name === 'assetImage') {
              editor.view.dispatch(
                editor.state.tr.setSelection(NodeSelection.create(editor.state.doc, candidate))
              );
            }
          } catch {
            // Keep existing selection if DOM position lookup fails
          }
        }

        let { from, to, empty } = editor.state.selection;
        let imageAssetId =
          domImageAssetId ||
          (editor.state.selection instanceof NodeSelection &&
          editor.state.selection.node.type.name === 'assetImage'
            ? String(editor.state.selection.node.attrs.assetId ?? '')
            : '');
        let selectedText = empty || imageAssetId ? '' : editor.state.doc.textBetween(from, to, '\n');
        let inCodeBlock = editor.isActive('codeBlock');
        let rects = empty
          ? { topRect: pointRectBox(event.clientX, event.clientY), bottomRect: pointRectBox(event.clientX, event.clientY) }
          : measureEditorSelectionRects(nodeId, from, to);

        if (empty && !imageAssetId && snapshot?.kind === 'editor' && snapshot.nodeId === nodeId) {
          from = snapshot.from;
          to = snapshot.to;
          selectedText = snapshot.selectedText;
          imageAssetId = snapshot.imageAssetId ?? '';
          inCodeBlock = snapshot.inCodeBlock;
          rects = { topRect: snapshot.topRect, bottomRect: snapshot.bottomRect };
          const docSize = editor.state.doc.content.size;
          if (!imageAssetId && from >= 0 && to <= docSize && to > from) {
            editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, from, to)));
          }
        } else if (empty && !imageAssetId) {
          const hitPos = editor.view.posAtCoords({ left: event.clientX, top: event.clientY });
          if (hitPos) {
            editor.view.dispatch(
              editor.state.tr.setSelection(TextSelection.near(editor.state.doc.resolve(hitPos.pos)))
            );
            from = editor.state.selection.from;
            to = editor.state.selection.to;
            inCodeBlock = editor.isActive('codeBlock');
          }
        }

        const existingComment = !selectedText && !imageAssetId ? inspectExistingCommentSpan(target, nodeId) : null;
        const coords = clampContextMenuCoords(event.clientX, event.clientY);
        setContextMenu({
          x: coords.x,
          y: coords.y,
          target: {
            kind: 'editor',
            nodeId,
            from,
            to,
            selectedText,
            imageAssetId: imageAssetId || undefined,
            inCodeBlock,
            topRect: rects.topRect,
            bottomRect: rects.bottomRect,
            existingComment,
          },
        });
        return;
      }

      // Read-only browse mode (.card-body on canvas or .markdown-preview in split screen)
      const liveSel = window.getSelection();
      let rawText = liveSel && !liveSel.isCollapsed ? liveSel.toString() : '';
      let browseSelection =
        rawText && snapshot?.kind === 'browse' && snapshot.nodeId === nodeId && snapshot.rawText === rawText
          ? snapshot.browseSelection
          : extractBrowseSelection(liveSel);
      if (!rawText && snapshot?.kind === 'browse' && snapshot.nodeId === nodeId) {
        rawText = snapshot.rawText;
        browseSelection = snapshot.browseSelection;
      }
      const existingComment = !browseSelection && !domImageAssetId ? inspectExistingCommentSpan(target, nodeId) : null;
      const canPasteIntoCard = Boolean(target.closest('.card-body,.network-card-scroll'));
      const coords = clampContextMenuCoords(event.clientX, event.clientY);
      setContextMenu({
        x: coords.x,
        y: coords.y,
        target: {
          kind: 'browse',
          nodeId,
          clickPoint: { x: event.clientX, y: event.clientY },
          canPasteIntoCard,
          selectedText: browseSelection?.rawText ?? rawText,
          imageAssetId: domImageAssetId || undefined,
          inCodeBlock: Boolean(target.closest('pre,.code-block-shell')),
          browseSelection,
          existingComment,
        },
      });
    };

    window.addEventListener('mousedown', captureBeforeRightClick, true);
    window.addEventListener('contextmenu', onContextMenu, true);
    return () => {
      window.removeEventListener('mousedown', captureBeforeRightClick, true);
      window.removeEventListener('contextmenu', onContextMenu, true);
    };
  }, [closeContextMenu, closePopover]);

  // Delegated left-click / double-click on `.rich-comment` + outside pointerdown dismissal.
  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Element | null;
      if (!target) return;
      if (contextMenuRef.current && !target.closest('.qingtu-context-menu')) {
        closeContextMenu();
      }
      if (target.closest('.comment-popover,.qingtu-context-menu,.math-popover')) return;
      if (popoverRef.current) {
        const clickedComment = target.closest<HTMLElement>('.rich-comment[data-comment-id]');
        const activeId =
          popoverRef.current.mode === 'view' || popoverRef.current.mode === 'edit'
            ? popoverRef.current.commentId
            : null;
        if (!clickedComment || clickedComment.dataset.commentId !== activeId) {
          closePopover();
        }
      }
    };

    const onClick = (event: MouseEvent) => {
      if (event.button !== 0 || event.ctrlKey) return;
      const target = event.target as Element | null;
      if (!target || target.closest('.comment-popover,.qingtu-context-menu,.math-popover')) return;
      if (document.querySelector('dialog[open],.modal-backdrop')) return;
      const selection = window.getSelection();
      if (selection && !selection.isCollapsed && selection.toString().trim().length > 0) return;

      const span = target.closest<HTMLElement>('.rich-comment[data-comment-id]');
      if (!span) return;
      const commentId = span.dataset.commentId ?? '';
      const text = span.dataset.commentText ?? '';
      if (!commentId || !text) return;
      if (popoverRef.current?.mode === 'edit' && popoverRef.current.commentId === commentId) return;
      const color = normalizeCommentColor(span.dataset.commentColor, text);
      const container = span.closest('.rich-doc') ?? span.parentElement ?? span;
      const peers = Array.from(
        container.querySelectorAll<HTMLElement>(`.rich-comment[data-comment-id="${CSS.escape(commentId)}"]`)
      );
      const measured = measureCommentElementsRects(peers.length ? peers : [span]);
      if (!measured) return;

      const nodeId = resolveCommentNodeId(span);
      setPopover({
        mode: 'view',
        nodeId,
        commentId,
        text,
        color,
        topRect: measured.topRect,
        bottomRect: measured.bottomRect,
      });
    };

    const onDblClick = (event: MouseEvent) => {
      const target = event.target as Element | null;
      const span = target?.closest<HTMLElement>('.rich-comment[data-comment-id]');
      if (!span) return;
      const richDoc = span.closest<HTMLElement>('.rich-doc');
      if (richDoc && !richDoc.isContentEditable) {
        event.stopPropagation();
        const nodeId = resolveCommentNodeId(span);
        const commentId = span.dataset.commentId ?? '';
        const text = span.dataset.commentText ?? '';
        if (!nodeId || !commentId) return;
        const color = normalizeCommentColor(span.dataset.commentColor, text);
        const peers = Array.from(
          richDoc.querySelectorAll<HTMLElement>(`.rich-comment[data-comment-id="${CSS.escape(commentId)}"]`)
        );
        const measured = measureCommentElementsRects(peers.length ? peers : [span]);
        if (!measured) return;
        setDraftEmpty(!text.trim());
        setPopover({
          mode: 'edit',
          nodeId,
          commentId,
          initialText: text,
          color,
          topRect: measured.topRect,
          bottomRect: measured.bottomRect,
        });
      }
    };

    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('click', onClick, true);
    window.addEventListener('dblclick', onDblClick, true);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('click', onClick, true);
      window.removeEventListener('dblclick', onDblClick, true);
    };
  }, [closeContextMenu, closePopover]);

  // Escape dismisses context menu or comment popover cleanly without exiting BodyEditor.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.isComposing) return;
      if (contextMenuRef.current && event.key === 'Escape') {
        event.preventDefault();
        event.stopImmediatePropagation();
        closeContextMenu();
        return;
      }
      if (popoverRef.current && event.key === 'Escape') {
        if (document.querySelector('.math-popover')) return;
        if (commentEditorRef.current?.isComposing()) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        closePopover();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [closeContextMenu, closePopover]);

  // Reposition active comment bubble smoothly on scroll / wheel / resize, and close context menu on scroll.
  useEffect(() => {
    if (!popover && !contextMenu) return;
    let raf = 0;
    const syncPosition = () => {
      if (contextMenuRef.current) closeContextMenu();
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        const current = popoverRef.current;
        if (current && (current.mode === 'view' || current.mode === 'edit')) {
          const scope = current.nodeId
            ? document.querySelector(
                `[data-node-id="${CSS.escape(current.nodeId)}"],[data-comment-node-id="${CSS.escape(current.nodeId)}"]`
              )
            : document;
          const spans = scope
            ? Array.from(
                scope.querySelectorAll<HTMLElement>(
                  `.rich-comment[data-comment-id="${CSS.escape(current.commentId)}"]`
                )
              )
            : [];
          if (!spans.length) {
            closePopover();
            return;
          }
          const measured = measureCommentElementsRects(spans);
          if (!measured) return;
          if (
            measured.bottomRect.bottom < 40 ||
            measured.topRect.top > window.innerHeight - 16 ||
            measured.topRect.right < 0 ||
            measured.topRect.left > window.innerWidth
          ) {
            closePopover();
            return;
          }
          setPopover(prev =>
            prev && (prev.mode === 'view' || prev.mode === 'edit')
              ? { ...prev, topRect: measured.topRect, bottomRect: measured.bottomRect }
              : prev
          );
        } else if (current?.mode === 'create' && current.target.kind === 'browse') {
          const rects = Array.from(current.target.rangeClone.getClientRects()).filter(
            r => r.width > 0 || r.height > 0
          );
          if (rects.length) {
            setPopover(prev =>
              prev && prev.mode === 'create'
                ? {
                    ...prev,
                    topRect: toRectBox(rects[0]),
                    bottomRect: toRectBox(rects[rects.length - 1]),
                  }
                : prev
            );
          }
        }
      });
    };
    window.addEventListener('scroll', syncPosition, true);
    window.addEventListener('resize', syncPosition);
    window.addEventListener('wheel', syncPosition, { passive: true, capture: true });
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('scroll', syncPosition, true);
      window.removeEventListener('resize', syncPosition);
      window.removeEventListener('wheel', syncPosition, true);
    };
  }, [Boolean(popover), Boolean(contextMenu), closeContextMenu, closePopover]);

  const handleSave = () => {
    if (!popover || popover.mode === 'view') return;
    if (commentEditorRef.current?.isComposing()) return;
    const cleaned = (commentEditorRef.current?.getMarkdown() ?? '').replace(/\r\n?/g, '\n').trim();
    if (!cleaned) {
      if (popover.mode === 'create') closePopover();
      return;
    }
    try {
      if (popover.mode === 'create') {
        const attrs = { id: createCommentId(), text: cleaned, color: popover.color };
        if (popover.target.kind === 'editor') {
          const editor = getActiveBodyEditor(popover.target.nodeId);
          if (editor) {
            applyCommentInEditor(editor, popover.target.from, popover.target.to, attrs);
          }
        } else if (popover.target.kind === 'textarea') {
          const { textarea, start, end, selectedText } = popover.target;
          const wrapped = formatCommentMarkdownToken(selectedText, cleaned, popover.color);
          const nextValue = textarea.value.slice(0, start) + wrapped + textarea.value.slice(end);
          setReactTextareaValue(textarea, nextValue, start + wrapped.length);
        } else {
          const { nodeId, slices } = popover.target;
          const activeEditor = getActiveBodyEditor(nodeId);
          if (!activeEditor) {
            const { nodeId: realId, variant } = decodeBodyTargetId(nodeId);
            editDocument(
              doc => {
                if (doc.nodes[realId]) {
                  const prev = getNodeVariantBody(doc.nodes[realId], variant);
                  setNodeVariantBody(doc.nodes[realId], variant, applyCommentToBody(prev, slices, attrs));
                }
              },
              { history: true }
            );
          }
          window.getSelection()?.removeAllRanges();
        }
      } else if (popover.mode === 'edit') {
        const { nodeId, commentId, color } = popover;
        const activeEditor = getActiveBodyEditor(nodeId);
        if (activeEditor) {
          updateCommentInEditor(activeEditor, commentId, { text: cleaned, color });
        } else {
          const { nodeId: realId, variant } = decodeBodyTargetId(nodeId);
          editDocument(
            doc => {
              if (doc.nodes[realId]) {
                const prev = getNodeVariantBody(doc.nodes[realId], variant);
                setNodeVariantBody(
                  doc.nodes[realId],
                  variant,
                  updateCommentInBody(prev, commentId, {
                    text: cleaned,
                    color,
                  })
                );
              }
            },
            { history: true }
          );
        }
      }
      closePopover();
    } catch (error) {
      showError(error);
    }
  };

  const handleDelete = (nodeId: string, commentId: string) => {
    try {
      const activeEditor = getActiveBodyEditor(nodeId);
      if (activeEditor) {
        removeCommentInEditor(activeEditor, commentId);
      } else {
        const { nodeId: realId, variant } = decodeBodyTargetId(nodeId);
        editDocument(
          doc => {
            if (doc.nodes[realId]) {
              const prev = getNodeVariantBody(doc.nodes[realId], variant);
              setNodeVariantBody(doc.nodes[realId], variant, removeCommentFromBody(prev, commentId));
            }
          },
          { history: true }
        );
      }
      closePopover();
    } catch (error) {
      showError(error);
    }
  };

  const handleColorPick = (nextColor: CommentColor) => {
    lastColorRef.current = nextColor;
    if (!popover) return;
    if (popover.mode === 'view' && popover.nodeId) {
      const { nodeId, commentId } = popover;
      try {
        const activeEditor = getActiveBodyEditor(nodeId);
        if (activeEditor) {
          updateCommentInEditor(activeEditor, commentId, { color: nextColor });
        } else {
          const { nodeId: realId, variant } = decodeBodyTargetId(nodeId);
          editDocument(
            doc => {
              if (doc.nodes[realId]) {
                const prev = getNodeVariantBody(doc.nodes[realId], variant);
                setNodeVariantBody(
                  doc.nodes[realId],
                  variant,
                  updateCommentInBody(prev, commentId, {
                    color: nextColor,
                  })
                );
              }
            },
            { history: true }
          );
        }
        setPopover({ ...popover, color: nextColor });
      } catch (error) {
        showError(error);
      }
    } else {
      setPopover({ ...popover, color: nextColor });
    }
  };

  const handleMenuCopy = async () => {
    if (!contextMenu) return;
    const { target } = contextMenu;
    const text = target.selectedText;
    const imageAssetId = 'imageAssetId' in target ? target.imageAssetId : undefined;
    closeContextMenu();
    try {
      if (!text && imageAssetId) {
        await copyAssetImageToClipboard(imageAssetId);
        patchState({ notice: '图片已复制到剪贴板' });
        return;
      }
      if (!text) return;
      if ((target.kind === 'editor' || target.kind === 'browse' || target.kind === 'comment-editor') && target.inCodeBlock) {
        recordInternalCodeCopy(text);
      }
      await writeClipboardText(text);
    } catch (error) {
      showError(error);
    }
  };

  const handleMenuPaste = async () => {
    if (!contextMenu) return;
    const target = contextMenu.target;
    closeContextMenu();
    try {
      const [text, html] = await Promise.all([
        readClipboardText(),
        target.kind === 'textarea' ? Promise.resolve('') : readClipboardHtml(),
      ]);
      if (text || html) {
        if (target.kind === 'comment-editor') {
          const cmEditor = getActiveCommentEditor();
          if (cmEditor) {
            if (html) pasteClipboardPayloadIntoEditor(cmEditor, text, html);
            else insertClipboardTextIntoEditor(cmEditor, text);
          }
        } else if (target.kind === 'editor') {
          const editor = getActiveBodyEditor(target.nodeId);
          if (editor) {
            if (html) pasteClipboardPayloadIntoEditor(editor, text, html);
            else insertClipboardTextIntoEditor(editor, text);
          }
        } else if (target.kind === 'textarea') {
          if (!text) return;
          const { textarea, start, end } = target;
          const nextValue = textarea.value.slice(0, start) + text + textarea.value.slice(end);
          setReactTextareaValue(textarea, nextValue, start + text.length);
        } else if (target.kind === 'browse' && target.canPasteIntoCard) {
          commitDrafts();
          const { nodeId: realId } = decodeBodyTargetId(target.nodeId);
          recordBodyEditPoint(target.nodeId, target.clickPoint);
          queuePendingBodyPaste(target.nodeId, html ? { text, html } : text);
          patchState({ selectedId: realId, editingId: target.nodeId, titleEditing: null });
        }
        return;
      }
      if (target.kind === 'editor' || (target.kind === 'browse' && target.canPasteIntoCard)) {
        const asset = await pasteSystemClipboardImage();
        if (!asset) return;
        addAsset(asset);
        const imageNode: RichNode = { type: 'assetImage', attrs: { assetId: asset.id, alt: asset.name } };
        if (target.kind === 'editor') {
          const editor = getActiveBodyEditor(target.nodeId);
          if (editor) editor.chain().focus().insertContent(imageNode).run();
        } else {
          commitDrafts();
          const { nodeId: realId } = decodeBodyTargetId(target.nodeId);
          recordBodyEditPoint(target.nodeId, target.clickPoint);
          queuePendingBodyNode(target.nodeId, imageNode);
          patchState({ selectedId: realId, editingId: target.nodeId, titleEditing: null });
        }
      }
    } catch (error) {
      showError(error);
    }
  };

  const handleMenuComment = () => {
    if (!contextMenu) return;
    const target = contextMenu.target;
    closeContextMenu();
    const nextColor = randomCommentColor(lastColorRef.current);
    lastColorRef.current = nextColor;
    setDraftEmpty(true);
    setCreateNonce(n => n + 1);

    if (target.kind === 'editor' && target.selectedText.trim() && !target.inCodeBlock) {
      setPopover({
        mode: 'create',
        target: { kind: 'editor', nodeId: target.nodeId, from: target.from, to: target.to },
        snippet: target.selectedText.trim().replace(/\s+/g, ' ').slice(0, 60),
        color: nextColor,
        topRect: target.topRect,
        bottomRect: target.bottomRect,
      });
    } else if (target.kind === 'browse' && target.browseSelection) {
      const sel = target.browseSelection;
      setPopover({
        mode: 'create',
        target: {
          kind: 'browse',
          nodeId: sel.nodeId,
          slices: sel.slices,
          rangeClone: sel.rangeClone,
        },
        snippet: sel.snippet,
        color: nextColor,
        topRect: sel.topRect,
        bottomRect: sel.bottomRect,
      });
    } else if (
      target.kind === 'textarea' &&
      target.selectedText.trim() &&
      !target.selectedText.includes('\n')
    ) {
      setPopover({
        mode: 'create',
        target: {
          kind: 'textarea',
          textarea: target.textarea,
          start: target.start,
          end: target.end,
          selectedText: target.selectedText,
        },
        snippet: target.selectedText.trim().slice(0, 60),
        color: nextColor,
        topRect: target.topRect,
        bottomRect: target.bottomRect,
      });
    }
  };

  const renderContextMenu = () => {
    if (!contextMenu) return null;
    const { target, x, y } = contextMenu;
    const imageAssetId = 'imageAssetId' in target ? target.imageAssetId : undefined;
    const copyingImage = Boolean(imageAssetId) && target.selectedText.length === 0;
    const canCopy = copyingImage || target.selectedText.length > 0;
    const canPaste =
      target.kind === 'comment-editor' ||
      target.kind === 'editor' ||
      target.kind === 'textarea' ||
      (target.kind === 'browse' && target.canPasteIntoCard);
    const isCommentInnerMenu = target.kind === 'comment-editor';
    const canCreateComment =
      target.kind === 'editor'
        ? target.selectedText.trim().length > 0 && !target.inCodeBlock
        : target.kind === 'browse'
          ? Boolean(target.browseSelection)
          : target.kind === 'textarea'
            ? target.selectedText.trim().length > 0 && !target.selectedText.includes('\n')
            : false;
    const existing =
      target.kind === 'editor' || target.kind === 'browse' ? target.existingComment : null;

    return createPortal(
      <div
        ref={menuRef}
        role="menu"
        aria-label="正文右键菜单"
        className="qingtu-context-menu"
        style={{ top: y, left: x }}
        onPointerDown={e => {
          e.preventDefault();
          e.stopPropagation();
        }}
        onContextMenu={e => {
          e.preventDefault();
          e.stopPropagation();
        }}
      >
        <button
          type="button"
          role="menuitem"
          disabled={!canCopy}
          onClick={() => void handleMenuCopy()}
        >
          <Copy size={14} />
          <span>{copyingImage ? '复制图片' : '复制'}</span>
          <kbd>⌘C</kbd>
        </button>
        <button
          type="button"
          role="menuitem"
          disabled={!canPaste}
          onClick={() => void handleMenuPaste()}
        >
          <ClipboardPaste size={14} />
          <span>粘贴</span>
          <kbd>⌘V</kbd>
        </button>
        {!isCommentInnerMenu && (
          <>
            <div className="qingtu-context-divider" role="separator" />
            {!canCreateComment && existing ? (
              <>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    closeContextMenu();
                    setDraftEmpty(!existing.text.trim());
                    setPopover({
                      mode: 'edit',
                      nodeId: existing.nodeId,
                      commentId: existing.commentId,
                      initialText: existing.text,
                      color: existing.color,
                      topRect: existing.topRect,
                      bottomRect: existing.bottomRect,
                    });
                  }}
                >
                  <Pencil size={14} />
                  <span>修改评论</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  className="is-danger"
                  onClick={() => {
                    closeContextMenu();
                    handleDelete(existing.nodeId, existing.commentId);
                  }}
                >
                  <Trash2 size={14} />
                  <span>删除评论</span>
                </button>
              </>
            ) : (
              <button
                type="button"
                role="menuitem"
                disabled={!canCreateComment}
                title={!canCreateComment ? '请先选中一段正文文字再添加评论' : undefined}
                onClick={handleMenuComment}
              >
                <MessageSquarePlus size={14} />
                <span>评论</span>
                {!canCreateComment && <small>需选文字</small>}
              </button>
            )}
          </>
        )}
      </div>,
      document.body
    );
  };

  const viewBody = useMemo(
    () => (popover?.mode === 'view' ? parseCommentMarkdown(popover.text) : null),
    [popover]
  );

  const handleToggleCommentTask = useCallback(
    (path: number[], checked: boolean) => {
      const cur = popoverRef.current;
      if (!cur || cur.mode !== 'view' || !cur.nodeId) return;
      try {
        const nextDoc = structuredClone(parseCommentMarkdown(cur.text));
        toggleBodyTaskAtPath(nextDoc, path, checked);
        const nextMarkdown = serializeCommentMarkdown(nextDoc);
        if (!nextMarkdown) return;
        const activeEditor = getActiveBodyEditor(cur.nodeId);
        if (activeEditor) {
          updateCommentInEditor(activeEditor, cur.commentId, { text: nextMarkdown });
        } else {
          const { nodeId: realId, variant } = decodeBodyTargetId(cur.nodeId);
          editDocument(
            doc => {
              if (doc.nodes[realId]) {
                const prev = getNodeVariantBody(doc.nodes[realId], variant);
                setNodeVariantBody(
                  doc.nodes[realId],
                  variant,
                  updateCommentInBody(prev, cur.commentId, { text: nextMarkdown })
                );
              }
            },
            { history: true }
          );
        }
        setPopover(prev => (prev && prev.mode === 'view' ? { ...prev, text: nextMarkdown } : prev));
      } catch (error) {
        showError(error);
      }
    },
    []
  );

  if (!popover) return renderContextMenu();

  const pos = layout ?? computeBubblePosition(popover.topRect, popover.bottomRect, 356, 140);

  return (
    <>
      {renderContextMenu()}
      {createPortal(
        <div
          ref={bubbleRef}
          role="dialog"
          aria-label="文字评论"
          className={`comment-popover comment-color-${popover.color} is-${pos.placement}`}
          style={
            {
              top: pos.top,
              left: pos.left,
              '--comment-arrow-left': `${pos.arrowLeft}px`,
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
          <span className="comment-popover-arrow" aria-hidden="true" />
          <header className="comment-popover-header">
            <div className="comment-color-dots" role="radiogroup" aria-label="评论颜色">
              {COMMENT_COLORS.map(color => (
                <button
                  key={color}
                  type="button"
                  role="radio"
                  aria-checked={popover.color === color}
                  aria-label={`颜色：${COMMENT_COLOR_META[color].label}`}
                  title={`切换颜色：${COMMENT_COLOR_META[color].label}`}
                  disabled={popover.mode === 'view' && !popover.nodeId}
                  className={`comment-color-dot ${popover.color === color ? 'is-active' : ''}`}
                  style={{ '--dot-color': COMMENT_COLOR_META[color].dot } as React.CSSProperties}
                  onClick={() => handleColorPick(color)}
                />
              ))}
            </div>
            <div className="comment-popover-actions">
              {popover.mode === 'view' && popover.nodeId && (
                <>
                  <button
                    type="button"
                    className="comment-icon-btn"
                    title="修改评论"
                    aria-label="修改评论"
                    onClick={() => {
                      setDraftEmpty(!popover.text.trim());
                      setPopover({
                        mode: 'edit',
                        nodeId: popover.nodeId!,
                        commentId: popover.commentId,
                        initialText: popover.text,
                        color: popover.color,
                        topRect: popover.topRect,
                        bottomRect: popover.bottomRect,
                      });
                    }}
                  >
                    <Pencil size={13} />
                  </button>
                  <button
                    type="button"
                    className="comment-icon-btn is-danger"
                    title="删除评论（保留原文）"
                    aria-label="删除评论"
                    onClick={() => handleDelete(popover.nodeId!, popover.commentId)}
                  >
                    <Trash2 size={13} />
                  </button>
                </>
              )}
              {popover.mode === 'edit' && (
                <button
                  type="button"
                  className="comment-icon-btn is-danger"
                  title="删除评论（保留原文）"
                  aria-label="删除评论"
                  onClick={() => handleDelete(popover.nodeId, popover.commentId)}
                >
                  <Trash2 size={13} />
                </button>
              )}
              <button
                type="button"
                className="comment-icon-btn"
                title="关闭 (Esc)"
                aria-label="关闭评论框"
                onClick={closePopover}
              >
                <X size={14} />
              </button>
            </div>
          </header>

          {popover.mode === 'create' && popover.snippet && (
            <div className="comment-snippet-quote" title={popover.snippet}>
              “{popover.snippet}”
            </div>
          )}

          {popover.mode === 'view' ? (
            <div
              className="comment-popover-body"
              title={popover.nodeId ? '双击直接修改评论' : undefined}
              onDoubleClick={() => {
                if (!popover.nodeId) return;
                setDraftEmpty(!popover.text.trim());
                setPopover({
                  mode: 'edit',
                  nodeId: popover.nodeId,
                  commentId: popover.commentId,
                  initialText: popover.text,
                  color: popover.color,
                  topRect: popover.topRect,
                  bottomRect: popover.bottomRect,
                });
              }}
            >
              {viewBody && (
                <RichContent
                  body={viewBody}
                  onToggleTask={popover.nodeId ? handleToggleCommentTask : undefined}
                />
              )}
            </div>
          ) : (
            <div className="comment-popover-editor" data-empty={draftEmpty ? 'true' : undefined}>
              <Suspense fallback={<div className="comment-md-shell comment-md-loading">正在准备编辑器…</div>}>
                <LazyCommentMarkdownEditor
                  key={popover.mode === 'create' ? `create:${createNonce}` : `edit:${popover.commentId}`}
                  ref={commentEditorRef}
                  initialMarkdown={popover.mode === 'edit' ? popover.initialText : ''}
                  onSave={handleSave}
                  onCancel={closePopover}
                  onChangeState={({ isEmpty }) => setDraftEmpty(isEmpty)}
                />
              </Suspense>
              <footer className="comment-popover-footer">
                <span>⌘Enter 保存 · Enter 换行 · 支持 Markdown</span>
                <div className="comment-footer-buttons">
                  <button type="button" className="comment-cancel-btn" onClick={closePopover}>
                    取消
                  </button>
                  <button
                    type="button"
                    className="comment-save-btn"
                    disabled={draftEmpty}
                    onClick={handleSave}
                  >
                    保存
                  </button>
                </div>
              </footer>
            </div>
          )}
        </div>,
        document.body
      )}
    </>
  );
}
