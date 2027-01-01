import { MarkerType, type Edge, type Node } from '@xyflow/react';
import {
  displayToken,
  formatTok,
  type DsparkMode,
  type DsparkModelPreset,
  type EvaluatedInferenceCase,
  type EvaluatedTrainingCase,
  type TrainingFlowOverlay,
} from './dspark-cases';

export type DsparkLane = 'target' | 'bridge' | 'draft';
export type DsparkGradStatus = 'trainable' | 'frozen' | 'detached' | 'context';
export type DsparkWidgetKind =
  | 'mask_matrix'
  | 'markov_shift'
  | 'confidence_cutoff'
  | 'rejection_verify'
  | 'dual_cache'
  | 'loss_breakdown'
  | 'dual_bus_5layer'
  | 'target_hooks';

export interface DsparkBindingRow {
  variable: string;
  prodShape: string;
  caseValue: string;
  meaning: string;
}

export interface DsparkSourceAnchor {
  file: string;
  symbol: string;
  snippet: string;
  bindings: DsparkBindingRow[];
}

export interface DsparkPill {
  label: string;
  tone: 'blue' | 'teal' | 'amber' | 'rose' | 'purple' | 'slate';
}

export interface DsparkNodeSpec {
  id: string;
  parent?: string;
  children?: string[];
  lane: DsparkLane;
  /** Row rank within root or container */
  row: number;
  /** Column index within its container (0 or 1 for internal two-branch views) */
  col?: number;
  stage: number;
  grad: DsparkGradStatus;
  role: string;
  title: string;
  subtitle: string;
  prodShape: string;
  formulas: string[];
  caseHeadline: string;
  casePills: DsparkPill[];
  widgetKind: DsparkWidgetKind;
  /** Special visual micro-diagram rendered right on the collapsed card */
  microView?: 'dual_bus_5layer' | 'slot_strip_inference' | 'confidence_bars' | 'verify_strip' | 'loss_bars';
  layerSelector?: { selected: number; total: number };
  source: DsparkSourceAnchor;
}

export interface DsparkLinkSpec {
  id: string;
  source: string;
  target: string;
  label?: string;
  semantic: 'tensor' | 'broadcast' | 'shared_weight' | 'feedback_loop' | 'cache_crop';
  stage: number;
  /** Whether backward gradients flow back along this edge during loss.backward() */
  carriesGrad?: boolean;
}

export interface DsparkGraphModel {
  mode: DsparkMode;
  items: Map<string, DsparkNodeSpec>;
  links: DsparkLinkSpec[];
  roots: string[];
}

export type DsparkTraceState = 'selected' | 'upstream' | 'downstream' | 'muted' | 'none';

export interface DsparkFlowNodeData extends Record<string, unknown> {
  spec: DsparkNodeSpec;
  open: boolean;
  group: boolean;
  width: number;
  height: number;
  trace: DsparkTraceState;
  stageActive: boolean;
  stageDimmed: boolean;
  flowOverlay: TrainingFlowOverlay;
  inferenceCase?: EvaluatedInferenceCase;
  trainingCase?: EvaluatedTrainingCase;
}

export interface DsparkFlowEdgeData extends Record<string, unknown> {
  semantic: DsparkLinkSpec['semantic'];
  active: boolean;
  backwardGrad: boolean;
  stopGrad: boolean;
  routeSide?: 'leftLoop' | 'rightBus';
}

export type DsparkFlowNode = Node<DsparkFlowNodeData, 'dsparkNode'>;
export type DsparkFlowEdge = Edge<DsparkFlowEdgeData, 'dsparkEdge'>;

// ============================================================================
// BUILD INFERENCE GRAPH (100% aligned with evaluator.py + draft_ops.py + base_evaluator.py)
// ============================================================================

