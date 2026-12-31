import type { Asset, MindDocument, MindNode, NodeKind, RichNode } from './types';
import { isHtmlWidgetLanguage } from './html-widget';
import { normalizeCommentColor, type CommentColor } from './comment';
import { graphChildren } from './graph';
import type { OutlineSegment } from './outline';

export type SlideAspect = '16:9' | '16:10';
export type PresentationTheme = 'qingtu' | 'academic' | 'dark' | 'editorial';
export type SlideDensity = 'spacious' | 'normal' | 'medium' | 'compact';
export type SlideVariant =
  | 'cover'
  | 'divider'
  | 'roadmap'
  | 'bento'
  | 'split'
  | 'focus'
  | 'statement'
  | 'standard';

export type SlideContentBadge =
  | '公式'
  | '表格'
  | '代码'
  | '图表'
  | '组件'
  | '图片'
  | '视频'
  | '双栏'
  | '批注';

export interface SlideDimensions {
  width: number;
  height: number;
  bodyWidth: number;
  bodyHeight: number;
}

export const slideSize: SlideDimensions = {
  width: 1280,
  height: 720,
  bodyWidth: 1168,
  bodyHeight: 554,
};

export function getSlideSize(aspect: SlideAspect = '16:9'): SlideDimensions {
  if (aspect === '16:10') {
    return {
      width: 1280,
      height: 800,
      bodyWidth: 1168,
      bodyHeight: 634,
    };
  }
  return slideSize;
}

export interface SlideSpeakerNote {
  id: string;
  color: CommentColor;
  anchor: string;
  text: string;
}

export interface PresentationRoadmapItem {
  index: number;
  title: string;
  subtitle?: string;
  color: string;
  kind: NodeKind;
  nodeId: string;
}

export interface BentoCardItem {
  index: number;
  title: string;
  titleSegments: OutlineSegment[];
  body: RichNode;
}

export interface BentoSlideLayout {
  lead?: RichNode;
  columns: 2 | 3;
  cards: BentoCardItem[];
}

export interface SplitSlideLayout {
  visualFirst: boolean;
  ratio: '1:1' | '5:6';
  narrativeBody: RichNode;
  visualBody: RichNode;
}

export interface MeasureLayoutHint {
  density?: SlideDensity;
  bento?: BentoSlideLayout;
  split?: SplitSlideLayout;
}

export type PresentationMeasureFn = (
  body: RichNode,
  hint?: MeasureLayoutHint
) => Promise<number>;

export type PresentationSection = {
  id: number;
  title: string;
  titleSegments?: OutlineSegment[];
  trail: string[];
  blocks: RichNode[];
  accentColor?: string;
  nodeId?: string;
  roadmapItems?: PresentationRoadmapItem[];
  sectionKind?: 'cover' | 'divider' | 'roadmap';
};

export type PresentationPage = {
  section: number;
  title: string;
  titleSegments?: OutlineSegment[];
  trail: string[];
  continuation: number;
  body: RichNode;
  oversize: boolean;
  variant?: SlideVariant;
  density?: SlideDensity;
  bento?: BentoSlideLayout;
  split?: SplitSlideLayout;
  accentColor?: string;
  nodeId?: string;
  roadmapItems?: PresentationRoadmapItem[];
  badges?: SlideContentBadge[];
  summary?: string;
  notes?: SlideSpeakerNote[];
};

export type PresentationPart = {
  source: number;
  kind: 'inline' | 'code' | 'list' | 'table' | 'atomic' | 'break';
  node: RichNode;
  keepNext?: boolean;
};

// ============================================================================
// Bounded LRU + TTL Session Pagination Cache (prevents redundant re-layout
// without accumulating unbounded long-lived memory)
// ============================================================================

export const MAX_PRESENTATION_CACHE_ENTRIES = 6;
export const PRESENTATION_CACHE_TTL_MS = 5 * 60 * 1000;

interface CachedDeckEntry {
  pages: PresentationPage[];
  timestamp: number;
}

const deckCache = new Map<string, CachedDeckEntry>();
const objectStamps = new WeakMap<object, number>();
let nextObjectStamp = 1;

function getObjectStamp(target: object | undefined): number {
  if (!target) return 0;
  let existing = objectStamps.get(target);
  if (!existing) {
    existing = nextObjectStamp++;
    objectStamps.set(target, existing);
  }
  return existing;
}

export function buildPresentationCacheKey(params: {
  scope: 'card' | 'branch' | 'document';
  aspect: SlideAspect;
  startNodeId?: string;
  title?: string;
  body?: RichNode;
  doc?: MindDocument;
}): string {
  const sourceStamp =
    params.scope === 'card'
      ? `b${getObjectStamp(params.body)}:${params.title ?? ''}`
      : `d${getObjectStamp(params.doc)}:r${params.doc?.revision ?? 0}:n${params.startNodeId ?? ''}`;
  return `${params.scope}|${params.aspect}|${sourceStamp}`;
}

export function prunePresentationCache(now = Date.now()): void {
  for (const [key, entry] of deckCache) {
    if (now - entry.timestamp > PRESENTATION_CACHE_TTL_MS) {
      deckCache.delete(key);
    }
  }
}

export function getCachedPresentationPages(
  key: string,
  now = Date.now()
): PresentationPage[] | null {
  prunePresentationCache(now);
  const hit = deckCache.get(key);
  if (!hit) return null;
  // Refresh LRU recency
  deckCache.delete(key);
  deckCache.set(key, { pages: hit.pages, timestamp: now });
  return hit.pages;
}

export function setCachedPresentationPages(
  key: string,
  pages: PresentationPage[],
  now = Date.now()
): void {
  prunePresentationCache(now);
  if (deckCache.has(key)) deckCache.delete(key);
  deckCache.set(key, { pages, timestamp: now });
  while (deckCache.size > MAX_PRESENTATION_CACHE_ENTRIES) {
    const oldestKey = deckCache.keys().next().value;
    if (oldestKey === undefined) break;
    deckCache.delete(oldestKey);
  }
}

export function clearPresentationCache(): void {
  deckCache.clear();
}

export function getPresentationCacheSize(): number {
  return deckCache.size;
}

// ============================================================================
// Text, Rich Heading & Speaker Note Helpers
// ============================================================================

export const nodeText = (node: RichNode): string =>
  node.type === 'text'
    ? (node.text ?? '')
    : node.type === 'mathInline'
      ? String(node.attrs?.latex ?? '')
      : (node.content ?? []).map(nodeText).join('');

export function plainTitleSegments(title: string): OutlineSegment[] {
  return [{ kind: 'text', text: title || '未命名标题' }];
}

