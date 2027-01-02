import { describe, expect, it } from 'vitest';
import {
  DSPARK_MODEL_PRESETS,
  evaluateInferenceCase,
  evaluateTrainingCase,
} from '../src/domain/dspark-cases';
import {
  buildDsparkInferenceModel,
  buildDsparkTrainingModel,
  getAncestorChain,
  projectDsparkModel,
  traceDsparkDependencies,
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

describe('DSpark hierarchical tensor DAG, multi-level expansion, 5-layer unroll & privacy hygiene', () => {
  it('projects collapsed root cards, deep nested expansion, 5-layer unrolled C_target bus, and focus scopes cleanly', () => {
    const preset = DSPARK_MODEL_PRESETS['qwen3-14b'];
    const infModel = buildDsparkInferenceModel(preset, { activeLayer: 2, unroll5Layers: false, markovStep: 1 });
    const trnModel = buildDsparkTrainingModel(preset, { activeLayer: 0, unroll5Layers: false });

    // 1. Collapsed root overview stays compact
    const infCollapsed = projectDsparkModel(infModel, new Set(), null, null);
    expect(infCollapsed.nodes).toHaveLength(infModel.roots.length);
    expect(infCollapsed.edges.some((e) => e.data?.isCycleBack)).toBe(true);

    // 2. Multi-level in-place expansion (Backbone -> Attention & MLP -> circular + / ⊙ operators)
    const deepExpanded = projectDsparkModel(
      infModel,
      new Set(['inf/backbone', 'inf/backbone/attn', 'inf/backbone/mlp', 'inf/markov_loop']),
      'inf/backbone/attn/kv_concat',
      null
    );
    expect(deepExpanded.nodes.some((n) => n.id === 'inf/backbone/attn/q_rope')).toBe(true);
    expect(deepExpanded.nodes.some((n) => n.id === 'inf/backbone/mlp/mul')).toBe(true);
    expect(deepExpanded.nodes.some((n) => n.id === 'inf/markov_loop/add')).toBe(true);

    // 3. Unrolled 5-Layer structural comparison exposes all 5 layers L0..L4 receiving shared C_target bus
    const trnUnrolled = buildDsparkTrainingModel(preset, { unroll5Layers: true });
    const unrolledProj = projectDsparkModel(trnUnrolled, new Set(['trn/backbone']), null, null);
    for (let l = 0; l < 5; l++) {
      expect(unrolledProj.nodes.some((n) => n.id === `trn/backbone/layer_${l}`)).toBe(true);
    }
    const busEdges = unrolledProj.edges.filter((e) => e.data?.isBus);
    expect(busEdges.length).toBeGreaterThanOrEqual(5);

    // 4. Focus scope & ancestor breadcrumb chain
    const focused = projectDsparkModel(trnModel, new Set(['trn/loss']), null, 'trn/loss');
    expect(focused.nodes.some((n) => n.id === 'trn/loss/alpha_sg')).toBe(true);
    expect(focused.nodes.some((n) => n.id === 'trn/offline_cache')).toBe(false);
    expect(getAncestorChain(trnModel, 'trn/backbone/attn').map((i) => i.id)).toEqual([
      'trn/backbone',
      'trn/backbone/attn',
    ]);

    // 5. Dependency trace & zero personal path leakage
    const trace = traceDsparkDependencies(trnModel, 'trn/conf_head');
    expect(trace.upstream.size).toBeGreaterThan(0);
    expect(trace.downstream.size).toBeGreaterThan(0);

    for (const m of [infModel, trnModel, trnUnrolled]) {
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