export function buildInferenceGraph(
  preset: DsparkModelPreset,
  ev: EvaluatedInferenceCase,
  activeDraftLayer: number
): DsparkGraphModel {
  const items = new Map<string, DsparkNodeSpec>();
  const links: DsparkLinkSpec[] = [];
  const roots: string[] = [];
  const D = preset.hiddenSize;
  const V = preset.vocabSize;
  const r = preset.markovRank;
  const K = preset.targetLayerIds.length;
  const layerIdsStr = `[${preset.targetLayerIds.join(', ')}]`;
  const ctxNew = ev.roundSpec.newContextCount;

  const add = (spec: DsparkNodeSpec) => {
    items.set(spec.id, spec);
    if (spec.parent) {
      const p = items.get(spec.parent)!;
      p.children = [...(p.children ?? []), spec.id];
    } else {
      roots.push(spec.id);
    }
  };
  const wire = (
    source: string,
    target: string,
    semantic: DsparkLinkSpec['semantic'],
    stage: number,
    label?: string
  ) => {
    links.push({ id: `${source}->${target}:${semantic}`, source, target, semantic, stage, label });
  };

  add({
    id: 'inf/target_prefill',
    lane: 'target',
    row: 0,
    stage: 0,
    grad: 'frozen',
    role: '❄️ Target LLM · 预填充 / 上轮特征',
    title: ev.roundIndex === 0 ? 'Target Prefill 与 5 层特征抽取' : '上轮验证确认特征交接 (_update)',
    subtitle: `extract_context_feature(hidden_states, ${layerIdsStr})`,
    prodShape: `[1, ${ctxNew}, ${K * D}]`,
    formulas: [
      `H_{\\mathrm{ctx}} = \\mathrm{Concat}\\big(H^{(l)}_{\\mathrm{target}}\\;\\big|\\;l\\in\\{${preset.targetLayerIds.join(',')}\\}\\big)`,
    ],
    caseHeadline:
      ev.roundIndex === 0
        ? `前文 ${ev.prefixTokens.map(displayToken).join('')} → 首锚点 ${formatTok(ev.anchorToken)} (pos=${ev.startPos})`
        : `仅抽取上轮新确认的 ${ctxNew} 位特征 → 本轮锚点 ${formatTok(ev.anchorToken)} (start=${ev.startPos})`,
    casePills: [
      { label: `ctx_len=${ctxNew}`, tone: 'blue' },
      { label: `start=${ev.startPos}`, tone: 'teal' },
      { label: `禁用末层 Norm 层`, tone: 'slate' },
    ],
    widgetKind: 'target_hooks',
    source: {
      file: 'deepspec/eval/dspark/evaluator.py',
      symbol: 'Qwen3DSparkEvaluator._init_context / _update',
      snippet: `def _init_context(self, *, initial_output, **kwargs):
    return SimpleNamespace(
        past_key_values_draft=DynamicCache(),
        target_hidden_states=extract_context_feature(
            initial_output.hidden_states,
            self.draft_model.target_layer_ids,  # ${layerIdsStr}
        ),
    )

def _update(self, context, verification):
    verified_target_hidden = extract_context_feature(
        verification.target_output.hidden_states,
        self.draft_model.target_layer_ids,
    )
    # 仅截取本轮确认推进的 accepted_draft_tokens + 1 个新位置喂给下一轮
    context.target_hidden_states = verified_target_hidden[
        :, : verification.accepted_draft_tokens + 1, :
    ]`,
      bindings: [
        {
          variable: 'target_layer_ids',
          prodShape: `${K} 层索引`,
          caseValue: layerIdsStr,
          meaning: '均匀横跨浅中深层原始 Decoder 输出（assert_no_final_target_layer 严禁取末层归一化输出）',
        },
        {
          variable: 'context.target_hidden_states',
          prodShape: `[1, ctx_len, ${K * D}]`,
          caseValue: `[1, ${ctxNew}, ${K}×${D}]`,
          meaning: '首轮为完整 Prompt 长度，后续每轮仅为上轮刚确认的 τ 个增量位置',
        },
      ],
    },
  });

  add({
    id: 'inf/shared_embed',
    lane: 'bridge',
    row: 0,
    stage: 1,
    grad: 'frozen',
    role: '❄️ 跨模型冻结共享 Embedding',
    title: '草稿块输入构造与共享 embed_tokens',
    subtitle: `draft_input_ids = [output_ids[start], MASK(${preset.maskTokenId})×6]`,
    prodShape: `[1, 7, ${D}]`,
    formulas: [
      `X_{\\mathrm{noise}} = W_E^{\\mathrm{frozen}}\\big([x_{\\mathrm{start}},\\,\\langle\\mathrm{MASK}\\rangle\\times 6]\\big)`,
    ],
    caseHeadline: `槽 0 放锚点 ${formatTok(ev.anchorToken)}，槽 1..6 填 <MASK>，pos=[${ev.draftPositionIds[0]}..${ev.draftPositionIds[6]}]`,
    casePills: [
      { label: `anchor=${formatTok(ev.anchorToken)}`, tone: 'blue' },
      { label: `block_size=7`, tone: 'purple' },
      { label: `❄️ 复用 Target W_E`, tone: 'slate' },
    ],
    widgetKind: 'dual_bus_5layer',
    source: {
      file: 'deepspec/eval/dspark/evaluator.py',
      symbol: 'Qwen3DSparkEvaluator._propose',
      snippet: `draft_input_ids = torch.full(
    (output_ids.size(0), self.max_proposal_tokens),  # [1, 7]
    int(model.mask_token_id),                        # ${preset.maskTokenId}
    dtype=torch.long,
    device=output_ids.device,
)
draft_input_ids[:, 0] = output_ids[:, start]         # 槽 0 写入真实锚点词
noise_embedding = model.embed_tokens(draft_input_ids)`,
      bindings: [
        {
          variable: 'draft_input_ids',
          prodShape: '[1, 7]',
          caseValue: `[${formatTok(ev.anchorToken)}, <MASK>×6]`,
          meaning: '单次并行预测未来 7 个位置的占位输入序列',
        },
        {
          variable: 'noise_embedding',
          prodShape: `[1, 7, ${D}]`,
          caseValue: `pos ${ev.draftPositionIds[0]}..${ev.draftPositionIds[6]}`,
          meaning: '直接查冻结的 Target embed_tokens 权重表，零额外词表参数',
        },
      ],
    },
  });

  add({
    id: 'inf/context_proj',
    lane: 'draft',
    row: 1,
    stage: 1,
    grad: 'trainable',
    role: '🔥 上下文降维广播源 (只算 1 次)',
    title: 'fc(5D → D) + hidden_norm 母线投影',
    subtitle: 'C_target = hidden_norm(fc(target_hidden_states))',
    prodShape: `[1, ${ctxNew}, ${D}]`,
    formulas: [
      `C_{\\mathrm{target}} = \\mathrm{RMSNorm}\\big(W_{\\mathrm{fc}}\\,H_{\\mathrm{ctx}}\\big),\\quad W_{\\mathrm{fc}}\\in\\mathbb{R}^{${D}\\times ${K * D}}`,
    ],
    caseHeadline: `将 ${ctxNew} 位 5 层特征压回 ${D} 维，作为只读母线并联广播至下方全部 5 层`,
    casePills: [
      { label: `${K * D} → ${D}`, tone: 'teal' },
      { label: `并联广播 5 层 K/V`, tone: 'amber' },
    ],
    widgetKind: 'dual_bus_5layer',
    source: {
      file: 'deepspec/modeling/dspark/qwen3/modeling.py',
      symbol: 'Qwen3DSparkModel._forward_backbone',
      snippet: `def _forward_backbone(self, *, position_ids, noise_embedding, target_hidden_states, ...):
    hidden_states = noise_embedding
    # 注意：在进入 5 层循环前只做 1 次线性融合 + RMSNorm，随后广播给全部 5 层！
    target_hidden_states = self.hidden_norm(self.fc(target_hidden_states))
    position_embeddings = self.rotary_emb(hidden_states, position_ids)
    for layer in self.layers:
        hidden_states = layer(
            hidden_states=hidden_states,
            target_hidden_states=target_hidden_states,
            ...
        )
    return self.norm(hidden_states)`,
      bindings: [
        {
          variable: 'self.fc',
          prodShape: `Linear(${K * D} → ${D}, bias=False)`,
          caseValue: `[1, ${ctxNew}, ${D}]`,
          meaning: '跨深度特征融合投影，进入 5 层前只计算一次',
        },
        {
          variable: 'C_target (target_hidden_states)',
          prodShape: `[1, ${ctxNew}, ${D}]`,
          caseValue: `只读广播至 Layer 0..4`,
          meaning: '不进 q_proj、不进 MLP、不在层间被残差改写',
        },
      ],
    },
  });

  // Expandable 5-layer dual-stream backbone!
  add({
    id: 'inf/backbone',
    lane: 'draft',
    row: 2,
    stage: 1,
    grad: 'trainable',
    role: '🔥 5 层双流并行主干 (可原地展开单层)',
    title: `5× Qwen3DSparkDecoderLayer + 即时 Cache crop`,
    subtitle: `当前检视 Layer ${activeDraftLayer} · Q 仅算 7 槽 ∥ KV 拼接历史+新上下文+7 槽`,
    prodShape: `[1, 7, ${D}]`,
    formulas: [
      `h^{(l+1)} = \\mathrm{Layer}_l\\big(h^{(l)}_{[1,7,D]},\\;C_{\\mathrm{target}[1,${ctxNew},D]},\\;\\mathcal{C}_{\\mathrm{draft}}^{(l)}\\big),\\quad l=0\\dots 4`,
    ],
    caseHeadline: `5 层各自拼接 [Cache(${ev.startPos - ctxNew}) | k_ctx(${ctxNew}) | k_noise(7)] 双向注意力，算完立即 crop(${ev.startPos})`,
    casePills: [
      { label: `is_causal=False`, tone: 'purple' },
      { label: `KV: ${ev.startPos}+7 → crop(${ev.startPos})`, tone: 'amber' },
      { label: `MLP 仅跑 7 槽`, tone: 'teal' },
    ],
    widgetKind: 'dual_bus_5layer',
    microView: 'dual_bus_5layer',
    layerSelector: { selected: activeDraftLayer, total: preset.numDraftLayers },
    source: {
      file: 'deepspec/eval/dspark/draft_ops.py',
      symbol: 'forward_dspark_draft_block + Qwen3DSparkAttention.forward',
      snippet: `draft_position_ids = position_ids[:, past_key_values_draft.get_seq_length() : start + block_size]
block_hidden = model._forward_backbone(
    target_hidden_states=target_hidden_states,
    noise_embedding=model.embed_tokens(draft_input_ids),
    position_ids=draft_position_ids,
    attention_mask=None,
    past_key_values=past_key_values_draft,
    use_cache=True,
    is_causal=False,  # 7 个草稿槽对全部历史 Context + 同块 7 槽全双向可见！
)
# 关键：5 层一算完当场裁掉末尾 7 个草稿噪声 KV，只留 [0..start-1] 纯净上下文 KV！
past_key_values_draft.crop(start)`,
      bindings: [
        {
          variable: 'hidden_states (h)',
          prodShape: `[1, 7, ${D}]`,
          caseValue: `L0 → L1 → L2 → L3 → L4 串行演进`,
          meaning: '唯一生成 Query 并流经 SwiGLU MLP 的草稿槽序列',
        },
        {
          variable: 'past_key_values_draft',
          prodShape: `5 × [1, ${preset.numKeyValueHeads}, S, ${preset.headDim}]`,
          caseValue: `写入至 ${ev.startPos + 7} → crop(${ev.startPos})`,
          meaning: '避免下一轮重复投影已确认的 Context 特征，同时不残留草稿噪声',
        },
      ],
    },
  });

  // Children of inf/backbone (2-column internal layout!)
  const l = activeDraftLayer;
  add({
    id: 'inf/backbone/q_branch',
    parent: 'inf/backbone',
    lane: 'draft',
    row: 0,
    col: 0,
    stage: 1,
    grad: 'trainable',
    role: `Layer ${l} · 草稿流 Q 分支`,
    title: 'input_layernorm → q_proj → q_norm → RoPE(尾部 7 位)',
    subtitle: 'q = apply_rotary_pos_emb(q_norm(q_proj(norm(h))), cos[-7:])',
    prodShape: `[1, ${preset.numAttentionHeads}, 7, ${preset.headDim}]`,
    formulas: [`Q^{(${l})} = \\mathrm{RoPE}_{[-7:]}\\big(\\mathrm{RMSNorm}(W_Q^{(${l})}\\,\\hat{h}^{(${l})})\\big)`],
    caseHeadline: `仅对 7 个草稿槽位生成 Query（pos=${ev.draftPositionIds[0]}..${ev.draftPositionIds[6]}）`,
    casePills: [{ label: `q_len=7`, tone: 'purple' }],
    widgetKind: 'dual_bus_5layer',
    source: {
      file: 'deepspec/modeling/dspark/qwen3/modeling.py',
      symbol: 'Qwen3DSparkAttention.forward (Query Path)',
      snippet: `q = self.q_proj(hidden_states).view(bsz, q_len, self.num_attention_heads, self.head_dim)
q = self.q_norm(q).transpose(1, 2)
# apply_rotary_pos_emb: Q 只截取 position_embeddings 的最后 q_len=7 个位置！
q_embed = (q * cos[..., -q_len:, :]) + (rotate_half(q) * sin[..., -q_len:, :])`,
      bindings: [
        { variable: 'q_embed', prodShape: `[1, ${preset.numAttentionHeads}, 7, ${preset.headDim}]`, caseValue: `7 个查询槽位`, meaning: 'Context 特征绝不参与 Q 计算' },
      ],
    },
  });

  add({
    id: 'inf/backbone/kv_hybrid',
    parent: 'inf/backbone',
    lane: 'draft',
    row: 0,
    col: 1,
    stage: 1,
    grad: 'trainable',
    role: `Layer ${l} · 双源 KV 拼接 + Cache`,
    title: 'cat([k_ctx, k_noise]) → k_norm → RoPE → Cache.update',
    subtitle: `同层 k_proj/v_proj 同时投影 C_target(${ctxNew}) 与 h(${ev.blockSize})`,
    prodShape: `[1, ${preset.numKeyValueHeads}, ${ev.startPos + 7}, ${preset.headDim}]`,
    formulas: [
      `K_{\\mathrm{new}}^{(${l})} = \\mathrm{RoPE}\\big(\\mathrm{RMSNorm}([W_K^{(${l})}C_{\\mathrm{target}}\\;\\|\\;W_K^{(${l})}\\hat{h}^{(${l})}])\\big)`,
    ],
    caseHeadline: `历史 Cache(${ev.startPos - ctxNew}) + 新 k_ctx(${ctxNew}) + 临时 k_noise(7) = ${ev.startPos + 7} 位 KV`,
    casePills: [
      { label: `ctx=${ctxNew} + noise=7`, tone: 'teal' },
      { label: `总 KV=${ev.startPos + 7}`, tone: 'amber' },
    ],
    widgetKind: 'dual_cache',
    source: {
      file: 'deepspec/modeling/dspark/qwen3/modeling.py',
      symbol: 'Qwen3DSparkAttention.forward (Hybrid KV + Cache)',
      snippet: `k_ctx = self.k_proj(target_hidden_states)    # [1, ${ctxNew}, Hkv*dh] 来自广播母线 C_target
k_noise = self.k_proj(hidden_states)         # [1, 7, Hkv*dh] 来自当层草稿流 h
v_ctx = self.v_proj(target_hidden_states)
v_noise = self.v_proj(hidden_states)
k = torch.cat([k_ctx, k_noise], dim=1).view(bsz, ctx_len + q_len, Hkv, dh)
v = torch.cat([v_ctx, v_noise], dim=1).view(bsz, ctx_len + q_len, Hkv, dh)
k = self.k_norm(k).transpose(1, 2)
q, k = apply_rotary_pos_emb(q, k, cos, sin)
k, v = past_key_values.update(k, v, self.layer_idx, cache_kwargs)  # 算完 5 层后统一 crop(${ev.startPos})`,
      bindings: [
        { variable: 'k_ctx / v_ctx', prodShape: `[1, ${ctxNew}, ${preset.numKeyValueHeads * preset.headDim}]`, caseValue: `${ctxNew} 位新上下文`, meaning: '每层使用各自独立的 k_proj/v_proj 投影同一份 C_target' },
        { variable: 'k, v (after update)', prodShape: `[1, ${preset.numKeyValueHeads}, ${ev.startPos + 7}, ${preset.headDim}]`, caseValue: `前 ${ev.startPos} 位保留，后 7 位算完即裁`, meaning: '拼接历史缓存实现 O(τ+7) 增量推理' },
      ],
    },
  });

  add({
    id: 'inf/backbone/attn_mlp',
    parent: 'inf/backbone',
    lane: 'draft',
    row: 1,
    col: 0,
    stage: 1,
    grad: 'trainable',
    role: `Layer ${l} · 双向 SDPA + 仅草稿 MLP`,
    title: 'SDPA(is_causal=False) → +Res → Qwen3MLP(仅 7 槽) → +Res',
    subtitle: `7×(${ev.startPos + 7}) 注意力汇聚后，SwiGLU 仅在 q_len=7 上前馈`,
    prodShape: `[1, 7, ${D}]`,
    formulas: [
      `a^{(${l})} = h^{(${l})} + W_O^{(${l})}\\,\\mathrm{Attn}\\big(Q^{(${l})},K^{(${l})},V^{(${l})}\\big),\\quad h^{(${l + 1})} = a^{(${l})} + \\mathrm{MLP}^{(${l})}(\\mathrm{Norm}(a^{(${l})}))`,
    ],
    caseHeadline: `7 个槽位同时聚合前文语义与块内位置协作，输出 Layer ${l} 隐藏态 [1, 7, ${D}]`,
    casePills: [{ label: `Attn 矩阵 7×${ev.startPos + 7}`, tone: 'blue' }, { label: `MLP 仅 7 词`, tone: 'teal' }],
    widgetKind: 'dual_bus_5layer',
    source: {
      file: 'deepspec/modeling/dspark/qwen3/modeling.py',
      symbol: 'Qwen3DSparkDecoderLayer.forward',
      snippet: `attn_output, _ = attn_fn(self, q, k, v, attention_mask=None, is_causal=False, ...)
hidden_states = residual + self.o_proj(attn_output.reshape(bsz, q_len, -1))
residual = hidden_states
hidden_states = self.post_attention_layernorm(hidden_states)
hidden_states = residual + self.mlp(hidden_states)  # 形状始终为 [1, 7, ${D}]`,
      bindings: [
        { variable: 'hidden_states', prodShape: `[1, 7, ${D}]`, caseValue: `送往 ${l < 4 ? `Layer ${l + 1}` : '最终 RMSNorm'}`, meaning: '长上下文完全不进入昂贵的 SwiGLU FFN' },
      ],
    },
  });
  wire('inf/backbone/q_branch', 'inf/backbone/attn_mlp', 'tensor', 1, 'Q [7]');
  wire('inf/backbone/kv_hybrid', 'inf/backbone/attn_mlp', 'tensor', 1, `K,V [${ev.startPos + 7}]`);

  add({
    id: 'inf/shared_lm_head',
    lane: 'bridge',
    row: 3,
    stage: 2,
    grad: 'frozen',
    role: '❄️ 跨模型冻结共享 LM Head',
    title: 'base_draft_logits = lm_head(block_hidden)',
    subtitle: '7 个位置一次并行投影至词表分数（无词间条件依赖）',
    prodShape: `[1, 7, ${V}]`,
    formulas: [`z^{\\,\\mathrm{base}}_k = W_{\\mathrm{lm}}^{\\mathrm{frozen}}\\,h_k,\\quad k=0\\dots 6`],
    caseHeadline: `纯并行主干首选: [${ev.slots.map((s) => displayToken(s.baseTopToken)).join(', ')}]`,
    casePills: [
      { label: `❄️ 复用 Target W_lm`, tone: 'slate' },
      { label: `并行出 7 位 Base Logits`, tone: 'blue' },
    ],
    widgetKind: 'markov_shift',
    source: {
      file: 'deepspec/eval/dspark/draft_ops.py',
      symbol: 'build_dspark_proposal (compute_logits)',
      snippet: `proposal_hidden_states = block_hidden[:, :block_size, :]   # [1, 7, ${D}]
base_draft_logits = model.compute_logits(proposal_hidden_states)  # [1, 7, ${V}]`,
      bindings: [
        {
          variable: 'base_draft_logits',
          prodShape: `[1, 7, ${V}]`,
          caseValue: `7 位独立基底词表分数`,
          meaning: '若不加 Markov 头直接采样即退化为纯并行 DFlash，中后段易发生语法错位（Suffix Decay）',
        },
      ],
    },
  });

  // Expandable VanillaMarkov head!
  const changedCount = ev.slots.filter((s) => s.baseTopToken !== s.sampledToken).length;
  add({
    id: 'inf/markov_head',
    lane: 'draft',
    row: 3,
    stage: 2,
    grad: 'trainable',
    role: '🔥 半自回归低秩头 (可原地展开)',
    title: `VanillaMarkov 块内 7 步轻量串行采样 (r=${r})`,
    subtitle: 'z_k = base_logits_k + W2(W1[x_{k-1}]) → sample_tokens',
    prodShape: `[1, 7] + [1, 7, ${V}]`,
    formulas: [
      `z_k = z^{\\,\\mathrm{base}}_k + W_2\\big(W_1[\\hat{x}_{k-1}]\\big),\\quad \\hat{x}_k\\sim\\mathrm{Sample}(z_k,\\,T=${ev.temperature})`,
    ],
    caseHeadline: `采样草稿: [${ev.slots.map((s) => displayToken(s.sampledToken)).join(', ')}]（纠偏 ${changedCount} 个无条件错位槽）`,
    casePills: [
      { label: `rank=${r}`, tone: 'purple' },
      { label: `T=${ev.temperature === 0 ? '0 贪心' : '1.0 采样'}`, tone: 'teal' },
      { label: changedCount > 0 ? `修正 ${changedCount} 位词间衔接` : '7 位语法连贯锁定', tone: 'amber' },
    ],
    widgetKind: 'markov_shift',
    microView: 'slot_strip_inference',
    source: {
      file: 'deepspec/modeling/dspark/markov_head.py',
      symbol: 'VanillaMarkov.sample_block_tokens',
      snippet: `prev_token_ids = first_prev_token_ids.long()  # 起点为锚点词 ${formatTok(ev.anchorToken)}
for step_idx in range(proposal_len):           # k = 0..6 极轻量循环，不跑 Transformer 层！
    markov_bias = self.markov_w2(self.markov_w1(prev_token_ids))  # [1, ${r}] -> [1, ${V}]
    step_logits = base_logits[:, step_idx, :] + markov_bias
    next_token_ids = sample_tokens(step_logits.unsqueeze(1), temperature=${ev.temperature}).squeeze(1)
    sampled_tokens.append(next_token_ids)
    prev_token_ids = next_token_ids            # 当前采出的词立即作为下一槽位前驱词`,
      bindings: [
        { variable: 'markov_w1', prodShape: `Embedding(${V}, ${r})`, caseValue: `查表得 256 维前驱向量`, meaning: '同时复用于下方置信度头的拼接输入' },
        { variable: 'markov_w2', prodShape: `Linear(${r} → ${V}, bias=False)`, caseValue: `加性转移偏置 Δz_k`, meaning: '以极低算力注入相邻词语法转移约束' },
      ],
    },
  });

  add({
    id: 'inf/markov_head/w1',
    parent: 'inf/markov_head',
    lane: 'draft',
    row: 0,
    col: 0,
    stage: 2,
    grad: 'trainable',
    role: '低秩前驱嵌入表',
    title: 'markov_w1(prev_token_ids)',
    subtitle: `Embedding(${V}, ${r}) · 起点 x_{-1} = ${formatTok(ev.anchorToken)}`,
    prodShape: `[1, ${r}] × 7 步`,
    formulas: [`e_{k-1} = W_1[\\hat{x}_{k-1}] \\in \\mathbb{R}^{${r}}`],
    caseHeadline: `前驱链: [${[ev.anchorToken, ...ev.slots.slice(0, 6).map((s) => s.sampledToken)].map(displayToken).join(' → ')}]`,
    casePills: [{ label: `输出同时送入置信度头`, tone: 'purple' }],
    widgetKind: 'markov_shift',
    source: {
      file: 'deepspec/modeling/dspark/markov_head.py',
      symbol: 'VanillaMarkov.get_prev_embeddings',
      snippet: `self.markov_w1 = nn.Embedding(self.vocab_size, self.markov_rank)  # [${V}, ${r}]
def get_prev_embeddings(self, token_ids: torch.Tensor) -> torch.Tensor:
    return self.markov_w1(token_ids.long())`,
      bindings: [{ variable: 'e_{k-1}', prodShape: `[1, ${r}]`, caseValue: '256 维低秩特征', meaning: '捕获前一位已采样 Token 的局部转移状态' }],
    },
  });

  add({
    id: 'inf/markov_head/w2_sample',
    parent: 'inf/markov_head',
    lane: 'draft',
    row: 1,
    col: 0,
    stage: 2,
    grad: 'trainable',
    role: '词表偏置投影与逐步采样',
    title: 'base_logits[:, k] + markov_w2(e_{k-1}) → sample_tokens',
    subtitle: 'k=0..6 逐步采出 x̂_k 并回传给下一步 w1',
    prodShape: `[1, 7] & [1, 7, ${V}]`,
    formulas: [`\\hat{x}_k \\sim \\mathrm{Sample}\\big(z^{\\,\\mathrm{base}}_k + W_2 e_{k-1}\\big)`],
    caseHeadline: `产出候选块 [${ev.slots.map((s) => displayToken(s.sampledToken)).join(', ')}] 与校正后 draft_probs`,
    casePills: [{ label: `7 步串行仅 256 维乘加`, tone: 'teal' }],
    widgetKind: 'markov_shift',
    source: {
      file: 'deepspec/modeling/dspark/markov_head.py',
      symbol: 'VanillaMarkov.project_bias / apply_step_logits',
      snippet: `self.markov_w2 = nn.Linear(self.markov_rank, self.vocab_size, bias=False)
step_logits = base_logits[:, step_idx, :] + self.markov_w2(prev_emb)`,
      bindings: [{ variable: 'sampled_tokens', prodShape: '[1, 7]', caseValue: ev.slots.map((s) => displayToken(s.sampledToken)).join(' '), meaning: '完整 7 位草稿候选词及对应概率分布 q(x)' }],
    },
  });
  wire('inf/markov_head/w1', 'inf/markov_head/w2_sample', 'tensor', 2, `e_{k-1} [${r}]`);

  add({
    id: 'inf/confidence_sched',
    lane: 'draft',
    row: 4,
    stage: 3,
    grad: 'trainable',
    role: '🔥 AcceptRatePredictor + 动态前缀截断',
    title: `置信度打分与 _confident_prefix_length (thr=${ev.threshold.toFixed(2)})`,
    subtitle: `Linear(${D}+${r} → 1) · 遇首个 σ(c_k) < thr 即截断后缀`,
    prodShape: `送检 m = ${ev.scheduledLength} / 7`,
    formulas: [
      `\\hat{c}_k = \\sigma\\big(w_{\\mathrm{conf}}^\\top [h_k\\;\\|\\;W_1[\\hat{x}_{k-1}]] + b\\big),\\quad m = \\min\\{k:\\hat{c}_k < \\tau_{\\mathrm{thr}}\\}`,
    ],
    caseHeadline:
      ev.scheduledLength === 7
        ? `单步置信度 [${ev.slots.map((s) => s.stepConfidence.toFixed(2)).join(', ')}] 全部 ≥ ${ev.threshold.toFixed(2)} → 保留全部 m=7 词`
        : `槽 ${ev.scheduledLength} 置信度 ${ev.slots[ev.scheduledLength].stepConfidence.toFixed(2)} < ${ev.threshold.toFixed(2)} → 截断保留前 m=${ev.scheduledLength} 词，丢弃后 ${7 - ev.scheduledLength} 词`,
    casePills: [
      { label: `保留 m=${ev.scheduledLength}`, tone: 'teal' },
      { label: `省验 ${7 - ev.scheduledLength} 位`, tone: ev.scheduledLength < 7 ? 'amber' : 'slate' },
      { label: `连乘末位 S_${Math.max(0, ev.scheduledLength - 1)}=${(ev.slots[Math.max(0, ev.scheduledLength - 1)]?.cumprodConfidence ?? 1).toFixed(2)}`, tone: 'purple' },
    ],
    widgetKind: 'confidence_cutoff',
    microView: 'confidence_bars',
    source: {
      file: 'deepspec/eval/dspark/draft_ops.py',
      symbol: '_predict_confidence_logits + _confident_prefix_length',
      snippet: `prev_token_ids = torch.cat([draft_input_ids[:, :1], sampled_tokens[:, :-1]], dim=1)
# confidence_head_with_markov=True: 拼接主干 hidden [D] 与 markov_w1(prev) [256]
features = torch.cat([proposal_hidden_states, markov_head.get_prev_embeddings(prev_token_ids)], dim=-1)
confidence_logits = confidence_head(features)  # [1, 7]

def _confident_prefix_length(confidence_logits, *, block_size, threshold):
    if threshold <= 0.0:
        return int(block_size)
    below_threshold = confidence_logits.sigmoid() < threshold
    if not bool(below_threshold[0].any().item()):
        return int(block_size)
    return int(torch.nonzero(below_threshold[0], as_tuple=False)[0].item())`,
      bindings: [
        { variable: 'features', prodShape: `[1, 7, ${D + r}]`, caseValue: `[1, 7, ${D}+${r}]`, meaning: '同时融合当前位语义特征与刚采出的自生成前缀词嵌入' },
        { variable: 'verify_input_ids', prodShape: `[1, m + 1]`, caseValue: `[${ev.verifyInputTokens.map(displayToken).join(', ')}]`, meaning: '锚点词 + 截断后保留的 m 个高置信草稿词' },
      ],
    },
  });

  // Expandable Target Verification & Dual Cache Crop module!
  add({
    id: 'inf/verify_module',
    lane: 'target',
    row: 4,
    stage: 4,
    grad: 'frozen',
    role: '❄️ Target 单次并行验证 (可原地展开)',
    title: `verify_draft_tokens + 无损拒绝/残差采样`,
    subtitle: `一次验证 m+1=${ev.scheduledLength + 1} 位 → 接受 a=${ev.acceptedDraftTokens} 词 + 1 修正/Bonus 词`,
    prodShape: `推进 τ = ${ev.acceptanceLengthTau} 词`,
    formulas: [
      `\\alpha_k = \\min\\!\\Big(1,\\,\\frac{p_{\\mathrm{target}}(\\hat{x}_k)}{p_{\\mathrm{draft}}(\\hat{x}_k)}\\Big),\\quad x_{\\mathrm{next}} \\sim \\begin{cases}\\mathrm{ norm }(\\max(0,p_a-q_a)) & a<m\\\\ p_m & a=m\\end{cases}`,
    ],
    caseHeadline: `确认提交 [${ev.committedTokens.map(displayToken).join(', ')}]（a=${ev.acceptedDraftTokens} + ★${formatTok(ev.nextToken)}，利用率 ${(ev.verifyRate * 100).toFixed(1)}%）`,
    casePills: [
      { label: `送检 ${ev.scheduledLength}+1`, tone: 'blue' },
      { label: `接受 a=${ev.acceptedDraftTokens}`, tone: 'teal' },
      {
        label:
          ev.nextTokenSource === 'residual_resample'
            ? `★ 残差纠偏 ${formatTok(ev.nextToken)}`
            : `★ 免费 Bonus ${formatTok(ev.nextToken)}`,
        tone: ev.nextTokenSource === 'residual_resample' ? 'rose' : 'amber',
      },
    ],
    widgetKind: 'rejection_verify',
    microView: 'verify_strip',
    source: {
      file: 'deepspec/eval/base_evaluator.py',
      symbol: 'verify_draft_tokens + sample_residual',
      snippet: `target_output = target_model(
    input_ids=proposal.verify_input_ids,       # [1, ${ev.scheduledLength + 1}]
    position_ids=verify_position_ids,          # [${ev.startPos}..${ev.startPos + ev.scheduledLength}]
    past_key_values=past_key_values_target,
    use_cache=True,
    output_hidden_states=True,
)
accept_prob = torch.clamp(selected_target_probs / selected_draft_probs, max=1.0)
accept_prefix_mask = (torch.rand_like(accept_prob) < accept_prob).to(torch.int64).cumprod(dim=1)
accepted_draft_tokens = int(accept_prefix_mask.sum(dim=1)[0].item())

if 0 < draft_token_count and accepted_draft_tokens < draft_token_count:
    next_token = sample_residual(target_probs[:, accepted_draft_tokens, :],
                                 proposal.draft_probs[:, accepted_draft_tokens, :])
else:
    next_token = sample_from_probs(target_probs[:, -1:, :]).squeeze(1)`,
      bindings: [
        { variable: 'verify_input_ids', prodShape: `[1, ${ev.scheduledLength + 1}]`, caseValue: ev.verifyInputTokens.map(displayToken).join(' '), meaning: '单次 Target 前向同时核验全部保留前缀' },
        { variable: 'committed_tokens', prodShape: `[1, τ=${ev.acceptanceLengthTau}]`, caseValue: ev.committedTokens.map(displayToken).join(' '), meaning: '严格保持与纯 Target 自回归完全等价的无损输出分布' },
      ],
    },
  });

  add({
    id: 'inf/verify_module/target_fwd',
    parent: 'inf/verify_module',
    lane: 'target',
    row: 0,
    col: 0,
    stage: 4,
    grad: 'frozen',
    role: 'Target 批量前向',
    title: `target_model(verify_input_ids [${ev.scheduledLength + 1}])`,
    subtitle: '同时输出 target_probs 与全层 hidden_states',
    prodShape: `[1, ${ev.scheduledLength + 1}, ${V}]`,
    formulas: [`p_{\\mathrm{target}} = \\mathrm{Softmax}\\big(\\mathrm{Target}(x_{\\mathrm{start}:\\mathrm{start}+m})/T\\big)`],
    caseHeadline: `一次前向并行算出位置 ${ev.startPos}..${ev.startPos + ev.scheduledLength} 的目标分布与多层特征`,
    casePills: [{ label: `verify_len=${ev.scheduledLength + 1}`, tone: 'blue' }],
    widgetKind: 'rejection_verify',
    source: {
      file: 'deepspec/eval/base_evaluator.py',
      symbol: 'verify_draft_tokens (target_model call)',
      snippet: `target_output = target_model(
    input_ids=proposal.verify_input_ids,
    position_ids=verify_position_ids,
    past_key_values=past_key_values_target,
    use_cache=True,
    output_hidden_states=True,
)`,
      bindings: [{ variable: 'target_probs', prodShape: `[1, ${ev.scheduledLength + 1}, ${V}]`, caseValue: `${ev.scheduledLength + 1} 个位置的真实分布`, meaning: '前 m 位用于检验草稿，最后有效位用于采样 Bonus/纠偏词' }],
    },
  });

  add({
    id: 'inf/verify_module/reject_resample',
    parent: 'inf/verify_module',
    lane: 'target',
    row: 1,
    col: 0,
    stage: 4,
    grad: 'frozen',
    role: '前缀连乘接受 + 残差/Bonus',
    title: 'min(1, p/q) → cumprod → sample_residual / Bonus',
    subtitle: ev.nextTokenSource === 'residual_resample' ? `槽 ${ev.firstRejectedSlot} 被拒，走 clamp(p−q, 0) 残差分布重采样` : '送检前缀全通过，直接从末位 p_m 采样 Bonus 词',
    prodShape: `committed: [1, ${ev.acceptanceLengthTau}]`,
    formulas: [`p_{\\mathrm{res}}(x) = \\frac{\\max(0,\\,p_{\\mathrm{target}}(x)-p_{\\mathrm{draft}}(x))}{\\sum_v \\max(0,\\,p_{\\mathrm{target}}(v)-p_{\\mathrm{draft}}(v))}`],
    caseHeadline: `接受 ${ev.acceptedDraftTokens} 词 + 采出 ${formatTok(ev.nextToken)} ★ → 总推进 τ=${ev.acceptanceLengthTau}`,
    casePills: [{ label: `τ=${ev.acceptanceLengthTau}`, tone: 'teal' }],
    widgetKind: 'rejection_verify',
    source: {
      file: 'deepspec/utils/sampling.py',
      symbol: 'sample_residual',
      snippet: `def sample_residual(target_probs: torch.Tensor, draft_probs: torch.Tensor) -> torch.Tensor:
    residual = torch.clamp(target_probs - draft_probs, min=0.0)
    residual_mass = residual.sum(dim=-1, keepdim=True)
    residual = residual / residual_mass.clamp_min(1e-8)
    return sample_from_probs(residual.unsqueeze(1)).squeeze(1)`,
      bindings: [{ variable: 'next_token', prodShape: '[1]', caseValue: formatTok(ev.nextToken), meaning: '保证被拒后的整体边际分布严格等于 Target 原始分布 p(x)' }],
    },
  });
  wire('inf/verify_module/target_fwd', 'inf/verify_module/reject_resample', 'tensor', 4, 'target_probs');

  add({
    id: 'inf/state_sync',
    lane: 'bridge',
    row: 5,
    stage: 5,
    grad: 'context',
    role: '↻ 双端状态裁剪与下一轮闭环',
    title: `Target Cache crop(${ev.nextStartPos}) & 增量特征回写`,
    subtitle: `start: ${ev.startPos} → ${ev.nextStartPos} (+${ev.acceptanceLengthTau}) · 新锚点 = ${formatTok(ev.nextToken)}`,
    prodShape: `verified_hidden[:, :${ev.acceptanceLengthTau}, :]`,
    formulas: [
      `\\mathrm{start}\\leftarrow \\mathrm{start}+a+1,\\quad \\mathcal{C}_{\\mathrm{target}}.\\mathrm{crop}(\\mathrm{start}),\\quad H_{\\mathrm{ctx}}^{\\mathrm{next}}=H_{\\mathrm{verified}}[:,:a+1]`,
    ],
    caseHeadline: `裁除 Target Cache 中 ${Math.max(0, ev.scheduledLength + 1 - ev.acceptanceLengthTau)} 个废槽位；将 [${ev.nextRoundTargetHiddenTokens.map(displayToken).join(', ')}] 的 5 层特征与新锚点 ${formatTok(ev.nextToken)} 送入下一轮`,
    casePills: [
      { label: `next start=${ev.nextStartPos}`, tone: 'teal' },
      { label: `Target crop 掉 ${Math.max(0, ev.scheduledLength + 1 - ev.acceptanceLengthTau)} 位`, tone: 'amber' },
      { label: `新锚点 ${formatTok(ev.nextToken)}`, tone: 'blue' },
    ],
    widgetKind: 'dual_cache',
    source: {
      file: 'deepspec/eval/base_evaluator.py',
      symbol: 'generate_decoding_sample (commit & crop loop)',
      snippet: `output_ids[:, start : start + accepted_draft_tokens + 1] = (
    proposal.verify_input_ids[:, : accepted_draft_tokens + 1]
)
output_ids[:, start + accepted_draft_tokens + 1] = verification.next_token
acceptance_lengths.append(accepted_draft_tokens + 1)
start += accepted_draft_tokens + 1
past_key_values_target.crop(start)  # 切掉被拒草稿位留在 Target Cache 中的脏 KV
update(context, verification)       # 截取 verified_target_hidden[:, :a+1, :] 进下一轮`,
      bindings: [
        { variable: 'past_key_values_target.crop(start)', prodShape: `保留 [0..${ev.nextStartPos - 1}]`, caseValue: `总长 ${ev.nextStartPos}`, meaning: '与 Draft Cache 的长度差距恰好等于下一轮要喂入的 τ 个新上下文特征！' },
      ],
    },
  });

  // Top-level wires for Inference
  wire('inf/target_prefill', 'inf/context_proj', 'broadcast', 1, `5层特征 [1,${ctxNew},5D]`);
  wire('inf/target_prefill', 'inf/shared_embed', 'tensor', 0, `锚点 ${formatTok(ev.anchorToken)}`);
  wire('inf/shared_embed', 'inf/backbone', 'tensor', 1, `noise_embed [1,7,D]`);
  wire('inf/context_proj', 'inf/backbone', 'broadcast', 1, `C_target 广播 5 层`);
  wire('inf/backbone', 'inf/shared_lm_head', 'tensor', 2, `block_hidden [1,7,D]`);
  wire('inf/shared_lm_head', 'inf/markov_head', 'tensor', 2, `base_logits [1,7,V]`);
  wire('inf/shared_embed', 'inf/markov_head/w1', 'tensor', 2, `首前驱 x_start`);
  wire('inf/backbone', 'inf/confidence_sched', 'tensor', 3, `block_hidden [D]`);
  wire('inf/markov_head/w1', 'inf/confidence_sched', 'tensor', 3, `W1[prev] [${r}]`);
  wire('inf/markov_head/w2_sample', 'inf/confidence_sched', 'tensor', 3, `sampled x̂_{0..6}`);
  wire('inf/confidence_sched', 'inf/verify_module', 'tensor', 4, `verify_ids [1,${ev.scheduledLength + 1}]`);
  wire('inf/verify_module', 'inf/state_sync', 'cache_crop', 5, `τ=${ev.acceptanceLengthTau} & crop(${ev.nextStartPos})`);
  wire('inf/state_sync', 'inf/target_prefill', 'feedback_loop', 5, `下一轮增量特征(${ev.acceptanceLengthTau}) + 锚点`);

  return { mode: 'inference', items, links, roots };
}