export function extractInlineSegments(
  nodes: readonly RichNode[],
  fallback = '未命名标题'
): { title: string; segments: OutlineSegment[] } {
  const segments: OutlineSegment[] = [];
  const plainParts: string[] = [];

  const pushText = (kind: 'text' | 'code', value: string) => {
    if (!value) return;
    plainParts.push(value);
    const prev = segments.at(-1);
    if (prev && prev.kind === kind) {
      prev.text += value;
    } else {
      segments.push({ kind, text: value });
    }
  };

  const walk = (node: RichNode) => {
    if (node.type === 'text') {
      const raw = node.text ?? '';
      const isCode = Boolean(node.marks?.some(m => m.type === 'code'));
      pushText(isCode ? 'code' : 'text', raw);
      return;
    }
    if (node.type === 'mathInline') {
      const latex = String(node.attrs?.latex ?? '').trim();
      if (latex) {
        segments.push({ kind: 'math', latex });
        plainParts.push(latex);
      }
      return;
    }
    if (node.type === 'hardBreak') {
      pushText('text', ' ');
      return;
    }
    node.content?.forEach(walk);
  };

  nodes.forEach(walk);
  const plain = plainParts.join('') || fallback;
  if (!segments.length || !plain.trim()) {
    return { title: plain, segments: plainTitleSegments(plain) };
  }
  return { title: plain, segments };
}

export function extractRichTitleSegments(
  heading: RichNode,
  fallback = '未命名标题'
): { title: string; segments: OutlineSegment[] } {
  const extracted = extractInlineSegments(heading.content ?? [], fallback);
  const exactPlain = nodeText(heading) || fallback;
  if (!nodeText(heading).trim()) {
    return { title: exactPlain, segments: plainTitleSegments(exactPlain) };
  }
  return { title: exactPlain, segments: extracted.segments };
}

export function extractSlideNotes(body: RichNode): SlideSpeakerNote[] {
  const map = new Map<string, SlideSpeakerNote>();
  let autoIndex = 0;

  const walk = (node: RichNode) => {
    if (node.type === 'text' && node.marks?.length) {
      for (const mark of node.marks) {
        if (mark.type === 'comment') {
          const text = String(mark.attrs?.text ?? '').trim();
          if (!text) continue;
          const color = normalizeCommentColor(mark.attrs?.color, text);
          const id = String(mark.attrs?.id || `note_${color}_${text.slice(0, 24)}_${autoIndex++}`);
          const piece = node.text ?? '';
          const existing = map.get(id);
          if (existing) {
            existing.anchor += piece;
          } else {
            map.set(id, { id, color, anchor: piece, text });
          }
        }
      }
    }
    node.content?.forEach(walk);
  };

  walk(body);
  return [...map.values()].map(item => ({
    ...item,
    anchor: item.anchor.replace(/\s+/g, ' ').trim(),
  }));
}

function isBlockEmpty(node: RichNode): boolean {
  if (node.type === 'paragraph') {
    if (!node.content?.length) return true;
    return node.content.every(
      child => child.type === 'text' && !(child.text ?? '').trim()
    );
  }
  return false;
}

export function isBodyMeaningful(body: RichNode | undefined): boolean {
  const blocks = body?.content ?? [];
  if (!blocks.length) return false;
  return blocks.some(block => !isBlockEmpty(block));
}

function isVisualFocusNode(node: RichNode): boolean {
  if (
    node.type === 'assetImage' ||
    node.type === 'video' ||
    node.type === 'table' ||
    node.type === 'mathBlock'
  ) {
    return true;
  }
  if (node.type === 'codeBlock') {
    const lang = String(node.attrs?.language ?? '').toLowerCase();
    return lang === 'mermaid' || isHtmlWidgetLanguage(lang);
  }
  return false;
}

export function inspectSlideBody(body: RichNode): {
  badges: SlideContentBadge[];
  summary: string;
  isEmpty: boolean;
  isSingleFocusBlock: boolean;
} {
  const nonEmptyBlocks = (body.content ?? []).filter(block => !isBlockEmpty(block));
  if (!nonEmptyBlocks.length) {
    return { badges: [], summary: '', isEmpty: true, isSingleFocusBlock: false };
  }

  const badgeSet = new Set<SlideContentBadge>();
  const textParts: string[] = [];

  const walk = (node: RichNode) => {
    switch (node.type) {
      case 'mathBlock':
      case 'mathInline':
        badgeSet.add('公式');
        if (textParts.length < 12) textParts.push(String(node.attrs?.latex ?? '').trim());
        return;
      case 'table':
        badgeSet.add('表格');
        break;
      case 'codeBlock': {
        const lang = String(node.attrs?.language ?? '').toLowerCase();
        if (lang === 'mermaid') {
          badgeSet.add('图表');
          return;
        }
        if (isHtmlWidgetLanguage(lang)) {
          badgeSet.add('组件');
          return;
        }
        badgeSet.add('代码');
        break;
      }
      case 'assetImage':
        badgeSet.add('图片');
        if (node.attrs?.alt && textParts.length < 8) textParts.push(String(node.attrs.alt));
        return;
      case 'video':
        badgeSet.add('视频');
        return;
      case 'columns':
        badgeSet.add('双栏');
        break;
      case 'text':
        if (node.marks?.some(m => m.type === 'comment' && String(m.attrs?.text ?? '').trim())) {
          badgeSet.add('批注');
        }
        if (node.text && textParts.join(' ').length < 140) {
          textParts.push(node.text);
        }
        return;
    }
    node.content?.forEach(walk);
  };

  nonEmptyBlocks.forEach(walk);

  const isSingleFocusBlock =
    (nonEmptyBlocks.length === 1 && isVisualFocusNode(nonEmptyBlocks[0])) ||
    (nonEmptyBlocks.length === 2 &&
      isVisualFocusNode(nonEmptyBlocks[0]) &&
      nonEmptyBlocks[1].type === 'paragraph' &&
      nodeText(nonEmptyBlocks[1]).trim().length <= 96);

  const rawSummary = textParts.join(' ').replace(/\s+/g, ' ').trim();
  const summary =
    rawSummary.length > 88 ? rawSummary.slice(0, 88).trimEnd() + '…' : rawSummary;

  return {
    badges: [...badgeSet],
    summary,
    isEmpty: false,
    isSingleFocusBlock,
  };
}

// ============================================================================
// Smart 2D Slide Layout Detectors (Quarto / Presenton Bento + Slidev Split)
// ============================================================================

function chooseBentoColumns(count: number): 2 | 3 {
  if (count === 3 || count >= 5) return 3;
  return 2;
}

function hasHeavyDisallowedBentoBlock(blocks: readonly RichNode[]): boolean {
  for (const b of blocks) {
    if (
      b.type === 'columns' ||
      b.type === 'video' ||
      b.type === 'assetImage' ||
      b.type === 'horizontalRule'
    ) {
      return true;
    }
    if (b.type === 'table' && (b.content?.length ?? 0) > 4) return true;
    if (b.type === 'codeBlock') {
      const lang = String(b.attrs?.language ?? '').toLowerCase();
      if (isHtmlWidgetLanguage(lang) || lang === 'mermaid') return true;
      const lines = (b.content?.map(c => c.text ?? '').join('') ?? '').split('\n').length;
      if (lines > 8) return true;
    }
  }
  return false;
}

function trimLeadingSeparator(inlines: RichNode[]): RichNode[] {
  const out = inlines.map(n => ({ ...n }));
  while (out.length > 0) {
    const first = out[0];
    if (first.type !== 'text') break;
    const stripped = (first.text ?? '').replace(/^[\s:：—–\-·、，,]+/, '');
    if (!stripped) {
      out.shift();
      continue;
    }
    out[0] = { ...first, text: stripped };
    break;
  }
  return out;
}

