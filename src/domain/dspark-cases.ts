export type DsparkMode = 'inference' | 'training';
export type DsparkModelPresetId = 'qwen3-8b' | 'qwen3-14b';
export type TrainingFlowOverlay = 'forward' | 'backward';

export interface DsparkModelPreset {
  id: DsparkModelPresetId;
  label: string;
  targetName: string;
  hiddenSize: number;
  intermediateSize: number;
  numTargetLayers: number;
  numDraftLayers: number;
  numAttentionHeads: number;
  numKeyValueHeads: number;
  headDim: number;
  vocabSize: number;
  blockSize: number;
  markovRank: number;
  targetLayerIds: number[];
  maskTokenId: number;
  numAnchors: number;
  lossDecayGamma: number;
  l1LossAlpha: number;
  ceLossAlpha: number;
  confidenceHeadAlpha: number;
}

export const DSPARK_MODEL_PRESETS: Record<DsparkModelPresetId, DsparkModelPreset> = {
  'qwen3-8b': {
    id: 'qwen3-8b',
    label: 'Qwen3-8B · DSpark',
    targetName: 'Qwen3-8B (36L)',
    hiddenSize: 4096,
    intermediateSize: 12288,
    numTargetLayers: 36,
    numDraftLayers: 5,
    numAttentionHeads: 32,
    numKeyValueHeads: 8,
    headDim: 128,
    vocabSize: 151936,
    blockSize: 7,
    markovRank: 256,
    targetLayerIds: [1, 9, 17, 25, 33],
    maskTokenId: 151669,
    numAnchors: 512,
    lossDecayGamma: 4.0,
    l1LossAlpha: 0.9,
    ceLossAlpha: 0.1,
    confidenceHeadAlpha: 1.0,
  },
  'qwen3-14b': {
    id: 'qwen3-14b',
    label: 'Qwen3-14B · DSpark',
    targetName: 'Qwen3-14B (40L)',
    hiddenSize: 5120,
    intermediateSize: 17408,
    numTargetLayers: 40,
    numDraftLayers: 5,
    numAttentionHeads: 40,
    numKeyValueHeads: 8,
    headDim: 128,
    vocabSize: 151936,
    blockSize: 7,
    markovRank: 256,
    targetLayerIds: [1, 10, 19, 28, 37],
    maskTokenId: 151669,
    numAnchors: 512,
    lossDecayGamma: 4.0,
    l1LossAlpha: 0.9,
    ceLossAlpha: 0.1,
    confidenceHeadAlpha: 1.0,
  },
};

export interface CandidateLogitEntry {
  token: string;
  tokenId: number;
  baseLogit: number;
  /** Low-rank additive Markov bias W2(W1[prev_token_id]) conditioned on actual prev token */
  markovBiasByPrev: Record<string, number>;
  targetLogit: number;
}

export interface InferenceSlotSpec {
  slotIdx: number;
  candidates: CandidateLogitEntry[];
  /** Raw confidence logit output by AcceptRatePredictor(cat([h_k, W1[prev_k]])) */
  confidenceLogit: number;
  /** Deterministic uniform random draw u_k in (0, 1) for rejection sampling when temperature > 0 */
  uniformDraw: number;
}

export interface InferenceRoundSpec {
  roundIndex: 0 | 1;
  roundTitle: string;
  /** Context tokens already committed BEFORE the current anchor (positions 0 .. start-1) */
  prefixTokens: string[];
  /** Number of newly verified context tokens entering draft target_hidden_states in this round */
  newContextCount: number;
  /** Anchor token at output_ids[start] */
  anchorToken: string;
  anchorTokenId: number;
  /** 7 parallel draft positions (block_size = 7) */
  slots: InferenceSlotSpec[];
  /** Target bonus token distribution at position m (used if all m scheduled draft tokens pass) */
  bonusCandidates: { token: string; tokenId: number; prob: number }[];
}

export interface InferenceCaseDefinition {
  id: string;
  title: string;
  badge: string;
  summary: string;
  defaultThreshold: number;
  defaultTemperature: 0 | 1;
  rounds: [InferenceRoundSpec, InferenceRoundSpec];
}

export type DraftSlotOutcome =
  | 'accepted'
  | 'rejected'
  | 'discarded_after_reject'
  | 'truncated_by_confidence';

export interface EvaluatedCandidateProb {
  token: string;
  tokenId: number;
  baseLogit: number;
  baseProb: number;
  markovBias: number;
  stepLogit: number;
  draftProb: number;
  targetProb: number;
  residualProb: number;
}

export interface EvaluatedInferenceSlot {
  slotIdx: number;
  positionId: number;
  prevToken: string;
  /** What pure parallel backbone (without Markov bias, i.e. DFlash-like base_logits) would pick */
  baseTopToken: string;
  baseTopProb: number;
  /** Token sampled after VanillaMarkov bias addition */
  sampledToken: string;
  sampledTokenId: number;
  draftProbSelected: number;
  targetTopToken: string;
  targetProbSelected: number;
  confidenceLogit: number;
  /** Single-step sigmoid(confidenceLogit) used by _confident_prefix_length in draft_ops.py */
  stepConfidence: number;
  /** Cumulative prefix survival probability cumprod(stepConfidence) tracked in confidence_head.py */
  cumprodConfidence: number;
  scheduledForVerify: boolean;
  /** min(1, p_target / p_draft) for temperature=1, or 1/0 exact match for temperature=0 */
  acceptProb: number;
  uniformDraw: number;
  rawAccepted: boolean;
  outcome: DraftSlotOutcome;
  candidates: EvaluatedCandidateProb[];
}

export interface CacheSegment {
  label: string;
  tokens: string[];
  kind: 'history' | 'new_context' | 'temp_draft_cropped' | 'verified_kept' | 'rejected_cropped';
  startPos: number;
}

export interface EvaluatedInferenceCase {
  caseDef: InferenceCaseDefinition;
  roundSpec: InferenceRoundSpec;
  roundIndex: 0 | 1;
  threshold: number;
  temperature: 0 | 1;
  blockSize: number;
  startPos: number;
  prefixTokens: string[];
  anchorToken: string;
  /** [anchor, '<MASK>', '<MASK>', ...] length 7 */
  draftInputTokens: string[];
  draftPositionIds: number[];
  slots: EvaluatedInferenceSlot[];
  /** m = _confident_prefix_length(...) in [0, 7] */
  scheduledLength: number;
  /** [anchor, x_hat_0, ..., x_hat_{m-1}] length m + 1 */
  verifyInputTokens: string[];
  verifyPositionIds: number[];
  /** a = accepted_draft_tokens in [0, m] */
  acceptedDraftTokens: number;
  firstRejectedSlot: number | null;
  nextToken: string;
  nextTokenSource: 'residual_resample' | 'bonus_last_pos' | 'fallback_anchor_only';
  /** [x_hat_0..x_hat_{a-1}, nextToken] length tau = a + 1 */
  committedTokens: string[];
  /** tau = a + 1 */
  acceptanceLengthTau: number;
  /** tau / (m + 1) */
  verifyRate: number;
  nextStartPos: number;
  /** Tokens whose 5-layer target hidden states feed next round's draft context: verified_target_hidden[:, :a+1, :] */
  nextRoundTargetHiddenTokens: string[];
  draftCacheDuringForward: CacheSegment[];
  draftCacheAfterCrop: CacheSegment[];
  targetCacheDuringVerify: CacheSegment[];
  targetCacheAfterCrop: CacheSegment[];
}

export interface InferenceStageMeta {
  index: number;
  codeAnchor: string;
  title: string;
  summary: (ev: EvaluatedInferenceCase) => string;
}

export const INFERENCE_STAGES: InferenceStageMeta[] = [
  {
    index: 0,
    codeAnchor: 'base_evaluator.py · generate_decoding_sample / _init_context',
    title: 'Target Prefill / 上轮特征交接',
    summary: (ev) =>
      ev.roundIndex === 0
        ? `Target 预填充 ${ev.prefixTokens.length} 个前文词，采样锚点词 ${formatTok(ev.anchorToken)}（pos=${ev.startPos}），抽取 5 层原始特征 [1, ${ev.prefixTokens.length}, 5D]。`
        : `承接上轮验证确认的 ${ev.roundSpec.newContextCount} 个新上下文特征与锚点词 ${formatTok(ev.anchorToken)}（start=${ev.startPos}），Draft Cache 已持有前 ${ev.startPos - ev.roundSpec.newContextCount} 位 KV。`,
  },
  {
    index: 1,
    codeAnchor: 'draft_ops.py · forward_dspark_draft_block',
    title: '5 层双流并行主干 + Draft Cache 即时 crop',
    summary: (ev) =>
      `输入 [${formatTok(ev.anchorToken)}, <MASK>×6] 一次并行跑完 5 层主干（is_causal=False），随后立即执行 past_key_values_draft.crop(${ev.startPos}) 切掉尾部 7 个临时草稿 KV。`,
  },
  {
    index: 2,
    codeAnchor: 'markov_head.py · VanillaMarkov.sample_block_tokens',
    title: '冻结 lm_head + VanillaMarkov 7 步串行偏置采样',
    summary: (ev) =>
      `主干一次产出 7 位 base_logits；VanillaMarkov 沿 k=0..6 依次查表 W1[x_{k-1}] 并叠加低秩偏置 W2，采样出 [${ev.slots.map((s) => formatTok(s.sampledToken)).join(', ')}]。`,
  },
  {
    index: 3,
    codeAnchor: 'draft_ops.py · _predict_confidence_logits / _confident_prefix_length',
    title: '置信度头打分与动态前缀截断',
    summary: (ev) =>
      ev.scheduledLength === ev.blockSize
        ? `阈值 thr=${ev.threshold.toFixed(2)}：7 位单步置信度均 ≥ 阈值（最低 ${Math.min(...ev.slots.map((s) => s.stepConfidence)).toFixed(2)}），整块 m=7 全部送检。`
        : `阈值 thr=${ev.threshold.toFixed(2)}：槽位 ${ev.scheduledLength} 单步置信度 ${ev.slots[ev.scheduledLength].stepConfidence.toFixed(2)} < ${ev.threshold.toFixed(2)}，截断保留前 m=${ev.scheduledLength} 个草稿词，省去后 ${ev.blockSize - ev.scheduledLength} 位验证。`,
  },
  {
    index: 4,
    codeAnchor: 'base_evaluator.py · verify_draft_tokens / sample_residual',
    title: 'Target 单次并行验证与拒绝/残差采样',
    summary: (ev) =>
      ev.firstRejectedSlot !== null
        ? `Target 一次前向验证 m+1=${ev.scheduledLength + 1} 位：连续通过前 a=${ev.acceptedDraftTokens} 词，在槽位 ${ev.firstRejectedSlot} 拒绝 ${formatTok(ev.slots[ev.firstRejectedSlot].sampledToken)}，经 sample_residual(p−q) 无损重采样出 ${formatTok(ev.nextToken)} ★。`
        : ev.scheduledLength === 0
          ? `m=0 未送检草稿词，Target 直接单步采样出 ${formatTok(ev.nextToken)} ★（推进 τ=1）。`
          : `送检的 m=${ev.scheduledLength} 个草稿词全部通过验证（a=${ev.acceptedDraftTokens}），并从 Target 末位输出直接白拿 Bonus 词 ${formatTok(ev.nextToken)} ★！`,
  },
  {
    index: 5,
    codeAnchor: 'base_evaluator.py · crop(start) + evaluator.py · _update',
    title: '双端 Cache crop 同步与增量特征入下一轮',
    summary: (ev) =>
      `本轮实际推进 τ=${ev.acceptanceLengthTau}（窗口利用率 ${(ev.verifyRate * 100).toFixed(1)}%），start 推进至 ${ev.nextStartPos}，Target Cache crop(${ev.nextStartPos})，仅截取新增 ${ev.acceptanceLengthTau} 位的 5 层特征交接下一轮。`,
  },
];

