import type { RichNode } from './types';

export type OutlineSegment =
  | { kind: 'text'; text: string }
  | { kind: 'code'; text: string }
  | { kind: 'math'; latex: string };

export interface OutlineItem {
  index: number;
  level: number;
  depth: number;
  parentIndex: number | null;
  ancestorIndices: number[];
  hasChildren: boolean;
  sectionNumber: string;
  plainText: string;
  segments: OutlineSegment[];
}

function extractHeadingSegments(heading: RichNode): { segments: OutlineSegment[]; plainText: string } {
  const segments: OutlineSegment[] = [];
  const plainParts: string[] = [];

  const pushText = (kind: 'text' | 'code', value: string) => {
    if (!value) return;
    plainParts.push(value);
    const prev = segments[segments.length - 1];
    if (prev && prev.kind === kind) {
      prev.text += value;
    } else {
      segments.push({ kind, text: value });
    }
  };

  for (const child of heading.content ?? []) {
    if (child.type === 'text') {
      const raw = child.text ?? '';
      const isCode = Boolean(child.marks?.some(m => m.type === 'code'));
      pushText(isCode ? 'code' : 'text', raw);
    } else if (child.type === 'mathInline') {
      const latex = String(child.attrs?.latex ?? '').trim();
      if (latex) {
        segments.push({ kind: 'math', latex });
        plainParts.push(latex);
      }
    } else if (child.type === 'hardBreak') {
      pushText('text', ' ');
    }
  }

  const joined = plainParts.join('').replace(/\s+/g, ' ').trim();
  if (!joined) {
    return {
      segments: [{ kind: 'text', text: '未命名标题' }],
      plainText: '未命名标题',
    };
  }
  return { segments, plainText: joined };
}

export function extractOutlineItems(body: RichNode): OutlineItem[] {
  const rawHeadings: { level: number; segments: OutlineSegment[]; plainText: string }[] = [];

  const walkBlocks = (node: RichNode) => {
    if (node.type === 'heading') {
      const level = Math.max(1, Math.min(6, Number(node.attrs?.level ?? 1)));
      const { segments, plainText } = extractHeadingSegments(node);
      rawHeadings.push({ level, segments, plainText });
      return;
    }
    if (
      node.type === 'doc' ||
      node.type === 'columns' ||
      node.type === 'column' ||
      node.type === 'blockquote' ||
      node.type === 'callout'
    ) {
      node.content?.forEach(walkBlocks);
    }
  };
  walkBlocks(body);

  if (!rawHeadings.length) return [];

  const items: OutlineItem[] = [];
  // Stack of ancestor items strictly shallower than current heading level
  const stack: OutlineItem[] = [];
  // Counters keyed by parentIndex (null for top-level)
  const childCounters = new Map<number | null, number>();

  for (let index = 0; index < rawHeadings.length; index++) {
    const raw = rawHeadings[index];
    while (stack.length > 0 && stack[stack.length - 1].level >= raw.level) {
      stack.pop();
    }
    const parent = stack.length > 0 ? stack[stack.length - 1] : null;
    if (parent) {
      parent.hasChildren = true;
    }
    const parentKey = parent ? parent.index : null;
    const siblingSeq = (childCounters.get(parentKey) ?? 0) + 1;
    childCounters.set(parentKey, siblingSeq);

    const depth = Math.min(stack.length, 4);
    const ancestorIndices = stack.map(item => item.index);
    const sectionNumber = parent ? `${parent.sectionNumber}.${siblingSeq}` : `${siblingSeq}`;

    const entry: OutlineItem = {
      index,
      level: raw.level,
      depth,
      parentIndex: parentKey,
      ancestorIndices,
      hasChildren: false,
      sectionNumber,
      plainText: raw.plainText,
      segments: raw.segments,
    };
    items.push(entry);
    stack.push(entry);
  }

  return items;
}

export function filterVisibleOutlineItems(
  items: readonly OutlineItem[],
  collapsedIndices: ReadonlySet<number>
): OutlineItem[] {
  if (!collapsedIndices.size) return [...items];
  return items.filter(item => !item.ancestorIndices.some(anc => collapsedIndices.has(anc)));
}

export function collectParentOutlineIndices(items: readonly OutlineItem[]): number[] {
  return items.filter(item => item.hasChildren).map(item => item.index);
}

export function resolveDisplayedActiveOutlineIndex(
  items: readonly OutlineItem[],
  activeIndex: number,
  collapsedIndices: ReadonlySet<number>
): number {
  const active = items[activeIndex];
  if (!active) return -1;
  for (const anc of active.ancestorIndices) {
    if (collapsedIndices.has(anc)) return anc;
  }
  return activeIndex;
}

export function collectMarkdownHeadingOffsets(markdown: string, stopAfterIndex = -1): number[] {
  const offsets: number[] = [];
  let fenceChar = '';
  let fenceLen = 0;
  let lineStart = 0;
  const len = markdown.length;

  while (lineStart <= len) {
    let lineEnd = markdown.indexOf('\n', lineStart);
    if (lineEnd === -1) lineEnd = len;

    // Skip leading spaces/tabs to detect fenced code blocks without slicing the whole file
    let p = lineStart;
    while (p < lineEnd && (markdown[p] === ' ' || markdown[p] === '\t')) p++;
    const first = p < lineEnd ? markdown[p] : '';

    if (first === '`' || first === '~') {
      let run = 1;
      while (p + run < lineEnd && markdown[p + run] === first) run++;
      if (run >= 3) {
        if (!fenceChar) {
          fenceChar = first;
          fenceLen = run;
        } else if (fenceChar === first && run >= fenceLen) {
          fenceChar = '';
          fenceLen = 0;
        }
        lineStart = lineEnd + 1;
        continue;
      }
    }

    if (!fenceChar && lineStart < lineEnd && markdown[lineStart] === '#') {
      let hashes = 1;
      while (hashes <= 6 && lineStart + hashes < lineEnd && markdown[lineStart + hashes] === '#') {
        hashes++;
      }
      const afterHash = lineStart + hashes;
      if (
        hashes <= 6 &&
        afterHash < lineEnd &&
        (markdown[afterHash] === ' ' || markdown[afterHash] === '\t')
      ) {
        offsets.push(lineStart);
        if (stopAfterIndex >= 0 && offsets.length > stopAfterIndex) {
          return offsets;
        }
      }
    }

    if (lineEnd === len) break;
    lineStart = lineEnd + 1;
  }

  return offsets;
}

export function findActiveHeadingIndexAtOffset(offsets: readonly number[], caretOffset: number): number {
  if (!offsets.length) return 0;
  let low = 0;
  let high = offsets.length - 1;
  let best = 0;
  while (low <= high) {
    const mid = (low + high) >>> 1;
    if (offsets[mid] <= caretOffset) {
      best = mid;
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }
  return best;
}

export function findMarkdownHeadingOffset(markdown: string, targetIndex: number): number {
  if (targetIndex < 0) return -1;
  const offsets = collectMarkdownHeadingOffsets(markdown, targetIndex);
  return targetIndex < offsets.length ? offsets[targetIndex] : -1;
}
