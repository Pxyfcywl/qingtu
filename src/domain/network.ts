import { validateBody } from './body';
import { isHtmlWidgetLanguage } from './html-widget';
import { validateSrsCardState } from './srs';
import {
  blankBody,
  uid,
  type CardBodyVariant,
  type MindDocument,
  type MindNode,
  type NetworkEdge,
  type NetworkNodeColor,
  type QuestionDifficulty,
  type QuestionMastery,
  type RichNode,
} from './types';

export const MAX_BRIEF_WORDS = 1000;
export const BRIEF_TARGET_SUFFIX = '::brief';
export const NETWORK_COLORS: readonly NetworkNodeColor[] = [
  'green',
  'orange',
  'red',
  'purple',
] as const;

const VALID_NETWORK_COLORS = new Set<string>(NETWORK_COLORS);
const VALID_DIFFICULTIES = new Set<QuestionDifficulty>(['basic', 'medium', 'deep']);
const VALID_MASTERY = new Set<QuestionMastery>(['todo', 'learning', 'mastered']);

export const NETWORK_COLOR_META: Record<
  NetworkNodeColor,
  { label: string; dot: string; border: string; tint: string }
> = {
  green: { label: '绿色', dot: '#16a34a', border: '#86efac', tint: '#f0fdf4' },
  orange: { label: '橙色', dot: '#ea580c', border: '#fdba74', tint: '#fff7ed' },
  red: { label: '红色', dot: '#dc2626', border: '#fca5a5', tint: '#fef2f2' },
  purple: { label: '紫色', dot: '#7c3aed', border: '#c4b5fd', tint: '#f5f3ff' },
};

export const MASTERY_META: Record<
  QuestionMastery,
  { symbol: '✕' | '○' | '✓'; label: string }
> = {
  todo: { symbol: '✕', label: '未理清' },
  learning: { symbol: '○', label: '能讲大意' },
  mastered: { symbol: '✓', label: '已讲透' },
};

export function isNetworkDocument(
  doc: Pick<MindDocument, 'docKind'> | null | undefined
): boolean {
  return doc?.docKind === 'network';
}

export function resolveNetworkNodeColor(
  node: Pick<MindNode, 'color' | 'difficulty'>
): NetworkNodeColor {
  if (node.difficulty === 'deep') return 'red';
  if (node.difficulty === 'medium') return 'orange';
  if (node.difficulty === 'basic') return 'green';
  if (VALID_NETWORK_COLORS.has(node.color)) {
    return node.color as NetworkNodeColor;
  }
  if (node.color === 'rose') return 'red';
  if (node.color === 'blue') return 'purple';
  return 'green';
}

export function isRichBodyMeaningful(body: RichNode | undefined): boolean {
  if (!body || !Array.isArray(body.content) || body.content.length === 0) return false;
  if (body.content.length === 1 && body.content[0].type === 'paragraph') {
    const inner = body.content[0].content;
    if (!inner || inner.length === 0) return false;
    if (
      inner.length === 1 &&
      inner[0].type === 'text' &&
      !(inner[0].text ?? '').trim()
    ) {
      return false;
    }
  }
  return true;
}

/**
 * Losslessly merges legacy `briefBody` (省流版) and `body` (完整版) into a single
 * unified `node.body` (placing `briefBody` first and appending `body` below it
 * when both have content), then clears `briefBody` and normalizes 4-color values.
 * Returns `true` if any migration change was applied.
 */
export function migrateLegacyNetworkNode(node: MindNode): boolean {
  let mutated = false;

  if (node.briefBody !== undefined) {
    const hasBrief = isRichBodyMeaningful(node.briefBody);
    const hasFull = isRichBodyMeaningful(node.body);
    if (hasBrief && hasFull) {
      node.body = {
        type: 'doc',
        content: [
          ...structuredClone(node.briefBody.content ?? []),
          { type: 'horizontalRule' },
          ...structuredClone(node.body.content ?? []),
        ],
      };
    } else if (hasBrief && !hasFull) {
      node.body = structuredClone(node.briefBody);
    }
    delete node.briefBody;
    mutated = true;
  }

  const mappedColor = resolveNetworkNodeColor(node);
  if (node.color !== mappedColor) {
    node.color = mappedColor;
    mutated = true;
  }

  if (node.difficulty !== undefined) {
    delete node.difficulty;
    mutated = true;
  }

  return mutated;
}

export function migrateLegacyNetworkDocument(doc: MindDocument): boolean {
  if (!isNetworkDocument(doc)) return false;
  let changed = false;
  for (const node of Object.values(doc.nodes)) {
    if (migrateLegacyNetworkNode(node)) changed = true;
  }
  if (ensureNetworkWorldPositions(doc)) {
    changed = true;
  }
  return changed;
}

export function isCjkCodePoint(cp: number): boolean {
  return (
    (cp >= 0x4e00 && cp <= 0x9fff) ||
    (cp >= 0x3400 && cp <= 0x4dbf) ||
    (cp >= 0xf900 && cp <= 0xfaff) ||
    (cp >= 0x20000 && cp <= 0x2ceaf) ||
    (cp >= 0x3040 && cp <= 0x30ff) ||
    (cp >= 0xac00 && cp <= 0xd7af)
  );
}

export function isWordTokenCodePoint(cp: number): boolean {
  return (
    (cp >= 0x30 && cp <= 0x39) ||
    (cp >= 0x41 && cp <= 0x5a) ||
    (cp >= 0x61 && cp <= 0x7a) ||
    cp === 0x5f ||
    (cp >= 0x00c0 && cp <= 0x024f) ||
    (cp >= 0x0370 && cp <= 0x03ff)
  );
}

export function countTextWords(text: string): number {
  if (!text) return 0;
  let words = 0;
  let inToken = false;
  for (const ch of text) {
    const cp = ch.codePointAt(0) ?? 0;
    if (isCjkCodePoint(cp)) {
      words += 1;
      inToken = false;
    } else if (isWordTokenCodePoint(cp)) {
      if (!inToken) {
        words += 1;
        inToken = true;
      }
    } else {
      inToken = false;
    }
  }
  return words;
}

export function countRichBodyWords(node: RichNode | undefined): number {
  if (!node) return 0;
  if (node.type === 'text') {
    return countTextWords(node.text ?? '');
  }
  if (node.type === 'mathInline' || node.type === 'mathBlock') {
    return countTextWords(typeof node.attrs?.latex === 'string' ? node.attrs.latex : '');
  }
  if (node.type === 'codeBlock') {
    const lang = typeof node.attrs?.language === 'string' ? node.attrs.language : undefined;
    if (isHtmlWidgetLanguage(lang)) {
      return 1;
    }
  }
  let total = 0;
  if (node.content) {
    for (let i = 0; i < node.content.length; i++) {
      total += countRichBodyWords(node.content[i]);
    }
  }
  return total;
}