export function formatTok(tok: string): string {
  return JSON.stringify(tok).replace(/^"|"$/g, (m) => (m === '"' ? '“' : '”')).replace(/“(.*)”/, '‘$1’');
}

export function displayToken(tok: string): string {
  if (tok === '<MASK>') return '<MASK>';
  return tok.replace(/\n/g, '↵').replace(/ /g, '·');
}

function softmax(logits: number[], temperature: number): number[] {
  if (logits.length === 0) return [];
  if (temperature < 1e-5) {
    let bestIdx = 0;
    for (let i = 1; i < logits.length; i++) {
      if (logits[i] > logits[bestIdx]) bestIdx = i;
    }
    return logits.map((_, i) => (i === bestIdx ? 1 : 0));
  }
  const scaled = logits.map((x) => x / temperature);
  const maxVal = Math.max(...scaled);
  const exps = scaled.map((x) => Math.exp(x - maxVal));
  const sum = exps.reduce((a, b) => a + b, 0) || 1;
  return exps.map((x) => x / sum);
}

function sigmoid(x: number): number {
  return 1 / (1 + Math.exp(-x));
}

export const INFERENCE_CASES: InferenceCaseDefinition[] = [
  {
    id: 'code_fib',
    title: 'Case 1 · Python 代码：中途分歧 + 残差纠偏 + Cache 裁剪',
    badge: 'HumanEval 典型流向',
    summary:
      '展示 Markov 头如何修补块内缩进语法依赖、第 4 位草稿与 Target 发生分歧触发 sample_residual(p−q) 无损纠偏，以及调节 thr 提前截断尾部无效槽位。',
    defaultThreshold: 0.4,
    defaultTemperature: 1,
    rounds: [
      {
        roundIndex: 0,
        roundTitle: '第 1 轮：函数体首行展开（中途拒绝纠偏）',
        prefixTokens: ['def', ' fib', '(', 'n', '):'],
        newContextCount: 5,
        anchorToken: '\n    ',
        anchorTokenId: 268,
        slots: [
          {
            slotIdx: 0,
            confidenceLogit: 3.18, // sigmoid ~ 0.960
            uniformDraw: 0.31,
            candidates: [
              { token: 'if', tokenId: 422, baseLogit: 4.1, markovBiasByPrev: { '\n    ': 1.5 }, targetLogit: 5.7 },
              { token: 'return', tokenId: 470, baseLogit: 3.8, markovBiasByPrev: { '\n    ': 0.4 }, targetLogit: 3.4 },
              { token: 'a', tokenId: 64, baseLogit: 1.9, markovBiasByPrev: { '\n    ': -0.3 }, targetLogit: 1.5 },
            ],
          },
          {
            slotIdx: 1,
            confidenceLogit: 2.31, // sigmoid ~ 0.910
            uniformDraw: 0.42,
            candidates: [
              // Notice without Markov bias ('if' prev), pure parallel backbone confuses 'fib' (after return) with ' n' (after if)!
              { token: ' n', tokenId: 308, baseLogit: 2.9, markovBiasByPrev: { if: 2.6, return: -0.5 }, targetLogit: 5.3 },
              { token: ' fib', tokenId: 9120, baseLogit: 3.4, markovBiasByPrev: { if: -1.4, return: 2.1 }, targetLogit: 1.6 },
              { token: ' (', tokenId: 320, baseLogit: 2.0, markovBiasByPrev: { if: 0.3, return: 0.2 }, targetLogit: 2.1 },
            ],
          },
          {
            slotIdx: 2,
            confidenceLogit: 1.66, // sigmoid ~ 0.840
            uniformDraw: 0.28,
            candidates: [
              { token: ' <=', tokenId: 2714, baseLogit: 3.0, markovBiasByPrev: { ' n': 2.2, ' fib': -1.8 }, targetLogit: 5.0 },
              { token: ' <', tokenId: 366, baseLogit: 3.2, markovBiasByPrev: { ' n': 0.5, ' fib': -1.5 }, targetLogit: 3.6 },
              { token: '(', tokenId: 7, baseLogit: 3.5, markovBiasByPrev: { ' n': -2.1, ' fib': 2.4 }, targetLogit: 0.8 },
            ],
          },
          {
            slotIdx: 3,
            confidenceLogit: 1.27, // sigmoid ~ 0.781 -> Draft predicts ' 1', Target wants ' 1' or ' 2'? Let's make Target strongly prefer ' 1' or ' 2': Draft picks ' 1' (base=3.3+1.7=5.0), Target actually writes `if n < 2:`? Wait: slot 2 was ' <=', if Target wants `if n <= 1:` vs say `if n <= 0:` or let's make slot 2 ' <' vs ' <=' or slot 3 ' 1' vs ' 2' realistic! E.g. Target prefers ' 1' on <=, wait: in fib, `if n <= 1:` vs `if n <= 0:`? Even better: slot 2 sampled ` <` or ` <=`! If slot 2 sampled ` <`, `if n < 2:` is exact fib! Let's make slot 2 sample ` <` or slot 3 draft guesses ` 1` after ` <` (buggy `if n < 1:`!) while Target corrects it to ` 2` (`if n < 2:`)! That's 100% real Python fib semantics!
            uniformDraw: 0.55,
            candidates: [
              { token: ' 1', tokenId: 220, baseLogit: 3.6, markovBiasByPrev: { ' <': 1.1, ' <=': 2.3 }, targetLogit: 2.1 },
              { token: ' 2', tokenId: 221, baseLogit: 2.8, markovBiasByPrev: { ' <': 1.4, ' <=': -0.9 }, targetLogit: 5.2 },
              { token: ' 0', tokenId: 219, baseLogit: 2.1, markovBiasByPrev: { ' <': -0.4, ' <=': 0.6 }, targetLogit: 1.4 },
            ],
          },
          {
            slotIdx: 4,
            confidenceLogit: 0.24, // sigmoid ~ 0.560
            uniformDraw: 0.35,
            candidates: [
              { token: ':', tokenId: 25, baseLogit: 3.2, markovBiasByPrev: { ' 1': 1.9, ' 2': 1.9 }, targetLogit: 5.1 },
              { token: ' and', tokenId: 323, baseLogit: 1.7, markovBiasByPrev: { ' 1': -0.2, ' 2': -0.2 }, targetLogit: 1.5 },
              { token: ')', tokenId: 8, baseLogit: 1.5, markovBiasByPrev: { ' 1': -0.6, ' 2': -0.6 }, targetLogit: 1.1 },
            ],
          },
          {
            slotIdx: 5,
            confidenceLogit: -0.62, // sigmoid ~ 0.350 (< default thr 0.40 -> truncated!)
            uniformDraw: 0.48,
            candidates: [
              { token: '\n        ', tokenId: 312, baseLogit: 2.7, markovBiasByPrev: { ':': 1.8 }, targetLogit: 4.3 },
              { token: ' return', tokenId: 1205, baseLogit: 2.4, markovBiasByPrev: { ':': 0.7 }, targetLogit: 2.9 },
              { token: '\n    ', tokenId: 268, baseLogit: 2.1, markovBiasByPrev: { ':': -0.4 }, targetLogit: 1.2 },
            ],
          },
          {
            slotIdx: 6,
            confidenceLogit: -1.15, // sigmoid ~ 0.240 (< default thr 0.40 -> truncated!)
            uniformDraw: 0.61,
            candidates: [
              { token: 'return', tokenId: 470, baseLogit: 2.6, markovBiasByPrev: { '\n        ': 1.6, ' return': -2.0 }, targetLogit: 4.4 },
              { token: ' n', tokenId: 308, baseLogit: 2.3, markovBiasByPrev: { '\n        ': -0.8, ' return': 1.9 }, targetLogit: 1.8 },
              { token: 'pass', tokenId: 1920, baseLogit: 1.4, markovBiasByPrev: { '\n        ': 0.2 }, targetLogit: 1.0 },
            ],
          },
        ],
        bonusCandidates: [
          { token: ' n', tokenId: 308, prob: 0.86 },
          { token: ' 1', tokenId: 220, prob: 0.10 },
          { token: ' 0', tokenId: 219, prob: 0.04 },
        ],
      },
      {
        roundIndex: 1,
        roundTitle: '第 2 轮：承接纠偏词 ‘ 2’ 继续生成返回分支',
        prefixTokens: ['def', ' fib', '(', 'n', '):', '\n    ', 'if', ' n', ' <'],
        newContextCount: 4,
        anchorToken: ' 2',
        anchorTokenId: 221,
        slots: [
          {
            slotIdx: 0,
            confidenceLogit: 3.45,
            uniformDraw: 0.22,
            candidates: [
              { token: ':', tokenId: 25, baseLogit: 4.5, markovBiasByPrev: { ' 2': 1.8 }, targetLogit: 6.1 },
              { token: ')', tokenId: 8, baseLogit: 1.4, markovBiasByPrev: { ' 2': -0.5 }, targetLogit: 1.1 },
              { token: ' or', tokenId: 477, baseLogit: 1.6, markovBiasByPrev: { ' 2': -0.2 }, targetLogit: 1.3 },
            ],
          },
          {
            slotIdx: 1,
            confidenceLogit: 2.75,
            uniformDraw: 0.19,
            candidates: [
              { token: '\n        ', tokenId: 312, baseLogit: 3.6, markovBiasByPrev: { ':': 2.0 }, targetLogit: 5.5 },
              { token: ' return', tokenId: 1205, baseLogit: 2.5, markovBiasByPrev: { ':': 0.5 }, targetLogit: 2.6 },
              { token: '\n    ', tokenId: 268, baseLogit: 1.9, markovBiasByPrev: { ':': -0.6 }, targetLogit: 1.2 },
            ],
          },
          {
            slotIdx: 2,
            confidenceLogit: 2.38,
            uniformDraw: 0.27,
            candidates: [
              { token: 'return', tokenId: 470, baseLogit: 3.8, markovBiasByPrev: { '\n        ': 1.9 }, targetLogit: 5.6 },
              { token: 'pass', tokenId: 1920, baseLogit: 1.7, markovBiasByPrev: { '\n        ': 0.1 }, targetLogit: 1.4 },
              { token: 'n', tokenId: 77, baseLogit: 1.5, markovBiasByPrev: { '\n        ': -0.4 }, targetLogit: 1.1 },
            ],
          },
          {
            slotIdx: 3,
            confidenceLogit: 2.05,
            uniformDraw: 0.31,
            candidates: [
              { token: ' n', tokenId: 308, baseLogit: 3.5, markovBiasByPrev: { return: 2.1 }, targetLogit: 5.5 },
              { token: ' 1', tokenId: 220, baseLogit: 2.7, markovBiasByPrev: { return: 0.6 }, targetLogit: 2.5 },
              { token: ' 0', tokenId: 219, baseLogit: 1.8, markovBiasByPrev: { return: 0.1 }, targetLogit: 1.5 },
            ],
          },
          {
            slotIdx: 4,
            confidenceLogit: 1.58,
            uniformDraw: 0.24,
            candidates: [
              { token: '\n    ', tokenId: 268, baseLogit: 3.4, markovBiasByPrev: { ' n': 1.7 }, targetLogit: 5.0 },
              { token: '\n', tokenId: 198, baseLogit: 2.4, markovBiasByPrev: { ' n': 0.4 }, targetLogit: 2.4 },
              { token: ' +', tokenId: 489, baseLogit: 1.9, markovBiasByPrev: { ' n': -0.5 }, targetLogit: 1.2 },
            ],
          },
          {
            slotIdx: 5,
            confidenceLogit: 1.12,
            uniformDraw: 0.36,
            candidates: [
              { token: 'return', tokenId: 470, baseLogit: 3.3, markovBiasByPrev: { '\n    ': 1.6 }, targetLogit: 4.9 },
              { token: 'else', tokenId: 775, baseLogit: 2.6, markovBiasByPrev: { '\n    ': 0.5 }, targetLogit: 2.7 },
              { token: 'a', tokenId: 64, baseLogit: 1.8, markovBiasByPrev: { '\n    ': -0.2 }, targetLogit: 1.5 },
            ],
          },
          {
            slotIdx: 6,
            confidenceLogit: 0.88,
            uniformDraw: 0.29,
            candidates: [
              { token: ' fib', tokenId: 9120, baseLogit: 3.2, markovBiasByPrev: { return: 1.9 }, targetLogit: 5.1 },
              { token: ' n', tokenId: 308, baseLogit: 2.5, markovBiasByPrev: { return: 0.4 }, targetLogit: 2.1 },
              { token: ' (', tokenId: 320, baseLogit: 1.9, markovBiasByPrev: { return: 0.2 }, targetLogit: 1.8 },
            ],
          },
        ],
        bonusCandidates: [
          { token: '(', tokenId: 7, prob: 0.92 },
          { token: ' (', tokenId: 320, prob: 0.05 },
          { token: '_n', tokenId: 1842, prob: 0.03 },
        ],
      },
    ],
  },
  {
    id: 'math_gsm8k',
    title: 'Case 2 · GSM8K 算式：7 词整块全通过 + 免费 Bonus 词（τ=8）',
    badge: '高确定性峰值加速',
    summary:
      '算式结构强约束下，VanillaMarkov 保持 7 位草稿与 Target 全部一致，触发 verify_draft_tokens 的全接受分支，单轮前向直接推进上限 τ=8 个 Token。',
    defaultThreshold: 0.0,
    defaultTemperature: 0,
    rounds: [
      {
        roundIndex: 0,
        roundTitle: '第 1 轮：乘法与加法衔接（7 词全接受 + Bonus）',
        prefixTokens: ['Cost', ' =', ' 12', ' *', ' 5'],
        newContextCount: 5,
        anchorToken: ' =',
        anchorTokenId: 284,
        slots: [
          {
            slotIdx: 0,
            confidenceLogit: 3.85,
            uniformDraw: 0.12,
            candidates: [
              { token: ' 60', tokenId: 1924, baseLogit: 4.8, markovBiasByPrev: { ' =': 1.6 }, targetLogit: 6.5 },
              { token: ' 50', tokenId: 1731, baseLogit: 1.5, markovBiasByPrev: { ' =': 0.2 }, targetLogit: 1.4 },
              { token: ' $', tokenId: 400, baseLogit: 1.8, markovBiasByPrev: { ' =': 0.3 }, targetLogit: 1.7 },
            ],
          },
          {
            slotIdx: 1,
            confidenceLogit: 3.10,
            uniformDraw: 0.18,
            candidates: [
              { token: '.', tokenId: 13, baseLogit: 3.9, markovBiasByPrev: { ' 60': 1.7 }, targetLogit: 5.7 },
              { token: ' dollars', tokenId: 9102, baseLogit: 2.8, markovBiasByPrev: { ' 60': 0.4 }, targetLogit: 2.9 },
              { token: ',', tokenId: 11, baseLogit: 1.9, markovBiasByPrev: { ' 60': -0.2 }, targetLogit: 1.6 },
            ],
          },
          {
            slotIdx: 2,
            confidenceLogit: 2.55,
            uniformDraw: 0.25,
            candidates: [
              { token: '\n', tokenId: 198, baseLogit: 3.6, markovBiasByPrev: { '.': 1.8 }, targetLogit: 5.4 },
              { token: ' Total', tokenId: 8411, baseLogit: 2.5, markovBiasByPrev: { '.': 0.5 }, targetLogit: 2.7 },
              { token: ' Then', tokenId: 5112, baseLogit: 2.1, markovBiasByPrev: { '.': 0.3 }, targetLogit: 2.1 },
            ],
          },
          {
            slotIdx: 3,
            confidenceLogit: 2.08,
            uniformDraw: 0.21,
            candidates: [
              { token: '60', tokenId: 1925, baseLogit: 3.4, markovBiasByPrev: { '\n': 1.6 }, targetLogit: 5.1 },
              { token: 'Total', tokenId: 8410, baseLogit: 2.7, markovBiasByPrev: { '\n': 0.6 }, targetLogit: 2.9 },
              { token: 'So', tokenId: 4511, baseLogit: 2.0, markovBiasByPrev: { '\n': 0.2 }, targetLogit: 2.0 },
            ],
          },
          {
            slotIdx: 4,
            confidenceLogit: 1.72,
            uniformDraw: 0.19,
            candidates: [
              { token: ' +', tokenId: 489, baseLogit: 3.5, markovBiasByPrev: { '60': 1.9 }, targetLogit: 5.4 },
              { token: ' -', tokenId: 482, baseLogit: 2.0, markovBiasByPrev: { '60': 0.2 }, targetLogit: 1.9 },
              { token: ' *', tokenId: 353, baseLogit: 1.6, markovBiasByPrev: { '60': -0.3 }, targetLogit: 1.3 },
            ],
          },
          {
            slotIdx: 5,
            confidenceLogit: 1.38,
            uniformDraw: 0.29,
            candidates: [
              { token: ' 15', tokenId: 868, baseLogit: 3.3, markovBiasByPrev: { ' +': 1.7 }, targetLogit: 5.0 },
              { token: ' 10', tokenId: 605, baseLogit: 2.1, markovBiasByPrev: { ' +': 0.3 }, targetLogit: 2.1 },
              { token: ' 5', tokenId: 220, baseLogit: 1.8, markovBiasByPrev: { ' +': 0.1 }, targetLogit: 1.7 },
            ],
          },
          {
            slotIdx: 6,
            confidenceLogit: 1.10,
            uniformDraw: 0.24,
            candidates: [
              { token: ' =', tokenId: 284, baseLogit: 3.4, markovBiasByPrev: { ' 15': 1.9 }, targetLogit: 5.3 },
              { token: '\n', tokenId: 198, baseLogit: 1.7, markovBiasByPrev: { ' 15': -0.4 }, targetLogit: 1.2 },
              { token: '.', tokenId: 13, baseLogit: 1.6, markovBiasByPrev: { ' 15': -0.3 }, targetLogit: 1.1 },
            ],
          },
        ],
        bonusCandidates: [
          { token: ' 75', tokenId: 2175, prob: 0.94 },
          { token: ' $', tokenId: 400, prob: 0.04 },
          { token: ' 70', tokenId: 2170, prob: 0.02 },
        ],
      },
      {
        roundIndex: 1,
        roundTitle: '第 2 轮：承接 Bonus 词 ‘ 75’ 收尾输出答案',
        prefixTokens: ['Cost', ' =', ' 12', ' *', ' 5', ' =', ' 60', '.', '\n', '60', ' +', ' 15', ' ='],
        newContextCount: 8,
        anchorToken: ' 75',
        anchorTokenId: 2175,
        slots: [
          {
            slotIdx: 0,
            confidenceLogit: 3.42,
            uniformDraw: 0.14,
            candidates: [
              { token: '.', tokenId: 13, baseLogit: 4.2, markovBiasByPrev: { ' 75': 1.6 }, targetLogit: 5.8 },
              { token: '\n', tokenId: 198, baseLogit: 2.1, markovBiasByPrev: { ' 75': 0.3 }, targetLogit: 2.3 },
              { token: ' dollars', tokenId: 9102, baseLogit: 1.9, markovBiasByPrev: { ' 75': 0.2 }, targetLogit: 2.0 },
            ],
          },
          {
            slotIdx: 1,
            confidenceLogit: 2.88,
            uniformDraw: 0.22,
            candidates: [
              { token: '\n', tokenId: 198, baseLogit: 3.8, markovBiasByPrev: { '.': 1.7 }, targetLogit: 5.5 },
              { token: ' ####', tokenId: 15220, baseLogit: 2.5, markovBiasByPrev: { '.': 0.4 }, targetLogit: 2.7 },
              { token: ' Answer', tokenId: 9512, baseLogit: 1.8, markovBiasByPrev: { '.': 0.1 }, targetLogit: 1.8 },
            ],
          },
          {
            slotIdx: 2,
            confidenceLogit: 2.60,
            uniformDraw: 0.19,
            candidates: [
              { token: '####', tokenId: 15219, baseLogit: 4.0, markovBiasByPrev: { '\n': 1.8 }, targetLogit: 5.9 },
              { token: 'Answer', tokenId: 9511, baseLogit: 2.2, markovBiasByPrev: { '\n': 0.3 }, targetLogit: 2.3 },
              { token: 'The', tokenId: 791, baseLogit: 1.7, markovBiasByPrev: { '\n': 0.1 }, targetLogit: 1.7 },
            ],
          },
          {
            slotIdx: 3,
            confidenceLogit: 3.50,
            uniformDraw: 0.11,
            candidates: [
              { token: ' 75', tokenId: 2175, baseLogit: 4.7, markovBiasByPrev: { '####': 2.0 }, targetLogit: 6.8 },
              { token: ' 60', tokenId: 1924, baseLogit: 1.4, markovBiasByPrev: { '####': -0.3 }, targetLogit: 1.0 },
              { token: ' $', tokenId: 400, baseLogit: 1.6, markovBiasByPrev: { '####': 0.1 }, targetLogit: 1.5 },
            ],
          },
          {
            slotIdx: 4,
            confidenceLogit: 2.95,
            uniformDraw: 0.16,
            candidates: [
              { token: '<|im_end|>', tokenId: 151645, baseLogit: 4.4, markovBiasByPrev: { ' 75': 1.7 }, targetLogit: 6.2 },
              { token: '\n', tokenId: 198, baseLogit: 2.0, markovBiasByPrev: { ' 75': 0.2 }, targetLogit: 2.1 },
              { token: '.', tokenId: 13, baseLogit: 1.5, markovBiasByPrev: { ' 75': -0.4 }, targetLogit: 1.0 },
            ],
          },
          {
            slotIdx: 5,
            confidenceLogit: -0.90,
            uniformDraw: 0.52,
            candidates: [
              { token: '\n', tokenId: 198, baseLogit: 2.6, markovBiasByPrev: { '<|im_end|>': 0.8 }, targetLogit: 3.3 },
              { token: '<|endoftext|>', tokenId: 151643, baseLogit: 2.2, markovBiasByPrev: { '<|im_end|>': 0.5 }, targetLogit: 2.6 },
              { token: ' ', tokenId: 220, baseLogit: 1.2, markovBiasByPrev: { '<|im_end|>': -0.6 }, targetLogit: 0.6 },
            ],
          },
          {
            slotIdx: 6,
            confidenceLogit: -1.40,
            uniformDraw: 0.64,
            candidates: [
              { token: '<|endoftext|>', tokenId: 151643, baseLogit: 2.4, markovBiasByPrev: { '\n': 0.5 }, targetLogit: 2.8 },
              { token: '\n', tokenId: 198, baseLogit: 2.0, markovBiasByPrev: { '\n': 0.1 }, targetLogit: 2.0 },
              { token: ' ', tokenId: 220, baseLogit: 1.1, markovBiasByPrev: { '\n': -0.5 }, targetLogit: 0.6 },
            ],
          },
        ],
        bonusCandidates: [
          { token: '\n', tokenId: 198, prob: 0.88 },
          { token: '<|endoftext|>', tokenId: 151643, prob: 0.12 },
        ],
      },
    ],
  },
  {
    id: 'chat_mtbench',
    title: 'Case 3 · 开放对话：高熵语境置信度骤降与前缀截断省算力',
    badge: 'MT-Bench 置信度调度',
    summary:
      '开放措辞在第 2 位后熵急剧增大，AcceptRatePredictor 识别出尾部存活率跌至 0.29 以下，在 thr=0.50 下将送检数从 7 砍到 2，窗口利用率从 37.5% 提升至 100% 且不损失 τ=3。',
    defaultThreshold: 0.5,
    defaultTemperature: 1,
    rounds: [
      {
        roundIndex: 0,
        roundTitle: '第 1 轮：旅行建议开篇（thr=0.50 精准砍掉后 5 个无效词）',
        prefixTokens: ['Here', ' are', ' three', ' travel', ' tips'],
        newContextCount: 5,
        anchorToken: ':',
        anchorTokenId: 25,
        slots: [
          {
            slotIdx: 0,
            confidenceLogit: 2.35, // 0.913
            uniformDraw: 0.24,
            candidates: [
              { token: '\n', tokenId: 198, baseLogit: 3.7, markovBiasByPrev: { ':': 1.8 }, targetLogit: 5.4 },
              { token: ' 1', tokenId: 220, baseLogit: 2.3, markovBiasByPrev: { ':': 0.4 }, targetLogit: 2.6 },
              { token: ' First', tokenId: 5412, baseLogit: 1.9, markovBiasByPrev: { ':': 0.1 }, targetLogit: 1.9 },
            ],
          },
          {
            slotIdx: 1,
            confidenceLogit: 1.28, // 0.782
            uniformDraw: 0.30,
            candidates: [
              { token: '1', tokenId: 16, baseLogit: 3.2, markovBiasByPrev: { '\n': 1.7 }, targetLogit: 4.8 },
              { token: '-', tokenId: 12, baseLogit: 2.7, markovBiasByPrev: { '\n': 0.6 }, targetLogit: 3.1 },
              { token: '*', tokenId: 9, baseLogit: 2.0, markovBiasByPrev: { '\n': 0.2 }, targetLogit: 2.0 },
            ],
          },
          {
            slotIdx: 2,
            confidenceLogit: -0.08, // 0.480 (< 0.50 -> truncated at thr=0.5; if thr=0.0, sent & rejected!)
            uniformDraw: 0.72,
            candidates: [
              { token: '.', tokenId: 13, baseLogit: 2.9, markovBiasByPrev: { '1': 1.4 }, targetLogit: 3.8 },
              { token: ')', tokenId: 8, baseLogit: 2.2, markovBiasByPrev: { '1': 0.5 }, targetLogit: 3.7 },
              { token: ':', tokenId: 25, baseLogit: 1.8, markovBiasByPrev: { '1': 0.1 }, targetLogit: 1.8 },
            ],
          },
          {
            slotIdx: 3,
            confidenceLogit: -0.90, // 0.289
            uniformDraw: 0.65,
            candidates: [
              { token: ' Pack', tokenId: 14120, baseLogit: 2.5, markovBiasByPrev: { '.': 1.1 }, targetLogit: 2.1 },
              { token: ' **', tokenId: 3070, baseLogit: 2.4, markovBiasByPrev: { '.': 0.8 }, targetLogit: 4.3 },
              { token: ' Plan', tokenId: 10312, baseLogit: 2.2, markovBiasByPrev: { '.': 0.6 }, targetLogit: 2.4 },
            ],
          },
          {
            slotIdx: 4,
            confidenceLogit: -1.32, // 0.211
            uniformDraw: 0.58,
            candidates: [
              { token: ' light', tokenId: 3177, baseLogit: 2.6, markovBiasByPrev: { ' Pack': 1.5, ' **': -0.8 }, targetLogit: 1.7 },
              { token: 'Book', tokenId: 9810, baseLogit: 2.2, markovBiasByPrev: { ' Pack': -1.0, ' **': 1.6 }, targetLogit: 3.9 },
              { token: ' early', tokenId: 4216, baseLogit: 2.0, markovBiasByPrev: { ' Pack': 0.2, ' **': 0.1 }, targetLogit: 2.0 },
            ],
          },
          {
            slotIdx: 5,
            confidenceLogit: -1.66, // 0.160
            uniformDraw: 0.60,
            candidates: [
              { token: ' and', tokenId: 323, baseLogit: 2.3, markovBiasByPrev: { ' light': 1.1 }, targetLogit: 2.0 },
              { token: ' early', tokenId: 4216, baseLogit: 2.1, markovBiasByPrev: { ' light': -0.4, Book: 1.5 }, targetLogit: 3.6 },
              { token: '.', tokenId: 13, baseLogit: 2.1, markovBiasByPrev: { ' light': 0.7 }, targetLogit: 1.9 },
            ],
          },
          {
            slotIdx: 6,
            confidenceLogit: -1.99, // 0.120
            uniformDraw: 0.62,
            candidates: [
              { token: ' smart', tokenId: 7941, baseLogit: 2.2, markovBiasByPrev: { ' and': 1.0 }, targetLogit: 1.8 },
              { token: '**', tokenId: 334, baseLogit: 2.0, markovBiasByPrev: { ' and': -0.5, ' early': 1.4 }, targetLogit: 3.5 },
              { token: ' carry', tokenId: 6912, baseLogit: 1.9, markovBiasByPrev: { ' and': 0.5 }, targetLogit: 1.7 },
            ],
          },
        ],
        bonusCandidates: [
          { token: '.', tokenId: 13, prob: 0.52 },
          { token: ')', tokenId: 8, prob: 0.41 },
          { token: ':', tokenId: 25, prob: 0.07 },
        ],
      },
      {
        roundIndex: 1,
        roundTitle: '第 2 轮：进入 Markdown 加粗小标题子句',
        prefixTokens: ['Here', ' are', ' three', ' travel', ' tips', ':', '\n', '1'],
        newContextCount: 3,
        anchorToken: '.',
        anchorTokenId: 13,
        slots: [
          {
            slotIdx: 0,
            confidenceLogit: 1.95,
            uniformDraw: 0.21,
            candidates: [
              { token: ' **', tokenId: 3070, baseLogit: 3.4, markovBiasByPrev: { '.': 1.5 }, targetLogit: 4.9 },
              { token: ' Pack', tokenId: 14120, baseLogit: 2.6, markovBiasByPrev: { '.': 0.6 }, targetLogit: 2.8 },
              { token: ' Plan', tokenId: 10312, baseLogit: 2.3, markovBiasByPrev: { '.': 0.4 }, targetLogit: 2.5 },
            ],
          },
          {
            slotIdx: 1,
            confidenceLogit: 0.85,
            uniformDraw: 0.34,
            candidates: [
              { token: 'Pack', tokenId: 14119, baseLogit: 2.9, markovBiasByPrev: { ' **': 1.3 }, targetLogit: 4.1 },
              { token: 'Book', tokenId: 9810, baseLogit: 2.7, markovBiasByPrev: { ' **': 1.0 }, targetLogit: 3.8 },
              { token: 'Check', tokenId: 7610, baseLogit: 2.1, markovBiasByPrev: { ' **': 0.4 }, targetLogit: 2.3 },
            ],
          },
          {
            slotIdx: 2,
            confidenceLogit: 1.42,
            uniformDraw: 0.25,
            candidates: [
              { token: ' Light', tokenId: 9411, baseLogit: 3.1, markovBiasByPrev: { Pack: 2.0, Book: -1.1 }, targetLogit: 5.0 },
              { token: ' Early', tokenId: 12104, baseLogit: 2.8, markovBiasByPrev: { Pack: -0.9, Book: 1.9 }, targetLogit: 1.9 },
              { token: ' Smart', tokenId: 13410, baseLogit: 2.1, markovBiasByPrev: { Pack: 0.5, Book: 0.2 }, targetLogit: 2.4 },
            ],
          },
          {
            slotIdx: 3,
            confidenceLogit: 2.10,
            uniformDraw: 0.18,
            candidates: [
              { token: '**:', tokenId: 9651, baseLogit: 3.5, markovBiasByPrev: { ' Light': 1.8 }, targetLogit: 5.3 },
              { token: '**', tokenId: 334, baseLogit: 2.8, markovBiasByPrev: { ' Light': 0.6 }, targetLogit: 3.1 },
              { token: ' &', tokenId: 612, baseLogit: 1.6, markovBiasByPrev: { ' Light': -0.3 }, targetLogit: 1.2 },
            ],
          },
          {
            slotIdx: 4,
            confidenceLogit: -0.45,
            uniformDraw: 0.68,
            candidates: [
              { token: ' Use', tokenId: 5512, baseLogit: 2.5, markovBiasByPrev: { '**:': 1.1 }, targetLogit: 2.8 },
              { token: ' Stick', tokenId: 19412, baseLogit: 2.2, markovBiasByPrev: { '**:': 0.7 }, targetLogit: 4.1 },
              { token: ' Bring', tokenId: 16410, baseLogit: 2.3, markovBiasByPrev: { '**:': 0.9 }, targetLogit: 2.7 },
            ],
          },
          {
            slotIdx: 5,
            confidenceLogit: -1.10,
            uniformDraw: 0.57,
            candidates: [
              { token: ' a', tokenId: 264, baseLogit: 2.8, markovBiasByPrev: { ' Use': 1.4, ' Stick': -0.7 }, targetLogit: 2.1 },
              { token: ' to', tokenId: 311, baseLogit: 2.4, markovBiasByPrev: { ' Use': -0.8, ' Stick': 1.8 }, targetLogit: 4.0 },
              { token: ' carry', tokenId: 6912, baseLogit: 1.9, markovBiasByPrev: { ' Use': 0.3 }, targetLogit: 1.8 },
            ],
          },
          {
            slotIdx: 6,
            confidenceLogit: -1.55,
            uniformDraw: 0.66,
            candidates: [
              { token: ' carry-on', tokenId: 28410, baseLogit: 2.5, markovBiasByPrev: { ' a': 1.5, ' to': -0.9 }, targetLogit: 2.0 },
              { token: ' one', tokenId: 832, baseLogit: 2.3, markovBiasByPrev: { ' a': -0.6, ' to': 1.4 }, targetLogit: 3.7 },
              { token: ' backpack', tokenId: 31420, baseLogit: 2.1, markovBiasByPrev: { ' a': 0.9 }, targetLogit: 2.1 },
            ],
          },
        ],
        bonusCandidates: [
          { token: ' Stick', tokenId: 19412, prob: 0.58 },
          { token: ' Use', tokenId: 5512, prob: 0.24 },
          { token: ' Bring', tokenId: 16410, prob: 0.18 },
        ],
      },
    ],
  },
];

