import type { Node as PmNode } from '@tiptap/pm/model';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import type { RootContent } from 'hast';
import { lowlight } from '../domain/code-highlight';
import { isHtmlWidgetLanguage } from '../domain/html-widget';
import { isMermaid } from './diagram-runtime';

export type RelativeCodeSpan = { from: number; to: number; className: string };

/**
 * Curated fast auto-detection subset for untagged ("自动识别语言") code blocks.
 * Avoids running all 37 highlight.js grammars (such as slow backtracking rules
 * in php-template, objectivec, perl, less, scss) on every untagged block.
 */
const AUTO_DETECT_SUBSET = [
  'python',
  'javascript',
  'typescript',
  'json',
  'bash',
  'xml',
  'sql',
  'yaml',
  'cpp',
  'java',
];

const MAX_AUTO_DETECT_SAMPLE = 1200;
const MAX_EDITOR_HIGHLIGHT_CHARS = 20000;
const MAX_WIDGET_HIGHLIGHT_CHARS = 3600;

function collectHastSpans(nodes: RootContent[], inherited: string[], state: { offset: number; out: RelativeCodeSpan[] }) {
  for (const node of nodes) {
    if (node.type === 'text') {
      const len = node.value.length;
      if (len > 0 && inherited.length > 0) {
        state.out.push({
          from: state.offset,
          to: state.offset + len,
          className: inherited.join(' '),
        });
      }
      state.offset += len;
    } else if (node.type === 'element') {
      const cls = Array.isArray(node.properties?.className)
        ? (node.properties.className as string[])
        : [];
      const next = cls.length ? [...inherited, ...cls] : inherited;
      collectHastSpans(node.children, next, state);
    }
  }
}

export function computeCodeSpans(text: string, rawLanguage?: string | null): RelativeCodeSpan[] {
  if (!text) return [];
  const lang = (rawLanguage ?? '').trim().toLowerCase();

  // Mermaid has its own SVG preview and no highlight.js grammar
  if (isMermaid(lang)) return [];

  // Large interactive HTML widgets auto-collapse <pre> in the editor;
  // skipping thousands of inline Decoration spans avoids massive DOM overhead.
  if (isHtmlWidgetLanguage(lang)) {
    if (text.length > MAX_WIDGET_HIGHLIGHT_CHARS) return [];
    try {
      const tree = lowlight.highlight('xml', text);
      const state = { offset: 0, out: [] as RelativeCodeSpan[] };
      collectHastSpans(tree.children, [], state);
      return state.out;
    } catch {
      return [];
    }
  }

  if (text.length > MAX_EDITOR_HIGHLIGHT_CHARS) return [];

  try {
    let children: RootContent[];
    if (lang && lowlight.registered(lang)) {
      children = lowlight.highlight(lang, text).children;
    } else if (text.length <= MAX_AUTO_DETECT_SAMPLE) {
      children = lowlight.highlightAuto(text, { subset: AUTO_DETECT_SUBSET }).children;
    } else {
      const detected = lowlight.highlightAuto(text.slice(0, MAX_AUTO_DETECT_SAMPLE), {
        subset: AUTO_DETECT_SUBSET,
      }).data?.language;
      if (!detected || !lowlight.registered(detected)) return [];
      children = lowlight.highlight(detected, text).children;
    }
    const state = { offset: 0, out: [] as RelativeCodeSpan[] };
    collectHastSpans(children, [], state);
    return state.out;
  } catch {
    return [];
  }
}

const REFRESH_META = 'qingtuCodeHighlightRefresh';
export const smartCodeHighlightKey = new PluginKey<DecorationSet>('qingtuSmartCodeHighlight');

const MAX_CONTENT_SPAN_CACHE = 256;
const contentSpanCache = new Map<string, RelativeCodeSpan[]>();