export function encodeBodyTargetId(nodeId: string, variant: CardBodyVariant = 'full'): string {
  return variant === 'brief' ? `${nodeId}${BRIEF_TARGET_SUFFIX}` : nodeId;
}

export function decodeBodyTargetId(targetId: string): {
  nodeId: string;
  variant: CardBodyVariant;
} {
  if (targetId.endsWith(BRIEF_TARGET_SUFFIX)) {
    return {
      nodeId: targetId.slice(0, -BRIEF_TARGET_SUFFIX.length),
      variant: 'brief',
    };
  }
  return { nodeId: targetId, variant: 'full' };
}

export function getNodeVariantBody(node: MindNode, variant: CardBodyVariant): RichNode {
  if (variant === 'brief') {
    return node.briefBody ?? blankBody();
  }
  return node.body;
}

export function setNodeVariantBody(
  node: MindNode,
  variant: CardBodyVariant,
  nextBody: RichNode
): void {
  validateBody(nextBody);
  if (variant === 'brief') {
    const words = countRichBodyWords(nextBody);
    if (words > MAX_BRIEF_WORDS) {
      throw new Error(
        `省流版最多支持 ${MAX_BRIEF_WORDS} 词（当前 ${words} 词），请精炼核心结论或将详细内容移入完整版`
      );
    }
    node.briefBody = nextBody;
  } else {
    node.body = nextBody;
  }
}

export function edgePairKey(a: string, b: string): string {
  return a < b ? `${a}\0${b}` : `${b}\0${a}`;
}

export function validateNetworkDocument(doc: MindDocument): void {
  if (doc.schemaVersion !== 1) throw new Error('不支持此项目版本');
  if (doc.docKind !== 'network') throw new Error('知识网络文档类型无效');
  const allIds = Object.keys(doc.nodes);
  if (!allIds.length || allIds.length > 5000) throw new Error('节点数量必须为 1 至 5000');
  const root = doc.nodes[doc.rootId];
  if (!root || root.parentId !== null) throw new Error('核心事项根节点无效');

  for (const id of allIds) {
    const node = doc.nodes[id];
    if (!node || node.id !== id) throw new Error('节点标识不一致');
    if (node.kind !== 'card') throw new Error('知识网络节点必须为卡片类型');
    if (typeof node.title !== 'string' || [...node.title].length > 20000) {
      throw new Error('节点标题过长或无效');
    }
    if (node.parentId !== null || node.childIds.length > 0 || node.extraParentIds?.length) {
      throw new Error('知识网络使用自由关联边，不应包含树级父子字段');
    }
    if (!Number.isFinite(node.position.x) || !Number.isFinite(node.position.y)) {
      throw new Error('节点位置无效');
    }
    if (node.difficulty !== undefined && !VALID_DIFFICULTIES.has(node.difficulty)) {
      throw new Error('问题难度等级无效');
    }
    if (node.mastery !== undefined && !VALID_MASTERY.has(node.mastery)) {
      throw new Error('掌握状态无效');
    }
    if (
      node.createdAt !== undefined &&
      (!Number.isFinite(node.createdAt) || node.createdAt < 0)
    ) {
      throw new Error('节点创建时间无效');
    }
    validateSrsCardState(node.srs);
    validateBody(node.body);
    if (node.briefBody !== undefined) {
      validateBody(node.briefBody);
    }
  }

  const edges = doc.networkEdges ?? [];
  if (!Array.isArray(edges) || edges.length > 20000) {
    throw new Error('知识网络连线数量超限');
  }
  const seenEdgeIds = new Set<string>();
  const seenPairs = new Set<string>();
  for (const edge of edges) {
    if (!edge || typeof edge.id !== 'string' || !edge.id || edge.id.length >= 128) {
      throw new Error('连线标识无效');
    }
    if (seenEdgeIds.has(edge.id)) throw new Error('存在重复的连线标识');
    seenEdgeIds.add(edge.id);
    if (
      typeof edge.source !== 'string' ||
      typeof edge.target !== 'string' ||
      !doc.nodes[edge.source] ||
      !doc.nodes[edge.target] ||
      edge.source === edge.target
    ) {
      throw new Error('连线端点无效或自环');
    }
    const pair = edgePairKey(edge.source, edge.target);
    if (seenPairs.has(pair)) throw new Error('同一对节点之间已存在连线');
    seenPairs.add(pair);
    if (
      edge.label !== undefined &&
      (typeof edge.label !== 'string' || [...edge.label].length > 120)
    ) {
      throw new Error('连线关系标签过长或无效');
    }
  }
}

export function newNetworkDocument(title = '未命名知识网络'): MindDocument {
  const root: MindNode = {
    id: uid(),
    kind: 'card',
    parentId: null,
    childIds: [],
    title,
    body: blankBody(),
    mastery: 'todo',
    contentCollapsed: false,
    childrenCollapsed: false,
    side: 'right',
    color: 'green',
    position: { x: 0, y: 0 },
  };
  return {
    id: uid(),
    schemaVersion: 1,
    docKind: 'network',
    title,
    rootId: root.id,
    revision: 0,
    layoutMode: 'auto',
    viewport: { x: 0, y: 0, zoom: 1 },
    nodes: { [root.id]: root },
    networkEdges: [],
    updatedAt: Date.now(),
  };
}

export function connectNetworkNodes(
  doc: MindDocument,
  sourceId: string,
  targetId: string,
  label?: string
): string {
  if (!isNetworkDocument(doc)) throw new Error('当前文档不是知识网络');
  if (!doc.nodes[sourceId] || !doc.nodes[targetId]) throw new Error('关联节点不存在');
  if (sourceId === targetId) throw new Error('节点不能与自身建立关联');
  const edges = (doc.networkEdges ??= []);
  const pair = edgePairKey(sourceId, targetId);
  const existing = edges.find(e => edgePairKey(e.source, e.target) === pair);
  const cleanLabel = label?.trim() ? [...label.trim()].slice(0, 120).join('') : undefined;
  if (existing) {
    if (label !== undefined) {
      if (cleanLabel) existing.label = cleanLabel;
      else delete existing.label;
    }
    return existing.id;
  }
  if (edges.length >= 20000) throw new Error('知识网络连线数量已达上限');
  const edge: NetworkEdge = {
    id: uid(),
    source: sourceId,
    target: targetId,
    ...(cleanLabel ? { label: cleanLabel } : {}),
  };
  edges.push(edge);
  validateNetworkDocument(doc);
  return edge.id;
}