export function evaluateInferenceCase(
  caseId: string,
  roundIndex: 0 | 1,
  threshold: number,
  temperature: 0 | 1
): EvaluatedInferenceCase {
  const caseDef = INFERENCE_CASES.find((c) => c.id === caseId) ?? INFERENCE_CASES[0];
  const roundSpec = caseDef.rounds[roundIndex] ?? caseDef.rounds[0];
  const blockSize = roundSpec.slots.length;
  const startPos = roundSpec.prefixTokens.length;
  const draftInputTokens = [
    roundSpec.anchorToken,
    ...Array.from({ length: blockSize - 1 }, () => '<MASK>'),
  ];
  const draftPositionIds = Array.from({ length: blockSize }, (_, k) => startPos + k);

  // Step 1 & 2: Sequential VanillaMarkov rollout over parallel base_logits
  let prevToken = roundSpec.anchorToken;
  let runningCumprod = 1;
  const preliminarySlots: Omit<
    EvaluatedInferenceSlot,
    'scheduledForVerify' | 'acceptProb' | 'rawAccepted' | 'outcome'
  >[] = [];

  for (let k = 0; k < blockSize; k++) {
    const spec = roundSpec.slots[k];
    const baseLogits = spec.candidates.map((c) => c.baseLogit);
    const baseProbs = softmax(baseLogits, 1.0);
    let baseBestIdx = 0;
    for (let i = 1; i < baseLogits.length; i++) {
      if (baseLogits[i] > baseLogits[baseBestIdx]) baseBestIdx = i;
    }

    const biases = spec.candidates.map((c) => c.markovBiasByPrev[prevToken] ?? 0);
    const stepLogits = spec.candidates.map((c, i) => c.baseLogit + biases[i]);

    // Sample draft token deterministically by highest corrected logit so case narrative is stable,
    // while computing exact draft_probs at the active temperature (1.0 vs 0.0) per draft_ops.py!
    let sampledIdx = 0;
    for (let i = 1; i < stepLogits.length; i++) {
      if (stepLogits[i] > stepLogits[sampledIdx]) sampledIdx = i;
    }
    const draftProbs = softmax(stepLogits, temperature);
    const targetLogits = spec.candidates.map((c) => c.targetLogit);
    const targetProbs = softmax(targetLogits, temperature);
    let targetBestIdx = 0;
    for (let i = 1; i < targetLogits.length; i++) {
      if (targetLogits[i] > targetLogits[targetBestIdx]) targetBestIdx = i;
    }

    // Residual distribution clamp(p_target - p_draft, min=0) normalized per sampling.py:sample_residual
    const rawResidual = spec.candidates.map((_, i) => Math.max(0, targetProbs[i] - draftProbs[i]));
    const residualMass = rawResidual.reduce((a, b) => a + b, 0);
    const residualProbs =
      residualMass <= 1e-8
        ? [...targetProbs]
        : rawResidual.map((r) => r / residualMass);

    const stepConfidence = sigmoid(spec.confidenceLogit);
    runningCumprod *= stepConfidence;

    const candidates: EvaluatedCandidateProb[] = spec.candidates.map((c, i) => ({
      token: c.token,
      tokenId: c.tokenId,
      baseLogit: c.baseLogit,
      baseProb: baseProbs[i],
      markovBias: biases[i],
      stepLogit: stepLogits[i],
      draftProb: draftProbs[i],
      targetProb: targetProbs[i],
      residualProb: residualProbs[i],
    }));

    const chosen = candidates[sampledIdx];
    preliminarySlots.push({
      slotIdx: k,
      positionId: startPos + k,
      prevToken,
      baseTopToken: spec.candidates[baseBestIdx].token,
      baseTopProb: baseProbs[baseBestIdx],
      sampledToken: chosen.token,
      sampledTokenId: chosen.tokenId,
      draftProbSelected: chosen.draftProb,
      targetTopToken: spec.candidates[targetBestIdx].token,
      targetProbSelected: chosen.targetProb,
      confidenceLogit: spec.confidenceLogit,
      stepConfidence,
      cumprodConfidence: runningCumprod,
      uniformDraw: spec.uniformDraw,
      candidates,
    });

    prevToken = chosen.token;
  }

  // Step 3: _confident_prefix_length (draft_ops.py lines 77-87)
  let scheduledLength = blockSize;
  if (threshold > 0) {
    const firstBelow = preliminarySlots.findIndex((s) => s.stepConfidence < threshold);
    if (firstBelow !== -1) scheduledLength = firstBelow;
  }

  // Step 4: verify_draft_tokens (base_evaluator.py lines 174-300)
  let prefixAlive = true;
  let acceptedDraftTokens = 0;
  let firstRejectedSlot: number | null = null;

  const slots: EvaluatedInferenceSlot[] = preliminarySlots.map((s, k) => {
    const scheduledForVerify = k < scheduledLength;
    if (!scheduledForVerify) {
      return {
        ...s,
        scheduledForVerify: false,
        acceptProb: 0,
        rawAccepted: false,
        outcome: 'truncated_by_confidence',
      };
    }
    const pTarget = s.targetProbSelected;
    const pDraft = Math.max(s.draftProbSelected, 1e-8);
    const acceptProb = Math.min(1, pTarget / pDraft);
    const rawAccepted =
      temperature === 0
        ? s.sampledToken === s.targetTopToken
        : s.uniformDraw < acceptProb;

    if (prefixAlive && rawAccepted) {
      acceptedDraftTokens++;
      return {
        ...s,
        scheduledForVerify: true,
        acceptProb,
        rawAccepted: true,
        outcome: 'accepted',
      };
    }
    if (prefixAlive && !rawAccepted) {
      prefixAlive = false;
      firstRejectedSlot = k;
      return {
        ...s,
        scheduledForVerify: true,
        acceptProb,
        rawAccepted: false,
        outcome: 'rejected',
      };
    }
    return {
      ...s,
      scheduledForVerify: true,
      acceptProb,
      rawAccepted,
      outcome: 'discarded_after_reject',
    };
  });

  // Next token selection: sample_residual if 0 < m and a < m, else sample_from_probs(target_probs[:, -1])
  let nextToken = roundSpec.bonusCandidates[0]?.token ?? '';
  let nextTokenSource: EvaluatedInferenceCase['nextTokenSource'] = 'bonus_last_pos';

  if (scheduledLength === 0) {
    // Target verifies [anchor] alone and samples position 0
    const s0 = slots[0];
    let bestIdx = 0;
    for (let i = 1; i < s0.candidates.length; i++) {
      if (s0.candidates[i].targetProb > s0.candidates[bestIdx].targetProb) bestIdx = i;
    }
    nextToken = s0.candidates[bestIdx].token;
    nextTokenSource = 'fallback_anchor_only';
  } else if (acceptedDraftTokens < scheduledLength) {
    const rej = slots[acceptedDraftTokens];
    let bestRes = 0;
    for (let i = 1; i < rej.candidates.length; i++) {
      if (rej.candidates[i].residualProb > rej.candidates[bestRes].residualProb) bestRes = i;
    }
    nextToken = rej.candidates[bestRes].token;
    nextTokenSource = 'residual_resample';
  } else {
    // All m scheduled draft tokens accepted! If m < blockSize, bonus comes from slot[m]'s target distribution!
    if (scheduledLength < blockSize) {
      const bonusSlot = slots[scheduledLength];
      nextToken = bonusSlot.targetTopToken;
    } else {
      nextToken = roundSpec.bonusCandidates[0].token;
    }
    nextTokenSource = 'bonus_last_pos';
  }

  const verifyInputTokens = [
    roundSpec.anchorToken,
    ...slots.slice(0, scheduledLength).map((s) => s.sampledToken),
  ];
  const verifyPositionIds = Array.from({ length: scheduledLength + 1 }, (_, i) => startPos + i);
  const committedTokens = [
    ...slots.slice(0, acceptedDraftTokens).map((s) => s.sampledToken),
    nextToken,
  ];
  const acceptanceLengthTau = acceptedDraftTokens + 1;
  const verifyRate = acceptanceLengthTau / (scheduledLength + 1);
  const nextStartPos = startPos + acceptanceLengthTau;
  const nextRoundTargetHiddenTokens = [
    roundSpec.anchorToken,
    ...slots.slice(0, acceptedDraftTokens).map((s) => s.sampledToken),
  ];

  // Build exact Dual DynamicCache memory segments
  const priorCachedLen = Math.max(0, startPos - roundSpec.newContextCount);
  const historyTokens = roundSpec.prefixTokens.slice(0, priorCachedLen);
  const newCtxTokens = roundSpec.prefixTokens.slice(priorCachedLen);

  const draftCacheDuringForward: CacheSegment[] = [
    ...(historyTokens.length
      ? [{ label: '历史已缓存 Context KV', tokens: historyTokens, kind: 'history' as const, startPos: 0 }]
      : []),
    ...(newCtxTokens.length
      ? [
          {
            label: '本轮新注入 k_ctx / v_ctx',
            tokens: newCtxTokens,
            kind: 'new_context' as const,
            startPos: priorCachedLen,
          },
        ]
      : []),
    {
      label: '本轮 7 个草稿槽 k_noise（算完即 crop）',
      tokens: draftInputTokens,
      kind: 'temp_draft_cropped',
      startPos,
    },
  ];

  const draftCacheAfterCrop: CacheSegment[] = [
    ...(roundSpec.prefixTokens.length
      ? [
          {
            label: `crop(${startPos}) 后保留的纯净 Context KV`,
            tokens: roundSpec.prefixTokens,
            kind: 'verified_kept' as const,
            startPos: 0,
          },
        ]
      : []),
  ];

  const keptVerifyTokens = verifyInputTokens.slice(0, acceptanceLengthTau);
  const croppedVerifyTokens = verifyInputTokens.slice(acceptanceLengthTau);

  const targetCacheDuringVerify: CacheSegment[] = [
    {
      label: `前文 Target KV [0..${startPos - 1}]`,
      tokens: roundSpec.prefixTokens,
      kind: 'history',
      startPos: 0,
    },
    {
      label: `本轮确认保留 [${startPos}..${nextStartPos - 1}]`,
      tokens: keptVerifyTokens,
      kind: 'verified_kept',
      startPos,
    },
    ...(croppedVerifyTokens.length
      ? [
          {
            label: `拒绝位及后缀 KV（crop(${nextStartPos}) 裁除）`,
            tokens: croppedVerifyTokens,
            kind: 'rejected_cropped' as const,
            startPos: nextStartPos,
          },
        ]
      : []),
  ];

  const targetCacheAfterCrop: CacheSegment[] = [
    {
      label: `Target Cache 有效前缀 [0..${nextStartPos - 1}]`,
      tokens: [...roundSpec.prefixTokens, ...keptVerifyTokens],
      kind: 'verified_kept',
      startPos: 0,
    },
  ];

  return {
    caseDef,
    roundSpec,
    roundIndex,
    threshold,
    temperature,
    blockSize,
    startPos,
    prefixTokens: roundSpec.prefixTokens,
    anchorToken: roundSpec.anchorToken,
    draftInputTokens,
    draftPositionIds,
    slots,
    scheduledLength,
    verifyInputTokens,
    verifyPositionIds,
    acceptedDraftTokens,
    firstRejectedSlot,
    nextToken,
    nextTokenSource,
    committedTokens,
    acceptanceLengthTau,
    verifyRate,
    nextStartPos,
    nextRoundTargetHiddenTokens,
    draftCacheDuringForward,
    draftCacheAfterCrop,
    targetCacheDuringVerify,
    targetCacheAfterCrop,
  };
}

