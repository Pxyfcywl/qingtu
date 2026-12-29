import { descendants, visibleNodes } from './tree';
import type { MindDocument, MindNode, RichNode } from './types';
import {visibleHierarchy} from './graph';
export type Size = { width: number; height: number };
export type VisualRect = { x: number; y: number; width: number; height: number };
export type Positions = Record<string, { x: number; y: number }>;
export type LayoutData={rootId:string;nodes:Record<string,{childIds:string[];side:'left'|'right';size:Size}>};
const layoutBlockHeightCache = new WeakMap<RichNode, number>();
const renderBlockHeightCache = new WeakMap<RichNode, number>();

function countCodeLines(content: RichNode[] | undefined): number {
  if (!content || !content.length) return 1;
  let lines = 1;
  for (let i = 0; i < content.length; i++) {
    const text = content[i].text;
    if (!text) continue;
    let pos = -1;
    while ((pos = text.indexOf('\n', pos + 1)) !== -1) lines++;
  }
  return lines;
}

function sumInlineTextLength(content: RichNode[] | undefined): number {
  if (!content || !content.length) return 0;
  let total = 0;
  for (let i = 0; i < content.length; i++) {
    const text = content[i].text;
    if (text) total += text.length;
  }
  return total;
}

function blockHeight(block: RichNode, renderBounds=false): number {
  const cache = renderBounds ? renderBlockHeightCache : layoutBlockHeightCache;
  const cached = cache.get(block);
  if (cached !== undefined) return cached;

  let result: number;
  if (block.type === 'columns') {
    let maxCol = 48;
    const cols = block.content ?? [];
    for (let i = 0; i < cols.length; i++) {
      const h = blockHeight(cols[i], renderBounds);
      if (h > maxCol) maxCol = h;
    }
    result = maxCol;
  } else if (block.type === 'mathBlock') {
    result = 60;
  } else if (['image','assetImage','video'].includes(block.type)) {
    result = 160;
  } else if (renderBounds && block.type === 'codeBlock') {
    result = 24 + countCodeLines(block.content) * 20;
  } else if (block.content?.some(x => x.type !== 'text' && x.type !== 'mathInline')) {
    let sum = 0;
    for (let i = 0; i < block.content.length; i++) {
      sum += blockHeight(block.content[i], renderBounds);
    }
    result = sum;
  } else {
    const lines = Math.ceil(sumInlineTextLength(block.content) / 28);
    result = renderBounds ? 9 + Math.max(25, lines * 25) : Math.max(25, lines * 24);
  }

  cache.set(block, result);
  return result;
}
export function estimateSize(node: MindNode, root = false): Size {
  if (root) return { width: Math.max(190, Math.min(320,node.title.length * 22 + 65)), height: 68 };
  if (node.kind === 'text') return { width: Math.max(100,Math.min(320,node.title.length * 15 + 48)), height: 48 + Math.floor(node.title.length / 18)*22 };
  if (node.kind === 'pdf') {
    const width = node.preferredWidth ?? 300;
    return { width, height: node.contentCollapsed ? 56 : Math.round(width * 1.15) + 55 };
  }
  if (node.kind === 'image') {
    const width = node.preferredWidth ?? 280;
    return { width, height: node.contentCollapsed ? 56 : width * .67 };
  }
  if (node.kind !== 'card') return { width: node.preferredWidth ?? 280, height: (node.preferredWidth ?? 280)*.67 };
  return { width: node.preferredWidth ?? 432, height: node.contentCollapsed ? 56 : 90 + blockHeight(node.body) };
}
// Before the first DOM measurement, include paragraph spacing so a saved viewport
// near a long card's bottom does not cull the entire card. Layout keeps its stable
// estimates until the real dimensions arrive from ResizeObserver.
export function estimateRenderSize(node:MindNode,root=false):Size{
  const size=estimateSize(node,root);
  return !root&&node.kind==='card'&&!node.contentCollapsed?{...size,height:Math.max(size.height,90+blockHeight(node.body,true))}:size;
}
export function reorderByVisualPosition(doc: MindDocument, rects: Record<string, VisualRect>): boolean {
  let changed = false;
  const visible = visibleNodes(doc);
  const root = doc.nodes[doc.rootId];
  const rootRect = rects[doc.rootId];
  if (root && !root.childrenCollapsed && rootRect) {
    const rootCenterX = rootRect.x + rootRect.width / 2;
    for (const childId of root.childIds) {
      const child = doc.nodes[childId];
      const rect = rects[childId];
      if (!child || !rect) continue;
      const dx = rect.x + rect.width / 2 - rootCenterX;
      if (Math.abs(dx) <= 20) continue;
      const nextSide: 'left' | 'right' = dx < 0 ? 'left' : 'right';
      if (child.side !== nextSide) {
        child.side = nextSide;
        for (const descId of descendants(doc, childId)) {
          if (doc.nodes[descId]) doc.nodes[descId].side = nextSide;
        }
        changed = true;
      }
    }
  }
  for (const parent of visible) {
    if (parent.childrenCollapsed || parent.childIds.length < 2) continue;
    const indexed = parent.childIds
      .map((id, index) => ({ id, index, rect: rects[id] }))
      .filter((entry): entry is { id: string; index: number; rect: VisualRect } => !!entry.rect);
    if (indexed.length < 2) continue;
    const slots = indexed.map(entry => entry.index);
    indexed.sort((a, b) => {
      const dy = a.rect.y - b.rect.y;
      if (Math.abs(dy) > 6) return dy;
      const dCenter = (a.rect.y + a.rect.height / 2) - (b.rect.y + b.rect.height / 2);
      if (Math.abs(dCenter) > 6) return dCenter;
      return a.index - b.index;
    });
    if (indexed.some((entry, i) => parent.childIds[slots[i]] !== entry.id)) {
      const next = [...parent.childIds];
      slots.forEach((slot, i) => { next[slot] = indexed[i].id; });
      parent.childIds = next;
      changed = true;
    }
  }
  return changed;
}
export function layoutTree(doc: MindDocument, measured: Record<string, Size> = {}): Positions {
  return layoutPrepared(prepareLayout(doc,measured));
}
export function prepareLayout(doc:MindDocument,measured:Record<string,Size>={}):LayoutData{
  if(Object.values(doc.nodes).some(node=>node.extraParentIds?.length)){
    const visible=visibleHierarchy(doc);return {rootId:doc.rootId,nodes:Object.fromEntries(visible.nodes.map(node=>[node.id,{childIds:visible.children[node.id],side:node.side,size:measured[node.id]??estimateSize(node,node.id===doc.rootId)}]))};
  }
  return {rootId:doc.rootId,nodes:Object.fromEntries(visibleNodes(doc).map(node=>[node.id,{
    childIds:node.childrenCollapsed?[]:node.childIds,side:node.side,size:measured[node.id]??estimateSize(node,node.id===doc.rootId),
  }]))};
}
export function layoutPrepared(doc:LayoutData):Positions{
  const ids = new Set(Object.keys(doc.nodes));
  const size = (id: string) => doc.nodes[id].size;
  const positions: Positions = { [doc.rootId]: { x: 0, y: 0 } };
  const root = doc.nodes[doc.rootId];
  const gap = 28;
  for (const side of ['left','right'] as const) {
    const children = root.childIds.filter(id => doc.nodes[id].side === side);
    const heights = new Map<string, number>();
    const column: number[] = [];
    const childrenOf = (id: string) => doc.nodes[id].childIds.filter(x => ids.has(x));
    const measure = (id: string, depth: number): number => {
      column[depth] = Math.max(column[depth] ?? 0, size(id).width);
      const childHeights = childrenOf(id).map(x => measure(x, depth+1));
      const value = Math.max(size(id).height,childHeights.reduce((a,b) => a+b,0) + Math.max(0,childHeights.length-1)*gap);
      heights.set(id,value);
      return value;
    };
    const total = children.reduce((sum,id) => sum + measure(id,0),0) + Math.max(0,children.length-1)*gap;
    const offsets: number[] = [size(doc.rootId).width + 80];
    for (let i=1;i<column.length;i++) offsets[i] = offsets[i-1] + column[i-1]+80;
    const place = (id: string, top: number, depth: number) => {
      const nodeSize = size(id);
      positions[id] = { x: side === 'right' ? offsets[depth] : -(offsets[depth]-size(doc.rootId).width)-nodeSize.width,
        y: top + (heights.get(id)!-nodeSize.height)/2 };
      const children = childrenOf(id);
      const childTotal = children.reduce((n,c) => n+heights.get(c)!,0)+Math.max(0,children.length-1)*gap;
      let y = top+(heights.get(id)!-childTotal)/2;
      for (const child of children) { place(child,y,depth+1); y += heights.get(child)!+gap; }
    };
    let top = size(doc.rootId).height/2 - total/2;
    for (const child of children) { place(child,top,0); top += heights.get(child)!+gap; }
  }
  return positions;
}
