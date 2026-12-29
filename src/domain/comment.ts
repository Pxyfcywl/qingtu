import type { RichNode } from './types';
import { validateBody } from './body';

export const COMMENT_COLORS = ['red', 'orange', 'yellow', 'green', 'cyan', 'blue', 'purple'] as const;
export type CommentColor = (typeof COMMENT_COLORS)[number];

export const COMMENT_COLOR_META: Record<CommentColor, { label: string; dot: string }> = {
  red: { label: '红', dot: '#e5484d' },
  orange: { label: '橙', dot: '#ea6c20' },
  yellow: { label: '黄', dot: '#d4940a' },
  green: { label: '绿', dot: '#1f9d6b' },
  cyan: { label: '青', dot: '#0d9488' },
  blue: { label: '蓝', dot: '#2563eb' },
  purple: { label: '紫', dot: '#7c3aed' },
};

export interface CommentAttrs {
  id: string;
  text: string;
  color: CommentColor;
}

export interface TextSlice {
  path: number[];
  from: number;
  to: number;
}

const COLOR_SET = new Set<string>(COMMENT_COLORS);

export function isCommentColor(value: unknown): value is CommentColor {
  return typeof value === 'string' && COLOR_SET.has(value);
}

export function colorFromSeed(seed: string): CommentColor {
  let hash = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return COMMENT_COLORS[(hash >>> 0) % COMMENT_COLORS.length];
}

export function normalizeCommentColor(value: unknown, fallbackSeed = ''): CommentColor {
  if (isCommentColor(value)) return value;
  return colorFromSeed(fallbackSeed || 'qingtu');
}

export function randomCommentColor(exclude?: CommentColor): CommentColor {
  const pool = exclude ? COMMENT_COLORS.filter(color => color !== exclude) : COMMENT_COLORS;
  const array = new Uint32Array(1);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(array);
    return pool[array[0] % pool.length];
  }
  return pool[Math.floor(Math.random() * pool.length)];
}

export function createCommentId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return 'cm_' + crypto.randomUUID().replace(/-/g, '').slice(0, 10);
  }
  return 'cm_' + Math.random().toString(36).slice(2, 12);
}

export function escapeCommentBody(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    .replace(/\\/g, '\\\\')
    .replace(/\n/g, '\\n')
    .replace(/<</g, '\\<\\<');
}

export function unescapeCommentBody(raw: string): string {
  let out = '';
  for (let i = 0; i < raw.length; i++) {
    if (raw[i] === '\\' && i + 1 < raw.length) {
      const next = raw[i + 1];
      if (next === 'n') {
        out += '\n';
        i++;
        continue;
      }
      if (next === '\\' || next === '<') {
        out += next;
        i++;
        continue;
      }
    }
    out += raw[i];
  }
  return out;
}

export function formatCommentMarkdownToken(anchoredMarkdown: string, text: string, color: CommentColor): string {
  return `[${anchoredMarkdown}]{>>${color}: ${escapeCommentBody(text)}<<}`;
}

export function findCommentMarkdownStart(source: string): number | undefined {
  if (!source.includes(']{>>')) return undefined;
  for (let i = 0; i < source.length; i++) {
    const ch = source[i];
    if (ch === '\\') {
      i++;
      continue;
    }
    if (ch === '[' && (i === 0 || source[i - 1] !== '!')) {
      if (scanCommentMarkdownToken(source.slice(i))) return i;
    }
  }
  return undefined;
}

export function scanCommentMarkdownToken(
  source: string
): { raw: string; anchored: string; text: string; color: CommentColor } | null {
  if (source[0] !== '[') return null;
  let depth = 1;
  let i = 1;
  let inCodeFence = '';
  while (i < source.length) {
    const ch = source[i];
    if (ch === '\n' || ch === '\r') return null;
    if (!inCodeFence && ch === '\\') {
      i += 2;
      continue;
    }
    if (ch === '`') {
      let run = 1;
      while (source[i + run] === '`') run++;
      const ticks = '`'.repeat(run);
      if (!inCodeFence) inCodeFence = ticks;
      else if (inCodeFence === ticks) inCodeFence = '';
      i += run;
      continue;
    }
    if (!inCodeFence) {
      if (ch === '[') depth++;
      else if (ch === ']') {
        depth--;
        if (depth === 0) break;
      }
    }
    i++;
  }
  if (depth !== 0) return null;
  const closeBracket = i;
  if (source.slice(closeBracket + 1, closeBracket + 4) !== '{>>') return null;

  let j = closeBracket + 4;
  let endComment = -1;
  while (j < source.length) {
    const ch = source[j];
    if (ch === '\n' || ch === '\r') return null;
    if (ch === '\\') {
      j += 2;
      continue;
    }
    if (ch === '<' && source.slice(j, j + 3) === '<<}') {
      endComment = j;
      break;
    }
    j++;
  }
  if (endComment < 0) return null;

  const anchored = source.slice(1, closeBracket);
  if (!anchored) return null;

  const rawInside = source.slice(closeBracket + 4, endComment);
  const colorMatch = /^(red|orange|yellow|green|cyan|blue|purple): ([\s\S]*)$/.exec(rawInside);
  const text = unescapeCommentBody(colorMatch ? colorMatch[2] : rawInside);
  if (!text.trim()) return null;
  const color = colorMatch ? (colorMatch[1] as CommentColor) : colorFromSeed(text);

  return {
    raw: source.slice(0, endComment + 3),
    anchored,
    text,
    color,
  };
}