// ============================================================================
// TRAINING CONCRETE CASE ENGINE (common.py + qwen3/modeling.py + loss.py)
// ============================================================================

export interface TrainingTokenSpec {
  pos: number;
  token: string;
  role: 'prompt' | 'assistant';
  lossMask: 0 | 1;
}

export interface TrainingSlotDistSpec {
  offset: number; // 1..block_size
  /** Raw L1 probability distance sum_v |p_draft(v) - p_target(v)| in [0, 2] */
  rawL1Distance: number;
  /** Cross entropy -log p_draft(target_id) */
  rawCeLoss: number;
  /** Raw confidence logit predicted by AcceptRatePredictor(cat([h, W1[prev]])) */
  confidenceLogit: number;
  /** Top-1 predicted draft token (after Teacher-Forced VanillaMarkov) */
  draftTopToken: string;
}

export interface TrainingAnchorSpec {
  blockIdx: 0 | 1;
  title: string;
  anchorPos: number;
  slots: TrainingSlotDistSpec[];
}

export interface TrainingCaseDefinition {
  id: string;
  title: string;
  badge: string;
  summary: string;
  tokens: TrainingTokenSpec[];
  anchors: [TrainingAnchorSpec, TrainingAnchorSpec];
}

export interface EvaluatedTrainingSlot {
  slotIdx: number; // 0..6
  noiseToken: string;
  draftPosId: number;
  labelIndex: number;
  safeLabelIndex: number;
  targetPredIndex: number;
  prevToken: string;
  targetToken: string;
  draftTopToken: string;
  inBoundsAndLossEnabled: boolean;
  /** Contiguous valid prefix mask from build_eval_mask(...).cumprod(dim=-1) */
  evalMask: boolean;
  /** exp(-k / gamma) */
  decayWeight: number;
  /** evalMask * decayWeight */
  lossWeight: number;
  l1Distance: number;
  ceLoss: number;
  /** Theoretical single-step acceptance rate target: clamp(1 - 0.5 * L1, 0, 1).detach() */
  theoreticalAcceptTarget: number;
  confidencePredProb: number;
  bceLoss: number;
}