function parseStructuredListItem(
  item: RichNode,
  index: number
): { matched: boolean; card: BentoCardItem } | null {
  const blocks = (item.content ?? []).filter(b => !isBlockEmpty(b));
  if (!blocks.length) return null;
  if (hasHeavyDisallowedBentoBlock(blocks)) return null;
  const totalLen = blocks.map(nodeText).join(' ').trim().length;
  if (totalLen > 280) return null;

  const first = blocks[0];
  const restBlocks = blocks.slice(1);

  if (first.type === 'paragraph' && first.content?.length) {
    // Pattern A: Bold prefix in first paragraph: `- **关键词**：解释内容`
    let boldEnd = 0;
    while (boldEnd < first.content.length) {
      const inline = first.content[boldEnd];
      const isBold =
        inline.type === 'text'
          ? Boolean(inline.marks?.some(m => m.type === 'bold'))
          : boldEnd > 0 && inline.type === 'mathInline';
      if (!isBold) break;
      boldEnd++;
    }

    if (boldEnd > 0) {
      const titleNodes = first.content.slice(0, boldEnd).map(n =>
        n.type === 'text' && n.marks
          ? { ...n, marks: n.marks.filter(m => m.type !== 'bold') }
          : n
      );
      const rawTail = trimLeadingSeparator(first.content.slice(boldEnd));
      const titleInfo = extractInlineSegments(titleNodes, `要点 ${index + 1}`);
      const cleanTitle = titleInfo.title.replace(/[\s:：—–\-]+$/, '').trim();
      if (cleanTitle.length >= 1 && cleanTitle.length <= 34 && (rawTail.length > 0 || restBlocks.length > 0)) {
        const cardBlocks: RichNode[] = [];
        if (rawTail.length > 0) {
          cardBlocks.push({ type: 'paragraph', content: rawTail });
        }
        cardBlocks.push(...restBlocks);
        return {
          matched: true,
          card: {
            index: index + 1,
            title: cleanTitle,
            titleSegments:
              cleanTitle !== titleInfo.title
                ? plainTitleSegments(cleanTitle)
                : titleInfo.segments,
            body: { type: 'doc', content: cardBlocks },
          },
        };
      }
    }

    // Pattern B: Short heading line + nested sub-list: `- 编码器模块\n  - 子要点`
    const firstPlain = nodeText(first).trim();
    if (firstPlain.length >= 2 && firstPlain.length <= 28 && restBlocks.length > 0) {
      const titleInfo = extractInlineSegments(first.content, firstPlain);
      return {
        matched: true,
        card: {
          index: index + 1,
          title: titleInfo.title,
          titleSegments: titleInfo.segments,
          body: { type: 'doc', content: restBlocks },
        },
      };
    }

    // Pattern C: Colon-delimited key phrase (`- 核心痛点：长上下文显著退化`)
    const fullText = firstPlain;
    const colonIdx = fullText.search(/[：:]/);
    if (colonIdx >= 2 && colonIdx <= 16 && fullText.length > colonIdx + 3 && first.content.length === 1 && first.content[0].type === 'text') {
      const head = fullText.slice(0, colonIdx).trim();
      const tail = fullText.slice(colonIdx + 1).trim();
      return {
        matched: true,
        card: {
          index: index + 1,
          title: head,
          titleSegments: plainTitleSegments(head),
          body: {
            type: 'doc',
            content: [{ type: 'paragraph', content: [{ ...first.content[0], text: tail }] }, ...restBlocks],
          },
        },
      };
    }
  }

  return {
    matched: false,
    card: {
      index: index + 1,
      title: `要点 ${String(index + 1).padStart(2, '0')}`,
      titleSegments: plainTitleSegments(`要点 ${String(index + 1).padStart(2, '0')}`),
      body: { type: 'doc', content: blocks },
    },
  };
}

export function detectBentoLayout(rawBlocks: readonly RichNode[]): BentoSlideLayout | null {
  const blocks = rawBlocks.filter(b => !isBlockEmpty(b));
  if (blocks.length === 0 || blocks.some(b => b.type === 'horizontalRule' || b.type === 'columns')) {
    return null;
  }

  // 1. Check Peer Sub-headings (e.g. 2..6 H3 or H4 blocks within an H2 section)
  let startIdx = 0;
  let leadNode: RichNode | undefined;
  if (
    blocks.length >= 3 &&
    blocks[0].type === 'paragraph' &&
    blocks[1].type === 'heading' &&
    nodeText(blocks[0]).trim().length <= 140
  ) {
    leadNode = { type: 'doc', content: [blocks[0]] };
    startIdx = 1;
  }

  if (blocks[startIdx]?.type === 'heading') {
    const peerLevel = Number(blocks[startIdx].attrs?.level ?? 3);
    const groups: { heading: RichNode; content: RichNode[] }[] = [];
    let validPeers = true;

    for (let i = startIdx; i < blocks.length; i++) {
      const b = blocks[i];
      if (b.type === 'heading') {
        const lv = Number(b.attrs?.level ?? 3);
        if (lv === peerLevel) {
          groups.push({ heading: b, content: [] });
          continue;
        }
        if (lv < peerLevel) {
          validPeers = false;
          break;
        }
      }
      if (!groups.length) {
        validPeers = false;
        break;
      }
      groups.at(-1)!.content.push(b);
    }

    if (
      validPeers &&
      groups.length >= 2 &&
      groups.length <= 6 &&
      groups.every(
        g =>
          g.content.length > 0 &&
          !hasHeavyDisallowedBentoBlock(g.content) &&
          g.content.map(nodeText).join(' ').trim().length <= 320
      )
    ) {
      const cards: BentoCardItem[] = groups.map((g, idx) => {
        const extracted = extractRichTitleSegments(g.heading, `模块 ${idx + 1}`);
        return {
          index: idx + 1,
          title: extracted.title,
          titleSegments: extracted.segments,
          body: { type: 'doc', content: g.content },
        };
      });
      return {
        lead: leadNode,
        columns: chooseBentoColumns(cards.length),
        cards,
      };
    }
  }

  // 2. Check Structured Bold-Key-Point List (1 optional short intro paragraph + 1 list of 2..6 structured items)
  let listLead: RichNode | undefined;
  let listBlock: RichNode | undefined;
  if (blocks.length === 1 && (blocks[0].type === 'bulletList' || blocks[0].type === 'orderedList')) {
    listBlock = blocks[0];
  } else if (
    blocks.length === 2 &&
    blocks[0].type === 'paragraph' &&
    nodeText(blocks[0]).trim().length <= 140 &&
    (blocks[1].type === 'bulletList' || blocks[1].type === 'orderedList')
  ) {
    listLead = { type: 'doc', content: [blocks[0]] };
    listBlock = blocks[1];
  }

  if (listBlock?.content && listBlock.content.length >= 2 && listBlock.content.length <= 6) {
    const parsed = listBlock.content.map((item, idx) => parseStructuredListItem(item, idx));
    if (parsed.every(p => p !== null)) {
      const nonNull = parsed as { matched: boolean; card: BentoCardItem }[];
      const matchedCount = nonNull.filter(p => p.matched).length;
      const requiredMatches =
        nonNull.length === 2 ? 2 : Math.ceil(nonNull.length * 0.65);
      if (matchedCount >= requiredMatches) {
        return {
          lead: listLead,
          columns: chooseBentoColumns(nonNull.length),
          cards: nonNull.map(p => p.card),
        };
      }
    }
  }

  return null;
}

