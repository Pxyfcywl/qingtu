import { describe, expect, it } from 'vitest';
import {
  DSPARK_MODEL_PRESETS,
  evaluateInferenceCase,
  evaluateTrainingCase,
} from '../src/domain/dspark-cases';
import {
  buildInferenceGraph,
  buildTrainingGraph,
  projectDsparkGraph,
  traceDsparkDependencies,
} from '../src/domain/dspark-graph';

describe('DSpark real-time source operator case engine', () => {
  it('simulates VanillaMarkov sequential bias, confidence truncation, and residual resampling in code_fib', () => {
    const unTruncated = evaluateInferenceCase('code_fib', 0, 0.0, 1);
    expect(unTruncated.blockSize).toBe(7);
    expect(unTruncated.scheduledLength).toBe(7);
    // Slot 1 without Markov bias favors ' fib' (3.4 > 2.9), while VanillaMarkov conditioned on 'if' shifts top-1 to ' n'
    expect(unTruncated.slots[1].baseTopToken).toBe(' fib');
    expect(unTruncated.slots[1].sampledToken).toBe(' n');
    // Slot 2 without Markov bias favors '(' (3.5), while VanillaMarkov conditioned on ' n' shifts to ' <='
    expect(unTruncated.slots[2].baseTopToken).toBe('(');
    expect(unTruncated.slots[2].sampledToken).toBe(' <=');

    // Slot 3 (' 1') disagrees with Target (' 2'), triggering rejection & sample_residual
    expect(unTruncated.acceptedDraftTokens).toBe(3);
    expect(unTruncated.firstRejectedSlot).toBe(3);
    expect(unTruncated.nextTokenSource).toBe('residual_resample');
    expect(unTruncated.nextToken).toBe(' 2');
    expect(unTruncated.acceptanceLengthTau).toBe(4);
    expect(unTruncated.nextStartPos).toBe(unTruncated.startPos + 4);

    // With threshold = 0.40, slots 5 (0.35) and 6 (0.24) are dynamically truncated before verification
    const truncated = evaluateInferenceCase('code_fib', 0, 0.4, 1);
    expect(truncated.scheduledLength).toBe(5);
    expect(truncated.verifyInputTokens).toHaveLength(6);
    expect(truncated.slots[5].outcome).toBe('truncated_by_confidence');
    expect(truncated.slots[6].outcome).toBe('truncated_by_confidence');
    expect(truncated.acceptanceLengthTau).toBe(4);
    expect(truncated.verifyRate).toBeGreaterThan(unTruncated.verifyRate);

    // Draft DynamicCache appends 7 noise slots during forward, then immediately crops back to startPos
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
    // Rows = 2 blocks * 7 = 14, Cols = 12 context + 14 draft = 26
    expect(trn.attentionMaskGrid).toHaveLength(14);
    expect(trn.attentionMaskGrid[0]).toHaveLength(26);

    const anchor0 = trn.sampledAnchorPositions[0]; // 4
    // Block 0 queries see context strictly < 4, NOT == 4 (anchor itself is in draft slot 0), and see all 7 slots of Block 0
    for (let qSlot = 0; qSlot < 7; qSlot++) {
      const row = trn.attentionMaskGrid[qSlot];
      expect(row[3].visible).toBe(true);
      expect(row[anchor0].visible).toBe(false);
      expect(row[anchor0 + 1].visible).toBe(false);
      // Intra-block 7x7 bidirectional visibility
      for (let kvSlot = 0; kvSlot < 7; kvSlot++) {
        expect(row[12 + kvSlot].visible).toBe(true);
      }
      // Cross-block isolation against Block 1
      for (let kvSlot = 0; kvSlot < 7; kvSlot++) {
        expect(row[12 + 7 + kvSlot].visible).toBe(false);
      }
    }

    // Block 0 has all 7 slots valid; Block 1 (anchor=8, seqLen=12) only has 3 valid targets (9, 10, 11) before overflow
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

    // Multi-turn case: hitting <|user|> (loss_mask=0) permanently zeros subsequent slots via cumprod even if a later turn has loss_mask=1
    const multiTurn = evaluateTrainingCase('train_code_multiturn', 1, 4.0);
    expect(multiTurn.blocks[1].map((s) => s.evalMask)).toEqual([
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

describe('DSpark dual-swimlane graph projection & privacy hygiene', () => {
  it('projects in-place container expansion and backward gradient overlay cleanly without personal paths', () => {
    const preset = DSPARK_MODEL_PRESETS['qwen3-14b'];
    const infEv = evaluateInferenceCase('code_fib', 0, 0.4, 1);
    const infGraph = buildInferenceGraph(preset, infEv, 2);

    const collapsed = projectDsparkGraph(infGraph, new Set(), 'inf/backbone', null, 'forward', infEv);
    expect(collapsed.nodes.some((n) => n.id === 'inf/backbone/q_branch')).toBe(false);

    const expanded = projectDsparkGraph(
      infGraph,
      new Set(['inf/backbone', 'inf/markov_head', 'inf/verify_module']),
      'inf/backbone/kv_hybrid',
      1,
      'forward',
      infEv
    );
    expect(expanded.nodes.some((n) => n.id === 'inf/backbone/q_branch')).toBe(true);
    expect(expanded.nodes.some((n) => n.id === 'inf/markov_head/w1')).toBe(true);
    expect(expanded.nodes.some((n) => n.id === 'inf/verify_module/reject_resample')).toBe(true);

    const trace = traceDsparkDependencies(infGraph, 'inf/confidence_sched');
    expect(trace.upstream.has('inf/markov_head/w1')).toBe(true);
    expect(trace.downstream.has('inf/verify_module')).toBe(true);

    // Training backward gradient overlay reverses gradient edges and marks frozen/detached edges
    const trnEv = evaluateTrainingCase('train_math_blocks', 0, 4.0);
    const trnGraph = buildTrainingGraph(preset, trnEv, 0);
    const backwardProj = projectDsparkGraph(
      trnGraph,
      new Set(['trn/loss_module']),
      null,
      null,
      'backward',
      undefined,
      trnEv
    );
    expect(backwardProj.edges.some((e) => e.data?.backwardGrad)).toBe(true);
    expect(backwardProj.edges.some((e) => e.data?.stopGrad)).toBe(true);

    // Zero personal path leakage check across all graph metadata & snippets
    for (const model of [infGraph, trnGraph]) {
      for (const spec of model.items.values()) {
        const blob = JSON.stringify(spec);
        expect(blob).not.toContain('/Users/');
      }
    }
  });
});