export interface AttentionMaskCell {
  qFlatIdx: number;
  qBlockId: number;
  qSlotIdx: number;
  qPosId: number;
  kvIdx: number;
  isContext: boolean;
  kvBlockId: number | null;
  visible: boolean;
  reason: string;
}

export interface EvaluatedTrainingCase {
  caseDef: TrainingCaseDefinition;
  blockSize: number;
  seqLen: number;
  activeBlockIdx: 0 | 1;
  lossDecayGamma: number;
  validAnchorCandidatePositions: number[];
  sampledAnchorPositions: [number, number];
  blocks: [EvaluatedTrainingSlot[], EvaluatedTrainingSlot[]];
  activeSlots: EvaluatedTrainingSlot[];
  /** Compact 2D FlexAttention mask for the 2 sampled blocks: rows = 2 * 7 = 14, cols = seqLen + 14 */
  attentionMaskGrid: AttentionMaskCell[][];
  weightedL1Loss: number;
  weightedCeLoss: number;
  weightedConfidenceBceLoss: number;
  totalBackwardLoss: number;
  expectedTauActiveBlock: number;
}

export interface TrainingStageMeta {
  index: number;
  codeAnchor: string;
  title: string;
  summary: (ev: EvaluatedTrainingCase) => string;
}

export const TRAINING_STAGES: TrainingStageMeta[] = [
  {
    index: 0,
    codeAnchor: 'prepare_target_cache.py · run_target_forward_with_hooks',
    title: 'On-Policy 样本解析与 Target 5 层特征缓存',
    summary: (ev) =>
      `序列总长 S=${ev.seqLen}：GeneralParser 将 Assistant 区间（${ev.caseDef.tokens.filter((t) => t.lossMask === 1).length} 词）标为 loss_mask=1；Target Hook 抓取 5 层拼接特征 [S, 5D] 与末层特征 [S, D] 写入 mmap 分片。`,
  },
  {
    index: 1,
    codeAnchor: 'common.py · sample_anchor_positions / create_noise_embed / create_dspark_attention_mask',
    title: '锚点采样、噪声块嵌入与 FlexAttention 块掩码',
    summary: (ev) =>
      `从 ${ev.validAnchorCandidatePositions.length} 个合法候选位采出锚点 pos=${ev.sampledAnchorPositions.join(', ')}；每块构造 [Anchor, <MASK>×6] 过冻结 embed_tokens，生成 Q(${2 * ev.blockSize})×KV(${ev.seqLen + 2 * ev.blockSize}) 块掩码。`,
  },
  {
    index: 2,
    codeAnchor: 'qwen3/modeling.py · _forward_backbone (fc + hidden_norm + 5×Layer)',
    title: '上下文母线降维广播与 5 层双流主干前向',
    summary: (ev) =>
      `序列 S=${ev.seqLen} 的 Target 特征经 fc(5D→D)+hidden_norm 只算一次并广播注入全部 5 层 k_proj/v_proj；草稿噪声流只作为 Q 与 MLP 输入串行穿过 L0→L4，输出 output_hidden_4d [1, 2, 7, D]。`,
  },
  {
    index: 3,
    codeAnchor: 'qwen3/modeling.py · forward + markov_head.py · apply_block_logits',
    title: '冻结 lm_head 双路复用 + Teacher-Forced Markov 与置信度头',
    summary: (ev) =>
      `冻结 lm_head 同时算出草稿 base_logits 与对齐目标 aligned_target_logits；Block ${ev.activeBlockIdx} 真实前驱词 [${ev.activeSlots.map((s) => displayToken(s.prevToken)).join(', ')}] 并行驱动 VanillaMarkov 偏置与置信度预测。`,
  },
  {
    index: 4,
    codeAnchor: 'loss.py · compute_dspark_loss (0.9·L1 + 0.1·CE + 1.0·BCE)',
    title: '位置衰减混合损失与反向梯度截断回传',
    summary: (ev) =>
      `当前检视块有效监督 ${ev.activeSlots.filter((s) => s.evalMask).length}/7 位，γ=${ev.lossDecayGamma.toFixed(1)} 衰减加权得 0.9·L1(${ev.weightedL1Loss.toFixed(3)}) + 0.1·CE(${ev.weightedCeLoss.toFixed(3)}) + 1.0·BCE(${ev.weightedConfidenceBceLoss.toFixed(3)}) = ${ev.totalBackwardLoss.toFixed(3)}。`,
  },
];