// ============================================================================
// BUILD TRAINING GRAPH (100% aligned with prepare_target_cache.py + common.py + qwen3/modeling.py + loss.py)
// ============================================================================

export function buildTrainingGraph(
  preset: DsparkModelPreset,
  ev: EvaluatedTrainingCase,
  activeDraftLayer: number
): DsparkGraphModel {
  const items = new Map<string, DsparkNodeSpec>();
  const links: DsparkLinkSpec[] = [];
  const roots: string[] = [];
  const D = preset.hiddenSize;
  const V = preset.vocabSize;
  const r = preset.markovRank;
  const K = preset.targetLayerIds.length;
  const layerIdsStr = `[${preset.targetLayerIds.join(', ')}]`;
  const activeAnchorPos = ev.sampledAnchorPositions[ev.activeBlockIdx];
  const validSlotCount = ev.activeSlots.filter((s) => s.evalMask).length;

  const add = (spec: DsparkNodeSpec) => {
    items.set(spec.id, spec);
    if (spec.parent) {
      const p = items.get(spec.parent)!;
      p.children = [...(p.children ?? []), spec.id];
    } else {
      roots.push(spec.id);
    }
  };
  const wire = (
    source: string,
    target: string,
    semantic: DsparkLinkSpec['semantic'],
    stage: number,
    carriesGrad: boolean,
    label?: string
  ) => {
    links.push({
      id: `${source}->${target}:${semantic}`,
      source,
      target,
      semantic,
      stage,
      carriesGrad,
      label,
    });
  };

  add({
    id: 'trn/target_cache',
    lane: 'target',
    row: 0,
    stage: 0,
    grad: 'frozen',
    role: '❄️ 离线 Target 特征缓存 (CacheDataset)',
    title: 'On-Policy 重生成 + Target 5 层 Hook 特征落盘',
    subtitle: `input_ids · loss_mask · target_hidden_states(${layerIdsStr}) · target_last_hidden`,
    prodShape: `S=${ev.seqLen} (生产 ≤4096) · [B, S, ${K * D}]`,
    formulas: [
      `\\mathcal{D}_{\\mathrm{cache}} = \\big(I_{[S]},\\;m^{\\mathrm{loss}}_{[S]},\\;H^{\\mathrm{ctx}}_{[S,5D]},\\;H^{\\mathrm{last}}_{[S,D]}\\big)`,
    ],
    caseHeadline: `样本总长 S=${ev.seqLen}：Prompt 4 词 (loss_mask=0) + Assistant ${ev.caseDef.tokens.filter((t) => t.lossMask === 1).length} 词 (loss_mask=1)`,
    casePills: [
      { label: `bf16 mmap 分片`, tone: 'slate' },
      { label: `不存巨型 [S,V] Logits`, tone: 'teal' },
      { label: `❄️ torch.no_grad()`, tone: 'blue' },
    ],
    widgetKind: 'target_hooks',
    source: {
      file: 'scripts/data/prepare_target_cache.py',
      symbol: 'run_target_forward_with_hooks + CacheDataset',
      snippet: `for layer_id in target_layer_ids:  # ${layerIdsStr}
    handles.append(layer_modules[layer_id].register_forward_hook(capture_layer(layer_id)))
with torch.no_grad():
    target_output = target_model(input_ids=input_ids, attention_mask=attention_mask, use_cache=False)
    target_last_hidden_states = target_output.last_hidden_state.detach()  # [B, S, ${D}]
    target_hidden_states = torch.cat(
        [captured_hidden_states[layer_id] for layer_id in target_layer_ids], dim=-1
    )  # [B, S, ${K * D}]`,
      bindings: [
        { variable: 'target_hidden_states', prodShape: `[B, S, ${K * D}]`, caseValue: `[1, ${ev.seqLen}, ${K}×${D}]`, meaning: '供草稿 5 层主干读取的多层上下文特征' },
        { variable: 'target_last_hidden_states', prodShape: `[B, S, ${D}]`, caseValue: `[1, ${ev.seqLen}, ${D}]`, meaning: '训练时现场过冻结 lm_head 还原目标分布，省下 ~30× 磁盘空间' },
      ],
    },
  });

  add({
    id: 'trn/anchor_mask',
    lane: 'bridge',
    row: 0,
    stage: 1,
    grad: 'frozen',
    role: '❄️ 多锚点采样 + 冻结 embed_tokens + BlockMask',
    title: 'sample_anchor_positions + 噪声块 + FlexAttention 掩码',
    subtitle: `生产 N=${preset.numAnchors} 块 (Case 展示 2 块) · [Anchor, MASK×6]`,
    prodShape: `noise: [B, N×7, ${D}] · Mask: (N·7)×(S+N·7)`,
    formulas: [
      `M(q,kv) = \\mathbf{1}\\big[(kv < S \\wedge kv < a_b) \\;\\vee\\; (kv \\ge S \\wedge b_q = b_{kv})\\big]`,
    ],
    caseHeadline: `采样锚点 pos=[${ev.sampledAnchorPositions.join(', ')}]，当前检视 Block ${ev.activeBlockIdx} (anchor=${formatTok(ev.caseDef.tokens[activeAnchorPos].token)})`,
    casePills: [
      { label: `严格 kv < anchor_pos`, tone: 'amber' },
      { label: `同块 7×7 全双向`, tone: 'purple' },
      { label: `❄️ 冻结 W_E (无梯度)`, tone: 'slate' },
    ],
    widgetKind: 'mask_matrix',
    source: {
      file: 'deepspec/modeling/dspark/common.py',
      symbol: 'create_dspark_attention_mask + create_noise_embed',
      snippet: `def dspark_mask_mod(b, h, q_idx, kv_idx):
    q_block_id = q_idx // block_size
    anchor_pos = anchor_positions[b, q_block_id]
    # 1) 看 Context：严格 < anchor_pos（因为 anchor_pos 词已放在当前草稿块第 0 槽！）
    mask_context = (kv_idx < seq_len) & (kv_idx < anchor_pos)
    # 2) 看草稿槽：同一草稿块内 7 个位置全双向互看，不同锚点块严格隔离！
    kv_block_id = (kv_idx - seq_len) // block_size
    mask_draft = (kv_idx >= seq_len) & (q_block_id == kv_block_id)
    return (mask_context | mask_draft) & block_keep_mask[b, q_block_id]`,
      bindings: [
        { variable: 'noise_ids', prodShape: `[B, ${preset.numAnchors * 7}]`, caseValue: `2×7=14 槽 ([Anchor, <MASK>×6])`, meaning: '经冻结共享 embed_tokens 编码为草稿主干初始流' },
        { variable: 'dspark_attn_mask', prodShape: `[${preset.numAnchors * 7}, S+${preset.numAnchors * 7}]`, caseValue: `14 × ${ev.seqLen + 14} 二维块掩码`, meaning: '点击右侧抽屉可逐格悬停检视真实 0/1 掩码矩阵！' },
      ],
    },
  });

  add({
    id: 'trn/context_proj',
    lane: 'draft',
    row: 1,
    stage: 2,
    grad: 'trainable',
    role: '🔥 上下文融合广播母线 (只算 1 次)',
    title: 'fc(5D → D) + hidden_norm 降维广播',
    subtitle: 'C_target = hidden_norm(fc(target_hidden_states))',
    prodShape: `[B, S, ${D}]`,
    formulas: [`C_{\\mathrm{target}} = \\mathrm{RMSNorm}\\big(W_{\\mathrm{fc}}\\,H^{\\mathrm{ctx}}\\big)`],
    caseHeadline: `整条序列 S=${ev.seqLen} 的 5 层特征一次融合为 ${D} 维，并联广播给全部 5 层草稿 Attention`,
    casePills: [
      { label: `${K * D} → ${D}`, tone: 'teal' },
      { label: `🔥 汇聚 5 层 K/V 反向梯度`, tone: 'rose' },
    ],
    widgetKind: 'dual_bus_5layer',
    source: {
      file: 'deepspec/modeling/dspark/qwen3/modeling.py',
      symbol: 'Qwen3DSparkModel._forward_backbone',
      snippet: `self.fc = nn.Linear(len(self.target_layer_ids) * config.hidden_size, config.hidden_size, bias=False)
self.hidden_norm = Qwen3RMSNorm(config.hidden_size, eps=config.rms_norm_eps)
target_hidden_states = self.hidden_norm(self.fc(target_hidden_states))`,
      bindings: [
        { variable: 'C_target', prodShape: `[B, S, ${D}]`, caseValue: `[1, ${ev.seqLen}, ${D}]`, meaning: '反向传播时接收全部 5 层 k_proj / v_proj 汇总回传的梯度' },
      ],
    },
  });

  add({
    id: 'trn/backbone',
    lane: 'draft',
    row: 2,
    stage: 2,
    grad: 'trainable',
    role: '🔥 5 层双流并行主干 (可原地展开单层)',
    title: `5× Qwen3DSparkDecoderLayer (FlexAttention)`,
    subtitle: `当前检视 Layer ${activeDraftLayer} · Q 仅算 N×7 槽 ∥ KV 拼接 S + N×7`,
    prodShape: `output_hidden_4d: [B, N, 7, ${D}]`,
    formulas: [
      `h^{(l+1)} = \\mathrm{Layer}_l\\big(h^{(l)}_{[B,N\\cdot 7,D]},\\;C_{\\mathrm{target}[B,S,D]},\\;M_{\\mathrm{flex}}\\big),\\quad l=0\\dots 4`,
    ],
    caseHeadline: `单次前向同时算完所有采样锚点块（Case: 2×7=14 槽，生产: 512×7=3584 槽），重塑为 [1, 2, 7, ${D}]`,
    casePills: [
      { label: `FlexAttention 块稀疏`, tone: 'purple' },
      { label: `Q_LEN=14, KV_LEN=${ev.seqLen + 14}`, tone: 'blue' },
      { label: `🔥 5 层全参数可训练`, tone: 'rose' },
    ],
    widgetKind: 'dual_bus_5layer',
    microView: 'dual_bus_5layer',
    layerSelector: { selected: activeDraftLayer, total: preset.numDraftLayers },
    source: {
      file: 'deepspec/modeling/dspark/qwen3/modeling.py',
      symbol: 'Qwen3DSparkModel.forward / _forward_backbone',
      snippet: `full_position_ids = torch.cat([context_position_ids, draft_position_ids], dim=1)
output_hidden = self._forward_backbone(
    position_ids=full_position_ids,
    noise_embedding=noise_embedding,
    target_hidden_states=target_hidden_states,
    attention_mask=dspark_attn_mask,
)
output_hidden_4d = output_hidden.reshape(bsz, num_blocks, self.block_size, -1)  # [B, N, 7, ${D}]`,
      bindings: [
        { variable: 'full_position_ids', prodShape: `[B, S + N·7]`, caseValue: `[0..${ev.seqLen - 1} || 块0(4..10) || 块1(8..14)]`, meaning: '让草稿块槽位精准对齐原序列中的真实绝对 RoPE 位置' },
        { variable: 'output_hidden_4d', prodShape: `[B, ${preset.numAnchors}, 7, ${D}]`, caseValue: `[1, 2, 7, ${D}]`, meaning: '按锚点块与块内偏移 0..6 结构化重塑后的主干特征' },
      ],
    },
  });

  const tl = activeDraftLayer;
  add({
    id: 'trn/backbone/q_branch',
    parent: 'trn/backbone',
    lane: 'draft',
    row: 0,
    col: 0,
    stage: 2,
    grad: 'trainable',
    role: `Layer ${tl} · 草稿块 Q 分支`,
    title: 'input_layernorm → q_proj → q_norm → RoPE(-N·7:)',
    subtitle: '仅 N×7 个草稿噪声槽生成 Query',
    prodShape: `[B, ${preset.numAttentionHeads}, N·7, ${preset.headDim}]`,
    formulas: [`Q^{(${tl})} = \\mathrm{RoPE}_{[-N\\cdot 7:]}\\big(\\mathrm{RMSNorm}(W_Q^{(${tl})}\\,\\hat{h}^{(${tl})})\\big)`],
    caseHeadline: `仅对 2×7=14 个草稿槽算 Query，截取 full_position_ids 后 14 位旋转编码`,
    casePills: [{ label: `Q_LEN=14 (生产 3584)`, tone: 'purple' }],
    widgetKind: 'dual_bus_5layer',
    source: {
      file: 'deepspec/modeling/dspark/qwen3/modeling.py',
      symbol: 'Qwen3DSparkAttention.forward (Training Q)',
      snippet: `q = self.q_proj(hidden_states).view(bsz, q_len, self.num_attention_heads, self.head_dim)
q = self.q_norm(q).transpose(1, 2)
q_embed = (q * cos[..., -q_len:, :]) + (rotate_half(q) * sin[..., -q_len:, :])`,
      bindings: [{ variable: 'q_embed', prodShape: `[B, ${preset.numAttentionHeads}, N·7, ${preset.headDim}]`, caseValue: `14 个查询槽`, meaning: '原序列 S 个 Context 位置不产生任何 Query' }],
    },
  });

  add({
    id: 'trn/backbone/kv_hybrid',
    parent: 'trn/backbone',
    lane: 'draft',
    row: 0,
    col: 1,
    stage: 2,
    grad: 'trainable',
    role: `Layer ${tl} · 双源 KV 拼接`,
    title: 'cat([k_ctx(S), k_noise(N·7)], dim=1) → k_norm → RoPE',
    subtitle: '拼接母线 Context KV 与全部采样块草稿 KV',
    prodShape: `[B, ${preset.numKeyValueHeads}, S+N·7, ${preset.headDim}]`,
    formulas: [`K^{(${tl})} = \\mathrm{RoPE}_{\\mathrm{full}}\\big(\\mathrm{RMSNorm}([W_K^{(${tl})}C_{\\mathrm{target}}\\;\\|\\;W_K^{(${tl})}\\hat{h}^{(${tl})}])\\big)`],
    caseHeadline: `前 ${ev.seqLen} 位为 Context KV，后 14 位为 2 个草稿块 KV（共 ${ev.seqLen + 14} 位）`,
    casePills: [{ label: `KV_LEN=${ev.seqLen}+14`, tone: 'teal' }],
    widgetKind: 'mask_matrix',
    source: {
      file: 'deepspec/modeling/dspark/qwen3/modeling.py',
      symbol: 'Qwen3DSparkAttention.forward (Training KV)',
      snippet: `k = torch.cat([self.k_proj(target_hidden_states), self.k_proj(hidden_states)], dim=1)
v = torch.cat([self.v_proj(target_hidden_states), self.v_proj(hidden_states)], dim=1)
# FlexAttention 模式下按 GQA 组 repeat_interleave 对齐查询头数`,
      bindings: [{ variable: 'k, v', prodShape: `[B, ${preset.numAttentionHeads}, S+N·7, ${preset.headDim}]`, caseValue: `总键长 ${ev.seqLen + 14}`, meaning: '由 FlexAttention BlockMask 控制跨区可见性' }],
    },
  });

  add({
    id: 'trn/backbone/attn_mlp',
    parent: 'trn/backbone',
    lane: 'draft',
    row: 1,
    col: 0,
    stage: 2,
    grad: 'trainable',
    role: `Layer ${tl} · FlexAttention + MLP`,
    title: 'flex_attention(dspark_attn_mask) → o_proj → Qwen3MLP',
    subtitle: '块稀疏注意力 + 仅作用于 N·7 草稿槽的 SwiGLU MLP',
    prodShape: `[B, N·7, ${D}]`,
    formulas: [`h^{(${tl + 1})} = a^{(${tl})} + \\mathrm{MLP}^{(${tl})}\\big(\\mathrm{RMSNorm}(a^{(${tl})})\\big)`],
    caseHeadline: `每个锚点块的 7 个槽位只读取 anchor 之前的前文并块内双向交互`,
    casePills: [{ label: `跨块严格 0 泄漏`, tone: 'amber' }],
    widgetKind: 'mask_matrix',
    source: {
      file: 'deepspec/modeling/dspark/qwen3/modeling.py',
      symbol: 'Qwen3DSparkDecoderLayer.forward',
      snippet: `attn_output, _ = attn_fn(self, q, k, v, dspark_attn_mask, scaling=self.scaling, ...)
hidden_states = residual + self.o_proj(attn_output.reshape(bsz, q_len, -1))
hidden_states = hidden_states + self.mlp(self.post_attention_layernorm(hidden_states))`,
      bindings: [{ variable: 'hidden_states', prodShape: `[B, N·7, ${D}]`, caseValue: `[1, 14, ${D}]`, meaning: '单层输出传入下一层草稿主轴' }],
    },
  });
  wire('trn/backbone/q_branch', 'trn/backbone/attn_mlp', 'tensor', 2, true, 'Q [N·7]');
  wire('trn/backbone/kv_hybrid', 'trn/backbone/attn_mlp', 'tensor', 2, true, 'K,V [S+N·7]');

  add({
    id: 'trn/dual_lm_head',
    lane: 'bridge',
    row: 3,
    stage: 3,
    grad: 'frozen',
    role: '❄️ 冻结共享 lm_head 双路复用',
    title: '同时投影草稿 base_logits 与对齐目标 aligned_target_logits',
    subtitle: 'target_last_hidden 按 (safe_label_indices − 1) gather 后过同一 lm_head',
    prodShape: `两路 [B, N, 7, ${V}]`,
    formulas: [
      `z^{\\mathrm{base}}_{b,n,k} = W_{\\mathrm{lm}}^{\\mathrm{frozen}} h_{b,n,k},\\quad z^{\\mathrm{target}}_{b,n,k} = W_{\\mathrm{lm}}^{\\mathrm{frozen}} H^{\\mathrm{last}}_{b,\\,a_n+k}`,
    ],
    caseHeadline: `W_lm 参数 requires_grad=False，但允许 ∂L/∂h 穿透 W_lm^T 回传给草稿 5 层主干！`,
    casePills: [
      { label: `❄️ W_lm 权重冻结不更新`, tone: 'slate' },
      { label: `✓ 激活梯度 ∂L/∂h 正常穿透`, tone: 'teal' },
      { label: `免存磁盘 Target Logits`, tone: 'blue' },
    ],
    widgetKind: 'loss_breakdown',
    source: {
      file: 'deepspec/modeling/dspark/qwen3/modeling.py',
      symbol: 'Qwen3DSparkModel.forward (aligned_target_logits & base_logits)',
      snippet: `# 1) Target 预测位置比目标词下标早 1 位：safe_label_indices - 1
target_pred_indices = (safe_label_indices - 1).clamp(min=0)
aligned_target_hidden = torch.gather(target_last_hidden_states.unsqueeze(1).expand(...), 2, ...)
aligned_target_logits = self.compute_logits(aligned_target_hidden)  # [B, N, 7, ${V}]

# 2) 草稿主干输出过同一个冻结 lm_head 得到基底分数
draft_logits = self.compute_logits(output_hidden).reshape(bsz, num_blocks, self.block_size, -1)`,
      bindings: [
        { variable: 'target_pred_indices', prodShape: '[B, N, 7]', caseValue: `Block ${ev.activeBlockIdx}: [${ev.activeSlots.map((s) => s.targetPredIndex).join(', ')}]`, meaning: 'Target 在位置 p 的末层特征预测的正是位置 p+1 的目标分布' },
        { variable: 'aligned_target_logits', prodShape: `[B, N, 7, ${V}]`, caseValue: `实时重建目标分布 p_target`, meaning: '用于计算 L1 分布距离与理论单步接受率真值 α*' },
      ],
    },
  });

  add({
    id: 'trn/markov_head',
    lane: 'draft',
    row: 3,
    stage: 3,
    grad: 'trainable',
    role: '🔥 Teacher-Forced 半自回归头 (可原地展开)',
    title: `VanillaMarkov.apply_block_logits (并行 Teacher-Forcing)`,
    subtitle: 'prev_token_ids = [anchor, target_0..target_5] · 7 位一次性并行加偏置',
    prodShape: `draft_logits: [B, N, 7, ${V}]`,
    formulas: [
      `\\mathrm{prev}_{n} = [x_{a_n},\\,y_{n,0},\\dots,y_{n,5}],\\quad z^{\\mathrm{draft}}_{n,k} = z^{\\mathrm{base}}_{n,k} + W_2\\big(W_1[\\mathrm{prev}_{n,k}]\\big)`,
    ],
    caseHeadline: `Block ${ev.activeBlockIdx} 真实前驱词: [${ev.activeSlots.map((s) => displayToken(s.prevToken)).join(', ')}]（训练期无需串行采样循环！）`,
    casePills: [
      { label: `Teacher-Forced 并行`, tone: 'purple' },
      { label: `rank=${r}`, tone: 'teal' },
      { label: `🔥 更新 W1, W2`, tone: 'rose' },
    ],
    widgetKind: 'markov_shift',
    source: {
      file: 'deepspec/modeling/dspark/qwen3/modeling.py',
      symbol: 'Qwen3DSparkModel.forward + VanillaMarkov.apply_block_logits',
      snippet: `anchor_token_ids = torch.gather(input_ids, 1, anchor_positions)
# 训练期使用真实序列目标词右移一位作为前驱词（Teacher-Forcing），7 位可完全并行计算！
prev_token_ids = torch.cat([anchor_token_ids.unsqueeze(-1), target_ids[:, :, :-1]], dim=-1)
draft_logits = self.markov_head.apply_block_logits(
    draft_logits,
    token_ids=prev_token_ids,
    hidden_states=output_hidden_4d,
)`,
      bindings: [
        { variable: 'prev_token_ids', prodShape: '[B, N, 7]', caseValue: `[${ev.activeSlots.map((s) => displayToken(s.prevToken)).join(', ')}]`, meaning: '注意：训练喂真实前驱词、推理喂草稿自采样词，这也是置信度连乘微偏高的根源' },
      ],
    },
  });

  add({
    id: 'trn/markov_head/w1',
    parent: 'trn/markov_head',
    lane: 'draft',
    row: 0,
    col: 0,
    stage: 3,
    grad: 'trainable',
    role: '低秩前驱嵌入 (共享至置信度头)',
    title: 'prev_embeddings = markov_w1(prev_token_ids)',
    subtitle: `Embedding(${V}, ${r}) · 7 个槽位一次性查表`,
    prodShape: `[B, N, 7, ${r}]`,
    formulas: [`E_{\\mathrm{prev}} = W_1[\\mathrm{prev\\_token\\_ids}]`],
    caseHeadline: `同时接收来自 L1/CE Logits 与 Confidence BCE 两路回传梯度`,
    casePills: [{ label: `[1, 2, 7, ${r}]`, tone: 'purple' }],
    widgetKind: 'markov_shift',
    source: {
      file: 'deepspec/modeling/dspark/markov_head.py',
      symbol: 'VanillaMarkov.get_prev_embeddings',
      snippet: `prev_embeddings = self.markov_head.get_prev_embeddings(prev_token_ids)`,
      bindings: [{ variable: 'prev_embeddings', prodShape: `[B, N, 7, ${r}]`, caseValue: `256 维前驱表征`, meaning: '一路投影词表偏置，另一路拼接进 AcceptRatePredictor' }],
    },
  });

  add({
    id: 'trn/markov_head/w2_add',
    parent: 'trn/markov_head',
    lane: 'draft',
    row: 1,
    col: 0,
    stage: 3,
    grad: 'trainable',
    role: '并行加性 Logits 修正',
    title: 'draft_logits = base_logits + markov_w2(prev_embeddings)',
    subtitle: `Linear(${r} → ${V}, bias=False)`,
    prodShape: `[B, N, 7, ${V}]`,
    formulas: [`z^{\\mathrm{draft}} = z^{\\mathrm{base}} + W_2 E_{\\mathrm{prev}}`],
    caseHeadline: `Block ${ev.activeBlockIdx} 预测首选: [${ev.activeSlots.map((s) => displayToken(s.draftTopToken)).join(', ')}]`,
    casePills: [{ label: `送入 0.9·L1 + 0.1·CE`, tone: 'teal' }],
    widgetKind: 'markov_shift',
    source: {
      file: 'deepspec/modeling/dspark/markov_head.py',
      symbol: 'VanillaMarkov.apply_block_logits',
      snippet: `markov_bias = self.project_bias(self.get_prev_embeddings(token_ids))
return base_logits + markov_bias`,
      bindings: [{ variable: 'draft_logits', prodShape: `[B, N, 7, ${V}]`, caseValue: `融合词间依赖后的草稿分数`, meaning: '直接参与混合分布距离损失计算' }],
    },
  });
  wire('trn/markov_head/w1', 'trn/markov_head/w2_add', 'tensor', 3, true, `E_prev [${r}]`);

  add({
    id: 'trn/confidence_head',
    lane: 'draft',
    row: 4,
    stage: 3,
    grad: 'trainable',
    role: '🔥 置信度预测头 (AcceptRatePredictor)',
    title: `Linear(${D} + ${r} → 1) 单步存活率预测`,
    subtitle: 'confidence_features = cat([output_hidden_4d, prev_embeddings], dim=-1)',
    prodShape: `confidence_pred: [B, N, 7]`,
    formulas: [`\\hat{\\eta}_{n,k} = w_{\\mathrm{conf}}^\\top [h_{n,k}\\;\\|\\;W_1[\\mathrm{prev}_{n,k}]] + b`],
    caseHeadline: `Block ${ev.activeBlockIdx} 预测存活率 σ(η): [${ev.activeSlots.map((s) => s.confidencePredProb.toFixed(2)).join(', ')}]`,
    casePills: [
      { label: `输入维 ${D + r}`, tone: 'purple' },
      { label: `🔥 BCE 拟合理论接受率 α*`, tone: 'rose' },
    ],
    widgetKind: 'loss_breakdown',
    source: {
      file: 'deepspec/modeling/dspark/qwen3/modeling.py',
      symbol: 'AcceptRatePredictor (confidence_head_with_markov=True)',
      snippet: `prev_embeddings = self.markov_head.get_prev_embeddings(prev_token_ids).to(output_hidden_4d.dtype)
confidence_features = torch.cat([output_hidden_4d, prev_embeddings], dim=-1)  # [B, N, 7, ${D + r}]
confidence_pred = self.confidence_head(confidence_features).float()            # [B, N, 7]`,
      bindings: [
        { variable: 'confidence_pred', prodShape: '[B, N, 7]', caseValue: `7 位未激活 Logits`, meaning: '在 loss.py 中用 binary_cross_entropy_with_logits 与理论接受率对齐' },
      ],
    },
  });

  // Expandable Multi-Term Loss & Gradient Stop module!
  add({
    id: 'trn/loss_module',
    lane: 'target',
    row: 4,
    stage: 4,
    grad: 'trainable',
    role: '🔥 位置衰减混合损失 (可原地展开)',
    title: `compute_dspark_loss (0.9·L1 + 0.1·CE + 1.0·BCE)`,
    subtitle: `eval_mask.cumprod × exp(−k/${ev.lossDecayGamma.toFixed(1)}) · α* = clamp(1 − 0.5·L1).detach()`,
    prodShape: `标量 Loss = ${ev.totalBackwardLoss.toFixed(4)}`,
    formulas: [
      `w_k = m^{\\mathrm{eval}}_k e^{-k/\\gamma},\\quad \\mathcal{L} = 0.9\\,\\mathcal{L}_{\\mathrm{L1}} + 0.1\\,\\mathcal{L}_{\\mathrm{CE}} + 1.0\\,\\mathrm{BCE}\\big(\\sigma(\\hat{\\eta}),\\;\\mathrm{sg}[1-\\tfrac{1}{2}\\|p-q\\|_1]\\big)`,
    ],
    caseHeadline: `Block ${ev.activeBlockIdx} 有效监督 ${validSlotCount}/7 位 · 理论期望推进 E[τ]=${ev.expectedTauActiveBlock.toFixed(2)} · 总 Loss=${ev.totalBackwardLoss.toFixed(3)}`,
    casePills: [
      { label: `0.9·L1=${(0.9 * ev.weightedL1Loss).toFixed(3)}`, tone: 'teal' },
      { label: `0.1·CE=${(0.1 * ev.weightedCeLoss).toFixed(3)}`, tone: 'blue' },
      { label: `1.0·BCE=${ev.weightedConfidenceBceLoss.toFixed(3)}`, tone: 'purple' },
    ],
    widgetKind: 'loss_breakdown',
    microView: 'loss_bars',
    source: {
      file: 'deepspec/modeling/dspark/loss.py',
      symbol: 'compute_dspark_loss / _collect_local_terms',
      snippet: `decay_weights = torch.exp(-positions.float() / float(loss_decay_gamma))  # γ=${ev.lossDecayGamma.toFixed(1)}
loss_weight_mask = eval_mask.to(torch.float32) * decay_weights

l1_dist_per_token = (draft_probs - target_probs).abs().sum(dim=-1)       # 2 × TV 距离
accept_rate_3d = (1.0 - 0.5 * l1_dist_per_token).clamp_(0.0, 1.0)        # 精确理论单步接受率！
confidence_targets = accept_rate_3d.detach()                             # ⛔ detach 阻断目标分支梯度
confidence_errors = F.binary_cross_entropy_with_logits(confidence_pred, confidence_targets, reduction="none")

loss = 0.1 * ce_loss + 0.9 * l1_loss + 1.0 * confidence_loss`,
      bindings: [
        { variable: 'eval_mask', prodShape: '[B, N, 7]', caseValue: `[${ev.activeSlots.map((s) => (s.evalMask ? 1 : 0)).join(', ')}]`, meaning: 'cumprod 保证一旦触及句尾或非 Assistant 区，后续槽位全置 0' },
        { variable: 'accept_rate_3d.detach()', prodShape: '[B, N, 7]', caseValue: `[${ev.activeSlots.map((s) => s.theoreticalAcceptTarget.toFixed(2)).join(', ')}]`, meaning: '无需昂贵在线采样，直接用分布重合度 1−0.5·L1 作为置信度真值，且 detach 防止置信度头反拉坏草稿分布！' },
      ],
    },
  });

  add({
    id: 'trn/loss_module/weight_mask',
    parent: 'trn/loss_module',
    lane: 'target',
    row: 0,
    col: 0,
    stage: 4,
    grad: 'detached',
    role: '连续有效掩码 × 指数衰减',
    title: `build_eval_mask.cumprod × exp(−k/${ev.lossDecayGamma.toFixed(1)})`,
    subtitle: '近期槽位高权重，越界或跨轮槽位清零',
    prodShape: `[B, N, 7]`,
    formulas: [`w_{n,k} = \\Big(\\prod_{j=0}^k \\mathbf{1}[a_n+j+1 < S \\wedge m^{\\mathrm{loss}}_{a_n+j+1}=1]\\Big)\\cdot e^{-k/${ev.lossDecayGamma.toFixed(1)}}`],
    caseHeadline: `Block ${ev.activeBlockIdx} 权重: [${ev.activeSlots.map((s) => s.lossWeight.toFixed(2)).join(', ')}]`,
    casePills: [{ label: `有效 ${validSlotCount}/7 槽`, tone: 'amber' }],
    widgetKind: 'loss_breakdown',
    source: {
      file: 'deepspec/modeling/dspark/common.py',
      symbol: 'build_eval_mask + _build_loss_weight_mask',
      snippet: `eval_mask = (label_indices < seq_len) & (target_loss_mask > 0.5) & block_keep_mask.unsqueeze(-1)
eval_mask = eval_mask.to(torch.int32).cumprod(dim=-1).bool()`,
      bindings: [{ variable: 'loss_weight_mask', prodShape: '[B, N, 7]', caseValue: ev.activeSlots.map((s) => s.lossWeight.toFixed(2)).join(' '), meaning: '优先保障块首高存活位置的分布对齐精度' }],
    },
  });

  add({
    id: 'trn/loss_module/l1_ce',
    parent: 'trn/loss_module',
    lane: 'target',
    row: 1,
    col: 0,
    stage: 4,
    grad: 'trainable',
    role: '接受率代理主损失',
    title: '0.9 · L1(|p_draft − p_target|) + 0.1 · CE',
    subtitle: 'L1 直接最大化拒绝采样期望接受率 1 − TV(p, q)',
    prodShape: `L1=${ev.weightedL1Loss.toFixed(3)} · CE=${ev.weightedCeLoss.toFixed(3)}`,
    formulas: [`\\mathcal{L}_{\\mathrm{dist}} = 0.9\\,\\|p_{\\mathrm{draft}}-p_{\\mathrm{target}}\\|_1 + 0.1\\,\\mathrm{CE}(z^{\\mathrm{draft}}, y)`],
    caseHeadline: `直接优化拒绝采样接受概率（相比 DFlash 纯 CE 损失在块首即提升 +3.4pp）`,
    casePills: [{ label: `0.9 L1 + 0.1 CE`, tone: 'teal' }],
    widgetKind: 'loss_breakdown',
    source: {
      file: 'deepspec/modeling/dspark/loss.py',
      symbol: '_compute_local_l1_term',
      snippet: `l1_dist_per_token = (draft_probs - target_probs).abs().sum(dim=-1)
l1_loss_num = (l1_dist_per_token * loss_weight_mask).sum()`,
      bindings: [{ variable: 'l1_loss', prodShape: '标量', caseValue: ev.weightedL1Loss.toFixed(4), meaning: '全词表概率 L1 距离，梯度经 draft_logits 回传至 Markov 头与 5 层主干' }],
    },
  });

  add({
    id: 'trn/loss_module/conf_bce',
    parent: 'trn/loss_module',
    lane: 'target',
    row: 1,
    col: 1,
    stage: 4,
    grad: 'trainable',
    role: '理论接受率自蒸馏 (带 .detach)',
    title: 'α* = clamp(1 − 0.5·L1).detach() → 1.0 · BCE',
    subtitle: '⛔ .detach() 防止 BCE 反向篡改草稿词表分布',
    prodShape: `BCE=${ev.weightedConfidenceBceLoss.toFixed(3)}`,
    formulas: [`\\alpha^*_k = \\mathrm{sg}\\big[\\mathrm{clamp}(1-\\tfrac{1}{2}\\|p_k-q_k\\|_1,\\,0,\\,1)\\big],\\quad \\mathcal{L}_{\\mathrm{conf}}=\\mathrm{BCE}(\\hat{\\eta}_k,\\alpha^*_k)`],
    caseHeadline: `Block ${ev.activeBlockIdx} 真值 α*: [${ev.activeSlots.map((s) => s.theoreticalAcceptTarget.toFixed(2)).join(', ')}]`,
    casePills: [{ label: `⛔ α*.detach()`, tone: 'rose' }],
    widgetKind: 'loss_breakdown',
    source: {
      file: 'deepspec/modeling/dspark/loss.py',
      symbol: '_compute_accept_rate_3d + BCEWithLogits',
      snippet: `accept_rate_3d = (1.0 - 0.5 * (draft_probs - target_probs).abs().sum(dim=-1)).clamp_(0.0, 1.0)
confidence_targets = accept_rate_3d.detach()
confidence_errors = F.binary_cross_entropy_with_logits(outputs.confidence_pred.float(), confidence_targets, reduction="none")`,
      bindings: [{ variable: 'confidence_targets', prodShape: '[B, N, 7]', caseValue: '无梯度软标签', meaning: '理论单步拒绝采样通过率恰好等于 1 − TV(p, q) = 1 − 0.5·L1' }],
    },
  });
  wire('trn/loss_module/weight_mask', 'trn/loss_module/l1_ce', 'tensor', 4, false, 'w_k');
  wire('trn/loss_module/weight_mask', 'trn/loss_module/conf_bce', 'tensor', 4, false, 'w_k');

  // Top-level wires for Training
  wire('trn/target_cache', 'trn/anchor_mask', 'tensor', 1, false, 'input_ids + loss_mask');
  wire('trn/target_cache', 'trn/context_proj', 'broadcast', 2, false, `5层特征 [B,S,5D]`);
  wire('trn/target_cache', 'trn/dual_lm_head', 'shared_weight', 3, false, 'target_last_hidden');
  wire('trn/anchor_mask', 'trn/backbone', 'tensor', 2, false, 'noise_embed + BlockMask');
  wire('trn/context_proj', 'trn/backbone', 'broadcast', 2, true, 'C_target 广播 5 层');
  wire('trn/backbone', 'trn/dual_lm_head', 'tensor', 3, true, 'output_hidden [B,N,7,D]');
  wire('trn/dual_lm_head', 'trn/markov_head', 'tensor', 3, true, 'base_logits');
  wire('trn/anchor_mask', 'trn/markov_head/w1', 'tensor', 3, false, 'prev_token_ids');
  wire('trn/backbone', 'trn/confidence_head', 'tensor', 3, true, 'output_hidden_4d [D]');
  wire('trn/markov_head/w1', 'trn/confidence_head', 'tensor', 3, true, `W1[prev] [${r}]`);
  wire('trn/markov_head/w2_add', 'trn/loss_module/l1_ce', 'tensor', 4, true, 'draft_logits');
  wire('trn/dual_lm_head', 'trn/loss_module/l1_ce', 'shared_weight', 4, false, 'aligned_target_logits');
  wire('trn/confidence_head', 'trn/loss_module/conf_bce', 'tensor', 4, true, 'confidence_pred');

  return { mode: 'training', items, links, roots };
}