function codeSpanCacheKey(lang: string | null | undefined, text: string): string {
  const normalizedLang = (lang ?? '').trim().toLowerCase();
  if (text.length <= 4096) {
    return `${normalizedLang}\0${text}`;
  }
  let h1 = 2166136261 >>> 0;
  let h2 = 0x9e3779b9 >>> 0;
  const step = Math.max(1, Math.floor(text.length / 512));
  for (let i = 0; i < text.length; i += step) {
    const code = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ code, 16777619) >>> 0;
    h2 = (Math.imul(h2 + code, 2246822519) ^ (h1 >>> 13)) >>> 0;
  }
  return `${normalizedLang}\0${text.length}:${h1.toString(36)}:${h2.toString(36)}:${text.slice(0, 64)}:${text.slice(-64)}`;
}

function getCachedCodeSpans(text: string, rawLanguage?: string | null): RelativeCodeSpan[] {
  if (!text) return [];
  const key = codeSpanCacheKey(rawLanguage, text);
  const hit = contentSpanCache.get(key);
  if (hit) {
    contentSpanCache.delete(key);
    contentSpanCache.set(key, hit);
    return hit;
  }
  const computed = computeCodeSpans(text, rawLanguage);
  if (contentSpanCache.size >= MAX_CONTENT_SPAN_CACHE) {
    const oldest = contentSpanCache.keys().next().value;
    if (oldest !== undefined) contentSpanCache.delete(oldest);
  }
  contentSpanCache.set(key, computed);
  return computed;
}