export const TRAINING_CASES: TrainingCaseDefinition[] = [
  {
    id: 'train_math_blocks',
    title: '训练样本 1 · 算术对话：常规满块 vs 序列尾部越界 cumprod 掩码',
    badge: '含边界截断对照',
    summary:
      '12 个 Token 的完整对话序列（前 4 位 User Prompt loss_mask=0，后 8 位 Assistant 回答 loss_mask=1）。对比 Anchor 0（7 位全部有效）与 Anchor 1（触达序列末尾触发 eval_mask.cumprod 连续截断）。',
    tokens: [
      { pos: 0, token: '<|user|>', role: 'prompt', lossMask: 0 },
      { pos: 1, token: '2+3=?', role: 'prompt', lossMask: 0 },
      { pos: 2, token: '<|im_end|>', role: 'prompt', lossMask: 0 },
      { pos: 3, token: '<|assistant|>', role: 'prompt', lossMask: 0 },
      { pos: 4, token: '2', role: 'assistant', lossMask: 1 },
      { pos: 5, token: '+', role: 'assistant', lossMask: 1 },
      { pos: 6, token: '3', role: 'assistant', lossMask: 1 },
      { pos: 7, token: '=', role: 'assistant', lossMask: 1 },
      { pos: 8, token: '5', role: 'assistant', lossMask: 1 },
      { pos: 9, token: '.', role: 'assistant', lossMask: 1 },
      { pos: 10, token: '<|im_end|>', role: 'assistant', lossMask: 1 },
      { pos: 11, token: '\n', role: 'assistant', lossMask: 1 },
    ],
    anchors: [
      {
        blockIdx: 0,
        title: 'Block 0（anchor_pos=4 ‘2’ · 7 位满监督常规块）',
        anchorPos: 4,
        slots: [
          { offset: 1, rawL1Distance: 0.14, rawCeLoss: 0.11, confidenceLogit: 2.65, draftTopToken: '+' },
          { offset: 2, rawL1Distance: 0.22, rawCeLoss: 0.19, confidenceLogit: 2.05, draftTopToken: '3' },
          { offset: 3, rawL1Distance: 0.28, rawCeLoss: 0.24, confidenceLogit: 1.78, draftTopToken: '=' },
          { offset: 4, rawL1Distance: 0.36, rawCeLoss: 0.33, confidenceLogit: 1.48, draftTopToken: '5' },
          { offset: 5, rawL1Distance: 0.52, rawCeLoss: 0.49, confidenceLogit: 1.02, draftTopToken: '.' },
          { offset: 6, rawL1Distance: 0.64, rawCeLoss: 0.62, confidenceLogit: 0.74, draftTopToken: '<|im_end|>' },
          { offset: 7, rawL1Distance: 0.76, rawCeLoss: 0.78, confidenceLogit: 0.48, draftTopToken: '\n' },
        ],
      },
      {
        blockIdx: 1,
        title: 'Block 1（anchor_pos=8 ‘5’ · 后 4 位越界被 eval_mask 屏蔽）',
        anchorPos: 8,
        slots: [
          { offset: 1, rawL1Distance: 0.18, rawCeLoss: 0.15, confidenceLogit: 2.32, draftTopToken: '.' },
          { offset: 2, rawL1Distance: 0.26, rawCeLoss: 0.22, confidenceLogit: 1.92, draftTopToken: '<|im_end|>' },
          { offset: 3, rawL1Distance: 0.34, rawCeLoss: 0.30, confidenceLogit: 1.56, draftTopToken: '\n' },
          { offset: 4, rawL1Distance: 1.30, rawCeLoss: 2.40, confidenceLogit: -0.60, draftTopToken: '<pad>' },
          { offset: 5, rawL1Distance: 1.45, rawCeLoss: 2.75, confidenceLogit: -0.95, draftTopToken: '<pad>' },
          { offset: 6, rawL1Distance: 1.55, rawCeLoss: 3.10, confidenceLogit: -1.20, draftTopToken: '<pad>' },
          { offset: 7, rawL1Distance: 1.62, rawCeLoss: 3.35, confidenceLogit: -1.45, draftTopToken: '<pad>' },
        ],
      },
    ],
  },
  {
    id: 'train_code_multiturn',
    title: '训练样本 2 · 多轮对话：第二轮 User 提问被 cumprod 截断隔离',
    badge: '多轮 loss_mask 隔离',
    summary:
      '展示多轮对话中第一轮 Assistant 结尾紧接第二轮 User Prompt（loss_mask=0）时，build_eval_mask 的 cumprod 如何防止草稿块跨轮预测用户输入。',
    tokens: [
      { pos: 0, token: '<|user|>', role: 'prompt', lossMask: 0 },
      { pos: 1, token: 'max(a,b)', role: 'prompt', lossMask: 0 },
      { pos: 2, token: '<|assistant|>', role: 'prompt', lossMask: 0 },
      { pos: 3, token: 'return', role: 'assistant', lossMask: 1 },
      { pos: 4, token: ' a', role: 'assistant', lossMask: 1 },
      { pos: 5, token: ' if', role: 'assistant', lossMask: 1 },
      { pos: 6, token: ' a>b', role: 'assistant', lossMask: 1 },
      { pos: 7, token: ' else', role: 'assistant', lossMask: 1 },
      { pos: 8, token: ' b', role: 'assistant', lossMask: 1 },
      { pos: 9, token: '<|im_end|>', role: 'assistant', lossMask: 1 },
      { pos: 10, token: '<|user|>', role: 'prompt', lossMask: 0 },
      { pos: 11, token: 'thanks', role: 'prompt', lossMask: 0 },
      { pos: 12, token: '<|assistant|>', role: 'prompt', lossMask: 0 },
      { pos: 13, token: 'Welcome!', role: 'assistant', lossMask: 1 },
    ],
    anchors: [
      {
        blockIdx: 0,
        title: 'Block 0（anchor_pos=3 ‘return’ · 第一轮完整代码表达式）',
        anchorPos: 3,
        slots: [
          { offset: 1, rawL1Distance: 0.16, rawCeLoss: 0.14, confidenceLogit: 2.48, draftTopToken: ' a' },
          { offset: 2, rawL1Distance: 0.24, rawCeLoss: 0.21, confidenceLogit: 1.98, draftTopToken: ' if' },
          { offset: 3, rawL1Distance: 0.38, rawCeLoss: 0.35, confidenceLogit: 1.44, draftTopToken: ' a>b' },
          { offset: 4, rawL1Distance: 0.30, rawCeLoss: 0.27, confidenceLogit: 1.72, draftTopToken: ' else' },
          { offset: 5, rawL1Distance: 0.26, rawCeLoss: 0.22, confidenceLogit: 1.88, draftTopToken: ' b' },
          { offset: 6, rawL1Distance: 0.34, rawCeLoss: 0.31, confidenceLogit: 1.55, draftTopToken: '<|im_end|>' },
          // offset 7 lands on pos 10 ('<|user|>', lossMask=0) -> eval_mask turns 0!
          { offset: 7, rawL1Distance: 1.42, rawCeLoss: 2.60, confidenceLogit: -0.85, draftTopToken: '\n' },
        ],
      },
      {
        blockIdx: 1,
        title: 'Block 1（anchor_pos=6 ‘ a>b’ · 撞上第二轮 <|user|> 后缀全停）',
        anchorPos: 6,
        slots: [
          { offset: 1, rawL1Distance: 0.22, rawCeLoss: 0.18, confidenceLogit: 2.15, draftTopToken: ' else' },
          { offset: 2, rawL1Distance: 0.25, rawCeLoss: 0.21, confidenceLogit: 1.95, draftTopToken: ' b' },
          { offset: 3, rawL1Distance: 0.32, rawCeLoss: 0.28, confidenceLogit: 1.65, draftTopToken: '<|im_end|>' },
          // offset 4 -> pos 10 ('<|user|>', lossMask=0), offset 7 -> pos 13 ('Welcome!', lossMask=1, STILL masked by cumprod!)
          { offset: 4, rawL1Distance: 1.35, rawCeLoss: 2.45, confidenceLogit: -0.75, draftTopToken: '\n' },
          { offset: 5, rawL1Distance: 1.48, rawCeLoss: 2.80, confidenceLogit: -1.10, draftTopToken: 'You' },
          { offset: 6, rawL1Distance: 1.50, rawCeLoss: 2.90, confidenceLogit: -1.25, draftTopToken: ':' },
          { offset: 7, rawL1Distance: 0.90, rawCeLoss: 1.40, confidenceLogit: -0.30, draftTopToken: 'Sure' },
        ],
      },
    ],
  },
];