export function disconnectNetworkEdge(doc: MindDocument, edgeId: string): void {
  if (!doc.networkEdges) return;
  doc.networkEdges = doc.networkEdges.filter(edge => edge.id !== edgeId);
}

export function updateNetworkEdgeLabel(doc: MindDocument, edgeId: string, label: string): void {
  const edge = doc.networkEdges?.find(item => item.id === edgeId);
  if (!edge) return;
  const clean = [...label.trim()].slice(0, 120).join('');
  if (clean) edge.label = clean;
  else delete edge.label;
}

export function addQuestionNode(
  doc: MindDocument,
  fromNodeId?: string,
  options: {
    title?: string;
    color?: NetworkNodeColor;
    edgeLabel?: string;
    position?: { x: number; y: number };
  } = {}
): string {
  if (!isNetworkDocument(doc)) throw new Error('当前文档不是知识网络');
  const count = Object.keys(doc.nodes).length;
  if (count >= 5000) throw new Error('最多支持 5000 个节点');
  ensureNetworkWorldPositions(doc);
  const anchorId = fromNodeId && doc.nodes[fromNodeId] ? fromNodeId : doc.rootId;
  const color: NetworkNodeColor = options.color ?? 'green';
  const pos = options.position ?? findOpenHoneycombSlot(doc, anchorId);
  const node: MindNode = {
    id: uid(),
    kind: 'card',
    parentId: null,
    childIds: [],
    title: options.title?.trim() || '新问题：这里的具体含义与变化是什么？',
    body: blankBody(),
    mastery: 'todo',
    createdAt: Date.now(),
    contentCollapsed: false,
    childrenCollapsed: false,
    side: 'right',
    color,
    position: { x: Math.round(pos.x), y: Math.round(pos.y) },
  };
  doc.nodes[node.id] = node;
  connectNetworkNodes(doc, anchorId, node.id, options.edgeLabel);
  return node.id;
}

export function removeNetworkNode(doc: MindDocument, nodeId: string): void {
  if (!isNetworkDocument(doc)) throw new Error('当前文档不是知识网络');
  if (nodeId === doc.rootId) throw new Error('核心事项起点不能删除，可直接修改标题或内容');
  if (!doc.nodes[nodeId]) return;
  delete doc.nodes[nodeId];
  if (doc.networkEdges) {
    doc.networkEdges = doc.networkEdges.filter(
      edge => edge.source !== nodeId && edge.target !== nodeId
    );
  }
  validateNetworkDocument(doc);
}

// ---- Top-Left Directory Tree Builder (Cycle-Safe BFS Spanning Tree from Core Action Root) ----

export interface NetworkTreeItem {
  id: string;
  parentId: string | null;
  depth: number;
  childIds: string[];
  isOrphan: boolean;
}

export interface NetworkDirectoryTree {
  rootId: string;
  itemsById: Record<string, NetworkTreeItem>;
  orphanIds: string[];
}

export function buildNetworkDirectoryTree(doc: MindDocument): NetworkDirectoryTree {
  const adj = buildNetworkAdjacency(doc);
  const itemsById: Record<string, NetworkTreeItem> = {};
  const visited = new Set<string>();

  if (doc.nodes[doc.rootId]) {
    visited.add(doc.rootId);
    itemsById[doc.rootId] = {
      id: doc.rootId,
      parentId: null,
      depth: 0,
      childIds: [],
      isOrphan: false,
    };
    const queue = [doc.rootId];
    while (queue.length > 0) {
      const current = queue.shift()!;
      const curItem = itemsById[current];
      for (const { neighborId } of adj[current] ?? []) {
        if (!visited.has(neighborId) && doc.nodes[neighborId]) {
          visited.add(neighborId);
          curItem.childIds.push(neighborId);
          itemsById[neighborId] = {
            id: neighborId,
            parentId: current,
            depth: curItem.depth + 1,
            childIds: [],
            isOrphan: false,
          };
          queue.push(neighborId);
        }
      }
    }
  }

  const orphanIds: string[] = [];
  for (const id of Object.keys(doc.nodes)) {
    if (!visited.has(id)) {
      visited.add(id);
      orphanIds.push(id);
      itemsById[id] = {
        id,
        parentId: null,
        depth: 0,
        childIds: [],
        isOrphan: true,
      };
    }
  }

  return {
    rootId: doc.rootId,
    itemsById,
    orphanIds,
  };
}

// ---- Type ② Concentric Dual-Ring 2-Hop Ego Graph Layout & Previous-Node Red Trail ----

export interface ConcentricNodePlacement {
  id: string;
  hop: 0 | 1 | 2;
  x: number;
  y: number;
  angle: number;
  hiddenDeeperCount: number;
  isRootAnchor: boolean;
}

export interface ConcentricNeighborhood {
  focusId: string;
  placements: ConcentricNodePlacement[];
  placementById: Record<string, ConcentricNodePlacement>;
  visibleEdges: NetworkEdge[];
  innerRadiusX: number;
  innerRadiusY: number;
  outerRadiusX: number;
  outerRadiusY: number;
  hiddenTotalCount: number;
  disconnectedIds: string[];
  adjacency: Record<string, { neighborId: string; edge: NetworkEdge }[]>;
}

export function buildNetworkAdjacency(
  doc: MindDocument
): Record<string, { neighborId: string; edge: NetworkEdge }[]> {
  const adj: Record<string, { neighborId: string; edge: NetworkEdge }[]> = {};
  for (const id of Object.keys(doc.nodes)) adj[id] = [];
  for (const edge of doc.networkEdges ?? []) {
    if (adj[edge.source] && adj[edge.target]) {
      adj[edge.source].push({ neighborId: edge.target, edge });
      adj[edge.target].push({ neighborId: edge.source, edge });
    }
  }
  return adj;
}

/**
 * Computes which visible edges form the shortest return trail from `focusId`
 * back to `prevFocusId` (so the user can immediately spot the red line leading
 * back to the question they clicked from). If `prevFocusId` is visible in the
 * 2-hop window, returns the set of edge IDs on that shortest visible path; if
 * `prevFocusId` was jumped to non-locally (e.g. from the directory tree) and is
 * not within 2 hops, returns an empty set (`directGuideNeeded: false` unless
 * visible).
 */