export function createSmartCodeHighlightPlugin(nodeTypeName = 'codeBlock'): Plugin<DecorationSet> {
  // Per-PmNode memoization + content LRU cache: unchanged or Undo/Redo-restored
  // codeBlock nodes across the document hit in O(1) without re-running lowlight.
  const nodeCache = new WeakMap<PmNode, RelativeCodeSpan[]>();
  let scheduleIdleRefresh: (() => void) | null = null;
  let isImeComposing = false;

  const spansForNode = (node: PmNode): RelativeCodeSpan[] => {
    const cached = nodeCache.get(node);
    if (cached) return cached;
    const computed = getCachedCodeSpans(node.textContent, node.attrs?.language as string | null | undefined);
    nodeCache.set(node, computed);
    return computed;
  };

  const decorationsForBlock = (node: PmNode, pos: number): Decoration[] => {
    const spans = spansForNode(node);
    if (!spans.length) return [];
    const base = pos + 1;
    const out: Decoration[] = new Array(spans.length);
    for (let i = 0; i < spans.length; i++) {
      const s = spans[i];
      out[i] = Decoration.inline(base + s.from, base + s.to, { class: s.className });
    }
    return out;
  };

  const buildDecorations = (doc: PmNode): DecorationSet => {
    const decorations: Decoration[] = [];
    doc.descendants((node, pos) => {
      if (node.type.name === nodeTypeName) {
        const blockDecos = decorationsForBlock(node, pos);
        for (let i = 0; i < blockDecos.length; i++) decorations.push(blockDecos[i]);
        return false;
      }
      // Paragraphs, headings, and atoms can never contain a codeBlock; skip inline traversal.
      if (node.isTextblock || node.isAtom) return false;
      return true;
    });
    return decorations.length ? DecorationSet.create(doc, decorations) : DecorationSet.empty;
  };

  const patchDecorationsInRange = (
    mappedSet: DecorationSet,
    doc: PmNode,
    rangeFrom: number,
    rangeTo: number
  ): DecorationSet => {
    let nextSet = mappedSet;
    const added: Decoration[] = [];
    doc.descendants((node, pos) => {
      const end = pos + node.nodeSize;
      if (end < rangeFrom || pos > rangeTo) return false;
      if (node.type.name === nodeTypeName) {
        if (nextSet !== DecorationSet.empty) {
          const existing = nextSet.find(pos, end);
          if (existing.length) nextSet = nextSet.remove(existing);
        }
        const blockDecos = decorationsForBlock(node, pos);
        for (let i = 0; i < blockDecos.length; i++) added.push(blockDecos[i]);
        return false;
      }
      if (node.isTextblock || node.isAtom) return false;
      return true;
    });
    return added.length ? nextSet.add(doc, added) : nextSet;
  };

  return new Plugin<DecorationSet>({
    key: smartCodeHighlightKey,
    state: {
      init(_, { doc }) {
        return buildDecorations(doc);
      },
      apply(tr, prevSet, oldState, newState) {
        if (tr.getMeta(REFRESH_META)) {
          return buildDecorations(newState.doc);
        }
        if (!tr.docChanged) return prevSet;

        const mapped = prevSet === DecorationSet.empty ? DecorationSet.empty : prevSet.map(tr.mapping, tr.doc);

        // Never mutate inline <span> decorations inside <code> during active IME
        // composition (e.g. macOS Chinese Pinyin), which otherwise forces WebKit
        // NSTextInputClient to tear down and re-layout the composition range per letter.
        if (isImeComposing || tr.getMeta('composition')) {
          scheduleIdleRefresh?.();
          return mapped;
        }

        const diffStart = oldState.doc.content.findDiffStart(newState.doc.content);
        if (diffStart === null) {
          return mapped;
        }
        const diffEnd = oldState.doc.content.findDiffEnd(newState.doc.content);
        const newRangeTo = diffEnd ? Math.max(diffStart, diffEnd.b) : newState.doc.content.size;

        const oldHeadParent = oldState.selection.$head.parent.type.name;
        const newHeadParent = newState.selection.$head.parent.type.name;

        // Ordinary character-by-character typing / deleting inside a single codeBlock:
        // Map existing decorations forward in ~0.005ms so keystroke latency is zero,
        // and refresh the edited block's tokens 65ms after typing pauses.
        if (
          !tr.getMeta('qingtuBodySync') &&
          oldHeadParent === nodeTypeName &&
          newHeadParent === nodeTypeName &&
          Math.abs(newState.doc.content.size - oldState.doc.content.size) <= 24
        ) {
          const $pos = newState.doc.resolve(Math.min(diffStart, newState.doc.content.size));
          if ($pos.parent.type.name === nodeTypeName && newRangeTo <= $pos.end()) {
            const oldPos = oldState.doc.resolve(Math.min(diffStart, oldState.doc.content.size));
            if (
              oldPos.parent.type.name === nodeTypeName &&
              (oldPos.parent.attrs?.language ?? '') === ($pos.parent.attrs?.language ?? '')
            ) {
              scheduleIdleRefresh?.();
              return mapped;
            }
          }
        }

        // Incremental patch: only codeBlocks overlapping [diffStart, newRangeTo] are
        // re-decorated; all untouched codeBlocks keep their mapped DecorationSet B-tree!
        return patchDecorationsInRange(mapped, newState.doc, diffStart, newRangeTo);
      },
    },
    props: {
      decorations(state) {
        return smartCodeHighlightKey.getState(state);
      },
    },
    view(editorView) {
      let timer: ReturnType<typeof setTimeout> | null = null;

      const triggerRefresh = () => {
        if (timer) clearTimeout(timer);
        timer = setTimeout(() => {
          timer = null;
          if (editorView.isDestroyed) return;
          if (isImeComposing || editorView.composing) {
            triggerRefresh();
            return;
          }
          const tr = editorView.state.tr.setMeta(REFRESH_META, true).setMeta('addToHistory', false);
          editorView.dispatch(tr);
        }, 65);
      };

      scheduleIdleRefresh = triggerRefresh;

      const onCompStart = () => {
        isImeComposing = true;
      };
      const onCompEnd = () => {
        isImeComposing = false;
        triggerRefresh();
      };

      editorView.dom.addEventListener('compositionstart', onCompStart);
      editorView.dom.addEventListener('compositionend', onCompEnd);

      return {
        destroy() {
          if (timer) clearTimeout(timer);
          if (scheduleIdleRefresh === triggerRefresh) scheduleIdleRefresh = null;
          editorView.dom.removeEventListener('compositionstart', onCompStart);
          editorView.dom.removeEventListener('compositionend', onCompEnd);
        },
      };
    },
  });
}