// ============================================================================
// DEPENDENCY TRACING & 2D DUAL-SWIMLANE IN-PLACE CONTAINER PROJECTION
// ============================================================================

export function descendantsOf(model: DsparkGraphModel, id: string): Set<string> {
  const result = new Set<string>();
  const walk = (cur: string) => {
    if (result.has(cur)) return;
    result.add(cur);
    for (const child of model.items.get(cur)?.children ?? []) walk(child);
  };
  walk(id);
  return result;
}

export function traceDsparkDependencies(model: DsparkGraphModel, selected: string | null) {
  const upstream = new Set<string>();
  const downstream = new Set<string>();
  const activeEdges = new Set<string>();
  if (!selected || !model.items.has(selected)) {
    return { upstream, downstream, activeEdges };
  }
  const seeds = [...descendantsOf(model, selected)];

  const walk = (dir: 'up' | 'down') => {
    const queue = [...seeds];
    const seen = new Set(queue);
    const bucket = dir === 'up' ? upstream : downstream;
    while (queue.length > 0) {
      const cur = queue.shift()!;
      for (const link of model.links) {
        if (dir === 'up' && link.target === cur) {
          activeEdges.add(link.id);
          if (!seen.has(link.source)) {
            seen.add(link.source);
            bucket.add(link.source);
            queue.push(link.source);
          }
        } else if (dir === 'down' && link.source === cur) {
          activeEdges.add(link.id);
          if (!seen.has(link.target)) {
            seen.add(link.target);
            bucket.add(link.target);
            queue.push(link.target);
          }
        }
      }
    }
  };
  walk('up');
  walk('down');
  return { upstream, downstream, activeEdges };
}