export function resolvePreviousFocusTrail(
  neighborhood: ConcentricNeighborhood,
  prevFocusId: string | null | undefined
): {
  redEdgeIds: Set<string>;
  isPrevVisible: boolean;
  needsVirtualRedArc: boolean;
} {
  const redEdgeIds = new Set<string>();
  if (
    !prevFocusId ||
    prevFocusId === neighborhood.focusId ||
    !neighborhood.placementById[prevFocusId]
  ) {
    return { redEdgeIds, isPrevVisible: false, needsVirtualRedArc: false };
  }

  // BFS restricted to visible nodes in the 2-hop neighborhood
  const visibleAdj: Record<string, { to: string; edgeId: string }[]> = {};
  for (const p of neighborhood.placements) visibleAdj[p.id] = [];
  for (const edge of neighborhood.visibleEdges) {
    if (visibleAdj[edge.source] && visibleAdj[edge.target]) {
      visibleAdj[edge.source].push({ to: edge.target, edgeId: edge.id });
      visibleAdj[edge.target].push({ to: edge.source, edgeId: edge.id });
    }
  }

  const parentStep = new Map<string, { from: string; edgeId: string }>();
  const visited = new Set<string>([neighborhood.focusId]);
  const queue = [neighborhood.focusId];

  while (queue.length > 0) {
    const cur = queue.shift()!;
    if (cur === prevFocusId) break;
    for (const step of visibleAdj[cur] ?? []) {
      if (!visited.has(step.to)) {
        visited.add(step.to);
        parentStep.set(step.to, { from: cur, edgeId: step.edgeId });
        queue.push(step.to);
      }
    }
  }

  if (parentStep.has(prevFocusId)) {
    let cursor = prevFocusId;
    while (cursor !== neighborhood.focusId) {
      const step = parentStep.get(cursor);
      if (!step) break;
      redEdgeIds.add(step.edgeId);
      cursor = step.from;
    }
    return { redEdgeIds, isPrevVisible: true, needsVirtualRedArc: false };
  }

  return { redEdgeIds, isPrevVisible: true, needsVirtualRedArc: true };
}

function normalizeAngle(rad: number): number {
  let a = rad % (Math.PI * 2);
  if (a < -Math.PI) a += Math.PI * 2;
  if (a > Math.PI) a -= Math.PI * 2;
  return a;
}

export function computeConcentricNeighborhood(
  doc: MindDocument,
  requestedFocusId?: string | null,
  maxHops: 1 | 2 = 2
): ConcentricNeighborhood {
  const focusId =
    requestedFocusId && doc.nodes[requestedFocusId] ? requestedFocusId : doc.rootId;
  const adj = buildNetworkAdjacency(doc);

  const hopMap = new Map<string, 0 | 1 | 2>();
  hopMap.set(focusId, 0);
  const queue: string[] = [focusId];

  while (queue.length > 0) {
    const current = queue.shift()!;
    const d = hopMap.get(current)!;
    if (d >= maxHops) continue;
    for (const { neighborId } of adj[current] ?? []) {
      if (!hopMap.has(neighborId)) {
        hopMap.set(neighborId, (d + 1) as 1 | 2);
        queue.push(neighborId);
      }
    }
  }

  const disconnectedIds = Object.keys(doc.nodes).filter(
    id => id !== doc.rootId && (adj[id]?.length ?? 0) === 0 && id !== focusId
  );

  const hiddenDeeper = (id: string): number => {
    let count = 0;
    for (const { neighborId } of adj[id] ?? []) {
      if (!hopMap.has(neighborId)) count += 1;
    }
    return count;
  };

  const ring1Ids: string[] = [];
  const ring2Ids: string[] = [];
  for (const [id, hop] of hopMap.entries()) {
    if (hop === 1) ring1Ids.push(id);
    else if (hop === 2) ring2Ids.push(id);
  }

  ring1Ids.sort((a, b) => {
    if (a === doc.rootId) return -1;
    if (b === doc.rootId) return 1;
    return 0;
  });

  const n1 = ring1Ids.length;
  const n2 = ring2Ids.length;
  const innerBase = Math.max(230, (n1 * 164) / (Math.PI * 2));
  const innerRadiusX = Math.round(innerBase * 1.18);
  const innerRadiusY = Math.round(innerBase * 0.92);

  const outerBase = Math.max(innerBase + 215, (n2 * 156) / (Math.PI * 2));
  const outerRadiusX = Math.round(outerBase * 1.18);
  const outerRadiusY = Math.round(outerBase * 0.92);

  const placements: ConcentricNodePlacement[] = [];
  const placementById: Record<string, ConcentricNodePlacement> = {};

  const centerPlacement: ConcentricNodePlacement = {
    id: focusId,
    hop: 0,
    x: 0,
    y: 0,
    angle: 0,
    hiddenDeeperCount: hiddenDeeper(focusId),
    isRootAnchor: focusId === doc.rootId,
  };
  placements.push(centerPlacement);
  placementById[focusId] = centerPlacement;

  const ring1Angles = new Map<string, number>();
  for (let i = 0; i < n1; i++) {
    const id = ring1Ids[i];
    const angle = normalizeAngle(-Math.PI / 2 + (i / n1) * Math.PI * 2);
    ring1Angles.set(id, angle);
    const p: ConcentricNodePlacement = {
      id,
      hop: 1,
      x: Math.round(Math.cos(angle) * innerRadiusX),
      y: Math.round(Math.sin(angle) * innerRadiusY),
      angle,
      hiddenDeeperCount: hiddenDeeper(id),
      isRootAnchor: id === doc.rootId,
    };
    placements.push(p);
    placementById[id] = p;
  }

  if (n2 > 0) {
    const desired = ring2Ids.map((id, idx) => {
      let sinSum = 0;
      let cosSum = 0;
      let hits = 0;
      for (const { neighborId } of adj[id] ?? []) {
        const a1 = ring1Angles.get(neighborId);
        if (a1 !== undefined) {
          sinSum += Math.sin(a1);
          cosSum += Math.cos(a1);
          hits += 1;
        }
      }
      const ideal =
        hits > 0
          ? Math.atan2(sinSum, cosSum)
          : normalizeAngle(-Math.PI / 2 + (idx / n2) * Math.PI * 2);
      return { id, ideal };
    });

    desired.sort((a, b) => a.ideal - b.ideal);

    const minSep = Math.min((Math.PI * 2) / n2, 0.36);
    const angles = desired.map(item => item.ideal);
    for (let pass = 0; pass < 6; pass++) {
      for (let i = 0; i < n2; i++) {
        const j = (i + 1) % n2;
        let diff = angles[j] - angles[i];
        if (j === 0) diff += Math.PI * 2;
        if (diff < minSep) {
          const push = (minSep - diff) * 0.5;
          angles[i] -= push;
          angles[j] += push;
        }
      }
    }

    for (let i = 0; i < n2; i++) {
      const id = desired[i].id;
      const angle = normalizeAngle(angles[i]);
      const p: ConcentricNodePlacement = {
        id,
        hop: 2,
        x: Math.round(Math.cos(angle) * outerRadiusX),
        y: Math.round(Math.sin(angle) * outerRadiusY),
        angle,
        hiddenDeeperCount: hiddenDeeper(id),
        isRootAnchor: id === doc.rootId,
      };
      placements.push(p);
      placementById[id] = p;
    }
  }

  const visibleEdges = (doc.networkEdges ?? []).filter(
    edge => hopMap.has(edge.source) && hopMap.has(edge.target)
  );

  return {
    focusId,
    placements,
    placementById,
    visibleEdges,
    innerRadiusX,
    innerRadiusY,
    outerRadiusX,
    outerRadiusY,
    hiddenTotalCount: Math.max(0, Object.keys(doc.nodes).length - placements.length),
    disconnectedIds,
    adjacency: adj,
  };
}

