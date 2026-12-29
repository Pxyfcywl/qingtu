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

export function createSmartCodeHighlightPlugin(nodeTypeName = 'codeBlock'): Plugin<DecorationSet> {
  // Per-PmNode memoization: unchanged codeBlock nodes across the document keep
  // their exact PmNode object identity in ProseMirror, making cache hits O(1).
  const nodeCache = new WeakMap<PmNode, RelativeCodeSpan[]>();
  let scheduleIdleRefresh: (() => void) | null = null;
  let isImeComposing = false;

  const spansForNode = (node: PmNode): RelativeCodeSpan[] => {
    const cached = nodeCache.get(node);
    if (cached) return cached;
    const computed = computeCodeSpans(node.textContent, node.attrs?.language as string | null | undefined);
    nodeCache.set(node, computed);
    return computed;
  };

  const buildDecorations = (doc: PmNode): DecorationSet => {
    const decorations: Decoration[] = [];
    doc.descendants((node, pos) => {
      if (node.type.name !== nodeTypeName) return true;
      const spans = spansForNode(node);
      const base = pos + 1;
      for (let i = 0; i < spans.length; i++) {
        const s = spans[i];
        decorations.push(Decoration.inline(base + s.from, base + s.to, { class: s.className }));
      }
      return false;
    });
    return decorations.length ? DecorationSet.create(doc, decorations) : DecorationSet.empty;
  };

  const countCodeBlocks = (doc: PmNode): { count: number; langs: string } => {
    let count = 0;
    let langs = '';
    doc.descendants(node => {
      if (node.type.name !== nodeTypeName) return true;
      count++;
      langs += (node.attrs?.language ?? '') + '|';
      return false;
    });
    return { count, langs };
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

        // Never mutate inline <span> decorations inside <code> during active IME
        // composition (e.g. macOS Chinese Pinyin), which otherwise forces WebKit
        // NSTextInputClient to tear down and re-layout the composition range per letter.
        if (isImeComposing || tr.getMeta('composition')) {
          scheduleIdleRefresh?.();
          return prevSet.map(tr.mapping, tr.doc);
        }

        const oldHeadParent = oldState.selection.$head.parent.type.name;
        const newHeadParent = newState.selection.$head.parent.type.name;
        const oldMeta = countCodeBlocks(oldState.doc);
        const newMeta = countCodeBlocks(newState.doc);

        // Structural change (new code block pasted/created, deleted, or language changed in dropdown):
        // highlight immediately on this frame (all untouched blocks hit WeakMap cache in O(1)).
        if (oldMeta.count !== newMeta.count || oldMeta.langs !== newMeta.langs) {
          return buildDecorations(newState.doc);
        }

        // Ordinary typing / deleting inside an existing codeBlock:
        // Map existing decorations forward in ~0.005ms so keystroke latency is zero,
        // and refresh only the edited block's tokens 60ms after typing pauses.
        if (oldHeadParent === nodeTypeName && newHeadParent === nodeTypeName) {
          // If it's a large single paste (e.g. insertText / paste > 24 chars), highlight right away;
          // for normal character-by-character typing, defer to the 60ms trailing timer.
          const deltaChars = Math.abs(newState.doc.content.size - oldState.doc.content.size);
          if (deltaChars > 24) {
            return buildDecorations(newState.doc);
          }
          scheduleIdleRefresh?.();
          return prevSet.map(tr.mapping, tr.doc);
        }

        // Edits completely outside codeBlocks only need position mapping!
        return prevSet.map(tr.mapping, tr.doc);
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
