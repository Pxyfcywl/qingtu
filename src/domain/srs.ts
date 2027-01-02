import type {
  MindDocument,
  MindNode,
  RichNode,
  SrsCardPhase,
  SrsCardState,
  SrsRating,
} from './types';

function hasMeaningfulBody(body: RichNode | undefined): boolean {
  if (!body || !Array.isArray(body.content) || body.content.length === 0) return false;
  if (body.content.length === 1 && body.content[0].type === 'paragraph') {
    const inner = body.content[0].content;
    if (!inner || inner.length === 0) return false;
    if (inner.length === 1 && inner[0].type === 'text' && !(inner[0].text ?? '').trim()) {
      return false;
    }
  }
  return true;
}

export const DEFAULT_DAILY_NEW_LIMIT = 10;

const DEFAULT_PLACEHOLDER_QUESTION = '新问题：这里的具体含义与变化是什么？';
const MINUTE_MS = 60_000;
const DAY_MS = 86_400_000;

// Open-source FSRS-4.5 default weights (target retention R = 0.90)
const W = [
  0.4072, // w0: S0(again)
  1.1829, // w1: S0(hard)
  3.1262, // w2: S0(good)
  15.4722, // w3: S0(easy)
  7.2102, // w4: D0 base
  0.5316, // w5: D0 grade exponent
  1.0651, // w6: D delta
  0.0234, // w7: D mean reversion
  1.616, // w8: recall S growth
  0.1544, // w9: recall S damping
  1.0824, // w10: recall R gain
  1.9813, // w11: forget S base
  0.0953, // w12: forget D power
  0.2975, // w13: forget S power
  2.2042, // w14: forget R gain
  0.2407, // w15: hard penalty
  2.9466, // w16: easy bonus
] as const;

export const SRS_RATING_META: Record<
  SrsRating,
  { key: '1' | '2' | '3' | '4'; label: string; hint: string }
> = {
  again: { key: '1', label: '完全忘记', hint: '今日重练' },
  hard: { key: '2', label: '记住一半', hint: '今日重练' },
  good: { key: '3', label: '能说出来', hint: '进入间隔复习' },
  easy: { key: '4', label: '轻轻松松', hint: '拉长复习间隔' },
};

const VALID_PHASES = new Set<SrsCardPhase>(['new', 'learning', 'review', 'relearning']);

export function validateSrsCardState(srs: SrsCardState | undefined): void {
  if (srs === undefined) return;
  if (!srs || typeof srs !== 'object') throw new Error('记忆卡片状态无效');
  if (!VALID_PHASES.has(srs.state)) throw new Error('记忆卡片阶段无效');
  if (
    !Number.isFinite(srs.stability) ||
    srs.stability < 0 ||
    !Number.isFinite(srs.difficulty) ||
    srs.difficulty < 1 ||
    srs.difficulty > 10 ||
    !Number.isFinite(srs.dueAt) ||
    srs.dueAt < 0 ||
    !Number.isFinite(srs.scheduledDays) ||
    srs.scheduledDays < 0 ||
    !Number.isInteger(srs.reps) ||
    srs.reps < 0 ||
    !Number.isInteger(srs.lapses) ||
    srs.lapses < 0 ||
    !Number.isInteger(srs.step) ||
    srs.step < 0
  ) {
    throw new Error('记忆卡片数值参数无效');
  }
  if (
    srs.lastReviewedAt !== undefined &&
    (!Number.isFinite(srs.lastReviewedAt) || srs.lastReviewedAt < 0)
  ) {
    throw new Error('记忆卡片上次复习时间无效');
  }
  if (
    srs.introducedOn !== undefined &&
    (typeof srs.introducedOn !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(srs.introducedOn))
  ) {
    throw new Error('记忆卡片首次学习日期无效');
  }
}