function isSplitVisualAnchor(node: RichNode, narrativeTextLength: number): boolean {
  if (node.type === 'assetImage' || node.type === 'video') return true;
  if (node.type === 'codeBlock') {
    const lang = String(node.attrs?.language ?? '').toLowerCase();
    if (lang === 'mermaid' || isHtmlWidgetLanguage(lang)) return true;
    const code = node.content?.map(c => c.text ?? '').join('') ?? '';
    const lines = code.split('\n').length;
    return lines >= 2 && lines <= 24;
  }
  if (node.type === 'table') {
    const rows = node.content?.length ?? 0;
    const cols = node.content?.[0]?.content?.length ?? 0;
    return rows >= 2 && rows <= 8 && cols <= 6;
  }
  if (node.type === 'mathBlock') {
    return narrativeTextLength >= 56;
  }
  return false;
}

const NARRATIVE_BLOCK_TYPES = new Set([
  'paragraph',
  'bulletList',
  'orderedList',
  'taskList',
  'blockquote',
  'callout',
  'heading',
]);

export function detectSplitLayout(rawBlocks: readonly RichNode[]): SplitSlideLayout | null {
  const blocks = rawBlocks.filter(b => !isBlockEmpty(b));
  if (
    blocks.length < 2 ||
    blocks.length > 7 ||
    blocks.some(b => b.type === 'horizontalRule' || b.type === 'columns')
  ) {
    return null;
  }

  // Compute narrative text first (excluding potential visual blocks)
  const potentialNarratives = blocks.filter(
    b =>
      NARRATIVE_BLOCK_TYPES.has(b.type) &&
      !(b.type === 'codeBlock' || b.type === 'table' || b.type === 'assetImage' || b.type === 'video')
  );
  const narrativeChars = potentialNarratives.map(nodeText).join(' ').trim().length;
  if (narrativeChars < 18 || narrativeChars > 650) return null;

  const visualIndices: number[] = [];
  for (let i = 0; i < blocks.length; i++) {
    if (isSplitVisualAnchor(blocks[i], narrativeChars)) {
      visualIndices.push(i);
    } else if (!NARRATIVE_BLOCK_TYPES.has(blocks[i].type)) {
      return null;
    }
  }

  if (visualIndices.length !== 1) return null;
  const vIdx = visualIndices[0];
  const visualBlock = blocks[vIdx];
  const narrativeBlocks = blocks.filter((_, idx) => idx !== vIdx);
  if (!narrativeBlocks.length) return null;

  // Do not split if the only narrative block is a sub-heading with no actual explanation
  if (narrativeBlocks.every(b => b.type === 'heading')) return null;

  const ratio: '1:1' | '5:6' =
    visualBlock.type === 'table' || visualBlock.type === 'codeBlock' ? '5:6' : '1:1';

  return {
    visualFirst: vIdx === 0 && blocks.length === 2,
    ratio,
    narrativeBody: { type: 'doc', content: narrativeBlocks },
    visualBody: { type: 'doc', content: [visualBlock] },
  };
}

function isCoverWithSubtitleCandidate(
  isFirstSlide: boolean,
  totalSections: number,
  blocks: readonly RichNode[]
): boolean {
  if (!isFirstSlide || totalSections < 2) return false;
  const nonEmpty = blocks.filter(b => !isBlockEmpty(b));
  if (nonEmpty.length === 0 || nonEmpty.length > 2) return false;
  if (!nonEmpty.every(b => b.type === 'paragraph' || b.type === 'blockquote')) return false;
  const chars = nonEmpty.map(nodeText).join(' ').trim().length;
  return chars > 0 && chars <= 180;
}

function isStatementCandidate(blocks: readonly RichNode[]): boolean {
  const nonEmpty = blocks.filter(b => !isBlockEmpty(b));
  if (nonEmpty.length === 0 || nonEmpty.length > 3) return false;
  if (
    nonEmpty.some(
      b =>
        b.type === 'table' ||
        b.type === 'codeBlock' ||
        b.type === 'columns' ||
        b.type === 'assetImage' ||
        b.type === 'video'
    )
  ) {
    return false;
  }
  const totalItems = nonEmpty.reduce(
    (sum, b) =>
      sum +
      (b.type === 'bulletList' || b.type === 'orderedList' || b.type === 'taskList'
        ? (b.content?.length ?? 0)
        : 1),
    0
  );
  if (totalItems > 4) return false;
  const chars = nonEmpty.map(nodeText).join(' ').trim().length;
  return chars > 0 && chars <= 180;
}

// ============================================================================
// Sections & MindMap Multi-Node Traversal
// ============================================================================

export function presentationSections(body: RichNode, title: string): PresentationSection[] {
  const blocks = body.content ?? [];
  const headings = blocks.filter(node => node.type === 'heading');
  const minimum = Math.min(6, ...headings.map(node => Number(node.attrs?.level ?? 1)));
  const boundary = Math.min(6, Math.max(2, minimum + 1));

  const firstH1 =
    headings[0] && Number(headings[0].attrs?.level ?? 1) === 1
      ? extractRichTitleSegments(headings[0], title || '未命名卡片')
      : null;
  const rootTitle = firstH1 ? firstH1.title || title : title;
  const fallbackTitle = rootTitle || '未命名卡片';

  const sections: PresentationSection[] = [];
  let current: PresentationSection = {
    id: 0,
    title: fallbackTitle,
    titleSegments: firstH1 ? firstH1.segments : plainTitleSegments(fallbackTitle),
    trail: [],
    blocks: [],
  };
  const stack: { level: number; text: string }[] = [];
  let first = true;

  for (const node of blocks) {
    if (node.type !== 'heading' || Number(node.attrs?.level ?? 1) > boundary) {
      current.blocks.push(node);
      continue;
    }
    const level = Number(node.attrs?.level ?? 1);
    const extracted = extractRichTitleSegments(node, '未命名标题');
    const text = extracted.title;
    while (stack.length && stack.at(-1)!.level >= level) stack.pop();
    const trail = stack.map(heading => heading.text);
    if (first && !current.blocks.length && level === 1) {
      current.title = text;
      current.titleSegments = extracted.segments;
      current.trail = [];
    } else {
      sections.push(current);
      current = {
        id: sections.length,
        title: text,
        titleSegments: extracted.segments,
        trail,
        blocks: [],
      };
    }
    stack.push({ level, text });
    first = false;
  }
  sections.push(current);
  return sections;
}

function cleanFileLabel(raw: string | undefined, fallback: string): string {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) return fallback;
  return trimmed.replace(/\.[a-z0-9]{2,5}$/i, '').trim() || trimmed;
}