export interface RadarPoint {
  id: string;
  nx: number;
  ny: number;
}

export function computeGlobalRadarLayout(doc: MindDocument): Record<string, RadarPoint> {
  const nodes = Object.values(doc.nodes);
  if (!nodes.length) return {};
  if (nodes.length === 1) {
    return { [nodes[0].id]: { id: nodes[0].id, nx: 0.5, ny: 0.5 } };
  }

  // If world honeycomb positions are populated, project true spatial positions onto radar!
  let minX = Infinity,
    maxX = -Infinity,
    minY = Infinity,
    maxY = -Infinity;
  for (const n of nodes) {
    if (n.position.x < minX) minX = n.position.x;
    if (n.position.x > maxX) maxX = n.position.x;
    if (n.position.y < minY) minY = n.position.y;
    if (n.position.y > maxY) maxY = n.position.y;
  }
  const spanX = maxX - minX;
  const spanY = maxY - minY;
  if (spanX > 10 || spanY > 10) {
    const pad = 0.12;
    const usable = 1 - pad * 2;
    const scale = Math.max(spanX, spanY * 1.35, 1);
    const midX = (minX + maxX) * 0.5;
    const midY = (minY + maxY) * 0.5;
    const out: Record<string, RadarPoint> = {};
    for (const n of nodes) {
      const nx = Math.max(0.08, Math.min(0.92, 0.5 + ((n.position.x - midX) / scale) * usable));
      const ny = Math.max(
        0.1,
        Math.min(0.9, 0.5 + (((n.position.y - midY) * 1.35) / scale) * usable)
      );
      out[n.id] = { id: n.id, nx, ny };
    }
    return out;
  }

  const adj = buildNetworkAdjacency(doc);
  const allIds = Object.keys(doc.nodes);
  const shellByNode = new Map<string, number>();
  const shells: string[][] = [];

  if (doc.nodes[doc.rootId]) {
    shellByNode.set(doc.rootId, 0);
    shells.push([doc.rootId]);
    const q = [doc.rootId];
    while (q.length > 0) {
      const u = q.shift()!;
      const d = shellByNode.get(u)!;
      for (const { neighborId } of adj[u] ?? []) {
        if (!shellByNode.has(neighborId)) {
          shellByNode.set(neighborId, d + 1);
          (shells[d + 1] ??= []).push(neighborId);
          q.push(neighborId);
        }
      }
    }
  }

  const unreached = allIds.filter(id => !shellByNode.has(id));
  if (unreached.length) shells.push(unreached);

  const maxShell = Math.max(1, shells.length - 1);
  const out: Record<string, RadarPoint> = {};
  for (let s = 0; s < shells.length; s++) {
    const group = shells[s];
    if (s === 0 && group.length === 1) {
      out[group[0]] = { id: group[0], nx: 0.5, ny: 0.5 };
      continue;
    }
    const r = 0.14 + (s / maxShell) * 0.34;
    for (let i = 0; i < group.length; i++) {
      const ang = -Math.PI / 2 + (i / group.length) * Math.PI * 2 + s * 0.35;
      out[group[i]] = {
        id: group[i],
        nx: 0.5 + Math.cos(ang) * r * 1.08,
        ny: 0.5 + Math.sin(ang) * r * 0.96,
      };
    }
  }
  return out;
}

// ---- Spatially Stable Axial Honeycomb World Layout & Panning Spotlight Fog-of-War ----

export const HONEYCOMB_DX = 248;
export const HONEYCOMB_DY = 124;

/**
 * Exact Liang-Barsky check: returns true if the interior [0.10, 0.90] of segment A->B
 * slices through an obstacle card's padded bounding box [ox - halfW, ox + halfW] x [oy - halfH, oy + halfH].
 */
export function segmentHitsCardBox(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  ox: number,
  oy: number,
  halfW = 104,
  halfH = 47
): boolean {
  const dx = bx - ax;
  const dy = by - ay;
  let t0 = 0.1;
  let t1 = 0.9;

  const clip = (p: number, q: number): boolean => {
    if (Math.abs(p) < 1e-6) return q >= 0;
    const r = q / p;
    if (p < 0) {
      if (r > t1) return false;
      if (r > t0) t0 = r;
    } else {
      if (r < t0) return false;
      if (r < t1) t1 = r;
    }
    return true;
  };

  return (
    clip(-dx, ax - (ox - halfW)) &&
    clip(dx, ox + halfW - ax) &&
    clip(-dy, ay - (oy - halfH)) &&
    clip(dy, oy + halfH - ay) &&
    t0 <= t1
  );
}

export interface RoutedNetworkEdge {
  path: string;
  labelX: number;
  labelY: number;
  curved: boolean;
}

/**
 * Routes an edge between `a` and `b`: uses a straight line when unobstructed, or
 * smoothly arches around any intermediate obstacle card(s) so an edge never hides behind
 * an unrelated middle card (preventing false "0层 -> 2层 -> 1层" collinear illusions).
 */
