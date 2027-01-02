import { describe, expect, it } from 'vitest';
import {
  evaluateInferenceCase,
  evaluateTrainingCase,
} from '../src/domain/dspark-cases';
import {
  buildDsparkInferenceTensorModel,
  buildDsparkTrainingTensorModel,
  descendants,
  projectTensorModel,
  traceTensor,
} from '../src/domain/dspark-graph';

describe('DSpark real-time source operator case engine', () => {
  it('simulates VanillaMarkov sequential bias, confidence truncation, and residual resampling in code_fib', () => {
    const unTruncated = evaluateInferenceCase('code_fib', 0, 0.0, 1);
    expect(unTruncated.blockSize).toBe(7);
    expect(unTruncated.scheduledLength).toBe(7);
    expect(unTruncated.slots[1].baseTopToken).toBe(' fib');
    expect(unTruncated.slots[1].sampledToken).toBe(' n');
    expect(unTruncated.slots[2].baseTopToken).toBe('(');
    expect(unTruncated.slots[2].sampledToken).toBe(' <');

    expect(unTruncated.acceptedDraftTokens).toBe(3);
    expect(unTruncated.firstRejectedSlot).toBe(3);
    expect(unTruncated.nextTokenSource).toBe('residual_resample');
    expect(unTruncated.nextToken).toBe(' 2');
    expect(unTruncated.acceptanceLengthTau).toBe(4);
    expect(unTruncated.nextStartPos).toBe(unTruncated.startPos + 4);

    const truncated = evaluateInferenceCase('code_fib', 0, 0.4, 1);
    expect(truncated.scheduledLength).toBe(5);
    expect(truncated.verifyInputTokens).toHaveLength(6);
    expect(truncated.slots[5].outcome).toBe('truncated_by_confidence');
    expect(truncated.slots[6].outcome).toBe('truncated_by_confidence');
    expect(truncated.acceptanceLengthTau).toBe(4);
    expect(truncated.verifyRate).toBeGreaterThan(unTruncated.verifyRate);

    const totalDuringForward = truncated.draftCacheDuringForward.reduce(
      (sum, seg) => sum + seg.tokens.length,
      0
    );
    const totalAfterCrop = truncated.draftCacheAfterCrop.reduce(
      (sum, seg) => sum + seg.tokens.length,
      0
    );
    expect(totalDuringForward).toBe(truncated.startPos + 7);
    expect(totalAfterCrop).toBe(truncated.startPos);
  });

  it('reaches full-block acceptance tau=8 with free bonus token on GSM8K math case', () => {
    const gsm = evaluateInferenceCase('math_gsm8k', 0, 0.0, 0);
    expect(gsm.scheduledLength).toBe(7);
    expect(gsm.acceptedDraftTokens).toBe(7);
    expect(gsm.firstRejectedSlot).toBeNull();
    expect(gsm.nextTokenSource).toBe('bonus_last_pos');
    expect(gsm.nextToken).toBe(' 75');
    expect(gsm.acceptanceLengthTau).toBe(8);
    expect(gsm.verifyRate).toBeCloseTo(1.0, 5);
  });

  it('eliminates wasted verification capacity on open-ended MT-Bench chat at thr=0.50 without losing tau', () => {
    const raw = evaluateInferenceCase('chat_mtbench', 0, 0.0, 1);
    const scheduled = evaluateInferenceCase('chat_mtbench', 0, 0.5, 1);
    expect(raw.scheduledLength).toBe(7);
    expect(scheduled.scheduledLength).toBe(2);
    expect(scheduled.acceptanceLengthTau).toBe(raw.acceptanceLengthTau);
    expect(scheduled.verifyRate).toBeCloseTo(1.0, 5);
  });

  it('builds exact FlexAttention BlockMask and eval_mask.cumprod for training blocks', () => {
    const trn = evaluateTrainingCase('train_math_blocks', 1, 4.0);
    expect(trn.seqLen).toBe(12);
    expect(trn.attentionMaskGrid).toHaveLength(14);
    expect(trn.attentionMaskGrid[0]).toHaveLength(26);

    const anchor0 = trn.sampledAnchorPositions[0];
    for (let qSlot = 0; qSlot < 7; qSlot++) {
      const row = trn.attentionMaskGrid[qSlot];
      expect(row[3].visible).toBe(true);
      expect(row[anchor0].visible).toBe(false);
      expect(row[anchor0 + 1].visible).toBe(false);
      for (let kvSlot = 0; kvSlot < 7; kvSlot++) {
        expect(row[12 + kvSlot].visible).toBe(true);
      }
      for (let kvSlot = 0; kvSlot < 7; kvSlot++) {
        expect(row[12 + 7 + kvSlot].visible).toBe(false);
      }
    }

    expect(trn.blocks[0].every((s) => s.evalMask)).toBe(true);
    expect(trn.blocks[1].map((s) => s.evalMask)).toEqual([
      true,
      true,
      true,
      false,
      false,
      false,
      false,
    ]);
  });
});

