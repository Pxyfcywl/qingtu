import { validateBody } from './body';
import { isHtmlWidgetLanguage } from './html-widget';
import {
  blankBody,
  uid,
  type CardBodyVariant,
  type MindDocument,
  type MindNode,
  type NetworkEdge,
  type QuestionDifficulty,
  type QuestionMastery,
  type RichNode,
} from './types';

export const MAX_BRIEF_WORDS = 1000;
export const BRIEF_TARGET_SUFFIX = '::brief';
const VALID_DIFFICULTIES = new Set<QuestionDifficulty>(['basic', 'medium', 'deep']);
const VALID_MASTERY = new Set<QuestionMastery>(['todo', 'learning', 'mastered']);
const NODE_COLORS = ['teal', 'blue', 'orange', 'rose', 'purple'] as const;

export const DIFFICULTY_META: Record<
  QuestionDifficulty,
  { label: string; shortLabel: string; hint: string }
> = {
  basic: { label: '基础词义', shortLabel: '基础', hint: '每个词与参数的精确定义' },
  medium: { label: '机制与公式', shortLabel: '进阶', hint: '公式推导、方向变化与因果关系' },
  deep: { label: '源码与实验细节', shortLabel: '深水区', hint: '源码行级衔接、控制变量与具体 Case' },
};

export const MASTERY_META: Record<QuestionMastery, { label: string; shortLabel: string }> = {
  todo: { label: '待厘清', shortLabel: '待厘清' },
  learning: { label: '能讲大意', shortLabel: '梳理中' },
  mastered: { label: '已能讲透', shortLabel: '已讲透' },
};

export function isNetworkDocument(
  doc: Pick<MindDocument, 'docKind'> | null | undefined
): boolean {
  return doc?.docKind === 'network';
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

/**
 * Deterministic CJK + Latin/Math mixed word count shared identically between
 * TypeScript and Rust backend validation:
 * - Each CJK character counts as 1 word;
 * - Each contiguous ASCII/Latin/Greek/digit/underscore run (e.g. `BF16`, `past_key_values`, `α_1`) counts as 1 word.
 */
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
    validateBody(node.body);
    if (node.briefBody !== undefined) {
      validateBody(node.briefBody);
      const briefWords = countRichBodyWords(node.briefBody);
      if (briefWords > MAX_BRIEF_WORDS) {
        throw new Error(`省流版内容不能超过 ${MAX_BRIEF_WORDS} 词（当前 ${briefWords} 词）`);
      }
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
    briefBody: blankBody(),
    mastery: 'todo',
    contentCollapsed: false,
    childrenCollapsed: false,
    side: 'right',
    color: 'teal',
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
    difficulty?: QuestionDifficulty;
    edgeLabel?: string;
  } = {}
): string {
  if (!isNetworkDocument(doc)) throw new Error('当前文档不是知识网络');
  const count = Object.keys(doc.nodes).length;
  if (count >= 5000) throw new Error('最多支持 5000 个节点');
  const anchorId = fromNodeId && doc.nodes[fromNodeId] ? fromNodeId : doc.rootId;
  const color = NODE_COLORS[count % NODE_COLORS.length];
  const node: MindNode = {
    id: uid(),
    kind: 'card',
    parentId: null,
    childIds: [],
    title: options.title?.trim() || '新问题：这里的具体含义与变化是什么？',
    body: blankBody(),
    briefBody: blankBody(),
    difficulty: options.difficulty ?? 'basic',
    mastery: 'todo',
    contentCollapsed: false,
    childrenCollapsed: false,
    side: 'right',
    color,
    position: { x: 0, y: 0 },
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

// ---- Type ② Concentric Dual-Ring 2-Hop Ego Graph Layout ----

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

  // Global reachability check to detect completely isolated nodes (degree 0 or disconnected component)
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

  // Anchor rootId at 12 o'clock (-PI/2) when present on Ring 1 for stable spatial orientation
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
    // Align each 2-hop node toward the angular barycenter of its connected 1-hop parent(s)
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

    // Enforce minimum angular separation around the 2*PI circle to prevent pill collisions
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
  nx: number; // normalized [0.08, 0.92]
  ny: number; // normalized [0.10, 0.90]
}

export function computeGlobalRadarLayout(doc: MindDocument): Record<string, RadarPoint> {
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