function resolveMindNodeTitle(
  node: MindNode,
  assetMap: ReadonlyMap<string, Asset>
): string {
  const direct = node.title.trim();
  if (direct) return direct;
  const asset = node.assetId ? assetMap.get(node.assetId) : undefined;
  if (node.kind === 'image') return cleanFileLabel(node.altText || asset?.name, '图片');
  if (node.kind === 'video') return cleanFileLabel(node.altText || asset?.name, '视频');
  if (node.kind === 'pdf') return cleanFileLabel(node.altText || asset?.name, 'PDF 文档');
  return '未命名节点';
}

function makeParagraph(value: string): RichNode {
  return { type: 'paragraph', content: [{ type: 'text', text: value }] };
}

function makeBulletList(items: string[]): RichNode {
  return {
    type: 'bulletList',
    content: items.map(item => ({
      type: 'listItem',
      content: [makeParagraph(item)],
    })),
  };
}

function describeBranchSubtitle(
  doc: MindDocument,
  node: MindNode,
  childrenMap: Record<string, string[]>,
  assetMap: ReadonlyMap<string, Asset>
): string {
  const kids = (childrenMap[node.id] ?? []).filter(cid => Boolean(doc.nodes[cid]));
  if (kids.length > 0) {
    const previews = kids
      .slice(0, 3)
      .map(cid => resolveMindNodeTitle(doc.nodes[cid], assetMap));
    return previews.join(' · ') + (kids.length > 3 ? ` 等 ${kids.length} 项` : '');
  }
  if (node.kind === 'card') {
    const candidateBody =
      doc.docKind === 'network' && node.briefBody && isBodyMeaningful(node.briefBody)
        ? node.briefBody
        : node.body;
    const info = inspectSlideBody(candidateBody);
    if (info.summary) return info.summary.slice(0, 42) + (info.summary.length > 42 ? '…' : '');
    return doc.docKind === 'network' ? '知识网络卡片' : 'Markdown 卡片';
  }
  if (node.kind === 'image') return '图片演示页';
  if (node.kind === 'video') return '视频演示页';
  if (node.kind === 'pdf') {
    const asset = node.assetId ? assetMap.get(node.assetId) : undefined;
    return asset?.pageCount ? `PDF 文献 · 共 ${asset.pageCount} 页` : 'PDF 文献节点';
  }
  return '';
}

export function countSubtreeNodes(doc: MindDocument, startNodeId?: string): number {
  const rootId = startNodeId && doc.nodes[startNodeId] ? startNodeId : doc.rootId;
  if (!doc.nodes[rootId]) return 0;
  const childrenMap = graphChildren(doc);
  const visited = new Set<string>();
  const stack = [rootId];
  while (stack.length) {
    const id = stack.pop()!;
    if (visited.has(id) || !doc.nodes[id]) continue;
    visited.add(id);
    for (const childId of childrenMap[id] ?? []) {
      if (!visited.has(childId)) stack.push(childId);
    }
  }
  return visited.size;
}