function marksEqual(
  a?: { type: string; attrs?: Record<string, unknown> }[],
  b?: { type: string; attrs?: Record<string, unknown> }[]
): boolean {
  const left = a?.length ? a : undefined;
  const right = b?.length ? b : undefined;
  return JSON.stringify(left) === JSON.stringify(right);
}

function mergeAdjacentTextNodes(node: RichNode): void {
  if (!node.content?.length) return;
  const merged: RichNode[] = [];
  for (const child of node.content) {
    mergeAdjacentTextNodes(child);
    if (child.type === 'text' && !(child.text ?? '').length) continue;
    const prev = merged.at(-1);
    if (child.type === 'text' && prev?.type === 'text' && marksEqual(prev.marks, child.marks)) {
      prev.text = (prev.text ?? '') + (child.text ?? '');
    } else {
      merged.push(child);
    }
  }
  node.content = merged;
}

function nodeAtPath(root: RichNode, path: number[]): RichNode | undefined {
  let cursor: RichNode | undefined = root;
  for (const index of path) {
    cursor = cursor?.content?.[index];
    if (!cursor) return undefined;
  }
  return cursor;
}

export function applyCommentToBody(body: RichNode, slices: TextSlice[], comment: CommentAttrs): RichNode {
  const trimmed = comment.text.replace(/\r\n?/g, '\n').trim();
  if (!trimmed || !slices.length) return body;
  const next = structuredClone(body);
  const mark = {
    type: 'comment',
    attrs: {
      id: comment.id || createCommentId(),
      text: comment.text.replace(/\r\n?/g, '\n'),
      color: normalizeCommentColor(comment.color, trimmed),
    },
  };

  const byParent = new Map<string, { parentPath: number[]; items: { index: number; from: number; to: number }[] }>();
  for (const slice of slices) {
    if (!slice.path.length || slice.to <= slice.from) continue;
    const parentPath = slice.path.slice(0, -1);
    const index = slice.path[slice.path.length - 1];
    const key = parentPath.join('.');
    let group = byParent.get(key);
    if (!group) {
      group = { parentPath, items: [] };
      byParent.set(key, group);
    }
    group.items.push({ index, from: slice.from, to: slice.to });
  }

  let applied = false;
  for (const group of byParent.values()) {
    const parent = nodeAtPath(next, group.parentPath);
    if (!parent?.content || parent.type === 'codeBlock') continue;
    const sorted = [...group.items].sort((a, b) => b.index - a.index || b.from - a.from);
    for (const item of sorted) {
      const target = parent.content[item.index];
      if (!target || target.type !== 'text') continue;
      const value = target.text ?? '';
      const from = Math.max(0, Math.min(value.length, item.from));
      const to = Math.max(from, Math.min(value.length, item.to));
      if (to <= from) continue;
      const baseMarks = (target.marks ?? []).filter(m => m.type !== 'comment');
      const parts: RichNode[] = [];
      if (from > 0) parts.push({ ...target, text: value.slice(0, from) });
      parts.push({ ...target, text: value.slice(from, to), marks: [...baseMarks, mark] });
      if (to < value.length) parts.push({ ...target, text: value.slice(to) });
      parent.content.splice(item.index, 1, ...parts);
      applied = true;
    }
  }

  if (!applied) return body;
  mergeAdjacentTextNodes(next);
  validateBody(next);
  return next;
}

export function updateCommentInBody(
  body: RichNode,
  commentId: string,
  patch: { text?: string; color?: CommentColor }
): RichNode {
  if (!commentId) return body;
  const next = structuredClone(body);
  let changed = false;
  const walk = (node: RichNode) => {
    if (node.type === 'text' && node.marks?.length) {
      for (const mark of node.marks) {
        if (mark.type === 'comment' && String(mark.attrs?.id ?? '') === commentId) {
          const nextText = patch.text !== undefined ? patch.text.replace(/\r\n?/g, '\n') : String(mark.attrs?.text ?? '');
          const nextColor = patch.color !== undefined ? patch.color : normalizeCommentColor(mark.attrs?.color, nextText);
          mark.attrs = { ...mark.attrs, id: commentId, text: nextText, color: nextColor };
          changed = true;
        }
      }
    }
    node.content?.forEach(walk);
  };
  walk(next);
  if (!changed) return body;
  mergeAdjacentTextNodes(next);
  validateBody(next);
  return next;
}

export function removeCommentFromBody(body: RichNode, commentId: string): RichNode {
  if (!commentId) return body;
  const next = structuredClone(body);
  let changed = false;
  const walk = (node: RichNode) => {
    if (node.type === 'text' && node.marks?.length) {
      const filtered = node.marks.filter(mark => !(mark.type === 'comment' && String(mark.attrs?.id ?? '') === commentId));
      if (filtered.length !== node.marks.length) {
        changed = true;
        if (filtered.length) node.marks = filtered;
        else delete node.marks;
      }
    }
    node.content?.forEach(walk);
  };
  walk(next);
  if (!changed) return body;
  mergeAdjacentTextNodes(next);
  validateBody(next);
  return next;
}