export function buildObstacleAvoidingEdgePath(
  a: { x: number; y: number },
  b: { x: number; y: number },
  obstacles: readonly { x: number; y: number }[]
): RoutedNetworkEdge {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.hypot(dx, dy);
  if (len < 24 || obstacles.length === 0) {
    return {
      path: `M ${a.x} ${a.y} L ${b.x} ${b.y}`,
      labelX: (a.x + b.x) * 0.5,
      labelY: (a.y + b.y) * 0.5,
      curved: false,
    };
  }

  let hasCollision = false;
  for (let i = 0; i < obstacles.length; i++) {
    const obs = obstacles[i];
    if (segmentHitsCardBox(a.x, a.y, b.x, b.y, obs.x, obs.y, 104, 47)) {
      hasCollision = true;
      break;
    }
  }
  if (!hasCollision) {
    return {
      path: `M ${a.x} ${a.y} L ${b.x} ${b.y}`,
      labelX: (a.x + b.x) * 0.5,
      labelY: (a.y + b.y) * 0.5,
      curved: false,
    };
  }

  // Canonical normal oriented upward (ny < 0, or nx < 0 when vertical) so curve direction is order-invariant
  let nx = -dy / len;
  let ny = dx / len;
  if (ny > 0 || (Math.abs(ny) < 1e-6 && nx > 0)) {
    nx = -nx;
    ny = -ny;
  }

  const mags = [80, 108, 138, 172, 210];
  let bestC1 = { x: a.x + dx * 0.22 + nx * 80, y: a.y + dy * 0.22 + ny * 80 };
  let bestC2 = { x: a.x + dx * 0.78 + nx * 80, y: a.y + dy * 0.78 + ny * 80 };
  let bestPenalty = Infinity;
  let bestClearance = -Infinity;

  for (const mag of mags) {
    let foundCleanAtMag = false;
    for (const side of [1, -1] as const) {
      const H = side * mag;
      const c1x = a.x + dx * 0.22 + nx * H;
      const c1y = a.y + dy * 0.22 + ny * H;
      const c2x = a.x + dx * 0.78 + nx * H;
      const c2y = a.y + dy * 0.78 + ny * H;

      let penalty = 0;
      let minClearance = Infinity;

      for (let k = 0; k <= 15; k++) {
        const t = 0.08 + (k / 15) * 0.84;
        const mt = 1 - t;
        const px =
          mt * mt * mt * a.x +
          3 * mt * mt * t * c1x +
          3 * mt * t * t * c2x +
          t * t * t * b.x;
        const py =
          mt * mt * mt * a.y +
          3 * mt * mt * t * c1y +
          3 * mt * t * t * c2y +
          t * t * t * b.y;

        for (let i = 0; i < obstacles.length; i++) {
          const obs = obstacles[i];
          const adx = Math.abs(px - obs.x);
          const ady = Math.abs(py - obs.y);
          if (adx < 103 && ady < 46) {
            penalty += 1 - Math.max(adx / 103, ady / 46) + 0.25;
            minClearance = 0;
          } else {
            const clear = Math.hypot(Math.max(0, adx - 98), Math.max(0, ady - 42));
            if (clear < minClearance) minClearance = clear;
          }
        }
      }

      if (
        penalty < bestPenalty - 1e-6 ||
        (Math.abs(penalty - bestPenalty) <= 1e-6 && minClearance > bestClearance)
      ) {
        bestPenalty = penalty;
        bestClearance = minClearance;
        bestC1 = { x: c1x, y: c1y };
        bestC2 = { x: c2x, y: c2y };
      }
      if (penalty === 0) foundCleanAtMag = true;
    }
    if (foundCleanAtMag && bestPenalty === 0) break;
  }

  const midX = 0.125 * a.x + 0.375 * bestC1.x + 0.375 * bestC2.x + 0.125 * b.x;
  const midY = 0.125 * a.y + 0.375 * bestC1.y + 0.375 * bestC2.y + 0.125 * b.y;

  return {
    path: `M ${a.x} ${a.y} C ${Math.round(bestC1.x)} ${Math.round(bestC1.y)}, ${Math.round(bestC2.x)} ${Math.round(bestC2.y)}, ${b.x} ${b.y}`,
    labelX: midX,
    labelY: midY,
    curved: true,
  };
}

const HEX_RING_DIRECTIONS: readonly [number, number][] = [
  [1, 0],
  [0, 1],
  [-1, 1],
  [-1, 0],
  [0, -1],
  [1, -1],
];

export function axialToWorld(q: number, r: number): { x: number; y: number } {
  return {
    x: Math.round(HONEYCOMB_DX * (q + r * 0.5)),
    y: Math.round(HONEYCOMB_DY * r),
  };
}

export interface HoneycombSlot {
  q: number;
  r: number;
  ring: number;
  x: number;
  y: number;
}

export function buildHoneycombSlots(maxRing = 18): HoneycombSlot[] {
  const slots: HoneycombSlot[] = [{ q: 0, r: 0, ring: 0, x: 0, y: 0 }];
  for (let ring = 1; ring <= maxRing; ring++) {
    let q = -ring;
    let r = ring;
    // Start at (-ring, ring)? Let's verify standard axial ring walk:
    // Starting at HEX_RING_DIRECTIONS[4] * ring = (0, -ring), walking 6 directions!
    q = HEX_RING_DIRECTIONS[4][0] * ring;
    r = HEX_RING_DIRECTIONS[4][1] * ring;
    for (let side = 0; side < 6; side++) {
      const [dq, dr] = HEX_RING_DIRECTIONS[side];
      for (let step = 0; step < ring; step++) {
        const pt = axialToWorld(q, r);
        slots.push({ q, r, ring, x: pt.x, y: pt.y });
        q += dq;
        r += dr;
      }
    }
  }
  return slots;
}

function isPositionFree(
  x: number,
  y: number,
  occupied: readonly { x: number; y: number }[]
): boolean {
  for (let i = 0; i < occupied.length; i++) {
    if (Math.abs(occupied[i].x - x) < 198 && Math.abs(occupied[i].y - y) < 94) {
      return false;
    }
  }
  return true;
}

export function needsInitialHoneycombLayout(doc: MindDocument): boolean {
  if (!isNetworkDocument(doc)) return false;
  const nodes = Object.values(doc.nodes);
  if (nodes.length <= 1) return false;
  let zeroCount = 0;
  for (const n of nodes) {
    if (Math.abs(n.position.x) < 1 && Math.abs(n.position.y) < 1) {
      zeroCount += 1;
      if (zeroCount >= 2) return true;
    }
  }
  return false;
}

export function ensureNetworkWorldPositions(doc: MindDocument): boolean {
  if (!needsInitialHoneycombLayout(doc)) return false;
  layoutNetworkHoneycomb(doc);
  return true;
}