export function mindmapPresentationSections(
  doc: MindDocument,
  startNodeId?: string,
  assets: readonly Asset[] = []
): PresentationSection[] {
  const rootId = startNodeId && doc.nodes[startNodeId] ? startNodeId : doc.rootId;
  const startNode = doc.nodes[rootId];
  if (!startNode) return [];

  const assetMap = new Map(assets.map(a => [a.id, a]));
  const childrenMap = graphChildren(doc);
  const visited = new Set<string>();
  const sections: PresentationSection[] = [];

  const pushSection = (entry: Omit<PresentationSection, 'id'>) => {
    sections.push({ ...entry, id: sections.length });
  };

  const isPureTextLeaf = (id: string): boolean => {
    const target = doc.nodes[id];
    if (!target || target.kind !== 'text') return false;
    const kids = (childrenMap[id] ?? []).filter(cid => !visited.has(cid) && Boolean(doc.nodes[cid]));
    return kids.length === 0;
  };

  const buildMediaBlocks = (node: MindNode, title: string): RichNode[] => {
    if (node.kind === 'image') {
      const blocks: RichNode[] = [];
      if (node.assetId) {
        blocks.push({
          type: 'assetImage',
          attrs: { assetId: node.assetId, alt: node.altText || title },
        });
      }
      const caption = (node.altText ?? '').trim();
      if (caption && cleanFileLabel(caption, '') !== title) {
        blocks.push(makeParagraph(caption));
      }
      return blocks;
    }
    if (node.kind === 'video') {
      const blocks: RichNode[] = [];
      if (node.assetId) {
        blocks.push({ type: 'video', attrs: { assetId: node.assetId } });
      }
      const caption = (node.altText ?? '').trim();
      if (caption && cleanFileLabel(caption, '') !== title) {
        blocks.push(makeParagraph(caption));
      }
      return blocks;
    }
    if (node.kind === 'pdf') {
      const asset = node.assetId ? assetMap.get(node.assetId) : undefined;
      const details: string[] = [];
      if (asset?.name) details.push(`文件：${asset.name}`);
      if (asset?.pageCount) details.push(`页数：共 ${asset.pageCount} 页`);
      if (node.altText?.trim() && node.altText.trim() !== asset?.name) {
        details.push(`说明：${node.altText.trim()}`);
      }
      if (!details.length) details.push('关联本地 PDF 文档节点');
      return [
        {
          type: 'callout',
          attrs: { kind: 'note', title: 'PDF 文档节点' },
          content: details.map(makeParagraph),
        },
      ];
    }
    return [];
  };

  const appendCardSections = (
    node: MindNode,
    title: string,
    trail: string[],
    accentColor: string,
    extraTailBlocks: RichNode[] = []
  ) => {
    const slideBody =
      doc.docKind === 'network' && node.briefBody && isBodyMeaningful(node.briefBody)
        ? node.briefBody
        : node.body;
    if (isBodyMeaningful(slideBody)) {
      const cardSections = presentationSections(slideBody, title);
      cardSections.forEach((sec, idx) => {
        const mergedTrail = [...trail];
        for (const item of sec.trail) {
          if (item && mergedTrail.at(-1) !== item) mergedTrail.push(item);
        }
        const isLast = idx === cardSections.length - 1;
        pushSection({
          title: sec.title,
          titleSegments: sec.titleSegments,
          trail: mergedTrail,
          blocks: isLast && extraTailBlocks.length ? [...sec.blocks, ...extraTailBlocks] : sec.blocks,
          accentColor,
          nodeId: node.id,
        });
      });
    } else {
      pushSection({
        title,
        titleSegments: plainTitleSegments(title),
        trail,
        blocks: extraTailBlocks,
        accentColor,
        nodeId: node.id,
        sectionKind: extraTailBlocks.length ? undefined : 'divider',
      });
    }
  };

  const walkNode = (nodeId: string, trail: string[], accentColor: string, depth: number) => {
    if (visited.has(nodeId)) return;
    const node = doc.nodes[nodeId];
    if (!node) return;
    visited.add(nodeId);

    const title = resolveMindNodeTitle(node, assetMap);
    const color = depth === 1 ? node.color || accentColor : accentColor;
    const unvisitedKids = (childrenMap[nodeId] ?? []).filter(
      cid => !visited.has(cid) && Boolean(doc.nodes[cid])
    );

    const leafTexts: string[] = [];
    const branchKids: string[] = [];
    for (const cid of unvisitedKids) {
      if (isPureTextLeaf(cid)) {
        visited.add(cid);
        leafTexts.push(resolveMindNodeTitle(doc.nodes[cid], assetMap));
      } else {
        branchKids.push(cid);
      }
    }
    const leafBlocks = leafTexts.length ? [makeBulletList(leafTexts)] : [];

    if (node.kind === 'card') {
      appendCardSections(node, title, trail, color, leafBlocks);
    } else if (node.kind === 'image' || node.kind === 'video' || node.kind === 'pdf') {
      const mediaBlocks = [...buildMediaBlocks(node, title), ...leafBlocks];
      pushSection({
        title,
        titleSegments: plainTitleSegments(title),
        trail,
        blocks: mediaBlocks,
        accentColor: color,
        nodeId: node.id,
      });
    } else {
      if (leafBlocks.length > 0) {
        pushSection({
          title,
          titleSegments: plainTitleSegments(title),
          trail,
          blocks: leafBlocks,
          accentColor: color,
          nodeId: node.id,
        });
      } else if (branchKids.length > 0 && depth === 1) {
        const roadmapItems: PresentationRoadmapItem[] = branchKids.map((cid, idx) => {
          const child = doc.nodes[cid];
          return {
            index: idx + 1,
            title: resolveMindNodeTitle(child, assetMap),
            subtitle: describeBranchSubtitle(doc, child, childrenMap, assetMap),
            color: child.color || color,
            kind: child.kind,
            nodeId: child.id,
          };
        });
        pushSection({
          title,
          titleSegments: plainTitleSegments(title),
          trail,
          blocks: [],
          accentColor: color,
          nodeId: node.id,
          roadmapItems,
          sectionKind: 'roadmap',
        });
      } else if (branchKids.length === 0) {
        pushSection({
          title,
          titleSegments: plainTitleSegments(title),
          trail,
          blocks: [],
          accentColor: color,
          nodeId: node.id,
          sectionKind: 'divider',
        });
      }
    }

    const nextTrail = trail.at(-1) === title ? trail : [...trail, title];
    for (const cid of branchKids) {
      walkNode(cid, nextTrail, color, depth + 1);
    }
  };

  visited.add(startNode.id);
  const startTitle = resolveMindNodeTitle(startNode, assetMap);
  const startColor = startNode.color || 'teal';
  const topChildren = (childrenMap[startNode.id] ?? []).filter(
    cid => !visited.has(cid) && Boolean(doc.nodes[cid])
  );

  const ancestorTrail: string[] = [];
  let cursorParent = startNode.parentId;
  const parentSeen = new Set<string>([startNode.id]);
  while (cursorParent && doc.nodes[cursorParent] && !parentSeen.has(cursorParent)) {
    parentSeen.add(cursorParent);
    ancestorTrail.unshift(resolveMindNodeTitle(doc.nodes[cursorParent], assetMap));
    cursorParent = doc.nodes[cursorParent].parentId;
  }

  if (topChildren.length === 0) {
    visited.delete(startNode.id);
    walkNode(startNode.id, ancestorTrail, startColor, 0);
    return sections;
  }

  const allTopArePureLeafTexts = topChildren.every(cid => isPureTextLeaf(cid));

  if (allTopArePureLeafTexts && startNode.kind === 'text') {
    const roadmapItems: PresentationRoadmapItem[] = topChildren.map((cid, idx) => {
      visited.add(cid);
      const child = doc.nodes[cid];
      return {
        index: idx + 1,
        title: resolveMindNodeTitle(child, assetMap),
        color: child.color || startColor,
        kind: child.kind,
        nodeId: child.id,
      };
    });
    pushSection({
      title: startTitle,
      titleSegments: plainTitleSegments(startTitle),
      trail: ancestorTrail,
      blocks: [],
      accentColor: startColor,
      nodeId: startNode.id,
      roadmapItems,
      sectionKind: 'roadmap',
    });
    return sections;
  }

  const buildTopRoadmapItems = (ids: string[]): PresentationRoadmapItem[] =>
    ids.map((cid, idx) => {
      const child = doc.nodes[cid];
      return {
        index: idx + 1,
        title: resolveMindNodeTitle(child, assetMap),
        subtitle: describeBranchSubtitle(doc, child, childrenMap, assetMap),
        color: child.color || startColor,
        kind: child.kind,
        nodeId: child.id,
      };
    });

  if (startNode.kind === 'card' && isBodyMeaningful(startNode.body)) {
    appendCardSections(startNode, startTitle, ancestorTrail, startColor);
    if (topChildren.length >= 2) {
      pushSection({
        title: `${startTitle} · 分支总览`,
        titleSegments: plainTitleSegments(`${startTitle} · 分支总览`),
        trail: [...ancestorTrail, startTitle],
        blocks: [],
        accentColor: startColor,
        nodeId: startNode.id,
        roadmapItems: buildTopRoadmapItems(topChildren),
        sectionKind: 'roadmap',
      });
    }
  } else if (
    startNode.kind === 'image' ||
    startNode.kind === 'video' ||
    startNode.kind === 'pdf'
  ) {
    pushSection({
      title: startTitle,
      titleSegments: plainTitleSegments(startTitle),
      trail: ancestorTrail,
      blocks: buildMediaBlocks(startNode, startTitle),
      accentColor: startColor,
      nodeId: startNode.id,
    });
    if (topChildren.length >= 2) {
      pushSection({
        title: `${startTitle} · 分支总览`,
        titleSegments: plainTitleSegments(`${startTitle} · 分支总览`),
        trail: [...ancestorTrail, startTitle],
        blocks: [],
        accentColor: startColor,
        nodeId: startNode.id,
        roadmapItems: buildTopRoadmapItems(topChildren),
        sectionKind: 'roadmap',
      });
    }
  } else {
    pushSection({
      title: startTitle,
      titleSegments: plainTitleSegments(startTitle),
      trail: ancestorTrail,
      blocks: [],
      accentColor: startColor,
      nodeId: startNode.id,
      roadmapItems: buildTopRoadmapItems(topChildren),
      sectionKind: 'roadmap',
    });
  }

  const branchBaseTrail =
    ancestorTrail.at(-1) === startTitle ? ancestorTrail : [...ancestorTrail, startTitle];
  for (const cid of topChildren) {
    walkNode(cid, branchBaseTrail, doc.nodes[cid].color || startColor, 1);
  }

  return sections;
}

// ============================================================================
// Paragraph-Preserving Part Chunker & Self-Healing Pagination Engine
// ============================================================================

