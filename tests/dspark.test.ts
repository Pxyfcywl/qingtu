import { describe, expect, it } from 'vitest';
import {
  evaluateInferenceCase,
  evaluateTrainingCase,
} from '../src/domain/dspark-cases';
import {
  buildDsparkInferenceSchematic,
  buildDsparkTrainingSchematic,
  highlightDsparkSchematic,
  type DsparkSchematicModel,
  type FormulaCardData,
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

function segmentIntersectsRect(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  rx: number,
  ry: number,
  rw: number,
  rh: number
): boolean {
  const minX = Math.min(ax, bx);
  const maxX = Math.max(ax, bx);
  const minY = Math.min(ay, by);
  const maxY = Math.max(ay, by);
  if (Math.abs(ay - by) < 0.5) {
    // Horizontal segment
    return ay > ry && ay < ry + rh && maxX > rx && minX < rx + rw;
  }
  if (Math.abs(ax - bx) < 0.5) {
    // Vertical segment
    return ax > rx && ax < rx + rw && maxY > ry && minY < ry + rh;
  }
  return false;
}

function assertSchematicInvariants(schematic: DsparkSchematicModel) {
  const stageOvals = schematic.nodes.filter((n) => n.type === 'stageOval');
  const loopFrames = schematic.nodes.filter((n) => n.type === 'loopFrame');
  const cards = schematic.nodes.filter(
    (n) => n.type === 'varCard' || n.type === 'formulaCard'
  );

  expect(stageOvals.length).toBeGreaterThanOrEqual(10);
  expect(loopFrames.length).toBeGreaterThanOrEqual(1);
  expect(cards.length).toBeGreaterThan(25);

  // Every node must define top-level width & height for ReactFlow v12 stable dimensions
  for (const node of schematic.nodes) {
    expect(typeof node.width).toBe('number');
    expect(typeof node.height).toBe('number');
    expect(node.width!).toBeGreaterThan(0);
    expect(node.height!).toBeGreaterThan(0);
    expect(JSON.stringify(node.data)).not.toContain('/Users/');
  }

  // Every formula box upper compartment must be pure elementary math (no black-box Python wrappers)
  const forbiddenUpper = /RMSNorm|RoPE|SiLU|Sigmoid|Softmax|reshape|concat|prev_id/;
  for (const node of schematic.nodes) {
    if (node.type === 'formulaCard') {
      const fData = node.data as FormulaCardData;
      expect(fData.upperLatex).not.toMatch(forbiddenUpper);
    }
  }

  // Every edge must be strictly orthogonal, strictly Left->Right monotonic (zero fold-backs!),
  // and NEVER slice through any non-endpoint card
  const incomingColorsByFormula = new Map<string, string[]>();
  for (const edge of schematic.edges) {
    const wps = edge.data?.waypoints ?? [];
    expect(wps.length).toBeGreaterThanOrEqual(2);
    expect(typeof edge.data?.wireColor).toBe('string');
    expect(edge.data?.wireColor.startsWith('#')).toBe(true);

    if (!edge.data?.isLoopBack && !edge.data?.isAssignment) {
      const list = incomingColorsByFormula.get(edge.target) ?? [];
      list.push(edge.data!.wireColor);
      incomingColorsByFormula.set(edge.target, list);
    }

    for (let i = 0; i < wps.length - 1; i++) {
      const a = wps[i];
      const b = wps[i + 1];
      const isOrthogonal = Math.abs(a.x - b.x) < 0.8 || Math.abs(a.y - b.y) < 0.8;
      expect(isOrthogonal).toBe(true);

      // Zero fold-back invariant: every non-loopback segment must advance monotonically Left -> Right
      if (!edge.data?.isLoopBack) {
        if (b.x < a.x - 0.5) {
          throw new Error(
            `Fold-back segment detected on wire ${edge.id} segment ${i}: (${a.x},${a.y}) -> (${b.x},${b.y})`
          );
        }
      }

      for (const card of cards) {
        if (card.id === edge.source && i === 0) continue;
        if (card.id === edge.target && i === wps.length - 2) continue;
        const hit = segmentIntersectsRect(
          a.x,
          a.y,
          b.x,
          b.y,
          card.position.x + 2,
          card.position.y + 2,
          card.width! - 4,
          card.height! - 4
        );
        if (hit) {
          throw new Error(
            `Wire ${edge.id} segment ${i} (${a.x},${a.y})->(${b.x},${b.y}) crossed card ${card.id} [${card.position.x},${card.position.y},${card.width},${card.height}]`
          );
        }
      }
    }
  }

  // Every multi-input formula MUST receive pairwise distinct wire colors across all its inputs!
  for (const [formulaId, colors] of incomingColorsByFormula) {
    const unique = new Set(colors);
    if (unique.size !== colors.length) {
      throw new Error(
        `Duplicate wire colors feeding formula ${formulaId}: ${colors.join(', ')}`
      );
    }
  }
}

describe('DSpark Left-to-Right pure-math schematic & orthogonal non-crossing bus router', () => {
  it('compiles 17-column Inference schematic with pure elementary math, ×5/×7 loop frames, and zero wire-through-card collisions', () => {
    const inf14 = buildDsparkInferenceSchematic('qwen3-14b');
    const inf8 = buildDsparkInferenceSchematic('qwen3-8b');
    assertSchematicInvariants(inf14);
    assertSchematicInvariants(inf8);

    // Check Plan B 2-step draft sequence assembly ([1,1] -> I_draft [1,7] -> X_noise [1,7,5120]) & explicit c_mask=151669
    expect(inf14.details.get('inf/I_draft')?.upstreamNames).toEqual(['x_start']);
    expect(inf14.details.get('inf/f_idraft')?.lowerParamLatex).toContain('151669');
    expect(inf14.details.get('inf/X_noise')?.upstreamNames).toEqual(['I_draft', 'W_E']);

    // Check ×5 and ×7 loop frames exist in Inference
    const badges = inf14.nodes
      .filter((n) => n.type === 'loopFrame')
      .map((n) => (n.data as { badge: string }).badge);
    expect(badges).toEqual(['×5', '×7']);

    // Check single-click trace highlights upstream & downstream nodes while preserving distinct wire colors
    const traced = highlightDsparkSchematic(inf14, 'inf/a_len');
    const selected = traced.nodes.find((n) => n.id === 'inf/a_len');
    expect((selected?.data as { trace: string }).trace).toBe('selected');
    const activeAcceptInputs = traced.edges.filter(
      (e) => e.target === 'inf/f_accept' && e.data?.active
    );
    expect(activeAcceptInputs).toHaveLength(4);
    expect(new Set(activeAcceptInputs.map((e) => e.style?.stroke)).size).toBe(4);
    expect(inf14.upstreamOf.get('inf/C_target')?.has('inf/H_ctx')).toBe(true);
    expect(inf14.downstreamOf.get('inf/C_target')?.has('inf/K_norm')).toBe(true);
    expect(inf14.downstreamOf.get('inf/C_target')?.has('inf/V_full')).toBe(true);
  });

  it('compiles 14-column Training schematic with FlexAttention piecewise mask, stop-grad alpha*, and zero wire-through-card collisions', () => {
    const trn14 = buildDsparkTrainingSchematic('qwen3-14b');
    const trn8 = buildDsparkTrainingSchematic('qwen3-8b');
    assertSchematicInvariants(trn14);
    assertSchematicInvariants(trn8);

    expect(trn14.details.get('trn/I_noise')?.upstreamNames).toEqual(['input_ids', 'anchors']);
    expect(trn14.details.get('trn/f_inoise')?.lowerParamLatex).toContain('151669');
    expect(trn14.details.get('trn/L_total')?.upstreamNames).toContain('alpha_star');
    expect(trn14.details.get('trn/L_total')?.upstreamNames).toContain('w_loss');
  });
});