const LANE_X: Record<DsparkLane, number> = {
  target: 36,
  bridge: 436,
  draft: 836,
};

const CARD_WIDTH = 382;
const INTERNAL_CARD_WIDTH = 348;

function estimateNodeHeight(spec: DsparkNodeSpec): number {
  if (spec.parent) return 194;
  if (spec.microView === 'dual_bus_5layer') return 284;
  if (spec.microView === 'slot_strip_inference') return 254;
  if (spec.microView === 'confidence_bars') return 252;
  if (spec.microView === 'verify_strip') return 252;
  if (spec.microView === 'loss_bars') return 252;
  return 210;
}

export function projectDsparkGraph(
  model: DsparkGraphModel,
  expanded: Set<string>,
  selected: string | null,
  activeStage: number | null,
  flowOverlay: TrainingFlowOverlay,
  inferenceCase?: EvaluatedInferenceCase,
  trainingCase?: EvaluatedTrainingCase
): {
  nodes: DsparkFlowNode[];
  edges: DsparkFlowEdge[];
  visibleFor: Map<string, string>;
} {
  const visibleFor = new Map<string, string>();
  const visible = new Set<string>();
  const sizes = new Map<string, { width: number; height: number }>();
  const positions = new Map<string, { x: number; y: number }>();

  const reveal = (id: string, collapsedAncestor?: string) => {
    const item = model.items.get(id)!;
    const mapped = collapsedAncestor ?? id;
    visibleFor.set(id, mapped);
    if (!collapsedAncestor) visible.add(id);
    const nextCollapsed = collapsedAncestor ?? (expanded.has(id) ? undefined : id);
    for (const child of item.children ?? []) {
      reveal(child, nextCollapsed);
    }
  };
  for (const rootId of model.roots) reveal(rootId);

  // Measure & layout expanded containers first
  for (const rootId of model.roots) {
    const spec = model.items.get(rootId)!;
    if (spec.children?.length && expanded.has(rootId)) {
      const children = spec.children.map((cid) => model.items.get(cid)!);
      const maxCol = Math.max(...children.map((c) => c.col ?? 0));
      const cols = maxCol + 1;
      const padX = 20;
      const gapX = 24;
      const topHeader = spec.layerSelector ? 132 : 82;
      const gapY = 34;
      const padBottom = 22;

      const byRow = new Map<number, DsparkNodeSpec[]>();
      for (const child of children) {
        sizes.set(child.id, { width: INTERNAL_CARD_WIDTH, height: estimateNodeHeight(child) });
        byRow.set(child.row, [...(byRow.get(child.row) ?? []), child]);
      }

      const containerWidth = cols * INTERNAL_CARD_WIDTH + (cols - 1) * gapX + padX * 2;
      let curY = topHeader;
      const sortedRows = [...byRow.keys()].sort((a, b) => a - b);
      for (const r of sortedRows) {
        const rowChildren = byRow.get(r)!;
        if (rowChildren.length === 1 && cols > 1) {
          // Span centered inside 2-col container
          const w = containerWidth - padX * 2;
          sizes.set(rowChildren[0].id, { width: w, height: estimateNodeHeight(rowChildren[0]) });
          positions.set(rowChildren[0].id, { x: padX, y: curY });
        } else {
          for (const child of rowChildren) {
            const c = child.col ?? 0;
            positions.set(child.id, {
              x: padX + c * (INTERNAL_CARD_WIDTH + gapX),
              y: curY,
            });
          }
        }
        const rowH = Math.max(...rowChildren.map((c) => sizes.get(c.id)!.height));
        curY += rowH + gapY;
      }
      sizes.set(rootId, { width: containerWidth, height: curY - gapY + padBottom });
    } else {
      sizes.set(rootId, { width: CARD_WIDTH, height: estimateNodeHeight(spec) });
    }
  }

  // Position top-level roots by 2D swimlane (target | bridge | draft) & row rank
  const rootsByRow = new Map<number, DsparkNodeSpec[]>();
  for (const rootId of model.roots) {
    const spec = model.items.get(rootId)!;
    rootsByRow.set(spec.row, [...(rootsByRow.get(spec.row) ?? []), spec]);
  }

  // Dynamic lane X shifts slightly if a container in target/bridge expands wide
  const maxWidthInLane = (lane: DsparkLane) =>
    Math.max(
      CARD_WIDTH,
      ...model.roots
        .map((id) => model.items.get(id)!)
        .filter((s) => s.lane === lane)
        .map((s) => sizes.get(s.id)!.width)
    );
  const targetW = maxWidthInLane('target');
  const bridgeW = maxWidthInLane('bridge');
  const laneX: Record<DsparkLane, number> = {
    target: LANE_X.target,
    bridge: LANE_X.target + targetW + 76,
    draft: LANE_X.target + targetW + 76 + bridgeW + 76,
  };

  let yCursor = 54;
  const rowGap = 54;
  for (const r of [...rootsByRow.keys()].sort((a, b) => a - b)) {
    const rowSpecs = rootsByRow.get(r)!;
    for (const spec of rowSpecs) {
      positions.set(spec.id, { x: laneX[spec.lane], y: yCursor });
    }
    const maxH = Math.max(...rowSpecs.map((s) => sizes.get(s.id)!.height));
    yCursor += maxH + rowGap;
  }

  const trace = traceDsparkDependencies(model, selected);
  const selectedDescendants = selected ? descendantsOf(model, selected) : new Set<string>();

  const nodes: DsparkFlowNode[] = [];
  const emitNode = (id: string) => {
    if (!visible.has(id)) return;
    const spec = model.items.get(id)!;
    const open = !!spec.children?.length && expanded.has(id);
    const size = sizes.get(id)!;
    const members = descendantsOf(model, id);
    const intersects = (set: Set<string>) => [...members].some((m) => set.has(m));

    let traceState: DsparkTraceState = 'none';
    if (selected) {
      if (selectedDescendants.has(id) || members.has(selected)) traceState = 'selected';
      else if (intersects(trace.upstream)) traceState = 'upstream';
      else if (intersects(trace.downstream)) traceState = 'downstream';
      else traceState = 'muted';
    }

    const stageActive = activeStage !== null && spec.stage === activeStage;
    const stageDimmed = activeStage !== null && spec.stage !== activeStage && traceState === 'none';

    nodes.push({
      id,
      type: 'dsparkNode',
      parentId: spec.parent,
      position: positions.get(id)!,
      style: { width: size.width, height: size.height },
      draggable: false,
      selectable: false,
      zIndex: open ? 1 : 3,
      data: {
        spec,
        open,
        group: !!spec.children?.length,
        width: size.width,
        height: size.height,
        trace: traceState,
        stageActive,
        stageDimmed,
        flowOverlay,
        inferenceCase,
        trainingCase,
      },
    });
    if (open) {
      for (const childId of spec.children!) emitNode(childId);
    }
  };
  for (const rootId of model.roots) emitNode(rootId);

  const absCoords = (id: string): { x: number; y: number } => {
    const pos = positions.get(id) ?? { x: 0, y: 0 };
    const parentId = model.items.get(id)?.parent;
    if (!parentId || !visible.has(parentId)) return pos;
    const p = absCoords(parentId);
    return { x: p.x + pos.x, y: p.y + pos.y };
  };

  // Build projected edges between visible representatives
  const edgeMap = new Map<string, DsparkFlowEdge>();
  for (const link of model.links) {
    const src = visibleFor.get(link.source);
    const tgt = visibleFor.get(link.target);
    if (!src || !tgt || src === tgt) continue;
    const backwardMode = model.mode === 'training' && flowOverlay === 'backward';
    const edgeSource = backwardMode && link.carriesGrad ? tgt : src;
    const edgeTarget = backwardMode && link.carriesGrad ? src : tgt;
    const key = `${edgeSource}=>${edgeTarget}:${link.semantic}`;
    if (edgeMap.has(key)) continue;

    const traced = trace.activeEdges.has(link.id);
    const stageMatch = activeStage === null ? false : link.stage === activeStage;
    const backwardGrad = backwardMode && !!link.carriesGrad;
    const stopGrad = backwardMode && !link.carriesGrad;

    const isLoop = link.semantic === 'feedback_loop';
    const sPos = absCoords(edgeSource);
    const tPos = absCoords(edgeTarget);
    let sourceHandle = 'b-out';
    let targetHandle = 't-in';
    if (isLoop) {
      sourceHandle = 'loop-out';
      targetHandle = 'loop-in';
    } else if (Math.abs(sPos.y - tPos.y) < 42) {
      if (sPos.x <= tPos.x) {
        sourceHandle = 'r-out';
        targetHandle = 'l-in';
      } else {
        sourceHandle = 'l-out';
        targetHandle = 'r-in';
      }
    } else if (sPos.y > tPos.y) {
      sourceHandle = 't-out';
      targetHandle = 'b-in';
    }

    let stroke = '#7b93ab';
    if (backwardMode) {
      stroke = backwardGrad ? '#d9485f' : '#b8c4d0';
    } else if (selected && traced) {
      const isDown =
        trace.downstream.has(link.target) || selectedDescendants.has(link.source);
      stroke = isDown ? '#0d8a78' : '#2b6cb0';
    } else if (isLoop) {
      stroke = '#0d8a78';
    } else if (link.semantic === 'broadcast') {
      stroke = '#c2781a';
    } else if (link.semantic === 'shared_weight') {
      stroke = '#64748b';
    }

    const active = backwardMode ? backwardGrad : selected ? traced : stageMatch;
    const dimmed =
      (selected && !traced) ||
      (!selected && activeStage !== null && !stageMatch && !backwardMode) ||
      stopGrad;

    edgeMap.set(key, {
      id: key,
      type: 'dsparkEdge',
      source: edgeSource,
      target: edgeTarget,
      sourceHandle,
      targetHandle,
      label: backwardMode
        ? backwardGrad
          ? `∂L/∂θ · ${link.label ?? ''}`
          : `⛔ 无梯度 · ${link.label ?? ''}`
        : link.label,
      zIndex: active ? 4 : 2,
      markerEnd: {
        type: MarkerType.ArrowClosed,
        color: stroke,
        width: 16,
        height: 16,
      },
      style: {
        stroke,
        strokeWidth: active ? 2.5 : 1.55,
        opacity: dimmed ? 0.25 : 0.95,
        strokeDasharray:
          stopGrad || link.semantic === 'shared_weight'
            ? '5 4'
            : link.semantic === 'broadcast'
              ? '7 3'
              : undefined,
      },
      data: {
        semantic: link.semantic,
        active,
        backwardGrad,
        stopGrad,
        routeSide: isLoop ? 'leftLoop' : undefined,
      },
    });
  }

  return { nodes, edges: [...edgeMap.values()], visibleFor };
}