export function layoutNetworkHoneycomb(doc: MindDocument): void {
  if (!isNetworkDocument(doc)) return;
  const allIds = Object.keys(doc.nodes);
  if (!allIds.length) return;

  const adj = buildNetworkAdjacency(doc);
  const maxRing = Math.max(8, Math.ceil(Math.sqrt(allIds.length)) + 6);
  const slots = buildHoneycombSlots(maxRing);
  const usedSlotIndices = new Set<number>([0]);
  const placedCoords = new Map<string, { x: number; y: number }>();

  const root = doc.nodes[doc.rootId] ?? doc.nodes[allIds[0]];
  root.position = { x: 0, y: 0 };
  placedCoords.set(root.id, { x: 0, y: 0 });

  // BFS order from root, followed by disconnected components
  const bfsOrder: { id: string; depth: number }[] = [];
  const seen = new Set<string>([root.id]);
  const queue: { id: string; depth: number }[] = [{ id: root.id, depth: 0 }];
  while (queue.length > 0) {
    const cur = queue.shift()!;
    for (const { neighborId } of adj[cur.id] ?? []) {
      if (!seen.has(neighborId) && doc.nodes[neighborId]) {
        seen.add(neighborId);
        const item = { id: neighborId, depth: cur.depth + 1 };
        bfsOrder.push(item);
        queue.push(item);
      }
    }
  }
  for (const id of allIds) {
    if (!seen.has(id)) {
      seen.add(id);
      bfsOrder.push({ id, depth: 3 });
    }
  }

  let ring1Counter = 0;
  const ring1Total = Math.max(1, bfsOrder.filter(item => item.depth === 1).length);

  for (const { id, depth } of bfsOrder) {
    const placedNeighbors: { x: number; y: number }[] = [];
    for (const { neighborId } of adj[id] ?? []) {
      const p = placedCoords.get(neighborId);
      if (p) placedNeighbors.push(p);
    }

    let targetX = 0;
    let targetY = 0;
    if (depth === 1) {
      const ang = -Math.PI / 2 + (ring1Counter / ring1Total) * Math.PI * 2;
      ring1Counter += 1;
      targetX = Math.cos(ang) * HONEYCOMB_DX;
      targetY = Math.sin(ang) * HONEYCOMB_DY * 1.15;
    } else if (placedNeighbors.length > 0) {
      let sx = 0;
      let sy = 0;
      for (const p of placedNeighbors) {
        sx += p.x;
        sy += p.y;
      }
      const cx = sx / placedNeighbors.length;
      const cy = sy / placedNeighbors.length;
      const norm = Math.hypot(cx, cy);
      if (norm > 12) {
        targetX = cx + (cx / norm) * HONEYCOMB_DX * 0.92;
        targetY = cy + (cy / norm) * HONEYCOMB_DY * 0.95;
      } else {
        targetX = cx + HONEYCOMB_DX;
        targetY = cy;
      }
    } else {
      const ang = (placedCoords.size * 2.39996) % (Math.PI * 2); // golden angle for orphans
      targetX = Math.cos(ang) * HONEYCOMB_DX * 2.6;
      targetY = Math.sin(ang) * HONEYCOMB_DY * 2.6;
    }

    const minPreferredRing = Math.min(maxRing - 1, Math.max(1, depth));
    const placedAll = [...placedCoords.entries()];
    let bestIdx = -1;
    let bestScore = Infinity;
    for (let i = 1; i < slots.length; i++) {
      if (usedSlotIndices.has(i)) continue;
      const s = slots[i];
      const dist = Math.hypot(s.x - targetX, (s.y - targetY) * 1.15);
      const inwardPenalty = s.ring < minPreferredRing ? (minPreferredRing - s.ring) * 140 : 0;
      let sightlinePenalty = 0;
      for (const nb of placedNeighbors) {
        for (const [, op] of placedAll) {
          if ((op.x === nb.x && op.y === nb.y) || (op.x === s.x && op.y === s.y)) continue;
          if (segmentHitsCardBox(nb.x, nb.y, s.x, s.y, op.x, op.y, 104, 47)) {
            sightlinePenalty += 520;
          }
        }
      }
      const score = dist + inwardPenalty + sightlinePenalty;
      if (score < bestScore) {
        bestScore = score;
        bestIdx = i;
      }
    }

    const chosen =
      bestIdx >= 0
        ? { x: slots[bestIdx].x, y: slots[bestIdx].y }
        : { x: Math.round(targetX), y: Math.round(targetY) };
    if (bestIdx >= 0) usedSlotIndices.add(bestIdx);
    doc.nodes[id].position = chosen;
    placedCoords.set(id, chosen);
  }
}

export function findOpenHoneycombSlot(
  doc: MindDocument,
  anchorId: string
): { x: number; y: number } {
  const anchor = doc.nodes[anchorId] ?? doc.nodes[doc.rootId];
  const ax = anchor?.position.x ?? 0;
  const ay = anchor?.position.y ?? 0;
  const occupied = Object.values(doc.nodes).map(n => n.position);
  const adj = buildNetworkAdjacency(doc);
  const siblingCoords = (adj[anchorId] ?? [])
    .map(item => doc.nodes[item.neighborId]?.position)
    .filter((p): p is { x: number; y: number } => Boolean(p));

  const anchorNorm = Math.hypot(ax, ay);
  const outUx = anchorNorm > 20 ? ax / anchorNorm : 0;
  const outUy = anchorNorm > 20 ? ay / anchorNorm : -1;

  const localOffsets = buildHoneycombSlots(14);
  let fallbackBest: { x: number; y: number } | null = null;
  let fallbackBestScore = -Infinity;

  for (let ring = 1; ring <= 14; ring++) {
    let cleanBest: { x: number; y: number } | null = null;
    let cleanBestScore = -Infinity;
    for (const slot of localOffsets) {
      if (slot.ring !== ring) continue;
      const cx = ax + slot.x;
      const cy = ay + slot.y;
      if (!isPositionFree(cx, cy, occupied)) continue;

      let obstructions = 0;
      for (let i = 0; i < occupied.length; i++) {
        const op = occupied[i];
        if (Math.abs(op.x - ax) < 2 && Math.abs(op.y - ay) < 2) continue;
        if (segmentHitsCardBox(ax, ay, cx, cy, op.x, op.y, 104, 47)) {
          obstructions += 1;
        }
      }

      const dLen = Math.max(1, Math.hypot(slot.x, slot.y));
      const outwardDot = (slot.x / dLen) * outUx + (slot.y / dLen) * outUy;
      let minSiblingDist = 600;
      for (const sib of siblingCoords) {
        const sd = Math.hypot(cx - sib.x, cy - sib.y);
        if (sd < minSiblingDist) minSiblingDist = sd;
      }
      const baseScore =
        (anchorNorm > 20 ? outwardDot * 120 : 0) +
        Math.min(420, minSiblingDist) * 0.45 -
        ring * 28;
      const score = baseScore - obstructions * 900;

      if (obstructions === 0 && score > cleanBestScore) {
        cleanBestScore = score;
        cleanBest = { x: cx, y: cy };
      }
      if (score > fallbackBestScore) {
        fallbackBestScore = score;
        fallbackBest = { x: cx, y: cy };
      }
    }
    if (cleanBest) return cleanBest;
  }

  return fallbackBest ?? { x: ax + HONEYCOMB_DX, y: ay };
}