// Keep ordinary human paragraphs (up to ~340 chars) completely intact so thoughts
// are never chopped mid-paragraph across slides; only split extreme walls of text
// at clean sentence punctuation boundaries.
function inlineChunks(content: RichNode[], limit = 340): RichNode[][] {
  const totalApprox = content.reduce(
    (sum, n) =>
      sum + (n.type === 'text' ? Array.from(n.text ?? '').length : n.type === 'hardBreak' ? 35 : 24),
    0
  );
  if (totalApprox <= limit) {
    return content.length ? [[...content]] : [[]];
  }

  const chunkLimit = 260;
  const result: RichNode[][] = [];
  let current: RichNode[] = [];
  let length = 0;
  const flush = () => {
    if (current.length) result.push(current);
    current = [];
    length = 0;
  };
  for (const node of content) {
    if (node.type !== 'text') {
      if (length >= chunkLimit) flush();
      current.push(node);
      length += node.type === 'hardBreak' ? 35 : 24;
      continue;
    }
    let remaining = Array.from(node.text ?? '');
    while (remaining.length) {
      if (length >= chunkLimit) flush();
      const available = Math.max(1, chunkLimit - length);
      let end = Math.min(available, remaining.length);
      if (end < remaining.length) {
        const slice = remaining.slice(0, end).join('');
        const match = [...slice.matchAll(/[。！？；.!?;\s]/g)].at(-1);
        if (match && match.index! >= end * 0.5) {
          end = Array.from(slice.slice(0, match.index! + 1)).length;
        }
      }
      current.push({ ...node, text: remaining.slice(0, end).join('') });
      length += end;
      remaining = remaining.slice(end);
    }
  }
  flush();
  return result.length ? result : [[]];
}

export function presentationParts(blocks: RichNode[]): PresentationPart[] {
  return blocks.flatMap((node, source): PresentationPart[] => {
    if (node.type === 'horizontalRule') return [{ source, kind: 'break', node }];
    if (node.type === 'paragraph') {
      return inlineChunks(node.content ?? []).map(content => ({
        source,
        kind: 'inline',
        node: { ...node, content },
      }));
    }
    if (
      node.type === 'codeBlock' &&
      String(node.attrs?.language ?? '').toLowerCase() !== 'mermaid' &&
      !isHtmlWidgetLanguage(String(node.attrs?.language ?? ''))
    ) {
      const value = Array.from(node.content?.map(child => child.text ?? '').join('') ?? '');
      const result: PresentationPart[] = [];
      for (let start = 0; start < value.length; ) {
        let end = Math.min(value.length, start + 520);
        let lines = 0;
        for (let at = start; at < end; at++) {
          if (value[at] === '\n' && ++lines === 10) {
            end = at + 1;
            break;
          }
        }
        result.push({
          source,
          kind: 'code',
          node: { ...node, content: [{ type: 'text', text: value.slice(start, end).join('') }] },
        });
        start = end;
      }
      return result.length ? result : [{ source, kind: 'atomic', node }];
    }
    if (
      (node.type === 'bulletList' || node.type === 'orderedList' || node.type === 'taskList') &&
      node.content?.length
    ) {
      return node.content.map((item, index) => ({
        source,
        kind: 'list',
        node: {
          ...node,
          attrs:
            node.type === 'orderedList'
              ? { ...node.attrs, start: Number(node.attrs?.start ?? 1) + index }
              : node.attrs,
          content: [item],
        },
      }));
    }
    if (
      node.type === 'table' &&
      node.content &&
      node.content.length > 1 &&
      node.content[0].content?.every(cell => cell.type === 'tableHeader') &&
      node.content.every(row => row.content?.every(cell => Number(cell.attrs?.rowspan ?? 1) === 1))
    ) {
      return node.content.slice(1).map(row => ({
        source,
        kind: 'table',
        node: { ...node, content: [node.content![0], row] },
      }));
    }
    return [{ source, kind: 'atomic', node, keepNext: node.type === 'heading' }];
  });
}

export function mergePresentationParts(parts: PresentationPart[]): RichNode {
  const content: RichNode[] = [];
  let previous: PresentationPart | undefined;
  for (const part of parts) {
    if (part.kind === 'break') continue;
    if (previous?.source === part.source && previous.kind === part.kind && part.kind !== 'atomic') {
      const last = content.at(-1)!;
      if (part.kind === 'code') {
        last.content = [
          {
            type: 'text',
            text:
              (last.content?.map(node => node.text ?? '').join('') ?? '') +
              (part.node.content?.map(node => node.text ?? '').join('') ?? ''),
          },
        ];
      } else {
        last.content = [
          ...(last.content ?? []),
          ...(part.kind === 'table' ? part.node.content?.slice(1) ?? [] : part.node.content ?? []),
        ];
      }
    } else {
      content.push({
        ...part.node,
        ...(part.node.content ? { content: [...part.node.content] } : {}),
      });
    }
    previous = part;
  }
  return { type: 'doc', content };
}