describe('DSpark original Recipe variable-by-variable TensorModel & 4-level expansion', () => {
  it('lazily expands every variable, weight, RMSNorm, tail-sliced RoPE, dual-source KV, cache crop, Markov step, and hybrid loss', () => {
    // 1. Collapsed root overview stays compact
    const infRoot = buildDsparkInferenceTensorModel({ requested: new Set() });
    const infRootProj = projectTensorModel(infRoot, new Set(), null);
    expect(infRootProj.nodes).toHaveLength(infRoot.roots.length);

    // 2. Deep 4-level variable expansion in Inference (Layers -> Layer 2 -> Attention -> qRope / kNorm & MLP)
    const infExpandedSet = new Set([
      'inf/layers',
      'inf/layers/layer2',
      'inf/layers/layer2/attention',
      'inf/layers/layer2/attention/qRope',
      'inf/layers/layer2/attention/kNorm',
      'inf/layers/layer2/mlp',
      'inf/markov',
      'inf/markov/step3',
    ]);
    const infDeep = buildDsparkInferenceTensorModel({
      requested: infExpandedSet,
      activeLayer: 2,
      activeStep: 3,
    });
    const infDeepProj = projectTensorModel(
      infDeep,
      infExpandedSet,
      'inf/layers/layer2/attention/kCat'
    );
    expect(infDeepProj.nodes.some((n) => n.id === 'inf/layers/layer2/attention/qRope/cos')).toBe(true);
    expect(infDeepProj.nodes.some((n) => n.id === 'inf/layers/layer2/attention/kNorm/rms')).toBe(true);
    expect(infDeepProj.nodes.some((n) => n.id === 'inf/layers/layer2/attention/kNext')).toBe(true);
    expect(infDeepProj.nodes.some((n) => n.id === 'inf/layers/layer2/mlp/mul')).toBe(true);
    expect(infDeepProj.nodes.some((n) => n.id === 'inf/markov/step3/step_logits')).toBe(true);

    // 3. Unrolled 5-layer comparison inside RepeatGuide
    const trnUnrolledSet = new Set(['trn/layers', 'trn/loss']);
    const trnUnrolled = buildDsparkTrainingTensorModel({
      requested: trnUnrolledSet,
      unrollLayers: true,
    });
    const trnProj = projectTensorModel(trnUnrolled, trnUnrolledSet, 'trn/fusion');
    for (let l = 1; l <= 5; l++) {
      expect(trnProj.nodes.some((n) => n.id === `trn/layers/layer${l}`)).toBe(true);
    }
    expect(trnProj.nodes.some((n) => n.id === 'trn/loss/alpha_detach')).toBe(true);
    expect(trnProj.nodes.some((n) => n.id === 'trn/loss/total')).toBe(true);

    // 4. Dependency trace & link integrity + zero personal path strings
    const trace = traceTensor(trnUnrolled, 'trn/e_prev');
    expect(trace.upstream.size).toBeGreaterThan(0);
    expect(trace.downstream.size).toBeGreaterThan(0);
    expect(descendants(trnUnrolled, 'trn/loss').has('trn/loss/cumprod')).toBe(true);

    for (const m of [infRoot, infDeep, trnUnrolled]) {
      for (const link of m.links) {
        expect(m.items.has(link.source)).toBe(true);
        expect(m.items.has(link.target)).toBe(true);
      }
      for (const item of m.items.values()) {
        expect(JSON.stringify(item)).not.toContain('/Users/');
      }
    }
  });
});