export function evaluateTrainingCase(
  caseId: string,
  activeBlockIdx: 0 | 1,
  lossDecayGamma: number
): EvaluatedTrainingCase {
  const caseDef = TRAINING_CASES.find((c) => c.id === caseId) ?? TRAINING_CASES[0];
  const tokens = caseDef.tokens;
  const seqLen = tokens.length;
  const blockSize = 7;

  // build_anchor_candidate_mask (common.py lines 109-120): loss_mask[t] > 0.5 && loss_mask[t+1] > 0.5
  const validAnchorCandidatePositions: number[] = [];
  for (let t = 0; t < seqLen - 1; t++) {
    if (tokens[t].lossMask === 1 && tokens[t + 1].lossMask === 1) {
      validAnchorCandidatePositions.push(t);
    }
  }

  const sampledAnchorPositions: [number, number] = [
    caseDef.anchors[0].anchorPos,
    caseDef.anchors[1].anchorPos,
  ];

  const evalBlock = (anchorSpec: TrainingAnchorSpec): EvaluatedTrainingSlot[] => {
    const anchorPos = anchorSpec.anchorPos;
    const anchorTok = tokens[anchorPos]?.token ?? '';
    let prefixValid = true;
    const evaluated: EvaluatedTrainingSlot[] = [];

    for (let k = 0; k < blockSize; k++) {
      const slotSpec = anchorSpec.slots[k];
      const labelIndex = anchorPos + k + 1;
      const safeLabelIndex = Math.min(labelIndex, seqLen - 1);
      const targetPredIndex = Math.max(0, safeLabelIndex - 1);
      const inBounds = labelIndex < seqLen;
      const targetLossEnabled = (tokens[safeLabelIndex]?.lossMask ?? 0) === 1;
      const rawValid = inBounds && targetLossEnabled;
      // build_eval_mask uses .cumprod(dim=-1)
      if (!rawValid) prefixValid = false;
      const evalMask = prefixValid;

      const decayWeight =
        lossDecayGamma > 0 ? Math.exp(-k / lossDecayGamma) : 1.0;
      const lossWeight = evalMask ? decayWeight : 0.0;

      const targetToken = tokens[safeLabelIndex]?.token ?? '';
      const prevToken =
        k === 0
          ? anchorTok
          : tokens[Math.min(anchorPos + k, seqLen - 1)]?.token ?? '';

      // _compute_accept_rate_3d: clamp(1 - 0.5 * L1, 0, 1)
      const theoreticalAcceptTarget = Math.max(
        0,
        Math.min(1, 1 - 0.5 * slotSpec.rawL1Distance)
      );
      const confidencePredProb = sigmoid(slotSpec.confidenceLogit);
      // F.binary_cross_entropy_with_logits(logit, target)
      const logit = slotSpec.confidenceLogit;
      const bceLoss =
        Math.max(logit, 0) -
        logit * theoreticalAcceptTarget +
        Math.log(1 + Math.exp(-Math.abs(logit)));

      evaluated.push({
        slotIdx: k,
        noiseToken: k === 0 ? anchorTok : '<MASK>',
        draftPosId: anchorPos + k,
        labelIndex,
        safeLabelIndex,
        targetPredIndex,
        prevToken,
        targetToken,
        draftTopToken: slotSpec.draftTopToken,
        inBoundsAndLossEnabled: rawValid,
        evalMask,
        decayWeight,
        lossWeight,
        l1Distance: slotSpec.rawL1Distance,
        ceLoss: slotSpec.rawCeLoss,
        theoreticalAcceptTarget,
        confidencePredProb,
        bceLoss,
      });
    }
    return evaluated;
  };

  const blocks: [EvaluatedTrainingSlot[], EvaluatedTrainingSlot[]] = [
    evalBlock(caseDef.anchors[0]),
    evalBlock(caseDef.anchors[1]),
  ];

  // Exact create_dspark_attention_mask (common.py lines 77-106)
  // Q_LEN = 2 * 7 = 14, KV_LEN = seqLen + 14
  const qLen = 2 * blockSize;
  const kvLen = seqLen + qLen;
  const attentionMaskGrid: AttentionMaskCell[][] = [];
  for (let qIdx = 0; qIdx < qLen; qIdx++) {
    const qBlockId = Math.floor(qIdx / blockSize);
    const qSlotIdx = qIdx % blockSize;
    const anchorPos = sampledAnchorPositions[qBlockId];
    const qPosId = anchorPos + qSlotIdx;
    const row: AttentionMaskCell[] = [];
    for (let kvIdx = 0; kvIdx < kvLen; kvIdx++) {
      const isContext = kvIdx < seqLen;
      const maskContext = isContext && kvIdx < anchorPos;
      const isDraft = kvIdx >= seqLen;
      const kvBlockId = isDraft ? Math.floor((kvIdx - seqLen) / blockSize) : null;
      const maskDraft = isDraft && qBlockId === kvBlockId;
      const visible = maskContext || maskDraft;
      let reason = '';
      if (isContext) {
        if (kvIdx < anchorPos) {
          reason = `可见 Context：kv_idx(${kvIdx}) < anchor_pos(${anchorPos})，读取目标模型前文特征`;
        } else if (kvIdx === anchorPos) {
          reason = `屏蔽 Context 锚点位：kv_idx(${kvIdx}) == anchor_pos(${anchorPos})，因锚点词已在当前草稿块槽 0 中`;
        } else {
          reason = `因果屏蔽未来 Context：kv_idx(${kvIdx}) > anchor_pos(${anchorPos})，防止泄露未来目标词`;
        }
      } else {
        if (qBlockId === kvBlockId) {
          reason = `同块双向互看：q_block(${qBlockId}) == kv_block(${kvBlockId})，7 个并行槽位全双向注意力`;
        } else {
          reason = `跨草稿块隔离：q_block(${qBlockId}) != kv_block(${kvBlockId})，不同锚点块互不可见`;
        }
      }
      row.push({
        qFlatIdx: qIdx,
        qBlockId,
        qSlotIdx,
        qPosId,
        kvIdx,
        isContext,
        kvBlockId,
        visible,
        reason,
      });
    }
    attentionMaskGrid.push(row);
  }

  // Aggregate loss over both blocks (mirroring _collect_local_terms & _build_loss)
  const allSlots = [...blocks[0], ...blocks[1]];
  const weightSum = allSlots.reduce((acc, s) => acc + s.lossWeight, 0) + 1e-6;
  const weightedL1Loss =
    allSlots.reduce((acc, s) => acc + s.l1Distance * s.lossWeight, 0) / weightSum;
  const weightedCeLoss =
    allSlots.reduce((acc, s) => acc + s.ceLoss * s.lossWeight, 0) / weightSum;
  const weightedConfidenceBceLoss =
    allSlots.reduce((acc, s) => acc + s.bceLoss * s.lossWeight, 0) / weightSum;
  const totalBackwardLoss =
    0.9 * weightedL1Loss + 0.1 * weightedCeLoss + 1.0 * weightedConfidenceBceLoss;

  const activeSlots = blocks[activeBlockIdx];
  let runningAcceptProd = 1;
  let expectedDraftAccepted = 0;
  for (const s of activeSlots) {
    runningAcceptProd *= s.evalMask ? s.theoreticalAcceptTarget : 0;
    expectedDraftAccepted += runningAcceptProd;
  }
  const expectedTauActiveBlock = 1 + expectedDraftAccepted;

  return {
    caseDef,
    blockSize,
    seqLen,
    activeBlockIdx,
    lossDecayGamma,
    validAnchorCandidatePositions,
    sampledAnchorPositions,
    blocks,
    activeSlots,
    attentionMaskGrid,
    weightedL1Loss,
    weightedCeLoss,
    weightedConfidenceBceLoss,
    totalBackwardLoss,
    expectedTauActiveBlock,
  };
}