export async function paginatePresentation(
  sections: PresentationSection[],
  measure: PresentationMeasureFn,
  signal?: AbortSignal,
  onProgress?: (pages: number, firstPage?: PresentationPage) => void,
  maxBodyHeight = slideSize.bodyHeight
): Promise<PresentationPage[]> {
  const pages: PresentationPage[] = [];
  const supportsHint = measure.length >= 2;
  const totalSections = sections.length;

  const emitPage = (
    section: PresentationSection,
    body: RichNode,
    continuation: number,
    options: {
      oversize?: boolean;
      variant?: SlideVariant;
      density?: SlideDensity;
      bento?: BentoSlideLayout;
      split?: SplitSlideLayout;
    } = {}
  ) => {
    const notes = extractSlideNotes(body);
    const { badges, summary, isEmpty, isSingleFocusBlock } = inspectSlideBody(body);
    const isFirstSlide = pages.length === 0;

    let variant: SlideVariant = options.variant ?? 'standard';
    let density: SlideDensity = options.density ?? 'normal';

    if (!options.variant) {
      if (continuation === 0 && isEmpty) {
        if (section.roadmapItems?.length) variant = 'roadmap';
        else if (section.sectionKind === 'cover') variant = 'cover';
        else if (section.sectionKind === 'divider') variant = 'divider';
        else variant = isFirstSlide ? 'cover' : 'divider';
      } else if (
        continuation === 0 &&
        isCoverWithSubtitleCandidate(isFirstSlide, totalSections, body.content ?? [])
      ) {
        variant = 'cover';
      } else if (isSingleFocusBlock) {
        variant = 'focus';
      }
    }
    if (variant === 'statement') {
      density = 'spacious';
    }

    const created: PresentationPage = {
      section: section.id,
      title: section.title,
      titleSegments: section.titleSegments ?? plainTitleSegments(section.title),
      trail: section.trail,
      continuation,
      body,
      oversize: Boolean(options.oversize),
      variant,
      density,
      bento: options.bento,
      split: options.split,
      accentColor: section.accentColor,
      nodeId: section.nodeId,
      roadmapItems: continuation === 0 ? section.roadmapItems : undefined,
      badges,
      summary,
      notes,
    };
    pages.push(created);
    onProgress?.(pages.length, pages.length === 1 ? created : undefined);
  };

  // Helper: test a single-page layout candidate across normal -> medium -> compact densities
  const tryFitCandidate = async (
    body: RichNode,
    extraHint: Omit<MeasureLayoutHint, 'density'>,
    allowCompact = true
  ): Promise<{ fits: boolean; height: number; density: SlideDensity }> => {
    const hNormal = await measure(body, { ...extraHint, density: 'normal' });
    signal?.throwIfAborted();
    if (hNormal <= maxBodyHeight) {
      return { fits: true, height: hNormal, density: 'normal' };
    }
    if (!supportsHint || hNormal > maxBodyHeight * 1.55) {
      return { fits: false, height: hNormal, density: 'normal' };
    }
    const hMedium = await measure(body, { ...extraHint, density: 'medium' });
    signal?.throwIfAborted();
    if (hMedium <= maxBodyHeight) {
      return { fits: true, height: hMedium, density: 'medium' };
    }
    if (allowCompact && hMedium <= maxBodyHeight * 1.28) {
      const hCompact = await measure(body, { ...extraHint, density: 'compact' });
      signal?.throwIfAborted();
      if (hCompact <= maxBodyHeight) {
        return { fits: true, height: hCompact, density: 'compact' };
      }
    }
    return { fits: false, height: hNormal, density: 'normal' };
  };

  for (const section of sections) {
    signal?.throwIfAborted();
    const hasManualBreak = section.blocks.some(b => b.type === 'horizontalRule');
    const parts = presentationParts(section.blocks);

    if (!parts.some(part => part.kind !== 'break')) {
      emitPage(section, { type: 'doc', content: [] }, 0);
      continue;
    }

    // Phase 1: Whole-section Smart 2D Archetype & Auto-Fit Evaluation (when no manual `---` break)
    if (!hasManualBreak) {
      const fullBody = mergePresentationParts(parts);
      const isFirstSlide = pages.length === 0;

      // 1A. Cover with short lead subtitle
      if (isCoverWithSubtitleCandidate(isFirstSlide, totalSections, section.blocks)) {
        const fit = await tryFitCandidate(fullBody, {}, false);
        if (fit.fits) {
          emitPage(section, fullBody, 0, { variant: 'cover', density: fit.density });
          continue;
        }
      }

      // 1B. Quarto / Presenton 2D Bento Card Grid (`H3` peers or structured bold key-point lists)
      const bentoCandidate = detectBentoLayout(section.blocks);
      if (bentoCandidate) {
        const fit = await tryFitCandidate(fullBody, { bento: bentoCandidate });
        if (fit.fits) {
          emitPage(section, fullBody, 0, {
            variant: 'bento',
            density: fit.density,
            bento: bentoCandidate,
          });
          continue;
        }
      }

      // 1C. Slidev Auto-Split Two-Column (`two-cols-header`: Narrative + Visual/Code/Diagram)
      const splitCandidate = detectSplitLayout(section.blocks);
      if (splitCandidate) {
        const fit = await tryFitCandidate(fullBody, { split: splitCandidate });
        if (fit.fits) {
          emitPage(section, fullBody, 0, {
            variant: 'split',
            density: fit.density,
            split: splitCandidate,
          });
          continue;
        }
      }

      // 1D. Single-page Whole-Section Fit (with Deckset 3-tier Auto-Fit & Statement Elevation!)
      const wholeFit = await tryFitCandidate(fullBody, {});
      if (wholeFit.fits) {
        if (
          wholeFit.density === 'normal' &&
          wholeFit.height <= maxBodyHeight * 0.46 &&
          isStatementCandidate(section.blocks)
        ) {
          emitPage(section, fullBody, 0, { variant: 'statement', density: 'spacious' });
        } else {
          emitPage(section, fullBody, 0, { density: wholeFit.density });
        }
        continue;
      }
    }

    // Phase 2: Multi-page Semantic Pagination (with Orphan-Tail Absorption)
    let start = 0;
    let continuation = 0;
    while (start < parts.length) {
      signal?.throwIfAborted();
      if (parts[start].kind === 'break') {
        start++;
        continue;
      }
      let end = parts.findIndex((part, index) => index >= start && part.kind === 'break');
      if (end < 0) end = parts.length;

      // Fast check: does the rest of this segment fit on one page?
      const restBody = mergePresentationParts(parts.slice(start, end));
      const restHeight = await measure(restBody, { density: 'normal' });
      signal?.throwIfAborted();
      if (restHeight <= maxBodyHeight) {
        const isSparseStatement =
          continuation === 0 &&
          restHeight <= maxBodyHeight * 0.46 &&
          isStatementCandidate(restBody.content ?? []);
        emitPage(section, restBody, continuation++, {
          variant: isSparseStatement ? 'statement' : undefined,
          density: isSparseStatement ? 'spacious' : 'normal',
        });
        start = end;
        continue;
      }

      // If it barely overflows (e.g. orphan tail), try absorbing into medium/compact density
      if (supportsHint && restHeight <= maxBodyHeight * 1.38) {
        const mediumHeight = await measure(restBody, { density: 'medium' });
        signal?.throwIfAborted();
        if (mediumHeight <= maxBodyHeight) {
          emitPage(section, restBody, continuation++, { density: 'medium' });
          start = end;
          continue;
        }
        if (mediumHeight <= maxBodyHeight * 1.2) {
          const compactHeight = await measure(restBody, { density: 'compact' });
          signal?.throwIfAborted();
          if (compactHeight <= maxBodyHeight) {
            emitPage(section, restBody, continuation++, { density: 'compact' });
            start = end;
            continue;
          }
        }
      }

      let low = start + 1;
      let high = end - 1;
      let best = start;
      while (low <= high) {
        const middle = Math.floor((low + high) / 2);
        const height = await measure(mergePresentationParts(parts.slice(start, middle)), {
          density: 'normal',
        });
        signal?.throwIfAborted();
        if (height <= maxBodyHeight) {
          best = middle;
          low = middle + 1;
        } else {
          high = middle - 1;
        }
      }

      while (best > start && best < end && parts[best - 1].keepNext) best--;

      // Orphan-tail check: if splitting leaves just 1-2 tiny orphan parts at the end,
      // try absorbing them with medium/compact density so we don't emit a 2-line "续页"!
      if (supportsHint && best > start && end - best <= 2) {
        const absorbFit = await tryFitCandidate(restBody, {});
        if (absorbFit.fits) {
          emitPage(section, restBody, continuation++, { density: absorbFit.density });
          start = end;
          continue;
        }
      }

      if (best === start) {
        best = start + 1;
        while (best < end && parts[best - 1].keepNext) best++;
        const singleChunkBody = mergePresentationParts(parts.slice(start, best));
        // Try compact density on oversize atomic block before declaring it oversize
        if (supportsHint) {
          const compactH = await measure(singleChunkBody, { density: 'compact' });
          signal?.throwIfAborted();
          if (compactH <= maxBodyHeight) {
            emitPage(section, singleChunkBody, continuation++, { density: 'compact' });
            start = best;
            continue;
          }
        }
        emitPage(section, singleChunkBody, continuation++, { oversize: true });
      } else {
        emitPage(section, mergePresentationParts(parts.slice(start, best)), continuation++);
      }
      start = best;
    }
  }
  return pages;
}