export function formatLocalDayKey(nowMs = Date.now()): string {
  const d = new Date(nowMs);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function endOfLocalDayMs(nowMs = Date.now()): number {
  const d = new Date(nowMs);
  d.setHours(23, 59, 59, 999);
  return d.getTime();
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

function ratingNumber(rating: SrsRating): 1 | 2 | 3 | 4 {
  switch (rating) {
    case 'again':
      return 1;
    case 'hard':
      return 2;
    case 'good':
      return 3;
    case 'easy':
      return 4;
  }
}

function initDifficulty(g: 1 | 2 | 3 | 4): number {
  return round2(clamp(W[4] - Math.exp(W[5] * (g - 1)) + 1, 1, 10));
}

function nextDifficulty(d: number, g: 1 | 2 | 3 | 4): number {
  const delta = -W[6] * (g - 3);
  const damped = d + (delta * (10 - d)) / 9;
  const targetEasy = initDifficulty(4);
  return round2(clamp(W[7] * targetEasy + (1 - W[7]) * damped, 1, 10));
}

export function fsrsRetrievability(elapsedDays: number, stability: number): number {
  if (stability <= 0 || elapsedDays <= 0) return 1;
  return Math.pow(1 + (19 / 81) * (elapsedDays / stability), -0.5);
}

function nextRecallStability(
  d: number,
  s: number,
  r: number,
  rating: 'hard' | 'good' | 'easy'
): number {
  const hardPenalty = rating === 'hard' ? W[15] : 1;
  const easyBonus = rating === 'easy' ? W[16] : 1;
  const growth =
    Math.exp(W[8]) *
    (11 - d) *
    Math.pow(Math.max(0.2, s), -W[9]) *
    (Math.exp(W[10] * (1 - r)) - 1) *
    hardPenalty *
    easyBonus;
  return round2(clamp(s * (1 + Math.max(0.05, growth)), 0.4, 3650));
}

function nextForgetStability(d: number, s: number, r: number): number {
  const raw =
    W[11] *
    Math.pow(d, -W[12]) *
    (Math.pow(s + 1, W[13]) - 1) *
    Math.exp(W[14] * (1 - r));
  return round2(clamp(Math.min(s, raw), 0.35, 3650));
}

/**
 * Computes the next spaced-repetition card state for one of the 4 ratings:
 * - `again` (完全忘记) & `hard` (记住一半): ALWAYS enter/stay in today's intra-day training queue
 *   (`learning` / `relearning`, 1 min / 5-10 min) so weak items are re-drilled today until mastered!
 * - `good` (能说出来) & `easy` (轻轻松松): graduate/advance to multi-day FSRS-4.5 spaced intervals.
 *
 * NOTE: Never reads or mutates `MindNode.mastery` (`✕ / ○ / ✓`), keeping human tags 100% independent.
 */
export function gradeSrsCard(
  prev: SrsCardState | undefined,
  rating: SrsRating,
  nowMs = Date.now()
): SrsCardState {
  const g = ratingNumber(rating);
  const todayKey = formatLocalDayKey(nowMs);
  const isFirstTime = !prev || prev.state === 'new' || prev.reps === 0;

  if (isFirstTime) {
    const d0 = initDifficulty(g);
    const s0 = round2(W[g - 1]);
    if (rating === 'again') {
      return {
        state: 'learning',
        stability: s0,
        difficulty: d0,
        dueAt: nowMs + 1 * MINUTE_MS,
        lastReviewedAt: nowMs,
        scheduledDays: 0,
        reps: 1,
        lapses: 0,
        step: 0,
        introducedOn: prev?.introducedOn ?? todayKey,
      };
    }
    if (rating === 'hard') {
      return {
        state: 'learning',
        stability: s0,
        difficulty: d0,
        dueAt: nowMs + 5 * MINUTE_MS,
        lastReviewedAt: nowMs,
        scheduledDays: 0,
        reps: 1,
        lapses: 0,
        step: 1,
        introducedOn: prev?.introducedOn ?? todayKey,
      };
    }
    const days = rating === 'easy' ? 4 : 1;
    return {
      state: 'review',
      stability: rating === 'easy' ? Math.max(4, round2(W[2] * 1.45)) : round2(Math.max(1.2, W[1])),
      difficulty: d0,
      dueAt: nowMs + days * DAY_MS,
      lastReviewedAt: nowMs,
      scheduledDays: days,
      reps: 1,
      lapses: 0,
      step: 0,
      introducedOn: prev?.introducedOn ?? todayKey,
    };
  }

  const elapsedDays = Math.max(
    0,
    (nowMs - (prev.lastReviewedAt ?? nowMs)) / DAY_MS
  );
  const dNext = nextDifficulty(prev.difficulty, g);
  const introducedOn = prev.introducedOn;

  // Currently in intra-day training ('learning' or 'relearning')
  if (prev.state === 'learning' || prev.state === 'relearning') {
    const isRelearn = prev.state === 'relearning';
    if (rating === 'again') {
      return {
        state: prev.state,
        stability: round2(Math.max(0.35, prev.stability * 0.8)),
        difficulty: dNext,
        dueAt: nowMs + 1 * MINUTE_MS,
        lastReviewedAt: nowMs,
        scheduledDays: 0,
        reps: prev.reps + 1,
        lapses: prev.lapses,
        step: 0,
        introducedOn,
      };
    }
    if (rating === 'hard') {
      const mins = isRelearn ? 10 : 5;
      return {
        state: prev.state,
        stability: round2(Math.max(0.6, prev.stability * 0.95)),
        difficulty: dNext,
        dueAt: nowMs + mins * MINUTE_MS,
        lastReviewedAt: nowMs,
        scheduledDays: 0,
        reps: prev.reps + 1,
        lapses: prev.lapses,
        step: 1,
        introducedOn,
      };
    }

    // Graduating out of intra-day training into inter-day 'review'
    let goodDays = 1;
    if (isRelearn) {
      // step === 1 came from 'hard' (remembered half): keep partial FSRS interval;
      // step === 0 came from 'again' (complete lapse): short verification interval
      goodDays =
        prev.step >= 1
          ? Math.max(2, Math.round(prev.stability))
          : Math.max(1, Math.min(3, Math.round(prev.stability)));
    } else {
      goodDays = 1;
    }
    const days =
      rating === 'easy'
        ? Math.max(goodDays + 3, Math.round(Math.max(4, prev.stability * 1.8)))
        : goodDays;
    const nextStab = round2(Math.max(days, prev.stability));

    return {
      state: 'review',
      stability: nextStab,
      difficulty: dNext,
      dueAt: nowMs + days * DAY_MS,
      lastReviewedAt: nowMs,
      scheduledDays: days,
      reps: prev.reps + 1,
      lapses: prev.lapses,
      step: 0,
      introducedOn,
    };
  }

  // Currently in multi-day 'review'
  const r = fsrsRetrievability(Math.max(0.25, elapsedDays), prev.stability);
  if (rating === 'again') {
    const sForget = nextForgetStability(dNext, prev.stability, r);
    return {
      state: 'relearning',
      stability: sForget,
      difficulty: dNext,
      dueAt: nowMs + 1 * MINUTE_MS,
      lastReviewedAt: nowMs,
      scheduledDays: 0,
      reps: prev.reps + 1,
      lapses: prev.lapses + 1,
      step: 0,
      introducedOn,
    };
  }
  if (rating === 'hard') {
    // Remembered half on a due review card -> update FSRS hard stability AND re-drill in 10 min today!
    const sHard = nextRecallStability(dNext, prev.stability, r, 'hard');
    return {
      state: 'relearning',
      stability: sHard,
      difficulty: dNext,
      dueAt: nowMs + 10 * MINUTE_MS,
      lastReviewedAt: nowMs,
      scheduledDays: 0,
      reps: prev.reps + 1,
      lapses: prev.lapses,
      step: 1,
      introducedOn,
    };
  }

  const sGood = nextRecallStability(dNext, prev.stability, r, 'good');
  const goodDays = Math.max(prev.scheduledDays + 1, Math.round(sGood));

  if (rating === 'good') {
    return {
      state: 'review',
      stability: sGood,
      difficulty: dNext,
      dueAt: nowMs + goodDays * DAY_MS,
      lastReviewedAt: nowMs,
      scheduledDays: goodDays,
      reps: prev.reps + 1,
      lapses: prev.lapses,
      step: 0,
      introducedOn,
    };
  }

  const sEasy = nextRecallStability(dNext, prev.stability, r, 'easy');
  const easyDays = Math.max(goodDays + 2, Math.round(sEasy));
  return {
    state: 'review',
    stability: sEasy,
    difficulty: dNext,
    dueAt: nowMs + easyDays * DAY_MS,
    lastReviewedAt: nowMs,
    scheduledDays: easyDays,
    reps: prev.reps + 1,
    lapses: prev.lapses,
    step: 0,
    introducedOn,
  };
}

export function formatSrsIntervalLabel(next: SrsCardState, nowMs = Date.now()): string {
  if (next.scheduledDays >= 1) {
    if (next.scheduledDays >= 365) {
      return `${(next.scheduledDays / 365).toFixed(1)} 年`;
    }
    if (next.scheduledDays >= 45) {
      return `${(next.scheduledDays / 30).toFixed(1)} 个月`;
    }
    return `${next.scheduledDays} 天`;
  }
  const mins = Math.max(1, Math.round((next.dueAt - nowMs) / MINUTE_MS));
  return `${mins} 分钟`;
}

export function previewSrsIntervals(
  current: SrsCardState | undefined,
  nowMs = Date.now()
): Record<SrsRating, string> {
  return {
    again: formatSrsIntervalLabel(gradeSrsCard(current, 'again', nowMs), nowMs),
    hard: formatSrsIntervalLabel(gradeSrsCard(current, 'hard', nowMs), nowMs),
    good: formatSrsIntervalLabel(gradeSrsCard(current, 'good', nowMs), nowMs),
    easy: formatSrsIntervalLabel(gradeSrsCard(current, 'easy', nowMs), nowMs),
  };
}

export interface SrsDeckCard {
  docId: string;
  docTitle: string;
  docUpdatedAt: number;
  nodeId: string;
  node: MindNode;
  hasAnswer: boolean;
  addedSortKey: number;
}

export function isEligibleNetworkQuestionNode(doc: MindDocument, node: MindNode): boolean {
  if (doc.docKind !== 'network') return false;
  if (node.id === doc.rootId) return false;
  const trimmed = node.title.trim();
  if (!trimmed) return false;
  if (trimmed === DEFAULT_PLACEHOLDER_QUESTION && !hasMeaningfulBody(node.body)) {
    return false;
  }
  return true;
}

/**
 * Extracts eligible flashcard questions from Knowledge Network documents, computing
 * an accurate recency sort key so newly added unseen questions are ALWAYS prioritized first
 * (uses exact `node.createdAt` when available, and recovers legacy creation order from
 * `doc.networkEdges` append order for pre-existing documents).
 */
export function collectNetworkDeckCards(
  docs: readonly MindDocument[],
  options: { onlyWithAnswer?: boolean; filterDocId?: string } = {}
): SrsDeckCard[] {
  const cards: SrsDeckCard[] = [];

  for (const doc of docs) {
    if (doc.docKind !== 'network') continue;
    if (options.filterDocId && options.filterDocId !== 'all' && doc.id !== options.filterDocId) {
      continue;
    }

    // Legacy creation rank inside doc: networkEdges are appended chronologically as questions are added
    const legacyRank = new Map<string, number>();
    let rankCounter = 1;
    for (const edge of doc.networkEdges ?? []) {
      if (edge.target !== doc.rootId && !legacyRank.has(edge.target)) {
        legacyRank.set(edge.target, rankCounter++);
      }
      if (edge.source !== doc.rootId && !legacyRank.has(edge.source)) {
        legacyRank.set(edge.source, rankCounter++);
      }
    }
    for (const id of Object.keys(doc.nodes)) {
      if (id !== doc.rootId && !legacyRank.has(id)) {
        legacyRank.set(id, rankCounter++);
      }
    }

    for (const node of Object.values(doc.nodes)) {
      if (!isEligibleNetworkQuestionNode(doc, node)) continue;
      const hasAnswer = hasMeaningfulBody(node.body);
      if (options.onlyWithAnswer && !hasAnswer) continue;

      // Exact millisecond timestamp when available; otherwise synthesize monotonic timestamp near doc.updatedAt
      // preserving exact intra-document creation order (later edge index -> larger key -> picked first!)
      const r = legacyRank.get(node.id) ?? 0;
      const total = Math.max(1, rankCounter);
      const addedSortKey =
        typeof node.createdAt === 'number' && Number.isFinite(node.createdAt)
          ? node.createdAt
          : (doc.updatedAt || 0) - (total - r) * 1000;

      cards.push({
        docId: doc.id,
        docTitle: doc.title || '未命名知识网络',
        docUpdatedAt: doc.updatedAt || 0,
        nodeId: node.id,
        node,
        hasAnswer,
        addedSortKey,
      });
    }
  }

  return cards;
}

export interface DailyReviewPlan {
  todayKey: string;
  dailyNewLimit: number;
  introducedTodayCount: number;
  remainingNewQuota: number;
  totalPoolCount: number;
  totalUnseenCount: number;
  reviewedTodayCount: number;
  learningQueue: SrsDeckCard[];
  reviewQueue: SrsDeckCard[];
  newQueue: SrsDeckCard[];
  nextCard: SrsDeckCard | null;
  counts: {
    newToday: number;
    learningToday: number;
    reviewToday: number;
    totalDueToday: number;
  };
}

/**
 * Builds today's Anki review queue:
 * 1. Immediate due intra-day training cards (`learning` / `relearning` with `dueAt <= nowMs`)
 * 2. Inter-day scheduled review cards due today (`review` with `dueAt <= endOfToday`)
 * 3. Today's unseen new cards (up to `dailyNewLimit + extraNewAllowance - introducedTodayCount`,
 *    strictly prioritizing **most recently added unseen cards first**!)
 * 4. Anki learn-ahead fallback: if only intra-day `1m / 5m / 10m` training cards remain waiting,
 *    surfaces the earliest-due intra-day card immediately so today's training finishes smoothly.
 */
export function buildDailyReviewPlan(
  docs: readonly MindDocument[],
  options: {
    nowMs?: number;
    dailyNewLimit?: number;
    extraNewAllowance?: number;
    onlyWithAnswer?: boolean;
    filterDocId?: string;
  } = {}
): DailyReviewPlan {
  const nowMs = options.nowMs ?? Date.now();
  const dailyNewLimit = options.dailyNewLimit ?? DEFAULT_DAILY_NEW_LIMIT;
  const extraAllowance = Math.max(0, options.extraNewAllowance ?? 0);
  const todayKey = formatLocalDayKey(nowMs);
  const todayEndMs = endOfLocalDayMs(nowMs);

  // Count how many new cards have already been introduced across ALL network docs today
  // so filtering or reopening never accidentally exceeds the global 10/day new card budget
  const allGlobalCards = collectNetworkDeckCards(docs);
  let introducedTodayCount = 0;
  let reviewedTodayCount = 0;
  for (const item of allGlobalCards) {
    const srs = item.node.srs;
    if (!srs) continue;
    if (srs.introducedOn === todayKey) {
      introducedTodayCount += 1;
    }
    if (srs.lastReviewedAt && formatLocalDayKey(srs.lastReviewedAt) === todayKey) {
      reviewedTodayCount += 1;
    }
  }

  const scopedCards =
    (options.filterDocId && options.filterDocId !== 'all') || options.onlyWithAnswer
      ? collectNetworkDeckCards(docs, {
          onlyWithAnswer: options.onlyWithAnswer,
          filterDocId: options.filterDocId,
        })
      : allGlobalCards;

  const learningDueNow: SrsDeckCard[] = [];
  const learningPendingToday: SrsDeckCard[] = [];
  const reviewQueue: SrsDeckCard[] = [];
  const unseenPool: SrsDeckCard[] = [];

  for (const card of scopedCards) {
    const srs = card.node.srs;
    if (!srs || srs.state === 'new') {
      unseenPool.push(card);
    } else if (srs.state === 'learning' || srs.state === 'relearning') {
      if (srs.dueAt <= nowMs) {
        learningDueNow.push(card);
      } else {
        learningPendingToday.push(card);
      }
    } else if (srs.state === 'review') {
      if (srs.dueAt <= todayEndMs) {
        reviewQueue.push(card);
      }
    }
  }

  learningDueNow.sort((a, b) => (a.node.srs!.dueAt || 0) - (b.node.srs!.dueAt || 0));
  learningPendingToday.sort((a, b) => (a.node.srs!.dueAt || 0) - (b.node.srs!.dueAt || 0));
  reviewQueue.sort((a, b) => (a.node.srs!.dueAt || 0) - (b.node.srs!.dueAt || 0));

  // Unseen cards: MOST RECENTLY ADDED FIRST ("优先拿最近加入的未进入卡片的")!
  unseenPool.sort((a, b) => {
    if (b.addedSortKey !== a.addedSortKey) return b.addedSortKey - a.addedSortKey;
    return a.nodeId.localeCompare(b.nodeId);
  });

  const remainingNewQuota = Math.max(
    0,
    dailyNewLimit + extraAllowance - introducedTodayCount
  );
  const newQueue = unseenPool.slice(0, remainingNewQuota);
  const learningQueue = [...learningDueNow, ...learningPendingToday];

  const nextCard =
    learningDueNow[0] ??
    reviewQueue[0] ??
    newQueue[0] ??
    learningPendingToday[0] ??
    null;

  const counts = {
    newToday: newQueue.length,
    learningToday: learningQueue.length,
    reviewToday: reviewQueue.length,
    totalDueToday: newQueue.length + learningQueue.length + reviewQueue.length,
  };

  return {
    todayKey,
    dailyNewLimit,
    introducedTodayCount,
    remainingNewQuota,
    totalPoolCount: scopedCards.length,
    totalUnseenCount: unseenPool.length,
    reviewedTodayCount,
    learningQueue,
    reviewQueue,
    newQueue,
    nextCard,
    counts,
  };
}