export type SpotlightVisibilityTier =
  | 'center'
  | 'clear'
  | 'fade3'
  | 'fade4'
  | 'hidden'
  | 'pinned'
  | 'link';

export interface SpotlightNodeState {
  id: string;
  hop: number | null;
  tier: SpotlightVisibilityTier;
  opacity: number;
  dashed: boolean;
  visible: boolean;
  isCenter: boolean;
  isPinned: boolean;
  isConnectedToCenter: boolean;
}

export interface SpotlightGraphState {
  centerId: string;
  nodes: Record<string, SpotlightNodeState>;
  hopById: Record<string, number | null>;
  redEdgeIds: Set<string>;
  needsVirtualRedArc: boolean;
  disconnectedIds: string[];
  visibleCount: number;
  directNeighborIds: Set<string>;
  adjacency: Record<string, { neighborId: string; edge: NetworkEdge }[]>;
}

export function computeSpotlightGraphState(
  doc: MindDocument,
  requestedCenterId?: string | null,
  options: {
    pinnedIds?: ReadonlySet<string>;
    linkMode?: boolean;
    prevFocusId?: string | null;
  } = {}
): SpotlightGraphState {
  const centerId =
    requestedCenterId && doc.nodes[requestedCenterId] ? requestedCenterId : doc.rootId;
  const linkMode = Boolean(options.linkMode);
  const pinnedIds = options.pinnedIds;
  const adj = buildNetworkAdjacency(doc);

  const hopById: Record<string, number | null> = {};
  for (const id of Object.keys(doc.nodes)) hopById[id] = null;

  if (doc.nodes[centerId]) {
    hopById[centerId] = 0;
    const queue = [centerId];
    while (queue.length > 0) {
      const cur = queue.shift()!;
      const d = hopById[cur]!;
      for (const { neighborId } of adj[cur] ?? []) {
        if (hopById[neighborId] === null) {
          hopById[neighborId] = d + 1;
          queue.push(neighborId);
        }
      }
    }
  }

  const directNeighborIds = new Set<string>(
    (adj[centerId] ?? []).map(entry => entry.neighborId)
  );
  const disconnectedIds = Object.keys(doc.nodes).filter(
    id => id !== doc.rootId && (adj[id]?.length ?? 0) === 0
  );

  const nodes: Record<string, SpotlightNodeState> = {};
  let visibleCount = 0;

  for (const id of Object.keys(doc.nodes)) {
    const hop = hopById[id];
    const isCenter = id === centerId;
    const isPinned = Boolean(!isCenter && pinnedIds?.has(id));
    const isConnectedToCenter = directNeighborIds.has(id);

    let tier: SpotlightVisibilityTier;
    let opacity: number;
    let dashed: boolean;
    let visible: boolean;

    if (linkMode) {
      tier = isCenter ? 'center' : 'link';
      opacity = 1;
      dashed = false;
      visible = true;
    } else if (isCenter) {
      tier = 'center';
      opacity = 1;
      dashed = false;
      visible = true;
    } else if (isPinned) {
      tier = 'pinned';
      opacity = 1;
      dashed = false;
      visible = true;
    } else if (hop === 1 || hop === 2) {
      tier = 'clear';
      opacity = 1;
      dashed = false;
      visible = true;
    } else if (hop === 3) {
      tier = 'fade3';
      opacity = 0.42;
      dashed = true;
      visible = true;
    } else if (hop === 4) {
      tier = 'fade4';
      opacity = 0.16;
      dashed = true;
      visible = true;
    } else {
      tier = 'hidden';
      opacity = 0;
      dashed = true;
      visible = false;
    }

    if (visible) visibleCount += 1;
    nodes[id] = {
      id,
      hop,
      tier,
      opacity,
      dashed,
      visible,
      isCenter,
      isPinned,
      isConnectedToCenter,
    };
  }

  // Compute red return trail from centerId to prevFocusId across visible nodes
  const redEdgeIds = new Set<string>();
  let needsVirtualRedArc = false;
  const prevId = options.prevFocusId;
  if (prevId && prevId !== centerId && nodes[prevId]?.visible) {
    const parentStep = new Map<string, { from: string; edgeId: string }>();
    const visited = new Set<string>([centerId]);
    const q = [centerId];
    while (q.length > 0) {
      const cur = q.shift()!;
      if (cur === prevId) break;
      for (const { neighborId, edge } of adj[cur] ?? []) {
        if (!visited.has(neighborId) && nodes[neighborId]?.visible) {
          visited.add(neighborId);
          parentStep.set(neighborId, { from: cur, edgeId: edge.id });
          q.push(neighborId);
        }
      }
    }
    if (parentStep.has(prevId)) {
      let cursor = prevId;
      while (cursor !== centerId) {
        const step = parentStep.get(cursor);
        if (!step) break;
        redEdgeIds.add(step.edgeId);
        cursor = step.from;
      }
    } else {
      needsVirtualRedArc = true;
    }
  }

  return {
    centerId,
    nodes,
    hopById,
    redEdgeIds,
    needsVirtualRedArc,
    disconnectedIds,
    visibleCount,
    directNeighborIds,
    adjacency: adj,
  };
}

/**
 * During mouse panning, determines which node is closest to the screen center
 * `(camX, camY)` with hysteresis so dragging smoothly hands focus to the center node
 * without flickering at midpoints.
 */
export function findCenterFocusNodeAtViewport(
  doc: MindDocument,
  camX: number,
  camY: number,
  currentCenterId: string,
  visibleNodeMap?: Record<string, Pick<SpotlightNodeState, 'visible'>>,
  hysteresis = 28
): string {
  const curNode = doc.nodes[currentCenterId] ?? doc.nodes[doc.rootId];
  if (!curNode) return doc.rootId;

  const curDist = Math.hypot(curNode.position.x - camX, curNode.position.y - camY);
  let bestId = curNode.id;
  let bestDist = curDist;

  // Prefer currently visible nodes so an invisible 6-hop node never unexpectedly steals spotlight
  for (const n of Object.values(doc.nodes)) {
    if (visibleNodeMap && !visibleNodeMap[n.id]?.visible) continue;
    const d = Math.hypot(n.position.x - camX, n.position.y - camY);
    if (d + hysteresis < bestDist) {
      bestDist = d;
      bestId = n.id;
    }
  }

  // Fallback if user panned far away from all currently visible nodes
  if (bestId === curNode.id && curDist > 420) {
    for (const n of Object.values(doc.nodes)) {
      const d = Math.hypot(n.position.x - camX, n.position.y - camY);
      if (d + hysteresis < bestDist) {
        bestDist = d;
        bestId = n.id;
      }
    }
  }

  return bestId;
}
