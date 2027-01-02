import { MarkerType, type Edge, type Node } from '@xyflow/react';
import { type DsparkMode, type DsparkModelPreset } from './dspark-cases';

export type DsparkTone = 'blue' | 'green' | 'purple' | 'amber' | 'neutral';
export type DsparkItemKind = 'module' | 'variable' | 'weight' | 'operator';

// ============================================================================
// Semantic Axis Color Helpers (aligned with old branch math-rules.ts)
// ============================================================================
export const axB = (v: string | number) => `{\\color{#2674b8}{${v}}}`; // Batch
export const axH = (v: string | number) => `{\\color{#0a8478}{${v}}}`; // Heads
export const axT = (v: string | number) => `{\\color{#bd6712}{${v}}}`; // Sequence / Slot length
export const axD = (v: string | number) => `{\\color{#b84f73}{${v}}}`; // Hidden / Channel / Rank
export const axV = (v: string | number) => `{\\color{#7b4bb7}{${v}}}`; // Vocab / Layer / Scalar
export const sDims = (...dims: string[]) => `\\left[${dims.join(',\\,')}\\right]`;

export interface DsparkSourceBinding {
  symbol: string;
  shape: string;
  meaning: string;
}

export interface DsparkSourceRef {
  file: string;
  symbol: string;
  snippet: string;
  bindings: DsparkSourceBinding[];
}

export interface DsparkRepeatSpec {
  count: number;
  unit: '层' | '步';
  activeIndex: number;
  summary: string;
  /** Supports toggling between merged single-layer loop and unrolled 5-layer parallel-bus view */
  supportsUnroll?: boolean;
  unrolled?: boolean;
}

export interface DsparkTensorItem {
  id: string;
  parent?: string;
  children?: string[];
  kind: DsparkItemKind;
  operatorSymbol?: '+' | '⊙';
  tone: DsparkTone;
  /** Short badge like 输入 / 模块 / 权重 / 循环 ×5 / 归一化 / 序列拼接 */
  role: string;
  /** Crisp module or tensor transformation title */
  title: string;
  /** Output tensor variable name displayed on the bottom output port pill */
  tensorName: string;
  /** Color-coded KaTeX tensor shape */
  shapeLatex: string;
  /** Mathematical formulas shown inside expanded variable cards & detail view */
  mathLatex: string[];
  /** Optional concise 1-line source design pitfall / insight (never repeats the formula!) */
  insight?: string;
  /** Wider card hint for multi-term concatenation / attention formulas */
  wide?: boolean;
  /** Frozen / stop-gradient indicator */
  frozen?: boolean;
  stopGrad?: boolean;
  repeat?: DsparkRepeatSpec;
  source: DsparkSourceRef;
}

export interface DsparkTensorLink {
  id: string;
  source: string;
  target: string;
  label?: string;
  /** Shared read-only bus / side weight / cross-round state connection */
  isBus?: boolean;
  /** Back-edge closing an inference round loop (rendered as left return loop, excluded from DAG rank) */
  isCycleBack?: boolean;
}

export interface DsparkTensorModel {
  id: string;
  mode: DsparkMode;
  title: string;
  subtitle: string;
  items: Map<string, DsparkTensorItem>;
  links: DsparkTensorLink[];
  roots: string[];
}

export interface DsparkPort {
  id: string;
  name: string;
  tensorId: string;
  side?: boolean;
}

export type DsparkTraceState = 'selected' | 'upstream' | 'downstream' | 'muted' | 'none';

export interface DsparkFlowNodeData extends Record<string, unknown> {
  item: DsparkTensorItem;
  isRootLevel: boolean;
  group: boolean;
  open: boolean;
  width: number;
  height: number;
  inputs: DsparkPort[];
  outputs: DsparkPort[];
  trace: DsparkTraceState;
  loopPath?: string;
  loopFrame?: { x: number; y: number; width: number; height: number };
}

export interface DsparkFlowEdgeData extends Record<string, unknown> {
  laneX?: number;
  laneSide?: 'left' | 'right';
  busLaneIdx?: number;
  isCycleBack?: boolean;
  isBus?: boolean;
  isMaskBus?: boolean;
  active: boolean;
}

export type DsparkFlowNode = Node<DsparkFlowNodeData, 'dsparkNode'>;
export type DsparkFlowEdge = Edge<DsparkFlowEdgeData, 'dsparkEdge'>;

export interface BuildGraphOptions {
  activeLayer?: number;
  unroll5Layers?: boolean;
  markovStep?: number;
}

// ============================================================================
// Internal Recipe Builder (clean declarative hierarchy construction)
// ============================================================================

class GraphBuilder {
  readonly items = new Map<string, DsparkTensorItem>();
  readonly links: DsparkTensorLink[] = [];
  readonly roots: string[] = [];

  add(item: DsparkTensorItem): string {
    this.items.set(item.id, item);
    if (!item.parent) {
      this.roots.push(item.id);
    } else {
      const p = this.items.get(item.parent);
      if (p) {
        if (!p.children) p.children = [];
        p.children.push(item.id);
      }
    }
    return item.id;
  }

  connect(
    source: string,
    target: string,
    opts: { label?: string; isBus?: boolean; isCycleBack?: boolean } = {}
  ) {
    const id = `${source}->${target}${opts.label ? `:${opts.label}` : ''}`;
    if (!this.links.some((l) => l.id === id)) {
      this.links.push({
        id,
        source,
        target,
        label: opts.label,
        isBus: opts.isBus,
        isCycleBack: opts.isCycleBack,
      });
    }
  }
}

// ============================================================================
// Shared Sub-Mechanism Builders: Qwen3DSparkDecoderLayer (Single & 5-Layer)
// ============================================================================

function buildDecoderLayerInternals(
  b: GraphBuilder,
  scopeId: string,
  layerIdx: number,
  preset: DsparkModelPreset,
  mode: DsparkMode,
  hInputSourceId: string,
  cTargetSourceId: string,
  flexMaskSourceId?: string
): { exitId: string } {
  const D = preset.hiddenSize;
  const Hq = preset.numAttentionHeads;
  const Hkv = preset.numKeyValueHeads;
  const dh = preset.headDim;
  const I = preset.intermediateSize;
  const kvDim = Hkv * dh;

  const isInf = mode === 'inference';
  const qSym = isInf ? '7' : 'N\\!\\cdot\\!7';
  const ctxSym = isInf ? 'T_c' : 'S';
  const kvCatSym = isInf ? 'T_c\\!+\\!7' : 'S\\!+\\!N\\!\\cdot\\!7';
  const kvFullSym = isInf ? 'P\\!+\\!T_c\\!+\\!7' : 'S\\!+\\!N\\!\\cdot\\!7';

  const hShape = sDims(axB('B'), axT(qSym), axD(D));

  // 1. Layer Draft Input Reference
  const hIn = b.add({
    id: `${scopeId}/h_in`,
    parent: scopeId,
    kind: 'variable',
    tone: 'blue',
    role: '草稿流入口',
    title: `第 ${layerIdx} 层草稿隐藏态`,
    tensorName: `h_${layerIdx}`,
    shapeLatex: hShape,
    mathLatex: [
      layerIdx === 0
        ? `h^{(0)} = X_{\\mathrm{noise}}`
        : `h^{(${layerIdx})} = \\operatorname{Layer}_{${layerIdx - 1}}\\big(h^{(${layerIdx - 1})},\\,C_{\\mathrm{target}}\\big)`,
    ],
    source: {
      file: 'deepspec/modeling/dspark/qwen3/modeling.py',
      symbol: 'Qwen3DSparkDecoderLayer.forward',
      snippet: `residual = hidden_states\nhidden_states = self.input_layernorm(hidden_states)`,
      bindings: [
        { symbol: `h_${layerIdx}`, shape: `[B, ${isInf ? '7' : 'N·7'}, ${D}]`, meaning: '唯一层间串行更新的草稿隐藏流' },
      ],
    },
  });
  b.connect(hInputSourceId, hIn);

  // 2. input_layernorm (Expandable RMSNorm sub-group!)
  const inNorm = b.add({
    id: `${scopeId}/in_norm`,
    parent: scopeId,
    kind: 'module',
    tone: 'neutral',
    role: '归一化',
    title: 'input_layernorm (RMSNorm)',
    tensorName: `h_norm_${layerIdx}`,
    shapeLatex: hShape,
    mathLatex: [`\\hat{h}^{(${layerIdx})} = \\frac{h^{(${layerIdx})}}{\\operatorname{RMS}(h^{(${layerIdx})})}\\odot \\gamma_{\\mathrm{in}}^{(${layerIdx})}`],
    source: {
      file: 'deepspec/modeling/dspark/qwen3/modeling.py',
      symbol: 'Qwen3RMSNorm.forward',
      snippet: `variance = hidden_states.pow(2).mean(-1, keepdim=True)\nhidden_states = hidden_states * torch.rsqrt(variance + self.variance_epsilon)\nreturn self.weight * hidden_states`,
      bindings: [
        { symbol: 'γ_in', shape: `[${D}]`, meaning: '本层独立通道缩放参数' },
      ],
    },
  });
  {
    const rms = b.add({
      id: `${inNorm}/rms`,
      parent: inNorm,
      kind: 'variable',
      tone: 'neutral',
      role: '均方根',
      title: '通道均方根统计量',
      tensorName: 'rms',
      shapeLatex: sDims(axB('B'), axT(qSym), axD(1)),
      mathLatex: [`r = \\sqrt{\\frac{1}{${D}}\\sum_{i=0}^{${D - 1}} (h_i^{(${layerIdx})})^2 + 10^{-6}}`],
      source: {
        file: 'deepspec/modeling/dspark/qwen3/modeling.py',
        symbol: 'Qwen3RMSNorm (rsqrt)',
        snippet: `variance = hidden_states.pow(2).mean(-1, keepdim=True)`,
        bindings: [{ symbol: 'rms', shape: `[B, ${isInf ? '7' : 'N·7'}, 1]`, meaning: '沿最后一维求均方根' }],
      },
    });
    const gamma = b.add({
      id: `${inNorm}/gamma`,
      parent: inNorm,
      kind: 'weight',
      tone: 'neutral',
      role: '参数',
      title: '归一化增益权重',
      tensorName: 'γ_in',
      shapeLatex: sDims(axD(D)),
      mathLatex: [`\\gamma_{\\mathrm{in}}^{(${layerIdx})} \\in \\mathbb{R}^{${D}}`],
      source: {
        file: 'deepspec/modeling/dspark/qwen3/modeling.py',
        symbol: 'self.input_layernorm.weight',
        snippet: `self.weight = nn.Parameter(torch.ones(hidden_size))`,
        bindings: [{ symbol: 'γ_in', shape: `[${D}]`, meaning: '可训练通道增益' }],
      },
    });
    const normOut = b.add({
      id: `${inNorm}/out`,
      parent: inNorm,
      kind: 'variable',
      tone: 'blue',
      role: '缩放输出',
      title: '归一化草稿特征',
      tensorName: `h_norm_${layerIdx}`,
      shapeLatex: hShape,
      mathLatex: [`\\hat{h}^{(${layerIdx})} = (h^{(${layerIdx})} / r) \\odot \\gamma_{\\mathrm{in}}^{(${layerIdx})}`],
      source: {
        file: 'deepspec/modeling/dspark/qwen3/modeling.py',
        symbol: 'Qwen3RMSNorm.forward',
        snippet: `return self.weight * hidden_states.to(input_dtype)`,
        bindings: [{ symbol: `h_norm_${layerIdx}`, shape: `[B, ${isInf ? '7' : 'N·7'}, ${D}]`, meaning: '同时送入本层 q_proj 与双源 k_proj/v_proj' }],
      },
    });
    b.connect(hIn, rms);
    b.connect(hIn, normOut);
    b.connect(rms, normOut);
    b.connect(gamma, normOut);
  }

  // 3. Qwen3DSparkAttention (Expandable Dual-Source Hybrid Attention!)
  const attn = b.add({
    id: `${scopeId}/attn`,
    parent: scopeId,
    kind: 'module',
    tone: 'purple',
    role: isInf ? '双源双向注意力' : '双源块稀疏注意力',
    title: 'Qwen3DSparkAttention (仅草稿 Q + 双源拼接 KV)',
    tensorName: `O_attn_${layerIdx}`,
    shapeLatex: hShape,
    mathLatex: [
      `Q^{(${layerIdx})}_{[${qSym}]},\\;\\; K^{(${layerIdx})},V^{(${layerIdx})}_{[${kvFullSym}]} \\longrightarrow O_{\\mathrm{attn}}^{(${layerIdx})}_{[${qSym}]}`,
    ],
    insight: 'C_target 只投影进 K/V 充当上下文记忆，绝不产生 Query',
    wide: true,
    source: {
      file: 'deepspec/modeling/dspark/qwen3/modeling.py',
      symbol: 'Qwen3DSparkAttention.forward',
      snippet: `q = self.q_norm(self.q_proj(hidden_states).view(bsz, q_len, Hq, dh)).transpose(1, 2)
k = torch.cat([self.k_proj(target_hidden_states), self.k_proj(hidden_states)], dim=1)
v = torch.cat([self.v_proj(target_hidden_states), self.v_proj(hidden_states)], dim=1)
k = self.k_norm(k.view(bsz, kv_len, Hkv, dh)).transpose(1, 2)
q, k = apply_dspark_rotary_pos_emb(q, k, cos, sin)`,
      bindings: [
        { symbol: 'Q', shape: `[B, ${Hq}, ${isInf ? '7' : 'N·7'}, ${dh}]`, meaning: '仅草稿槽生成 Query' },
        { symbol: 'K, V', shape: `[B, ${Hkv}, ${isInf ? 'P+T_c+7' : 'S+N·7'}, ${dh}]`, meaning: '上下文母线与草稿流沿序列轴拼接' },
      ],
    },
  });
  {
    const normExit = `${inNorm}/out`;
    // Q branch: q_proj -> q_norm + tail-sliced RoPE
    const qProj = b.add({
      id: `${attn}/q_proj`,
      parent: attn,
      kind: 'variable',
      tone: 'purple',
      role: '线性分头 + QNorm',
      title: 'q_proj 投影分头与 QNorm',
      tensorName: 'Q_norm',
      shapeLatex: sDims(axB('B'), axH(Hq), axT(qSym), axD(dh)),
      mathLatex: [
        `\\tilde{Q} = \\operatorname{RMSNorm}_{d_h}\\!\\big(\\operatorname{view}(\\hat{h}^{(${layerIdx})} W_Q^{(${layerIdx})})\\big)`,
        `[B,${axT(qSym)},${axD(D)}] \\xrightarrow{W_Q\\in\\mathbb{R}^{${D}\\times ${Hq * dh}}} [B,${axH(Hq)},${axT(qSym)},${axD(dh)}]`,
      ],
      wide: true,
      source: {
        file: 'deepspec/modeling/dspark/qwen3/modeling.py',
        symbol: 'self.q_norm(self.q_proj(hidden_states))',
        snippet: `q = self.q_proj(hidden_states).view(bsz, q_len, self.num_heads, self.head_dim)\nq = self.q_norm(q).transpose(1, 2)`,
        bindings: [{ symbol: 'Q_norm', shape: `[B, ${Hq}, ${isInf ? '7' : 'N·7'}, ${dh}]`, meaning: `分 ${Hq} 个查询头并做头内归一化` }],
      },
    });

    const qRope = b.add({
      id: `${attn}/q_rope`,
      parent: attn,
      kind: 'variable',
      tone: 'purple',
      role: '尾部切片 RoPE',
      title: 'apply_dspark_rotary_pos_emb (Query 尾部切片)',
      tensorName: 'Q',
      shapeLatex: sDims(axB('B'), axH(Hq), axT(qSym), axD(dh)),
      mathLatex: [
        `Q^{(${layerIdx})} = \\tilde{Q}\\odot\\cos_{[-${qSym}:]} + \\operatorname{rot}(\\tilde{Q})\\odot\\sin_{[-${qSym}:]}`,
      ],
      insight: 'cos/sin 全长含前文位置，故 Query 仅切末尾 -q_len 段对齐草稿绝对位置',
      wide: true,
      source: {
        file: 'deepspec/modeling/dspark/qwen3/modeling.py',
        symbol: 'apply_dspark_rotary_pos_emb (q_embed)',
        snippet: `q_len = q.shape[-2]\nq_embed = (q * cos[..., -q_len:, :]) + (rotate_half(q) * sin[..., -q_len:, :])`,
        bindings: [{ symbol: 'Q', shape: `[B, ${Hq}, ${isInf ? '7' : 'N·7'}, ${dh}]`, meaning: '完成旋转位置编码的草稿查询张量' }],
      },
    });

    // KV branch: dual-source projection & sequence concat -> KNorm + Full RoPE (+ Cache in Inf)
    const kvConcat = b.add({
      id: `${attn}/kv_concat`,
      parent: attn,
      kind: 'variable',
      tone: 'green',
      role: '双源序列拼接',
      title: 'C_target 与草稿流 K/V 沿序列轴拼接',
      tensorName: 'K_raw, V_raw',
      shapeLatex: sDims(axB('B'), axH(Hkv), axT(kvCatSym), axD(dh)),
      mathLatex: [
        `K_{\\mathrm{raw}} = \\operatorname{concat}_{t}\\!\\big(C_{\\mathrm{target}} W_K^{(${layerIdx})},\\;\\hat{h}^{(${layerIdx})} W_K^{(${layerIdx})}\\big)`,
        `[B,${axT(ctxSym)},${kvDim}]\\,\\|\\,[B,${axT(qSym)},${kvDim}] \\xrightarrow{\\text{分${Hkv}头}} [B,${axH(Hkv)},${axT(kvCatSym)},${axD(dh)}]`,
      ],
      wide: true,
      source: {
        file: 'deepspec/modeling/dspark/qwen3/modeling.py',
        symbol: 'torch.cat([k_proj(target), k_proj(draft)], dim=1)',
        snippet: `k = torch.cat([self.k_proj(target_hidden_states), self.k_proj(hidden_states)], dim=1)\nv = torch.cat([self.v_proj(target_hidden_states), self.v_proj(hidden_states)], dim=1)`,
        bindings: [{ symbol: 'K_raw, V_raw', shape: `[B, ${Hkv}, ${isInf ? 'T_c+7' : 'S+N·7'}, ${dh}]`, meaning: '同一组 W_K, W_V 同时投影上下文母线与当前层草稿态' }],
      },
    });

    const kvReady = b.add({
      id: `${attn}/kv_ready`,
      parent: attn,
      kind: 'variable',
      tone: 'green',
      role: isInf ? 'KNorm+RoPE+缓存' : 'KNorm+全长RoPE',
      title: isInf ? 'KNorm → 全长 RoPE → DraftCache.update' : 'KNorm → 全长位置 RoPE',
      tensorName: 'K, V',
      shapeLatex: sDims(axB('B'), axH(Hkv), axT(kvFullSym), axD(dh)),
      mathLatex: isInf
        ? [
            `\\tilde{K} = \\operatorname{RoPE}(\\operatorname{KNorm}(K_{\\mathrm{raw}})),\\;\\; K = [\\mathcal{C}_{\\mathrm{draft},<s}^{(${layerIdx})}\\,\\|\\,\\tilde{K}]`,
          ]
        : [
            `K^{(${layerIdx})} = \\operatorname{KNorm}(K_{\\mathrm{raw}})\\odot\\cos + \\operatorname{rot}(\\operatorname{KNorm}(K_{\\mathrm{raw}}))\\odot\\sin`,
          ],
      wide: true,
      source: {
        file: 'deepspec/modeling/dspark/qwen3/modeling.py',
        symbol: isInf ? 'past_key_values.update' : 'apply_dspark_rotary_pos_emb (k_embed)',
        snippet: isInf
          ? `k = (k * cos) + (rotate_half(k) * sin)\nk, v = past_key_values.update(k, v, self.layer_idx, cache_kwargs)`
          : `k_embed = (k * cos) + (rotate_half(k) * sin)`,
        bindings: [{ symbol: 'K, V', shape: `[B, ${Hkv}, ${isInf ? 'P+T_c+7' : 'S+N·7'}, ${dh}]`, meaning: '供 GQA 注意力检索的完整键值记忆' }],
      },
    });

    const sdpa = b.add({
      id: `${attn}/sdpa`,
      parent: attn,
      kind: 'variable',
      tone: 'blue',
      role: `GQA (${Hq}/${Hkv}=${Hq / Hkv})`,
      title: isInf ? 'SDPA 全双向块注意力 (is_causal=False)' : 'FlexAttention 稀疏块掩码注意力',
      tensorName: 'A_out',
      shapeLatex: sDims(axB('B'), axH(Hq), axT(qSym), axD(dh)),
      mathLatex: [
        isInf
          ? `A = \\operatorname{softmax}\\!\\Big(\\frac{Q (K_{\\uparrow ${Hq}})^\\top}{\\sqrt{${dh}}}\\Big),\\quad O_{\\mathrm{heads}} = A\\,V_{\\uparrow ${Hq}}`
          : `A = \\operatorname{softmax}\\!\\Big(\\frac{Q (K_{\\uparrow ${Hq}})^\\top}{\\sqrt{${dh}}} + M_{\\mathrm{flex}}\\Big),\\quad O_{\\mathrm{heads}} = A\\,V_{\\uparrow ${Hq}}`,
        `A:[B,${axH(Hq)},${axT(qSym)},${axT(kvFullSym)}] \\xrightarrow{\\times V} [B,${axH(Hq)},${axT(qSym)},${axD(dh)}]`,
      ],
      wide: true,
      source: {
        file: 'deepspec/modeling/dspark/qwen3/modeling.py',
        symbol: 'attn_fn(self, q, k, v, attention_mask, is_causal=False)',
        snippet: `attn_output, _ = attn_fn(\n    self, q, k, v, attention_mask, is_causal=False, scaling=self.scaling\n)`,
        bindings: [{ symbol: 'O_heads', shape: `[B, ${Hq}, ${isInf ? '7' : 'N·7'}, ${dh}]`, meaning: '序列长度从全上下文+草稿折回纯草稿槽长度' }],
      },
    });

    const oProj = b.add({
      id: `${attn}/out`,
      parent: attn,
      kind: 'variable',
      tone: 'blue',
      role: '合头线性投影',
      title: '合并查询头并乘 o_proj',
      tensorName: `O_attn_${layerIdx}`,
      shapeLatex: hShape,
      mathLatex: [
        `O_{\\mathrm{attn}}^{(${layerIdx})} = \\operatorname{reshape}(O_{\\mathrm{heads}})_{[B,${qSym},${D}]}\\,W_O^{(${layerIdx})}`,
      ],
      wide: true,
      source: {
        file: 'deepspec/modeling/dspark/qwen3/modeling.py',
        symbol: 'self.o_proj',
        snippet: `attn_output = attn_output.reshape(bsz, q_len, -1).contiguous()\nattn_output = self.o_proj(attn_output)`,
        bindings: [{ symbol: `O_attn_${layerIdx}`, shape: `[B, ${isInf ? '7' : 'N·7'}, ${D}]`, meaning: '注意力子层残差增量' }],
      },
    });

    b.connect(normExit, qProj);
    b.connect(qProj, qRope);
    b.connect(cTargetSourceId, kvConcat, { isBus: true, label: 'C_target' });
    b.connect(normExit, kvConcat);
    b.connect(kvConcat, kvReady);
    b.connect(qRope, sdpa);
    b.connect(kvReady, sdpa);
    if (flexMaskSourceId) {
      b.connect(flexMaskSourceId, sdpa, { isBus: true, label: 'M_flex' });
    }
    b.connect(sdpa, oProj);
  }

  // 4. First Residual Add (+)
  const add1 = b.add({
    id: `${scopeId}/add_1`,
    parent: scopeId,
    kind: 'operator',
    operatorSymbol: '+',
    tone: 'blue',
    role: '残差相加',
    title: '注意力残差相加',
    tensorName: `a_${layerIdx}`,
    shapeLatex: hShape,
    mathLatex: [`a^{(${layerIdx})} = h^{(${layerIdx})} + O_{\\mathrm{attn}}^{(${layerIdx})}`],
    source: {
      file: 'deepspec/modeling/dspark/qwen3/modeling.py',
      symbol: 'residual + hidden_states',
      snippet: `hidden_states = residual + hidden_states`,
      bindings: [{ symbol: `a_${layerIdx}`, shape: `[B, ${isInf ? '7' : 'N·7'}, ${D}]`, meaning: '注意力残差输出' }],
    },
  });
  b.connect(hIn, add1, { label: '残差' });
  b.connect(`${attn}/out`, add1);

  // 5. post_attention_layernorm
  const postNorm = b.add({
    id: `${scopeId}/post_norm`,
    parent: scopeId,
    kind: 'variable',
    tone: 'neutral',
    role: '归一化',
    title: 'post_attention_layernorm (RMSNorm)',
    tensorName: `a_norm_${layerIdx}`,
    shapeLatex: hShape,
    mathLatex: [`\\tilde{a}^{(${layerIdx})} = \\operatorname{RMSNorm}\\big(a^{(${layerIdx})}\\big)`],
    source: {
      file: 'deepspec/modeling/dspark/qwen3/modeling.py',
      symbol: 'self.post_attention_layernorm',
      snippet: `residual = hidden_states\nhidden_states = self.post_attention_layernorm(hidden_states)`,
      bindings: [{ symbol: `a_norm_${layerIdx}`, shape: `[B, ${isInf ? '7' : 'N·7'}, ${D}]`, meaning: '前馈前通道归一化（仅草稿槽位）' }],
    },
  });
  b.connect(add1, postNorm);

  // 6. Qwen3MLP (Expandable SwiGLU sub-group — runs ONLY on draft slots!)
  const mlp = b.add({
    id: `${scopeId}/mlp`,
    parent: scopeId,
    kind: 'module',
    tone: 'green',
    role: 'SwiGLU 前馈',
    title: `Qwen3MLP (仅算草稿槽 · 中间维 ${I})`,
    tensorName: `mlp_${layerIdx}`,
    shapeLatex: hShape,
    mathLatex: [
      `\\Delta_{\\mathrm{mlp}}^{(${layerIdx})} = \\big(\\operatorname{SiLU}(\\tilde{a} W_{\\mathrm{gate}})\\odot \\tilde{a} W_{\\mathrm{up}}\\big) W_{\\mathrm{down}}`,
    ],
    insight: '长上下文 C_target 完全不进 MLP，前馈计算量仅与草稿槽数成正比',
    wide: true,
    source: {
      file: 'deepspec/modeling/dspark/qwen3/modeling.py',
      symbol: 'Qwen3MLP.forward',
      snippet: `down_proj = self.down_proj(self.act_fn(self.gate_proj(x)) * self.up_proj(x))`,
      bindings: [{ symbol: 'Δ_mlp', shape: `[B, ${isInf ? '7' : 'N·7'}, ${D}]`, meaning: `升维至 ${I} 门控相乘后再降回 ${D}` }],
    },
  });
  {
    const gate = b.add({
      id: `${mlp}/gate`,
      parent: mlp,
      kind: 'variable',
      tone: 'purple',
      role: '门控分支',
      title: 'gate_proj + SiLU 激活',
      tensorName: 'SiLU(g)',
      shapeLatex: sDims(axB('B'), axT(qSym), axD(I)),
      mathLatex: [`g = \\operatorname{SiLU}\\big(\\tilde{a}^{(${layerIdx})} W_{\\mathrm{gate}}\\big),\\;\\; W_{\\mathrm{gate}}\\in\\mathbb{R}^{${D}\\times ${I}}`],
      source: {
        file: 'deepspec/modeling/dspark/qwen3/modeling.py',
        symbol: 'self.act_fn(self.gate_proj(x))',
        snippet: `gate = self.act_fn(self.gate_proj(x))`,
        bindings: [{ symbol: 'SiLU(g)', shape: `[B, ${isInf ? '7' : 'N·7'}, ${I}]`, meaning: 'SwiGLU 门控激活分支' }],
      },
    });
    const up = b.add({
      id: `${mlp}/up`,
      parent: mlp,
      kind: 'variable',
      tone: 'blue',
      role: '内容升维',
      title: 'up_proj 线性升维',
      tensorName: 'u',
      shapeLatex: sDims(axB('B'), axT(qSym), axD(I)),
      mathLatex: [`u = \\tilde{a}^{(${layerIdx})} W_{\\mathrm{up}},\\;\\; W_{\\mathrm{up}}\\in\\mathbb{R}^{${D}\\times ${I}}`],
      source: {
        file: 'deepspec/modeling/dspark/qwen3/modeling.py',
        symbol: 'self.up_proj(x)',
        snippet: `up = self.up_proj(x)`,
        bindings: [{ symbol: 'u', shape: `[B, ${isInf ? '7' : 'N·7'}, ${I}]`, meaning: '线性内容升维分支' }],
      },
    });
    const mul = b.add({
      id: `${mlp}/mul`,
      parent: mlp,
      kind: 'operator',
      operatorSymbol: '⊙',
      tone: 'green',
      role: '逐元素乘',
      title: '门控逐元素相乘',
      tensorName: 'g⊙u',
      shapeLatex: sDims(axB('B'), axT(qSym), axD(I)),
      mathLatex: [`m = \\operatorname{SiLU}(g) \\odot u`],
      source: {
        file: 'deepspec/modeling/dspark/qwen3/modeling.py',
        symbol: 'gate * up',
        snippet: `gated = self.act_fn(self.gate_proj(x)) * self.up_proj(x)`,
        bindings: [{ symbol: 'g⊙u', shape: `[B, ${isInf ? '7' : 'N·7'}, ${I}]`, meaning: '门控调制中间态' }],
      },
    });
    const down = b.add({
      id: `${mlp}/out`,
      parent: mlp,
      kind: 'variable',
      tone: 'green',
      role: '线性降维',
      title: 'down_proj 投影回隐藏维',
      tensorName: `mlp_${layerIdx}`,
      shapeLatex: hShape,
      mathLatex: [`\\Delta_{\\mathrm{mlp}}^{(${layerIdx})} = m\\,W_{\\mathrm{down}},\\;\\; W_{\\mathrm{down}}\\in\\mathbb{R}^{${I}\\times ${D}}`],
      source: {
        file: 'deepspec/modeling/dspark/qwen3/modeling.py',
        symbol: 'self.down_proj',
        snippet: `down_proj = self.down_proj(gated)`,
        bindings: [{ symbol: `mlp_${layerIdx}`, shape: `[B, ${isInf ? '7' : 'N·7'}, ${D}]`, meaning: 'SwiGLU 子层输出' }],
      },
    });
    b.connect(postNorm, gate);
    b.connect(postNorm, up);
    b.connect(gate, mul);
    b.connect(up, mul);
    b.connect(mul, down);
  }

  // 7. Second Residual Add (+)
  const add2 = b.add({
    id: `${scopeId}/out`,
    parent: scopeId,
    kind: 'operator',
    operatorSymbol: '+',
    tone: 'green',
    role: '残差相加',
    title: `第 ${layerIdx} 层残差输出`,
    tensorName: `h_${layerIdx + 1}`,
    shapeLatex: hShape,
    mathLatex: [`h^{(${layerIdx + 1})} = a^{(${layerIdx})} + \\Delta_{\\mathrm{mlp}}^{(${layerIdx})}`],
    source: {
      file: 'deepspec/modeling/dspark/qwen3/modeling.py',
      symbol: 'Qwen3DSparkDecoderLayer.forward (return)',
      snippet: `hidden_states = residual + hidden_states\nreturn hidden_states`,
      bindings: [{ symbol: `h_${layerIdx + 1}`, shape: `[B, ${isInf ? '7' : 'N·7'}, ${D}]`, meaning: `交接给第 ${layerIdx + 1} 层或末尾 RMSNorm` }],
    },
  });
  b.connect(add1, add2, { label: '残差' });
  b.connect(`${mlp}/out`, add2);

  return { exitId: add2 };
}

function buildFiveLayerBackboneModule(
  b: GraphBuilder,
  moduleId: string,
  preset: DsparkModelPreset,
  mode: DsparkMode,
  options: BuildGraphOptions,
  xNoiseExitId: string,
  cTargetExitId: string,
  flexMaskExitId?: string
): { exitId: string } {
  const D = preset.hiddenSize;
  const Hkv = preset.numKeyValueHeads;
  const dh = preset.headDim;
  const isInf = mode === 'inference';
  const activeLayer = Math.max(0, Math.min(4, options.activeLayer ?? 0));
  const unrolled = !!options.unroll5Layers;
  const outShape = isInf
    ? sDims(axB(1), axT(7), axD(D))
    : sDims(axB('B'), axT('N'), axT(7), axD(D));

  const backbone = b.add({
    id: moduleId,
    kind: 'module',
    tone: 'green',
    role: '循环 ×5',
    title: isInf
      ? '5× Qwen3DSparkDecoderLayer (含 crop)'
      : '5× Qwen3DSparkDecoderLayer (双流主干)',
    tensorName: isInf ? 'H_block' : 'H_out',
    shapeLatex: outShape,
    mathLatex: [
      `h^{(l+1)} = \\operatorname{Layer}_l\\big(h^{(l)},\\,C_{\\mathrm{target}}\\big),\\quad l = 0,\\dots,4`,
    ],
    repeat: {
      count: 5,
      unit: '层',
      activeIndex: activeLayer,
      summary: 'C_target 只读并联广播 5 层 K/V · 草稿流 h 串行更新',
      supportsUnroll: true,
      unrolled,
    },
    source: {
      file: 'deepspec/modeling/dspark/qwen3/modeling.py',
      symbol: 'Qwen3DSparkModel._forward_backbone',
      snippet: `target_hidden_states = self.hidden_norm(self.fc(target_hidden_states))
for decoder_layer in self.layers:  # 5 layers
    hidden_states = decoder_layer(
        target_hidden_states=target_hidden_states,  # read-only broadcast!
        hidden_states=hidden_states,                # serial draft stream!
        attention_mask=attention_mask,
        past_key_values=past_key_values,
    )
return self.norm(hidden_states)`,
      bindings: [
        { symbol: 'C_target', shape: `[B, ${isInf ? 'T_c' : 'S'}, ${D}]`, meaning: '五层共用同一份投影后上下文，不在层间覆写' },
        { symbol: isInf ? 'H_block' : 'H_out', shape: isInf ? `[1, 7, ${D}]` : `[B, N, 7, ${D}]`, meaning: '5 层双流交互后的最终草稿特征' },
      ],
    },
  });

  let lastExit: string;
  if (!unrolled) {
    // Merged single-layer loop view (inspect any chosen Layer 0..4 deeply!)
    const built = buildDecoderLayerInternals(
      b,
      backbone,
      activeLayer,
      preset,
      mode,
      xNoiseExitId,
      cTargetExitId,
      flexMaskExitId
    );
    lastExit = built.exitId;
  } else {
    // Unrolled 5-layer structural comparison view: Layer 0 -> Layer 1 -> Layer 2 -> Layer 3 -> Layer 4
    // with C_target visibly tapping in parallel into EVERY layer's K/V!
    let prev = xNoiseExitId;
    for (let l = 0; l < 5; l++) {
      const layerMod = b.add({
        id: `${backbone}/layer_${l}`,
        parent: backbone,
        kind: 'module',
        tone: l % 2 === 0 ? 'blue' : 'green',
        role: `Layer ${l}`,
        title: `Qwen3DSparkDecoderLayer #${l}`,
        tensorName: `h_${l + 1}`,
        shapeLatex: sDims(axB(isInf ? 1 : 'B'), axT(isInf ? 7 : 'N\\!\\cdot\\!7'), axD(D)),
        mathLatex: [`h^{(${l + 1})} = \\operatorname{Layer}_${l}\\big(h^{(${l})},\\,C_{\\mathrm{target}}\\big)`],
        source: {
          file: 'deepspec/modeling/dspark/qwen3/modeling.py',
          symbol: `self.layers[${l}]`,
          snippet: `hidden_states = self.layers[${l}](target_hidden_states=C_target, hidden_states=hidden_states)`,
          bindings: [{ symbol: `h_${l + 1}`, shape: `[B, ${isInf ? '7' : 'N·7'}, ${D}]`, meaning: `第 ${l} 层独立权重输出，同时接收同一根 C_target 母线` }],
        },
      });
      const inner = buildDecoderLayerInternals(
        b,
        layerMod,
        l,
        preset,
        mode,
        prev,
        cTargetExitId,
        flexMaskExitId
      );
      prev = inner.exitId;
    }
    lastExit = prev;
  }

  // Final RMSNorm (+ reshape to 4D in training, + DraftCache.crop(start) in inference)
  const finalNorm = b.add({
    id: `${backbone}/final_norm`,
    parent: backbone,
    kind: 'variable',
    tone: 'green',
    role: isInf ? '末尾归一化' : '归一化+4D重塑',
    title: isInf ? 'self.norm (末尾 RMSNorm)' : 'self.norm + reshape 为四维锚点块',
    tensorName: isInf ? 'H_block' : 'H_out',
    shapeLatex: outShape,
    mathLatex: isInf
      ? [`H_{\\mathrm{block}} = \\operatorname{RMSNorm}(h^{(5)})`]
      : [
          `H_{\\mathrm{out}} = \\operatorname{reshape}\\!\\big(\\operatorname{RMSNorm}(h^{(5)})\\big)`,
          `[B,${axT('N\\!\\cdot\\!7')},${axD(D)}] \\longrightarrow [B,${axT('N')},${axT(7)},${axD(D)}]`,
        ],
    wide: !isInf,
    source: {
      file: 'deepspec/modeling/dspark/qwen3/modeling.py',
      symbol: 'self.norm(hidden_states)',
      snippet: isInf
        ? `hidden_states = self.norm(hidden_states)`
        : `output_hidden = self.norm(hidden_states)\noutput_hidden_4d = output_hidden.reshape(bsz, num_blocks, self.block_size, -1)`,
      bindings: [{ symbol: isInf ? 'H_block' : 'H_out', shape: isInf ? `[1, 7, ${D}]` : `[B, N, 7, ${D}]`, meaning: '送往词表头与置信度头的最终主干特征' }],
    },
  });
  b.connect(lastExit, finalNorm);

  if (isInf) {
    const cropNode = b.add({
      id: `${backbone}/draft_crop`,
      parent: backbone,
      kind: 'variable',
      tone: 'amber',
      role: '缓存即时裁剪',
      title: 'past_key_values_draft.crop(start)',
      tensorName: 'C_draft',
      shapeLatex: sDims(axB(1), axH(Hkv), axT('s\\!+\\!7\\to s'), axD(dh)),
      mathLatex: [`\\mathcal{C}_{\\mathrm{draft}}.\\operatorname{crop}(s) \\;\\;\\big([1,${Hkv},s\\!+\\!7,${dh}]\\to[1,${Hkv},s,${dh}]\\big)`],
      insight: '5 层刚结束立即丢弃末尾 7 个未验证草稿噪声 KV，仅留已确认上文 KV',
      wide: true,
      source: {
        file: 'deepspec/eval/dspark/draft_ops.py',
        symbol: 'past_key_values_draft.crop(start)',
        snippet: `block_hidden = model._forward_backbone(...)\npast_key_values_draft.crop(start)`,
        bindings: [{ symbol: 'C_draft', shape: `[1, ${Hkv}, s, ${dh}]`, meaning: '保持草稿端 KV 缓存永远只含已确认真实上下文' }],
      },
    });
    b.connect(lastExit, cropNode);
  }

  return { exitId: finalNorm };
}

// ============================================================================
// 1. BUILD COMPLETE TRAINING HIERARCHICAL MODEL
// ============================================================================

export function buildDsparkTrainingModel(
  preset: DsparkModelPreset,
  options: BuildGraphOptions = {}
): DsparkTensorModel {
  const b = new GraphBuilder();
  const D = preset.hiddenSize;
  const V = preset.vocabSize;
  const r = preset.markovRank;
  const K = preset.targetLayerIds.length;
  const layerIdsStr = preset.targetLayerIds.join(',');

  // 1. Offline Target Feature Cache (prepare_target_cache.py + parser.py)
  const offline = b.add({
    id: 'trn/offline_cache',
    kind: 'module',
    tone: 'blue',
    role: '离线数据管线',
    title: `Target 5 层 Hook 特征与 mmap 缓存`,
    tensorName: 'H_ctx',
    shapeLatex: sDims(axB('B'), axT('S'), axD(K * D)),
    mathLatex: [`\\mathcal{D}_{\\mathrm{mmap}} = \\big(I,\\,m^{\\mathrm{loss}},\\,H^{\\mathrm{ctx}}_{[B,S,${K * D}]},\\,H^{\\mathrm{last}}_{[B,S,${D}]}\\big)`],
    frozen: true,
    source: {
      file: 'scripts/data/prepare_target_cache.py',
      symbol: 'run_target_forward_with_hooks',
      snippet: `with torch.no_grad():
    target_output = target_model(input_ids=input_ids, attention_mask=attention_mask, use_cache=False)
    target_last_hidden_states = target_output.last_hidden_state.detach()
    target_hidden_states = torch.cat([captured_hidden_states[i] for i in target_layer_ids], dim=-1)`,
      bindings: [
        { symbol: 'H_ctx', shape: `[B, S, ${K * D}]`, meaning: `抽取 [${layerIdsStr}] 共 5 层原始特征拼接` },
        { symbol: 'H_last', shape: `[B, S, ${D}]`, meaning: '末层隐藏态，免存 [B, S, V] 巨型词表分数（省 30× 磁盘）' },
      ],
    },
  });
  let seqIdsExit = '';
  let hCtxExit = '';
  let hLastExit = '';
  {
    const regen = b.add({
      id: `${offline}/regen_parse`,
      parent: offline,
      kind: 'variable',
      tone: 'neutral',
      role: 'On-Policy + 解析',
      title: 'Target 自生成回答与 Assistant loss_mask',
      tensorName: 'I, m_loss',
      shapeLatex: sDims(axB('B'), axT('S')),
      mathLatex: [`y\\sim p_{\\mathrm{target}}(\\cdot\\mid x,\\,\\text{thinking=0}),\\;\\; m^{\\mathrm{loss}}_t = \\mathbf{1}[t\\in\\mathrm{Assistant}]`],
      wide: true,
      frozen: true,
      source: {
        file: 'deepspec/data/parser.py',
        symbol: 'GeneralParser.parse',
        snippet: `loss_mask[start_token_idx:end_token_idx] = 1`,
        bindings: [{ symbol: 'm_loss', shape: '[B, S]', meaning: '仅对 Assistant 回复区间置 1' }],
      },
    });
    const taps = b.add({
      id: `${offline}/hook_5d`,
      parent: offline,
      kind: 'variable',
      tone: 'blue',
      role: '❄️ 5层Hook拼接',
      title: `抽取 [${layerIdsStr}] 层拼接 H_ctx`,
      tensorName: 'H_ctx',
      shapeLatex: sDims(axB('B'), axT('S'), axD(K * D)),
      mathLatex: [
        `H^{\\mathrm{ctx}} = \\operatorname{concat}_{-1}\\!\\big(H^{(l)}\\;\\big|\\;l\\in\\{${layerIdsStr}\\}\\big)`,
      ],
      insight: 'assert_no_final_target_layer 禁用末层，避免最终 RMSNorm 抹平跨深度尺度',
      wide: true,
      frozen: true,
      source: {
        file: 'scripts/data/prepare_target_cache.py',
        symbol: 'register_forward_hook',
        snippet: `target_hidden_states = torch.cat([captured_hidden_states[i] for i in target_layer_ids], dim=-1)`,
        bindings: [{ symbol: 'H_ctx', shape: `[B, S, ${K * D}]`, meaning: '浅中深 5 层语义特征拼接' }],
      },
    });
    const lastH = b.add({
      id: `${offline}/last_h`,
      parent: offline,
      kind: 'variable',
      tone: 'neutral',
      role: '❄️ 末层隐藏态',
      title: '保存末层归一化特征 H_last',
      tensorName: 'H_last',
      shapeLatex: sDims(axB('B'), axT('S'), axD(D)),
      mathLatex: [`H^{\\mathrm{last}} = \\operatorname{RMSNorm}_{\\mathrm{final}}\\big(H^{(${preset.numTargetLayers - 1})}\\big)`],
      frozen: true,
      source: {
        file: 'scripts/data/prepare_target_cache.py',
        symbol: 'target_output.last_hidden_state',
        snippet: `target_last_hidden_states = target_output.last_hidden_state.detach()`,
        bindings: [{ symbol: 'H_last', shape: `[B, S, ${D}]`, meaning: '供训练期还原对齐目标词表分布' }],
      },
    });
    b.connect(regen, taps);
    b.connect(regen, lastH);
    seqIdsExit = regen;
    hCtxExit = taps;
    hLastExit = lastH;
  }

  // 2. Multi-Anchor Sampling & Noise Embedding (common.py)
  const anchorMod = b.add({
    id: 'trn/anchor_noise',
    kind: 'module',
    tone: 'neutral',
    role: '锚点与噪声块',
    title: `多锚点采样与草稿嵌入 (N=${preset.numAnchors})`,
    tensorName: 'X_noise',
    shapeLatex: sDims(axB('B'), axT('N\\!\\cdot\\!7'), axD(D)),
    mathLatex: [`X_{\\mathrm{noise}} = W_E^{\\mathrm{frozen}}\\big[[I_{a_n},\\,\\langle\\mathrm{M}\\rangle\\times 6]_{n=0..N-1}\\big]`],
    frozen: true,
    source: {
      file: 'deepspec/modeling/dspark/common.py',
      symbol: 'sample_anchor_positions + create_noise_embed',
      snippet: `anchors, keep_mask = sample_anchor_positions(loss_mask, num_anchors=${preset.numAnchors})\nnoise_embedding = create_noise_embed(input_ids, anchors, embed_tokens, block_size=7, mask_token_id=mask_id)`,
      bindings: [
        { symbol: 'anchors', shape: `[B, ${preset.numAnchors}]`, meaning: '单条样本一次并行训练 512 个随机草稿起点' },
        { symbol: 'X_noise', shape: `[B, ${preset.numAnchors * 7}, ${D}]`, meaning: '512×7 个草稿槽展平为单条查询流' },
      ],
    },
  });
  let anchorsExit = '';
  let xNoiseExit = '';
  {
    const sampleA = b.add({
      id: `${anchorMod}/anchors`,
      parent: anchorMod,
      kind: 'variable',
      tone: 'blue',
      role: '合法锚点采样',
      title: 'sample_anchor_positions',
      tensorName: 'anchors',
      shapeLatex: sDims(axB('B'), axT('N')),
      mathLatex: [`a_n \\sim \\big\\{t < S-1 : m^{\\mathrm{loss}}_t\\!=\\!1 \\wedge m^{\\mathrm{loss}}_{t+1}\\!=\\!1\\big\\}`],
      wide: true,
      source: {
        file: 'deepspec/modeling/dspark/common.py',
        symbol: 'build_anchor_candidate_mask',
        snippet: `anchor_valid = loss_mask[:, :num_candidates] > 0.5\nfirst_target_valid = loss_mask[:, 1 : num_candidates + 1] > 0.5`,
        bindings: [{ symbol: 'anchors', shape: `[B, N]`, meaning: '确保每个锚点后至少有 1 个有效 Assistant 目标词' }],
      },
    });
    const wEmbed = b.add({
      id: `${anchorMod}/w_embed`,
      parent: anchorMod,
      kind: 'weight',
      tone: 'neutral',
      role: '❄️ 共享权重',
      title: '冻结词嵌入表 embed_tokens',
      tensorName: 'W_E',
      shapeLatex: sDims(axV(V), axD(D)),
      mathLatex: [`W_E^{\\mathrm{frozen}} \\in \\mathbb{R}^{${V}\\times ${D}}`],
      frozen: true,
      source: {
        file: 'deepspec/modeling/dspark/qwen3/modeling.py',
        symbol: 'self.embed_tokens (requires_grad=False)',
        snippet: `self.embed_tokens.weight.requires_grad_(False)`,
        bindings: [{ symbol: 'W_E', shape: `[${V}, ${D}]`, meaning: '直接复用 Target 冻结词嵌入矩阵' }],
      },
    });
    const noiseOut = b.add({
      id: `${anchorMod}/out`,
      parent: anchorMod,
      kind: 'variable',
      tone: 'blue',
      role: '展平查表',
      title: 'create_noise_embed 构造 [Anchor, MASK×6]',
      tensorName: 'X_noise',
      shapeLatex: sDims(axB('B'), axT('N\\!\\cdot\\!7'), axD(D)),
      mathLatex: [
        `I_{\\mathrm{noise},n} = [I_{a_n},\\,\\langle\\mathrm{M}\\rangle\\times 6],\\;\\; X_{\\mathrm{noise}} = W_E^{\\mathrm{frozen}}[I_{\\mathrm{noise}}]`,
      ],
      wide: true,
      source: {
        file: 'deepspec/modeling/dspark/common.py',
        symbol: 'create_noise_embed',
        snippet: `noise_ids = torch.full((bsz, num_blocks * block_size), mask_token_id)\nnoise_ids[flat_batch_idx, block_starts] = anchor_tokens\nreturn embed_tokens(noise_ids)`,
        bindings: [{ symbol: 'X_noise', shape: `[B, N·7, ${D}]`, meaning: '草稿流初始隐藏态 h^(0)' }],
      },
    });
    b.connect(seqIdsExit, sampleA);
    b.connect(seqIdsExit, noiseOut);
    b.connect(sampleA, noiseOut);
    b.connect(wEmbed, noiseOut);
    anchorsExit = sampleA;
    xNoiseExit = noiseOut;
  }

  // 3. FlexAttention BlockMask (common.py)
  const maskMod = b.add({
    id: 'trn/flex_mask',
    kind: 'module',
    tone: 'purple',
    role: '块稀疏掩码',
    title: 'FlexAttention 二维可见性块掩码',
    tensorName: 'M_flex',
    shapeLatex: sDims(axT('N\\!\\cdot\\!7'), axT('S\\!+\\!N\\!\\cdot\\!7')),
    mathLatex: [`M(q,kv) = (kv < S \\wedge kv < a_{b(q)}) \\;\\vee\\; (kv \\ge S \\wedge b_q = b_{kv})`],
    frozen: true,
    source: {
      file: 'deepspec/modeling/dspark/common.py',
      symbol: 'create_dspark_attention_mask',
      snippet: `mask_context = (kv_idx < seq_len) & (kv_idx < anchor_pos)\nmask_draft = (kv_idx >= seq_len) & (q_block_id == kv_block_id)\nreturn (mask_context | mask_draft) & block_keep_mask[b, q_block_id]`,
      bindings: [
        { symbol: 'M_flex', shape: `[N·7, S + N·7]`, meaning: '编译为 Triton 块稀疏内核，跳过全零不可见块' },
      ],
    },
  });
  let flexMaskExit = '';
  {
    const ctxRule = b.add({
      id: `${maskMod}/ctx_rule`,
      parent: maskMod,
      kind: 'variable',
      tone: 'blue',
      role: '前文因果条件',
      title: '严格小于锚点位置 (防锚点重复)',
      tensorName: 'M_ctx',
      shapeLatex: sDims(axT('N\\!\\cdot\\!7'), axT('S')),
      mathLatex: [`M_{\\mathrm{ctx}}(q,kv) = (kv < S) \\;\\wedge\\; (kv < a_{b(q)})`],
      insight: '必须严格 < a_b 而非 <=：因锚点词本身已放在当前草稿块槽 0',
      wide: true,
      source: {
        file: 'deepspec/modeling/dspark/common.py',
        symbol: 'mask_context',
        snippet: `mask_context = (kv_idx < seq_len) & (kv_idx < anchor_pos)`,
        bindings: [{ symbol: 'M_ctx', shape: '[N·7, S]', meaning: '屏蔽锚点及未来位置，杜绝信息泄漏与重复注意力' }],
      },
    });
    const blkRule = b.add({
      id: `${maskMod}/blk_rule`,
      parent: maskMod,
      kind: 'variable',
      tone: 'purple',
      role: '块内双向条件',
      title: '同锚点块 7×7 全双向可见',
      tensorName: 'M_blk',
      shapeLatex: sDims(axT('N\\!\\cdot\\!7'), axT('N\\!\\cdot\\!7')),
      mathLatex: [`M_{\\mathrm{draft}}(q,kv) = (kv \\ge S) \\;\\wedge\\; (b_q = b_{kv})`],
      wide: true,
      source: {
        file: 'deepspec/modeling/dspark/common.py',
        symbol: 'mask_draft',
        snippet: `mask_draft = (kv_idx >= seq_len) & (q_block_id == kv_block_id)`,
        bindings: [{ symbol: 'M_blk', shape: '[N·7, N·7]', meaning: '对角线 7×7 方块全 1，跨块全 0' }],
      },
    });
    const mOut = b.add({
      id: `${maskMod}/out`,
      parent: maskMod,
      kind: 'variable',
      tone: 'purple',
      role: '掩码合成',
      title: 'create_block_mask 稀疏矩阵',
      tensorName: 'M_flex',
      shapeLatex: sDims(axT('N\\!\\cdot\\!7'), axT('S\\!+\\!N\\!\\cdot\\!7')),
      mathLatex: [`M_{\\mathrm{flex}} = \\big(M_{\\mathrm{ctx}} \\;\\vee\\; M_{\\mathrm{draft}}\\big) \\wedge \\mathrm{keep}_b`],
      source: {
        file: 'deepspec/modeling/dspark/common.py',
        symbol: 'create_block_mask(dspark_mask_mod)',
        snippet: `return create_block_mask(dspark_mask_mod, B=bsz, H=None, Q_LEN=q_len, KV_LEN=kv_len)`,
        bindings: [{ symbol: 'M_flex', shape: '[N·7, S+N·7]', meaning: '共享注入全部 5 层注意力' }],
      },
    });
    b.connect(anchorsExit, ctxRule);
    b.connect(anchorsExit, blkRule);
    b.connect(ctxRule, mOut);
    b.connect(blkRule, mOut);
    flexMaskExit = mOut;
  }

  // 4. Context Fusion Bus (fc + hidden_norm)
  const ctxBus = b.add({
    id: 'trn/context_bus',
    kind: 'module',
    tone: 'amber',
    role: '只读融合母线',
    title: '上下文降维母线 (fc + hidden_norm)',
    tensorName: 'C_target',
    shapeLatex: sDims(axB('B'), axT('S'), axD(D)),
    mathLatex: [`C_{\\mathrm{target}} = \\operatorname{RMSNorm}\\big(H^{\\mathrm{ctx}}\\,W_{\\mathrm{fc}}\\big)`],
    source: {
      file: 'deepspec/modeling/dspark/qwen3/modeling.py',
      symbol: 'self.hidden_norm(self.fc(target_hidden_states))',
      snippet: `self.fc = nn.Linear(len(self.target_layer_ids) * config.hidden_size, config.hidden_size, bias=False)\nself.hidden_norm = Qwen3RMSNorm(config.hidden_size)\ntarget_hidden_states = self.hidden_norm(self.fc(target_hidden_states))`,
      bindings: [
        { symbol: 'W_fc', shape: `[${K * D}, ${D}]`, meaning: '将 5 层拼接特征一次性压回单层隐藏维 D' },
        { symbol: 'C_target', shape: `[B, S, ${D}]`, meaning: '层外只算 1 次，只读并联广播至全部 5 层 K/V' },
      ],
    },
  });
  let cTargetExit = '';
  {
    const wFc = b.add({
      id: `${ctxBus}/w_fc`,
      parent: ctxBus,
      kind: 'weight',
      tone: 'neutral',
      role: '可训练权重',
      title: '5D → D 融合投影矩阵',
      tensorName: 'W_fc',
      shapeLatex: sDims(axD(K * D), axD(D)),
      mathLatex: [`W_{\\mathrm{fc}} \\in \\mathbb{R}^{${K * D}\\times ${D}}`],
      source: {
        file: 'deepspec/modeling/dspark/qwen3/modeling.py',
        symbol: 'self.fc.weight',
        snippet: `self.fc = nn.Linear(${K * D}, ${D}, bias=False)`,
        bindings: [{ symbol: 'W_fc', shape: `[${K * D}, ${D}]`, meaning: '汇聚 5 层全部 K/V 回传梯度更新' }],
      },
    });
    const fcProj = b.add({
      id: `${ctxBus}/fc_proj`,
      parent: ctxBus,
      kind: 'variable',
      tone: 'amber',
      role: '通道压缩',
      title: '五层特征线性融合',
      tensorName: 'C_raw',
      shapeLatex: sDims(axB('B'), axT('S'), axD(D)),
      mathLatex: [
        `C_{\\mathrm{raw}} = H^{\\mathrm{ctx}}\\,W_{\\mathrm{fc}},\\quad [B,S,${axD(K * D)}]\\to[B,S,${axD(D)}]`,
      ],
      wide: true,
      source: {
        file: 'deepspec/modeling/dspark/qwen3/modeling.py',
        symbol: 'self.fc(target_hidden_states)',
        snippet: `c_raw = self.fc(target_hidden_states)`,
        bindings: [{ symbol: 'C_raw', shape: `[B, S, ${D}]`, meaning: '降维后上下文态' }],
      },
    });
    const cNorm = b.add({
      id: `${ctxBus}/out`,
      parent: ctxBus,
      kind: 'variable',
      tone: 'amber',
      role: 'RMSNorm',
      title: 'hidden_norm 稳定母线分布',
      tensorName: 'C_target',
      shapeLatex: sDims(axB('B'), axT('S'), axD(D)),
      mathLatex: [`C_{\\mathrm{target}} = \\operatorname{RMSNorm}(C_{\\mathrm{raw}})`],
      source: {
        file: 'deepspec/modeling/dspark/qwen3/modeling.py',
        symbol: 'self.hidden_norm',
        snippet: `target_hidden_states = self.hidden_norm(c_raw)`,
        bindings: [{ symbol: 'C_target', shape: `[B, S, ${D}]`, meaning: '广播注入 Layer 0..4 的只读上下文母线' }],
      },
    });
    b.connect(hCtxExit, fcProj);
    b.connect(wFc, fcProj);
    b.connect(fcProj, cNorm);
    cTargetExit = cNorm;
  }

  // 5. 5x Qwen3DSparkDecoderLayer Backbone (supports Single-Layer Loop & 5-Layer Unrolled Bus!)
  const { exitId: hOutExit } = buildFiveLayerBackboneModule(
    b,
    'trn/backbone',
    preset,
    'training',
    options,
    xNoiseExit,
    cTargetExit,
    flexMaskExit
  );

  // 6. Aligned Teacher Distribution (Frozen LM Head)
  const tgtHead = b.add({
    id: 'trn/target_head',
    kind: 'module',
    tone: 'neutral',
    role: '❄️ 教师分布还原',
    title: '对齐目标分布 (gather + 冻结 W_lm)',
    tensorName: 'P_target',
    shapeLatex: sDims(axB('B'), axT('N'), axT(7), axV(V)),
    mathLatex: [`P_{\\mathrm{target}} = \\operatorname{softmax}\\!\\big(H^{\\mathrm{last}}_{a_n+k}\\,(W_{\\mathrm{lm}}^{\\mathrm{frozen}})^\\top\\big)`],
    frozen: true,
    source: {
      file: 'deepspec/modeling/dspark/qwen3/modeling.py',
      symbol: 'aligned_target_logits',
      snippet: `aligned_target_hidden = torch.gather(target_last_hidden_states.unsqueeze(1).expand(...), 2, idx)\naligned_target_logits = self.compute_logits(aligned_target_hidden)`,
      bindings: [{ symbol: 'P_target', shape: `[B, N, 7, ${V}]`, meaning: '现场重建自蒸馏教师分布，全程无梯度' }],
    },
  });
  let pTargetExit = '';
  {
    const gatherH = b.add({
      id: `${tgtHead}/gather`,
      parent: tgtHead,
      kind: 'variable',
      tone: 'neutral',
      role: '位置对齐 Gather',
      title: '按锚点槽位索引截取 H_last',
      tensorName: 'H_aligned',
      shapeLatex: sDims(axB('B'), axT('N'), axT(7), axD(D)),
      mathLatex: [`H^{\\mathrm{aligned}}_{b,n,k} = H^{\\mathrm{last}}_{b,\\,a_{b,n}+k}`],
      source: {
        file: 'deepspec/modeling/dspark/qwen3/modeling.py',
        symbol: 'torch.gather(target_last_hidden_states)',
        snippet: `target_pred_indices = (safe_label_indices - 1).clamp(min=0)`,
        bindings: [{ symbol: 'H_aligned', shape: `[B, N, 7, ${D}]`, meaning: `位置 a_n+k 的 Target 末层特征预测位置 a_n+k+1 的词` }],
      },
    });
    const pTgt = b.add({
      id: `${tgtHead}/out`,
      parent: tgtHead,
      kind: 'variable',
      tone: 'blue',
      role: '❄️ 冻结投影',
      title: '乘冻结 W_lm 并归一化概率',
      tensorName: 'P_target',
      shapeLatex: sDims(axB('B'), axT('N'), axT(7), axV(V)),
      mathLatex: [`P_{\\mathrm{target}} = \\operatorname{softmax}\\!\\big(H^{\\mathrm{aligned}}(W_{\\mathrm{lm}}^{\\mathrm{frozen}})^\\top\\big)`],
      wide: true,
      frozen: true,
      source: {
        file: 'deepspec/modeling/dspark/qwen3/modeling.py',
        symbol: 'self.compute_logits(aligned_target_hidden)',
        snippet: `target_probs = F.softmax(aligned_target_logits.float(), dim=-1)`,
        bindings: [{ symbol: 'P_target', shape: `[B, N, 7, ${V}]`, meaning: 'L1 分布对齐的目标真值概率' }],
      },
    });
    b.connect(hLastExit, gatherH);
    b.connect(anchorsExit, gatherH);
    b.connect(gatherH, pTgt);
    pTargetExit = pTgt;
  }

  // 7. Frozen LM Head + Teacher-Forced VanillaMarkov (markov_head.py)
  const markovTrn = b.add({
    id: 'trn/markov_head',
    kind: 'module',
    tone: 'purple',
    role: 'Teacher-Forcing 头',
    title: `冻结 LM Head + VanillaMarkov 偏置 (r=${r})`,
    tensorName: 'P_draft',
    shapeLatex: sDims(axB('B'), axT('N'), axT(7), axV(V)),
    mathLatex: [`Z_{\\mathrm{draft}} = H_{\\mathrm{out}}(W_{\\mathrm{lm}}^{\\mathrm{frozen}})^\\top + W_1[I_{\\mathrm{prev}}]\\,W_2`],
    source: {
      file: 'deepspec/modeling/dspark/markov_head.py',
      symbol: 'VanillaMarkov.apply_block_logits',
      snippet: `prev_token_ids = torch.cat([anchor_token_ids.unsqueeze(-1), target_ids[:, :, :-1]], dim=-1)
draft_logits = self.compute_logits(output_hidden).reshape(bsz, num_blocks, 7, -1)
draft_logits = draft_logits + self.markov_w2(self.markov_w1(prev_token_ids))`,
      bindings: [
        { symbol: 'E_prev', shape: `[B, N, 7, ${r}]`, meaning: '真实前驱词低秩嵌入，同时共享给置信度头' },
        { symbol: 'P_draft', shape: `[B, N, 7, ${V}]`, meaning: '训练期 7 个槽位一次性并行叠加偏置后的预测分布' },
      ],
    },
  });
  let ePrevTrnExit = '';
  let pDraftExit = '';
  {
    const zBase = b.add({
      id: `${markovTrn}/z_base`,
      parent: markovTrn,
      kind: 'variable',
      tone: 'neutral',
      role: '❄️ 冻结 LM Head',
      title: '并行基底词表分数',
      tensorName: 'Z_base',
      shapeLatex: sDims(axB('B'), axT('N'), axT(7), axV(V)),
      mathLatex: [`Z_{\\mathrm{base}} = H_{\\mathrm{out}}\\,\\big(W_{\\mathrm{lm}}^{\\mathrm{frozen}}\\big)^\\top`],
      frozen: true,
      source: {
        file: 'deepspec/modeling/dspark/qwen3/modeling.py',
        symbol: 'self.compute_logits(output_hidden)',
        snippet: `base_logits = self.lm_head(output_hidden_4d)`,
        bindings: [{ symbol: 'Z_base', shape: `[B, N, 7, ${V}]`, meaning: '无相邻词条件依赖的独立基底 Logits' }],
      },
    });
    const w1 = b.add({
      id: `${markovTrn}/w1`,
      parent: markovTrn,
      kind: 'variable',
      tone: 'purple',
      role: `低秩查表 r=${r}`,
      title: 'markov_w1(I_prev) 真实前驱查表',
      tensorName: 'E_prev',
      shapeLatex: sDims(axB('B'), axT('N'), axT(7), axD(r)),
      mathLatex: [`I_{\\mathrm{prev}} = [I_{a_n},\\,y_{0..5}],\\quad E_{\\mathrm{prev}} = W_1[I_{\\mathrm{prev}}]`],
      wide: true,
      source: {
        file: 'deepspec/modeling/dspark/markov_head.py',
        symbol: 'self.markov_w1(prev_token_ids)',
        snippet: `prev_emb = self.markov_w1(prev_token_ids.long())`,
        bindings: [{ symbol: 'E_prev', shape: `[B, N, 7, ${r}]`, meaning: 'Teacher-Forcing 下直接并行读取全部 7 槽前驱嵌入' }],
      },
    });
    const w2 = b.add({
      id: `${markovTrn}/w2`,
      parent: markovTrn,
      kind: 'variable',
      tone: 'purple',
      role: '转移偏置投影',
      title: 'markov_w2 词表偏置',
      tensorName: 'ΔZ',
      shapeLatex: sDims(axB('B'), axT('N'), axT(7), axV(V)),
      mathLatex: [`\\Delta Z = E_{\\mathrm{prev}}\\,W_2,\\quad W_2\\in\\mathbb{R}^{${r}\\times ${V}}`],
      source: {
        file: 'deepspec/modeling/dspark/markov_head.py',
        symbol: 'self.markov_w2(prev_emb)',
        snippet: `bias = self.markov_w2(prev_emb)`,
        bindings: [{ symbol: 'ΔZ', shape: `[B, N, 7, ${V}]`, meaning: '低秩 Bigram 局部语法转移修正量' }],
      },
    });
    const addZ = b.add({
      id: `${markovTrn}/add`,
      parent: markovTrn,
      kind: 'operator',
      operatorSymbol: '+',
      tone: 'purple',
      role: '偏置叠加',
      title: '叠加基底与 Markov 偏置',
      tensorName: 'Z_draft',
      shapeLatex: sDims(axB('B'), axT('N'), axT(7), axV(V)),
      mathLatex: [`Z_{\\mathrm{draft}} = Z_{\\mathrm{base}} + \\Delta Z`],
      source: {
        file: 'deepspec/modeling/dspark/markov_head.py',
        symbol: 'logits + bias',
        snippet: `draft_logits = base_logits + bias`,
        bindings: [{ symbol: 'Z_draft', shape: `[B, N, 7, ${V}]`, meaning: '草稿完整词表 Logits' }],
      },
    });
    const pDraft = b.add({
      id: `${markovTrn}/out`,
      parent: markovTrn,
      kind: 'variable',
      tone: 'green',
      role: 'Softmax',
      title: '归一化草稿预测分布',
      tensorName: 'P_draft',
      shapeLatex: sDims(axB('B'), axT('N'), axT(7), axV(V)),
      mathLatex: [`P_{\\mathrm{draft}} = \\operatorname{softmax}(Z_{\\mathrm{draft}})`],
      source: {
        file: 'deepspec/modeling/dspark/loss.py',
        symbol: 'F.softmax(draft_logits)',
        snippet: `draft_probs = F.softmax(draft_logits.float(), dim=-1)`,
        bindings: [{ symbol: 'P_draft', shape: `[B, N, 7, ${V}]`, meaning: '送入 L1、CE 与自蒸馏接受率计算' }],
      },
    });
    b.connect(hOutExit, zBase);
    b.connect(seqIdsExit, w1);
    b.connect(anchorsExit, w1);
    b.connect(w1, w2);
    b.connect(zBase, addZ);
    b.connect(w2, addZ);
    b.connect(addZ, pDraft);
    ePrevTrnExit = w1;
    pDraftExit = pDraft;
  }

  // 8. AcceptRatePredictor Head (common.py)
  const confTrn = b.add({
    id: 'trn/conf_head',
    kind: 'module',
    tone: 'green',
    role: '置信度预测头',
    title: `AcceptRatePredictor (${D}+${r} → 1)`,
    tensorName: 'η_conf',
    shapeLatex: sDims(axB('B'), axT('N'), axT(7)),
    mathLatex: [`\\hat{\\eta}_{n,k} = \\big[H_{\\mathrm{out}}\\,\\|\\,E_{\\mathrm{prev}}\\big] w_{\\mathrm{conf}} + b_{\\mathrm{conf}}`],
    source: {
      file: 'deepspec/modeling/dspark/common.py',
      symbol: 'AcceptRatePredictor.forward',
      snippet: `confidence_features = torch.cat([output_hidden_4d, prev_embeddings], dim=-1)\nconfidence_pred = self.confidence_head(confidence_features).squeeze(-1)`,
      bindings: [{ symbol: 'η_conf', shape: '[B, N, 7]', meaning: '单步接受率预测 Logits' }],
    },
  });
  let etaExit = '';
  {
    const catF = b.add({
      id: `${confTrn}/cat`,
      parent: confTrn,
      kind: 'variable',
      tone: 'purple',
      role: '通道拼接',
      title: '拼接主干特征与前驱低秩嵌入',
      tensorName: 'F_conf',
      shapeLatex: sDims(axB('B'), axT('N'), axT(7), axD(D + r)),
      mathLatex: [
        `F_{\\mathrm{conf}} = \\operatorname{concat}_{-1}(H_{\\mathrm{out}},\\,E_{\\mathrm{prev}}),\\;\\; ${axD(D)}\\!+\\!${axD(r)}=${axD(D + r)}`,
      ],
      wide: true,
      source: {
        file: 'deepspec/modeling/dspark/qwen3/modeling.py',
        symbol: 'torch.cat([output_hidden_4d, prev_embeddings], dim=-1)',
        snippet: `confidence_features = torch.cat([output_hidden_4d, prev_embeddings], dim=-1)`,
        bindings: [{ symbol: 'F_conf', shape: `[B, N, 7, ${D + r}]`, meaning: '联合语义隐藏态与前一位词嵌入' }],
      },
    });
    const projC = b.add({
      id: `${confTrn}/out`,
      parent: confTrn,
      kind: 'variable',
      tone: 'green',
      role: '线性打分',
      title: 'Linear(D+r → 1) 存活分数',
      tensorName: 'η_conf',
      shapeLatex: sDims(axB('B'), axT('N'), axT(7)),
      mathLatex: [`\\hat{\\eta} = F_{\\mathrm{conf}}\\,w_{\\mathrm{conf}} + b_{\\mathrm{conf}}`],
      source: {
        file: 'deepspec/modeling/dspark/common.py',
        symbol: 'self.proj(features)',
        snippet: `return self.proj(features).squeeze(-1)`,
        bindings: [{ symbol: 'η_conf', shape: '[B, N, 7]', meaning: '经 Sigmoid 后预测单步草稿通过率' }],
      },
    });
    b.connect(hOutExit, catF);
    b.connect(ePrevTrnExit, catF);
    b.connect(catF, projC);
    etaExit = projC;
  }

  // 9. Position-Decayed Hybrid Loss (loss.py)
  const lossMod = b.add({
    id: 'trn/loss',
    kind: 'module',
    tone: 'green',
    role: '混合损失终点',
    title: '位置衰减混合损失 (0.9·L1 + 0.1·CE + BCE)',
    tensorName: 'L_total',
    shapeLatex: axV('\\text{标量}'),
    mathLatex: [`\\mathcal{L} = 0.9\\mathcal{L}_{\\mathrm{L1}} + 0.1\\mathcal{L}_{\\mathrm{CE}} + 1.0\\operatorname{BCE}\\big(\\sigma(\\hat{\\eta}),\\,\\operatorname{sg}[\\alpha^*]\\big)`],
    source: {
      file: 'deepspec/modeling/dspark/loss.py',
      symbol: 'compute_dspark_loss',
      snippet: `eval_mask = eval_mask.to(torch.int32).cumprod(dim=-1).bool()
decay_weights = torch.exp(-positions.float() / 4.0)
accept_rate_3d = (1.0 - 0.5 * (draft_probs - target_probs).abs().sum(-1)).clamp_(0.0, 1.0)
confidence_targets = accept_rate_3d.detach()
loss = 0.1 * ce_loss + 0.9 * l1_loss + 1.0 * confidence_loss`,
      bindings: [
        { symbol: 'w_{n,k}', shape: '[B, N, 7]', meaning: '连续有效前缀掩码 × exp(-k/4) 位置衰减权重' },
        { symbol: 'L_total', shape: '标量', meaning: '反向传播更新 fc、hidden_norm、5 层主干、W1/W2 与置信度头' },
      ],
    },
  });
  {
    const wMask = b.add({
      id: `${lossMod}/w_mask`,
      parent: lossMod,
      kind: 'variable',
      tone: 'amber',
      role: 'cumprod×衰减',
      title: '连续有效前缀掩码与指数位置衰减',
      tensorName: 'w_mask',
      shapeLatex: sDims(axB('B'), axT('N'), axT(7)),
      mathLatex: [`w_{n,k} = e^{-k/4.0}\\prod_{j=0}^k \\mathbf{1}\\big[a_n\\!+\\!j\\!+\\!1 < S \\;\\wedge\\; m^{\\mathrm{loss}}_{a_n+j+1}=1\\big]`],
      insight: '一旦某槽越界或进入 <|user|> 区，cumprod 将其后所有槽权重永久清零',
      wide: true,
      source: {
        file: 'deepspec/modeling/dspark/loss.py',
        symbol: 'build_eval_mask + _build_loss_weight_mask',
        snippet: `eval_mask = eval_mask.to(torch.int32).cumprod(dim=-1).bool()\nloss_weight_mask = eval_mask.float() * torch.exp(-pos / 4.0)`,
        bindings: [{ symbol: 'w_mask', shape: '[B, N, 7]', meaning: '模拟推理期前缀一旦拒绝后续全作废的真实有效区间' }],
      },
    });
    const l1Term = b.add({
      id: `${lossMod}/l1_ce`,
      parent: lossMod,
      kind: 'variable',
      tone: 'green',
      role: '0.9·L1 + 0.1·CE',
      title: '总变差 L1 分布对齐与交叉熵',
      tensorName: 'L_dist',
      shapeLatex: axV('\\text{标量}'),
      mathLatex: [
        `\\mathcal{L}_{\\mathrm{dist}} = 0.9\\,\\big\\langle w,\\,\\|P_{\\mathrm{draft}}-P_{\\mathrm{target}}\\|_1\\big\\rangle + 0.1\\,\\big\\langle w,\\,\\operatorname{CE}\\big\\rangle`,
      ],
      wide: true,
      source: {
        file: 'deepspec/modeling/dspark/loss.py',
        symbol: '_compute_local_l1_term',
        snippet: `l1_dist = (draft_probs - target_probs).abs().sum(dim=-1)`,
        bindings: [{ symbol: 'L_dist', shape: '标量', meaning: '最小化 L1 等价于直接最大化理论拒绝采样通过率 1 - 0.5·L1' }],
      },
    });
    const alphaDet = b.add({
      id: `${lossMod}/alpha_sg`,
      parent: lossMod,
      kind: 'variable',
      tone: 'neutral',
      role: '⛔ .detach()',
      title: '自蒸馏理论接受率真值 (停止梯度)',
      tensorName: 'α_star',
      shapeLatex: sDims(axB('B'), axT('N'), axT(7)),
      mathLatex: [`\\alpha^*_{n,k} = \\operatorname{sg}\\!\\Big[\\operatorname{clamp}\\!\\big(1 - \\tfrac{1}{2}\\|P_{\\mathrm{draft}}-P_{\\mathrm{target}}\\|_1,\\,0,\\,1\\big)\\Big]`],
      insight: '必须 .detach() 截断梯度，否则置信度误差会反向把草稿词表分布故意拉差',
      wide: true,
      stopGrad: true,
      source: {
        file: 'deepspec/modeling/dspark/loss.py',
        symbol: 'accept_rate_3d.detach()',
        snippet: `accept_rate_3d = (1.0 - 0.5 * (draft_probs - target_probs).abs().sum(dim=-1)).clamp_(0.0, 1.0)\nconfidence_targets = accept_rate_3d.detach()`,
        bindings: [{ symbol: 'α_star', shape: '[B, N, 7]', meaning: '精确解析真值，无需在线跑采样即可监督置信度头' }],
      },
    });
    const bceTerm = b.add({
      id: `${lossMod}/bce`,
      parent: lossMod,
      kind: 'variable',
      tone: 'purple',
      role: '1.0·BCE',
      title: '置信度二元交叉熵损失',
      tensorName: 'L_conf',
      shapeLatex: axV('\\text{标量}'),
      mathLatex: [`\\mathcal{L}_{\\mathrm{conf}} = 1.0\\,\\big\\langle w,\\,\\operatorname{BCEWithLogits}(\\hat{\\eta},\\,\\alpha^*)\\big\\rangle`],
      wide: true,
      source: {
        file: 'deepspec/modeling/dspark/loss.py',
        symbol: 'F.binary_cross_entropy_with_logits',
        snippet: `bce = F.binary_cross_entropy_with_logits(confidence_logits, confidence_targets, reduction="none")`,
        bindings: [{ symbol: 'L_conf', shape: '标量', meaning: '训练 AcceptRatePredictor 准确预判各槽位存活概率' }],
      },
    });
    const sumL = b.add({
      id: `${lossMod}/out`,
      parent: lossMod,
      kind: 'operator',
      operatorSymbol: '+',
      tone: 'blue',
      role: '总损失汇总',
      title: '加权总损失 backward()',
      tensorName: 'L_total',
      shapeLatex: axV('\\text{标量}'),
      mathLatex: [`\\mathcal{L}_{\\mathrm{total}} = \\mathcal{L}_{\\mathrm{dist}} + \\mathcal{L}_{\\mathrm{conf}}`],
      source: {
        file: 'deepspec/modeling/dspark/loss.py',
        symbol: '_build_loss',
        snippet: `return (0.1 * ce_loss + 0.9 * l1_loss + 1.0 * confidence_loss) * world_size`,
        bindings: [{ symbol: 'L_total', shape: '标量', meaning: '反向传播起点' }],
      },
    });
    b.connect(seqIdsExit, wMask);
    b.connect(anchorsExit, wMask);
    b.connect(wMask, l1Term);
    b.connect(pDraftExit, l1Term);
    b.connect(pTargetExit, l1Term);
    b.connect(pDraftExit, alphaDet);
    b.connect(pTargetExit, alphaDet);
    b.connect(wMask, bceTerm);
    b.connect(alphaDet, bceTerm);
    b.connect(etaExit, bceTerm);
    b.connect(l1Term, sumL);
    b.connect(bceTerm, sumL);
  }

  return {
    id: `training_${preset.id}_l${options.activeLayer ?? 0}_u${options.unroll5Layers ? 1 : 0}`,
    mode: 'training',
    title: 'DSpark 训练全链路架构',
    subtitle: `${preset.label} · 点击模块右侧 › 原地逐层展开算子与变量维度`,
    items: b.items,
    links: b.links,
    roots: b.roots,
  };
}

// ============================================================================
// 2. BUILD COMPLETE INFERENCE HIERARCHICAL MODEL
// ============================================================================

export function buildDsparkInferenceModel(
  preset: DsparkModelPreset,
  options: BuildGraphOptions = {}
): DsparkTensorModel {
  const b = new GraphBuilder();
  const D = preset.hiddenSize;
  const V = preset.vocabSize;
  const r = preset.markovRank;
  const Hkv = preset.numKeyValueHeads;
  const dh = preset.headDim;
  const K = preset.targetLayerIds.length;
  const layerIdsStr = preset.targetLayerIds.join(',');
  const markovStep = Math.max(0, Math.min(6, options.markovStep ?? 0));

  // 1. Target Prefill / Incremental Feature Handover (evaluator.py)
  const tgtCtx = b.add({
    id: 'inf/target_ctx',
    kind: 'module',
    tone: 'blue',
    role: '❄️ Target 特征源',
    title: 'Target 预填充与增量 5 层特征',
    tensorName: 'H_ctx',
    shapeLatex: sDims(axB(1), axT('T_c'), axD(K * D)),
    mathLatex: [`H_{\\mathrm{ctx}} = \\operatorname{concat}_{-1}\\!\\big(H_{\\mathrm{tgt}}^{(${layerIdsStr})}\\big)`],
    frozen: true,
    source: {
      file: 'deepspec/eval/dspark/evaluator.py',
      symbol: 'Qwen3DSparkEvaluator._init_context / _update',
      snippet: `return SimpleNamespace(
    past_key_values_draft=DynamicCache(),
    target_hidden_states=extract_context_feature(
        initial_output.hidden_states, self.draft_model.target_layer_ids
    ),
)`,
      bindings: [
        { symbol: 'H_ctx', shape: `[1, T_c, ${K * D}]`, meaning: '首轮 T_c 为 Prompt 全长，后续每轮仅为刚确认的 τ 个新增词' },
        { symbol: 'x_start', shape: '[1]', meaning: '当前已确认序列末尾锚点词 output_ids[:, start]' },
      ],
    },
  });
  let xStartExit = '';
  let hCtxInfExit = '';
  {
    const anchorIn = b.add({
      id: `${tgtCtx}/x_start`,
      parent: tgtCtx,
      kind: 'variable',
      tone: 'blue',
      role: '当前锚点',
      title: 'output_ids[:, start] 起点词',
      tensorName: 'x_start',
      shapeLatex: sDims(axB(1), axT(1)),
      mathLatex: [`x_{\\mathrm{start}} = \\mathrm{output\\_ids}[0,\\,s]`],
      source: {
        file: 'deepspec/eval/dspark/evaluator.py',
        symbol: 'output_ids[:, start]',
        snippet: `draft_input_ids[:, 0] = output_ids[:, start]`,
        bindings: [{ symbol: 'x_start', shape: '[1]', meaning: '已知真实锚点词，同时作为草稿槽 0 与 Markov 初始前驱词' }],
      },
    });
    const tap5 = b.add({
      id: `${tgtCtx}/h_ctx`,
      parent: tgtCtx,
      kind: 'variable',
      tone: 'blue',
      role: '❄️ 5层特征拼接',
      title: `extract_context_feature ([${layerIdsStr}])`,
      tensorName: 'H_ctx',
      shapeLatex: sDims(axB(1), axT('T_c'), axD(K * D)),
      mathLatex: [`H_{\\mathrm{ctx}} = \\operatorname{concat}_{-1}\\!\\big(H_{\\mathrm{tgt}}^{(l)}\\;\\big|\\;l\\in\\{${layerIdsStr}\\}\\big)`],
      wide: true,
      frozen: true,
      source: {
        file: 'deepspec/eval/dspark/draft_ops.py',
        symbol: 'extract_context_feature',
        snippet: `selected = [hidden_states[idx + 1] for idx in target_layer_ids]\nreturn torch.cat(selected, dim=-1)`,
        bindings: [{ symbol: 'H_ctx', shape: `[1, T_c, ${K * D}]`, meaning: '增量上下文跨深度特征' }],
      },
    });
    xStartExit = anchorIn;
    hCtxInfExit = tap5;
  }

  // 2. Single-Block Noise Input & Frozen Embedding
  const noiseInf = b.add({
    id: 'inf/noise_embed',
    kind: 'module',
    tone: 'neutral',
    role: '❄️ 冻结嵌入',
    title: '单块草稿输入 [x_start, MASK×6]',
    tensorName: 'X_noise',
    shapeLatex: sDims(axB(1), axT(7), axD(D)),
    mathLatex: [`X_{\\mathrm{noise}} = W_E^{\\mathrm{frozen}}\\big([x_{\\mathrm{start}},\\,\\langle\\mathrm{M}\\rangle\\times 6]\\big)`],
    frozen: true,
    source: {
      file: 'deepspec/eval/dspark/evaluator.py',
      symbol: 'Qwen3DSparkEvaluator._propose',
      snippet: `draft_input_ids = torch.full((1, 7), mask_token_id)\ndraft_input_ids[:, 0] = output_ids[:, start]\nnoise_embedding = model.embed_tokens(draft_input_ids)`,
      bindings: [{ symbol: 'X_noise', shape: `[1, 7, ${D}]`, meaning: '单块 7 槽并行草稿输入嵌入 (pos = s..s+6)' }],
    },
  });
  let xNoiseInfExit = '';
  {
    const ids = b.add({
      id: `${noiseInf}/ids`,
      parent: noiseInf,
      kind: 'variable',
      tone: 'neutral',
      role: '7 槽构造',
      title: '拼接锚点与 6 个掩码占位符',
      tensorName: 'I_draft',
      shapeLatex: sDims(axB(1), axT(7)),
      mathLatex: [`I_{\\mathrm{draft}} = [x_{\\mathrm{start}},\\,\\langle\\mathrm{M}\\rangle,\\dots,\\langle\\mathrm{M}\\rangle],\\;\\; \\mathrm{pos}=s+[0..6]`],
      wide: true,
      source: {
        file: 'deepspec/eval/dspark/evaluator.py',
        symbol: 'draft_input_ids & draft_position_ids',
        snippet: `draft_position_ids = torch.arange(start, start + 7, device=device).unsqueeze(0)`,
        bindings: [{ symbol: 'I_draft', shape: '[1, 7]', meaning: '一次并行猜测未来 7 个位置' }],
      },
    });
    const emb = b.add({
      id: `${noiseInf}/out`,
      parent: noiseInf,
      kind: 'variable',
      tone: 'blue',
      role: '❄️ 共享 W_E',
      title: 'embed_tokens 冻结词嵌入查表',
      tensorName: 'X_noise',
      shapeLatex: sDims(axB(1), axT(7), axD(D)),
      mathLatex: [`X_{\\mathrm{noise}} = W_E^{\\mathrm{frozen}}[I_{\\mathrm{draft}}]`],
      frozen: true,
      source: {
        file: 'deepspec/eval/dspark/draft_ops.py',
        symbol: 'model.embed_tokens(draft_input_ids)',
        snippet: `noise_embedding = model.embed_tokens(draft_input_ids)`,
        bindings: [{ symbol: 'X_noise', shape: `[1, 7, ${D}]`, meaning: 'Layer 0 草稿隐藏流起点' }],
      },
    });
    b.connect(xStartExit, ids);
    b.connect(ids, emb);
    xNoiseInfExit = emb;
  }

  // 3. Context Fusion Bus (fc + hidden_norm)
  const ctxBusInf = b.add({
    id: 'inf/context_bus',
    kind: 'module',
    tone: 'amber',
    role: '只读融合母线',
    title: '上下文降维母线 (fc + hidden_norm)',
    tensorName: 'C_target',
    shapeLatex: sDims(axB(1), axT('T_c'), axD(D)),
    mathLatex: [`C_{\\mathrm{target}} = \\operatorname{RMSNorm}\\big(H_{\\mathrm{ctx}}\\,W_{\\mathrm{fc}}\\big)`],
    source: {
      file: 'deepspec/modeling/dspark/qwen3/modeling.py',
      symbol: 'self.hidden_norm(self.fc(target_hidden_states))',
      snippet: `target_hidden_states = self.hidden_norm(self.fc(target_hidden_states))`,
      bindings: [{ symbol: 'C_target', shape: `[1, T_c, ${D}]`, meaning: '仅对本轮新增 T_c 词降维一次，并联广播至 5 层 K/V' }],
    },
  });
  let cTargetInfExit = '';
  {
    const fcNode = b.add({
      id: `${ctxBusInf}/fc`,
      parent: ctxBusInf,
      kind: 'variable',
      tone: 'amber',
      role: '5D → D 投影',
      title: '线性融合五层特征',
      tensorName: 'C_raw',
      shapeLatex: sDims(axB(1), axT('T_c'), axD(D)),
      mathLatex: [`C_{\\mathrm{raw}} = H_{\\mathrm{ctx}}\\,W_{\\mathrm{fc}},\\quad [1,T_c,${axD(K * D)}]\\to[1,T_c,${axD(D)}]`],
      wide: true,
      source: {
        file: 'deepspec/modeling/dspark/qwen3/modeling.py',
        symbol: 'self.fc',
        snippet: `c_raw = self.fc(target_hidden_states)`,
        bindings: [{ symbol: 'C_raw', shape: `[1, T_c, ${D}]`, meaning: '跨层上下文压缩态' }],
      },
    });
    const normNode = b.add({
      id: `${ctxBusInf}/out`,
      parent: ctxBusInf,
      kind: 'variable',
      tone: 'amber',
      role: 'RMSNorm',
      title: 'hidden_norm 母线归一化',
      tensorName: 'C_target',
      shapeLatex: sDims(axB(1), axT('T_c'), axD(D)),
      mathLatex: [`C_{\\mathrm{target}} = \\operatorname{RMSNorm}(C_{\\mathrm{raw}})`],
      source: {
        file: 'deepspec/modeling/dspark/qwen3/modeling.py',
        symbol: 'self.hidden_norm',
        snippet: `target_hidden_states = self.hidden_norm(c_raw)`,
        bindings: [{ symbol: 'C_target', shape: `[1, T_c, ${D}]`, meaning: '只读并联喂入 5 层注意力 K/V' }],
      },
    });
    b.connect(hCtxInfExit, fcNode);
    b.connect(fcNode, normNode);
    cTargetInfExit = normNode;
  }

  // 4. 5x Qwen3DSparkDecoderLayer + immediate DraftCache.crop(start)
  const { exitId: hBlockExit } = buildFiveLayerBackboneModule(
    b,
    'inf/backbone',
    preset,
    'inference',
    options,
    xNoiseInfExit,
    cTargetInfExit
  );

  // 5. Frozen Shared LM Head Base Logits
  const baseLm = b.add({
    id: 'inf/base_logits',
    kind: 'variable',
    tone: 'neutral',
    role: '❄️ 共享 LM Head',
    title: '并行基底词表分数 compute_logits',
    tensorName: 'Z_base',
    shapeLatex: sDims(axB(1), axT(7), axV(V)),
    mathLatex: [`Z_{\\mathrm{base}} = H_{\\mathrm{block}}\\,\\big(W_{\\mathrm{lm}}^{\\mathrm{frozen}}\\big)^\\top`],
    frozen: true,
    source: {
      file: 'deepspec/eval/dspark/draft_ops.py',
      symbol: 'model.compute_logits(proposal_hidden_states)',
      snippet: `base_draft_logits = model.compute_logits(proposal_hidden_states)`,
      bindings: [{ symbol: 'Z_base', shape: `[1, 7, ${V}]`, meaning: '7 槽一次性矩阵乘完，后续循环仅做 O(1) 切片相加' }],
    },
  });
  b.connect(hBlockExit, baseLm);

  // 6. VanillaMarkov 7-Step Low-Rank Loop (Repeat x7!)
  const markovInf = b.add({
    id: 'inf/markov_loop',
    kind: 'module',
    tone: 'purple',
    role: '循环 ×7',
    title: `VanillaMarkov 7 步低秩采样 (r=${r})`,
    tensorName: 'x_draft',
    shapeLatex: sDims(axB(1), axT(7)),
    mathLatex: [`z_k = Z_{\\mathrm{base},k} + W_1[\\hat{x}_{k-1}]\\,W_2,\\quad \\hat{x}_k\\sim\\operatorname{Sample}(z_k)`],
    repeat: {
      count: 7,
      unit: '步',
      activeIndex: markovStep,
      summary: '不重跑 Transformer 主干，仅做 7 步 256 维低秩查表与采样',
    },
    source: {
      file: 'deepspec/modeling/dspark/markov_head.py',
      symbol: 'VanillaMarkov.sample_block_tokens',
      snippet: `prev_token_ids = anchor_token_ids
for step_idx in range(7):
    prev_emb = self.markov_w1(prev_token_ids)
    step_logits = base_logits[:, step_idx, :] + self.markov_w2(prev_emb)
    next_token_ids = sample_tokens(step_logits, temperature=temperature)
    prev_token_ids = next_token_ids`,
      bindings: [
        { symbol: 'x_draft', shape: '[1, 7]', meaning: '语法连贯的 7 个候选草稿 Token' },
        { symbol: 'E_prev', shape: `[1, 7, ${r}]`, meaning: '各步前驱嵌入，直接复用于置信度打分头' },
      ],
    },
  });
  let xDraftExit = '';
  let qDraftExit = '';
  let ePrevInfExit = '';
  {
    const w1Step = b.add({
      id: `${markovInf}/w1`,
      parent: markovInf,
      kind: 'variable',
      tone: 'purple',
      role: `步 k=${markovStep} 查表`,
      title: `markov_w1 前驱低秩嵌入 (r=${r})`,
      tensorName: 'E_prev',
      shapeLatex: sDims(axB(1), axD(r)),
      mathLatex: [
        markovStep === 0
          ? `e_{-1} = W_1[x_{\\mathrm{start}}] \\in \\mathbb{R}^{${r}}`
          : `e_{${markovStep - 1}} = W_1[\\hat{x}_{${markovStep - 1}}] \\in \\mathbb{R}^{${r}}`,
      ],
      source: {
        file: 'deepspec/modeling/dspark/markov_head.py',
        symbol: 'self.markov_w1(prev_token_ids)',
        snippet: `prev_emb = self.markov_w1(prev_token_ids)`,
        bindings: [{ symbol: 'e_{k-1}', shape: `[1, ${r}]`, meaning: 'O(1) 嵌入表读取' }],
      },
    });
    const w2Step = b.add({
      id: `${markovInf}/w2`,
      parent: markovInf,
      kind: 'variable',
      tone: 'purple',
      role: '转移偏置',
      title: 'markov_w2 投影至词表偏置',
      tensorName: 'Δz_k',
      shapeLatex: sDims(axB(1), axV(V)),
      mathLatex: [`\\Delta z_{${markovStep}} = e_{${markovStep - 1}}\\,W_2,\\quad [1,${axD(r)}]\\to[1,${axV(V)}]`],
      wide: true,
      source: {
        file: 'deepspec/modeling/dspark/markov_head.py',
        symbol: 'self.markov_w2(prev_emb)',
        snippet: `markov_bias = self.markov_w2(prev_emb)`,
        bindings: [{ symbol: 'Δz_k', shape: `[1, ${V}]`, meaning: '前一位实际采样词对当前位词表的转移修正' }],
      },
    });
    const addStep = b.add({
      id: `${markovInf}/add`,
      parent: markovInf,
      kind: 'operator',
      operatorSymbol: '+',
      tone: 'purple',
      role: '分数相加',
      title: '叠加基底分数与转移偏置',
      tensorName: 'z_k',
      shapeLatex: sDims(axB(1), axV(V)),
      mathLatex: [`z_{${markovStep}} = Z_{\\mathrm{base},\\,${markovStep}} + \\Delta z_{${markovStep}}`],
      source: {
        file: 'deepspec/modeling/dspark/markov_head.py',
        symbol: 'base_logits[:, step_idx, :] + markov_bias',
        snippet: `step_logits = base_logits[:, step_idx, :] + markov_bias`,
        bindings: [{ symbol: 'z_k', shape: `[1, ${V}]`, meaning: `第 ${markovStep} 槽条件词表分数` }],
      },
    });
    const sampleOut = b.add({
      id: `${markovInf}/out`,
      parent: markovInf,
      kind: 'variable',
      tone: 'green',
      role: '逐步采样',
      title: '采样当前槽草稿词并回传下一步',
      tensorName: 'x_draft',
      shapeLatex: sDims(axB(1), axT(7)),
      mathLatex: [`q_{${markovStep}} = \\operatorname{softmax}(z_{${markovStep}}/T),\\quad \\hat{x}_{${markovStep}} \\sim \\operatorname{Sample}(q_{${markovStep}})`],
      wide: true,
      source: {
        file: 'deepspec/modeling/dspark/markov_head.py',
        symbol: 'sample_tokens',
        snippet: `next_token_ids = sample_tokens(step_logits.unsqueeze(1), temperature=temperature).squeeze(1)`,
        bindings: [{ symbol: 'x_draft, q_draft', shape: `[1, 7], [1, 7, ${V}]`, meaning: '7 步汇总成候选草稿序列与草稿概率分布' }],
      },
    });
    b.connect(xStartExit, w1Step);
    b.connect(w1Step, w2Step);
    b.connect(baseLm, addStep);
    b.connect(w2Step, addStep);
    b.connect(addStep, sampleOut);
    xDraftExit = sampleOut;
    qDraftExit = sampleOut;
    ePrevInfExit = w1Step;
  }

  // 7. AcceptRatePredictor & Dynamic Prefix Truncation (draft_ops.py)
  const confInf = b.add({
    id: 'inf/conf_cut',
    kind: 'module',
    tone: 'green',
    role: '动态前缀截断',
    title: 'AcceptRatePredictor 与置信度截断',
    tensorName: 'I_verify',
    shapeLatex: sDims(axB(1), axT('m\\!+\\!1')),
    mathLatex: [`\\hat{c}_k = \\sigma\\big([h_k\\,\\|\\,e_{k-1}]w_c+b\\big),\\;\\; m=\\min\\{k:\\hat{c}_k < \\tau_{\\mathrm{thr}}\\` + `}`],
    source: {
      file: 'deepspec/eval/dspark/draft_ops.py',
      symbol: '_confident_prefix_length',
      snippet: `features = torch.cat([proposal_hidden_states, prev_embeddings], dim=-1)
confidence_probs = confidence_head(features).sigmoid()
below = confidence_probs < threshold`,
      bindings: [{ symbol: 'I_verify', shape: '[1, m+1]', meaning: '遇到首个低置信槽即砍掉尾部，节省 Target 验证窗口算力' }],
    },
  });
  let verifyIdsExit = '';
  {
    const cScore = b.add({
      id: `${confInf}/score`,
      parent: confInf,
      kind: 'variable',
      tone: 'green',
      role: '存活率打分',
      title: '拼接 [H_block || E_prev] 预测单步通过率',
      tensorName: 'c_prob',
      shapeLatex: sDims(axB(1), axT(7)),
      mathLatex: [`\\hat{c}_{0:7} = \\sigma\\!\\big(\\operatorname{concat}_{-1}(H_{\\mathrm{block}},\\,E_{\\mathrm{prev}})\\,w_{\\mathrm{conf}} + b_{\\mathrm{conf}}\\big)`],
      wide: true,
      source: {
        file: 'deepspec/eval/dspark/draft_ops.py',
        symbol: '_predict_confidence_logits',
        snippet: `confidence_logits = model.predict_confidence_step(proposal_hidden_states, prev_token_ids)`,
        bindings: [{ symbol: 'c_prob', shape: '[1, 7]', meaning: '各草稿槽位预期通过概率' }],
      },
    });
    const cutIds = b.add({
      id: `${confInf}/out`,
      parent: confInf,
      kind: 'variable',
      tone: 'amber',
      role: '前缀截断',
      title: '_confident_prefix_length 组装送检序列',
      tensorName: 'I_verify',
      shapeLatex: sDims(axB(1), axT('m\\!+\\!1')),
      mathLatex: [`m = \\min\\big(\\{k\\in[0,6] : \\hat{c}_k < \\tau_{\\mathrm{thr}}\\}\\cup\\{7\\}\\big),\\;\\; I_{\\mathrm{verify}} = [x_{\\mathrm{start}},\\,\\hat{x}_{0:m}]`],
      wide: true,
      source: {
        file: 'deepspec/eval/dspark/draft_ops.py',
        symbol: '_confident_prefix_length',
        snippet: `verify_input_ids = torch.cat([anchor, sampled_tokens[:, :m]], dim=1)`,
        bindings: [{ symbol: 'I_verify', shape: '[1, m+1]', meaning: '长度 1..8 的动态送检输入' }],
      },
    });
    b.connect(hBlockExit, cScore);
    b.connect(ePrevInfExit, cScore);
    b.connect(xStartExit, cutIds);
    b.connect(xDraftExit, cutIds);
    b.connect(cScore, cutIds);
    verifyIdsExit = cutIds;
  }

  // 8. Target Parallel Verification & Lossless Residual Sampling (base_evaluator.py)
  const verifyMod = b.add({
    id: 'inf/target_verify',
    kind: 'module',
    tone: 'blue',
    role: '❄️ 无损拒绝采样',
    title: 'Target 单次并行核验与残差采样',
    tensorName: 'y_commit',
    shapeLatex: sDims(axB(1), axT('\\tau')),
    mathLatex: [`\\alpha_k = \\min\\!\\big(1,\\,\\tfrac{P_{\\mathrm{tgt},k}(\\hat{x}_k)}{q_k(\\hat{x}_k)}\\big),\\;\\; x^\\star\\sim (P_a - q_a)_+`],
    frozen: true,
    source: {
      file: 'deepspec/eval/base_evaluator.py',
      symbol: 'verify_draft_tokens + sample_residual',
      snippet: `target_output = target_model(input_ids=verify_input_ids, past_key_values=past_key_values_target, output_hidden_states=True)
accept_prob = torch.clamp(selected_target_probs / selected_draft_probs, max=1.0)
if accepted < m:
    next_token = sample_residual(target_probs[:, accepted], draft_probs[:, accepted])
else:
    next_token = sample_from_probs(target_probs[:, -1])`,
      bindings: [
        { symbol: 'y_commit', shape: '[1, τ = a+1]', meaning: '单轮无损确认推进 1..8 个真实 Token' },
      ],
    },
  });
  let yCommitExit = '';
  let hVerifiedExit = '';
  {
    const tgtFwd = b.add({
      id: `${verifyMod}/tgt_fwd`,
      parent: verifyMod,
      kind: 'variable',
      tone: 'blue',
      role: '❄️ 单次并行前向',
      title: 'target_model(I_verify) 求概率与全层特征',
      tensorName: 'P_tgt, H_ver',
      shapeLatex: sDims(axB(1), axT('m\\!+\\!1'), axV(V)),
      mathLatex: [`P_{\\mathrm{tgt}},\\,H_{\\mathrm{ver}} = \\operatorname{Target}\\big(I_{\\mathrm{verify}},\\,\\mathcal{C}_{\\mathrm{target}}\\big)`],
      wide: true,
      frozen: true,
      source: {
        file: 'deepspec/eval/base_evaluator.py',
        symbol: 'target_model(verify_input_ids)',
        snippet: `target_output = target_model(input_ids=proposal.verify_input_ids, past_key_values=past_key_values_target, output_hidden_states=True)`,
        bindings: [{ symbol: 'P_tgt', shape: `[1, m+1, ${V}]`, meaning: '一次前向同时拿到核验概率与下一轮所需的 5 层特征' }],
      },
    });
    const prefixCheck = b.add({
      id: `${verifyMod}/accept_len`,
      parent: verifyMod,
      kind: 'variable',
      tone: 'green',
      role: '前缀拒绝判据',
      title: 'min(1, p/q) 与 cumprod 连续通过长度 a',
      tensorName: 'a',
      shapeLatex: axT('0\\le a\\le m'),
      mathLatex: [`\\alpha_k = \\min\\!\\Big(1,\\,\\frac{P_{\\mathrm{tgt},k}(\\hat{x}_k)}{q_k(\\hat{x}_k)}\\Big),\\quad a = \\sum_{k=0}^{m-1}\\prod_{j=0}^k \\mathbf{1}[u_j < \\alpha_j]`],
      wide: true,
      source: {
        file: 'deepspec/eval/base_evaluator.py',
        symbol: 'accept_prefix_mask',
        snippet: `accept_prefix_mask = (torch.rand_like(accept_prob) < accept_prob).to(torch.int64).cumprod(dim=1)`,
        bindings: [{ symbol: 'a', shape: '标量 0..m', meaning: '连续通过的草稿词个数' }],
      },
    });
    const nextTok = b.add({
      id: `${verifyMod}/out`,
      parent: verifyMod,
      kind: 'variable',
      tone: 'amber',
      role: '残差纠偏 / Bonus',
      title: 'sample_residual 纠偏或末位免费 Bonus 词',
      tensorName: 'y_commit',
      shapeLatex: sDims(axB(1), axT('\\tau\\!=\\!a\\!+\\!1')),
      mathLatex: [
        `x^\\star \\sim \\begin{cases}\\operatorname{norm}(\\max(0,\\,P_{\\mathrm{tgt},a}-q_a)) & a < m \\\\ P_{\\mathrm{tgt},m} & a = m\\end{cases},\\quad y_{0:\\tau}=[\\hat{x}_{0:a},\\,x^\\star]`,
      ],
      wide: true,
      source: {
        file: 'deepspec/utils/sampling.py',
        symbol: 'sample_residual',
        snippet: `residual = torch.clamp(target_probs - draft_probs, min=0.0)\nresidual = residual / residual.sum(dim=-1, keepdim=True)`,
        bindings: [{ symbol: 'y_commit', shape: '[1, τ]', meaning: '严格保持输出分布与纯 Target 解码 100% 无损一致' }],
      },
    });
    b.connect(verifyIdsExit, tgtFwd);
    b.connect(tgtFwd, prefixCheck);
    b.connect(qDraftExit, prefixCheck);
    b.connect(tgtFwd, nextTok);
    b.connect(qDraftExit, nextTok);
    b.connect(prefixCheck, nextTok);
    yCommitExit = nextTok;
    hVerifiedExit = tgtFwd;
  }

  // 9. TargetCache Crop & Next-Round Incremental Context Handover
  const syncMod = b.add({
    id: 'inf/cache_sync',
    kind: 'module',
    tone: 'amber',
    role: '↻ 缓存裁剪闭环',
    title: 'TargetCache.crop 与下轮增量切片',
    tensorName: 'H_ctx_next',
    shapeLatex: sDims(axB(1), axT('\\tau'), axD(K * D)),
    mathLatex: [`s' = s + \\tau,\\;\\; \\mathcal{C}_{\\mathrm{target}}.\\operatorname{crop}(s'),\\;\\; H_{\\mathrm{ctx}}^{\\mathrm{next}} = H_{\\mathrm{ver}}[:,:\\tau]`],
    source: {
      file: 'deepspec/eval/base_evaluator.py',
      symbol: 'past_key_values_target.crop(start) + _update',
      snippet: `start += accepted_draft_tokens + 1
past_key_values_target.crop(start)
context.target_hidden_states = verified_target_hidden[:, : accepted_draft_tokens + 1, :]`,
      bindings: [
        { symbol: 'C_target.crop', shape: `[1, ${Hkv}, s', ${dh}]`, meaning: '裁除被拒草稿留在 Target 缓存尾部的无效 KV' },
        { symbol: 'H_ctx_next', shape: `[1, τ, ${K * D}]`, meaning: '仅把刚确认的 τ 个新词 5 层特征交接给下一轮 Drafter' },
      ],
    },
  });
  let syncExit = '';
  {
    const tgtCrop = b.add({
      id: `${syncMod}/tgt_crop`,
      parent: syncMod,
      kind: 'variable',
      tone: 'amber',
      role: 'Target 缓存回退',
      title: 'past_key_values_target.crop(s + τ)',
      tensorName: 'C_tgt_crop',
      shapeLatex: sDims(axB(1), axH(Hkv), axT('s+m+1\\to s+\\tau'), axD(dh)),
      mathLatex: [`\\mathcal{C}_{\\mathrm{target}} \\leftarrow \\mathcal{C}_{\\mathrm{target}}[:,\\,:,\\,:s+\\tau,\\,:]`],
      wide: true,
      source: {
        file: 'deepspec/eval/base_evaluator.py',
        symbol: 'past_key_values_target.crop(start)',
        snippet: `past_key_values_target.crop(start)`,
        bindings: [{ symbol: 'C_tgt_crop', shape: `[1, ${Hkv}, s+τ, ${dh}]`, meaning: '清除 m+1 - τ 个被拒绝验证槽的 KV' }],
      },
    });
    const sliceNext = b.add({
      id: `${syncMod}/out`,
      parent: syncMod,
      kind: 'variable',
      tone: 'blue',
      role: '增量特征回写',
      title: '截取前 τ 位已验证特征交接下一轮',
      tensorName: 'H_ctx_next',
      shapeLatex: sDims(axB(1), axT('\\tau'), axD(K * D)),
      mathLatex: [`H_{\\mathrm{ctx}}^{\\mathrm{next}} = H_{\\mathrm{ver}}[:,\\,:\\tau,\\,:],\\quad x_{\\mathrm{start}}' = x^\\star`],
      wide: true,
      source: {
        file: 'deepspec/eval/dspark/evaluator.py',
        symbol: 'Qwen3DSparkEvaluator._update',
        snippet: `context.target_hidden_states = verified_target_hidden[:, : accepted_draft_tokens + 1, :]`,
        bindings: [{ symbol: 'H_ctx_next', shape: `[1, τ, ${K * D}]`, meaning: '下一轮草稿前向只需喂入这 τ 个增量位置' }],
      },
    });
    b.connect(yCommitExit, tgtCrop);
    b.connect(hVerifiedExit, sliceNext);
    b.connect(yCommitExit, sliceNext);
    syncExit = sliceNext;
  }

  // Round-closing back-edge (rendered cleanly up the left outer loop!)
  b.connect(syncExit, xStartExit, { isCycleBack: true, label: '下一轮 s ← s + τ' });

  return {
    id: `inference_${preset.id}_l${options.activeLayer ?? 0}_u${options.unroll5Layers ? 1 : 0}_m${markovStep}`,
    mode: 'inference',
    title: 'DSpark 推理闭环架构',
    subtitle: `${preset.label} · 点击模块右侧 › 原地逐层展开算子与变量维度`,
    items: b.items,
    links: b.links,
    roots: b.roots,
  };
}

// ============================================================================
// 3. DESCENDANTS, DEPENDENCY TRACING & SUGIYAMA HIERARCHICAL AUTO-LAYOUT
// ============================================================================

export function getDescendants(model: DsparkTensorModel, id: string): Set<string> {
  const result = new Set<string>([id]);
  const item = model.items.get(id);
  for (const child of item?.children ?? []) {
    for (const d of getDescendants(model, child)) result.add(d);
  }
  return result;
}

export function getAncestorChain(model: DsparkTensorModel, id: string | null): DsparkTensorItem[] {
  const chain: DsparkTensorItem[] = [];
  let cur = id ? model.items.get(id) : undefined;
  while (cur) {
    chain.unshift(cur);
    cur = cur.parent ? model.items.get(cur.parent) : undefined;
  }
  return chain;
}

export function traceDsparkDependencies(model: DsparkTensorModel, selectedId: string | null) {
  const upstream = new Set<string>();
  const downstream = new Set<string>();
  const activeLinks = new Set<string>();
  if (!selectedId || !model.items.has(selectedId)) return { upstream, downstream, activeLinks };

  const seeds = getDescendants(model, selectedId);
  const walk = (dir: 'up' | 'down') => {
    const queue = [...seeds];
    const seen = new Set(queue);
    const bucket = dir === 'up' ? upstream : downstream;
    while (queue.length > 0) {
      const cur = queue.shift()!;
      for (const link of model.links) {
        if (link.isCycleBack) continue;
        if (dir === 'up' && link.target === cur) {
          activeLinks.add(link.id);
          if (!seen.has(link.source)) {
            seen.add(link.source);
            bucket.add(link.source);
            queue.push(link.source);
          }
        } else if (dir === 'down' && link.source === cur) {
          activeLinks.add(link.id);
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
  return { upstream, downstream, activeLinks };
}

function estimateLeafSize(item: DsparkTensorItem, isRootLevel: boolean): { width: number; height: number } {
  if (item.kind === 'operator') return { width: 48, height: 48 };
  if (isRootLevel) {
    // Sleek compact root cards with dedicated full-width title line (zero '...' truncation!)
    return {
      width: 344,
      height: item.repeat ? 116 : 98,
    };
  }
  if (item.kind === 'weight') {
    return { width: 284, height: 134 };
  }
  if (item.kind === 'module') {
    // Collapsed nested sub-module card inside an expanded parent
    return { width: 376, height: item.repeat ? 118 : 100 };
  }
  // Expanded variable card with KaTeX formula(s) & optional 1-line insight
  const lines = Math.max(1, item.mathLatex.length);
  const width = item.wide ? 444 : 372;
  const height = 114 + lines * 30 + (item.insight ? 24 : 0);
  return { width, height };
}

export function projectDsparkModel(
  model: DsparkTensorModel,
  expanded: Set<string>,
  selectedId: string | null,
  focusScopeId: string | null = null
): {
  nodes: DsparkFlowNode[];
  edges: DsparkFlowEdge[];
} {
  const rootScope: string | undefined =
    focusScopeId && model.items.get(focusScopeId)?.children?.length ? focusScopeId : undefined;
  const effectiveRoots = rootScope ? model.items.get(rootScope)!.children! : model.roots;

  const inScopeSet = new Set<string>();
  for (const r of effectiveRoots) {
    for (const d of getDescendants(model, r)) inScopeSet.add(d);
  }

  // Map every descendant in scope to its currently visible collapsed ancestor (or itself)
  const visibleFor = new Map<string, string>();
  const visibleSet = new Set<string>();
  const reveal = (id: string, collapsedAncestor?: string) => {
    const item = model.items.get(id);
    if (!item) return;
    const mapped = collapsedAncestor ?? id;
    visibleFor.set(id, mapped);
    if (!collapsedAncestor) visibleSet.add(id);
    const isOpen = !!item.children?.length && expanded.has(id);
    for (const child of item.children ?? []) {
      reveal(child, collapsedAncestor ?? (isOpen ? undefined : id));
    }
  };
  for (const r of effectiveRoots) reveal(r);

  const sizes = new Map<string, { width: number; height: number }>();
  const relPos = new Map<string, { x: number; y: number }>();
  const rankMap = new Map<string, number>();
  const scopeRightGutters = new Map<string, number>();

  const nearestDirectChild = (descendantId: string, scopeId?: string): string | undefined => {
    let cur = model.items.get(descendantId);
    while (cur && cur.parent !== scopeId) {
      if (cur.parent === rootScope && scopeId === rootScope) return cur.id;
      if (!cur.parent) return undefined;
      cur = model.items.get(cur.parent);
    }
    return cur?.id;
  };

  // Recursive bottom-up Sugiyama hierarchical DAG layout
  const layoutScope = (scopeId?: string): { width: number; height: number } => {
    const isTopCanvas = scopeId === rootScope;
    const children = scopeId ? (model.items.get(scopeId)?.children ?? []) : model.roots;

    for (const cid of children) {
      const cItem = model.items.get(cid)!;
      if (cItem.children?.length && expanded.has(cid)) {
        sizes.set(cid, layoutScope(cid));
      } else {
        sizes.set(cid, estimateLeafSize(cItem, isTopCanvas && !rootScope));
      }
    }

    // Build DAG edges among direct children of this scope (ignoring cycle-back edges)
    const childSet = new Set(children);
    const adj = new Map<string, string[]>(children.map((id) => [id, []]));
    const rev = new Map<string, string[]>(children.map((id) => [id, []]));
    const indeg = new Map<string, number>(children.map((id) => [id, 0]));
    const pairSeen = new Set<string>();

    for (const link of model.links) {
      if (link.isCycleBack) continue;
      if (!inScopeSet.has(link.source) || !inScopeSet.has(link.target)) continue;
      const a = nearestDirectChild(link.source, scopeId);
      const b = nearestDirectChild(link.target, scopeId);
      if (a && b && a !== b && childSet.has(a) && childSet.has(b)) {
        const key = `${a}->${b}`;
        if (!pairSeen.has(key)) {
          pairSeen.add(key);
          adj.get(a)!.push(b);
          rev.get(b)!.push(a);
          indeg.set(b, (indeg.get(b) ?? 0) + 1);
        }
      }
    }

    // Longest-path topological ranking
    const localRank = new Map<string, number>(children.map((id) => [id, 0]));
    const q = children.filter((id) => (indeg.get(id) ?? 0) === 0);
    const visited = new Set<string>();
    while (q.length > 0) {
      const u = q.shift()!;
      visited.add(u);
      for (const v of adj.get(u) ?? []) {
        localRank.set(v, Math.max(localRank.get(v) ?? 0, (localRank.get(u) ?? 0) + 1));
        indeg.set(v, (indeg.get(v) ?? 1) - 1);
        if (indeg.get(v) === 0) q.push(v);
      }
    }
    // Safety fallback for any unvisited nodes
    for (const id of children) {
      if (!visited.has(id)) localRank.set(id, 0);
      rankMap.set(id, localRank.get(id)!);
    }

    const maxRank = Math.max(0, ...children.map((id) => localRank.get(id) ?? 0));
    const rows: string[][] = Array.from({ length: maxRank + 1 }, () => []);
    children.forEach((id) => rows[localRank.get(id)!].push(id));

    // Count long-span skip edges in this scope so we reserve clean right-hand gutter space
    let skipCount = 0;
    for (const key of pairSeen) {
      const [a, b] = key.split('->');
      if (Math.abs((localRank.get(b) ?? 0) - (localRank.get(a) ?? 0)) >= 2) {
        skipCount++;
      }
    }
    scopeRightGutters.set(scopeId ?? '__root__', skipCount);

    const gapX = isTopCanvas ? 48 : 38;
    const gapY = isTopCanvas ? 44 : 48;
    const scopeItem = !isTopCanvas && scopeId ? model.items.get(scopeId) : undefined;
    const hasLoopGuide = !!scopeItem?.repeat && !scopeItem.repeat.unrolled;
    const padLeft = hasLoopGuide ? 58 : isTopCanvas ? 30 : 28;
    const padRight = (isTopCanvas ? 30 : 28) + (skipCount > 0 ? 44 + skipCount * 22 : 0) + (hasLoopGuide ? 32 : 0);
    const padTop = isTopCanvas ? 28 : scopeItem?.repeat ? 96 : 64;
    const padBottom = isTopCanvas ? 30 : hasLoopGuide ? 46 : 34;

    // 4-pass Sugiyama barycenter ordering to minimize wire crossings
    const orderIndex = new Map<string, number>(children.map((id, i) => [id, i]));
    const approxX = new Map<string, number>();
    const updateApproxX = () => {
      for (const row of rows) {
        let curX = 0;
        for (const id of row) {
          const w = sizes.get(id)!.width;
          approxX.set(id, curX + w / 2);
          curX += w + gapX;
        }
      }
    };
    updateApproxX();

    for (let iter = 0; iter < 4; iter++) {
      // Top-down sweep
      for (let r = 1; r <= maxRank; r++) {
        const bary = new Map<string, number>();
        for (const id of rows[r]) {
          const preds = rev.get(id) ?? [];
          if (preds.length > 0) {
            bary.set(id, preds.reduce((s, p) => s + (approxX.get(p) ?? 0), 0) / preds.length);
          } else {
            bary.set(id, approxX.get(id) ?? 0);
          }
        }
        rows[r].sort((a, b) => (bary.get(a)! - bary.get(b)!) || (orderIndex.get(a)! - orderIndex.get(b)!));
        updateApproxX();
      }
      // Bottom-up sweep
      for (let r = maxRank - 1; r >= 0; r--) {
        const bary = new Map<string, number>();
        for (const id of rows[r]) {
          const succs = adj.get(id) ?? [];
          if (succs.length > 0) {
            bary.set(id, succs.reduce((s, c) => s + (approxX.get(c) ?? 0), 0) / succs.length);
          } else {
            bary.set(id, approxX.get(id) ?? 0);
          }
        }
        rows[r].sort((a, b) => (bary.get(a)! - bary.get(b)!) || (orderIndex.get(a)! - orderIndex.get(b)!));
        updateApproxX();
      }
    }

    const maxRowWidth = Math.max(
      scopeItem?.repeat ? 468 : 260,
      ...rows.map((row) =>
        row.length ? row.reduce((sum, id) => sum + sizes.get(id)!.width, 0) + (row.length - 1) * gapX : 0
      )
    );

    let y = padTop;
    for (const row of rows) {
      if (!row.length) continue;
      const rowW = row.reduce((sum, id) => sum + sizes.get(id)!.width, 0) + (row.length - 1) * gapX;
      const rowH = Math.max(...row.map((id) => sizes.get(id)!.height));
      let x = padLeft + (maxRowWidth - rowW) / 2;
      for (const id of row) {
        const sz = sizes.get(id)!;
        // Vertically center smaller circular '+' operators with taller neighbor cards on the same row
        relPos.set(id, { x, y: y + (rowH - sz.height) / 2 });
        x += sz.width + gapX;
      }
      y += rowH + gapY;
    }

    const totalWidth = padLeft + maxRowWidth + padRight;
    const totalHeight = Math.max(120, y - gapY + padBottom);
    return { width: totalWidth, height: totalHeight };
  };

  layoutScope(rootScope);

  const absPos = (id: string): { x: number; y: number } => {
    const p = relPos.get(id) ?? { x: 0, y: 0 };
    const parentId = model.items.get(id)?.parent;
    if (!parentId || parentId === rootScope) return p;
    const origin = absPos(parentId);
    return { x: origin.x + p.x, y: origin.y + p.y };
  };

  // Compute ports & visible projected edges
  const inputsMap = new Map<string, DsparkPort[]>();
  const outputsMap = new Map<string, DsparkPort[]>();
  const addPort = (map: Map<string, DsparkPort[]>, nodeId: string, port: DsparkPort) => {
    const list = map.get(nodeId) ?? [];
    if (!list.some((p) => p.id === port.id)) list.push(port);
    map.set(nodeId, list);
  };

  const trace = traceDsparkDependencies(model, selectedId);
  const selectedMembers = selectedId ? getDescendants(model, selectedId) : new Set<string>();

  // Track gutter lane allocation per (scope, side, sourceTensor) so fan-out buses (like C_target -> L0..L4)
  // share ONE clean vertical broadcast trunk while left-column skip wires use left lanes without crossing sibling columns!
  const scopeSourceLane = new Map<string, number>();
  const scopeLaneCount = new Map<string, number>();
  const labeledTrunks = new Set<string>();

  let globalMinX = Infinity;
  let globalMaxX = -Infinity;
  for (const id of visibleSet) {
    if (relPos.has(id)) {
      const p = absPos(id);
      const sz = sizes.get(id)!;
      globalMinX = Math.min(globalMinX, p.x);
      globalMaxX = Math.max(globalMaxX, p.x + sz.width);
    }
  }
  if (!Number.isFinite(globalMinX)) globalMinX = 30;
  if (!Number.isFinite(globalMaxX)) globalMaxX = 400;
  let minAllocatedLeftX = globalMinX;

  const computeSkipLane = (
    srcVis: string,
    tgtVis: string,
    link: DsparkTensorLink
  ): { laneX: number; side: 'left' | 'right'; laneIdx: number; busKey: string } | undefined => {
    if (link.isCycleBack) {
      return {
        laneX: minAllocatedLeftX - 52,
        side: 'left',
        laneIdx: 0,
        busKey: `__cycle__::${link.source}`,
      };
    }
    const srcAncestors = new Set<string | undefined>();
    let cur: DsparkTensorItem | undefined = model.items.get(srcVis);
    while (cur) {
      srcAncestors.add(cur.parent);
      if (cur.parent === rootScope) break;
      cur = cur.parent ? model.items.get(cur.parent) : undefined;
    }
    let commonScope: string | undefined = model.items.get(tgtVis)?.parent;
    while (commonScope && commonScope !== rootScope && !srcAncestors.has(commonScope)) {
      commonScope = model.items.get(commonScope)?.parent;
    }

    const a = nearestDirectChild(srcVis, commonScope);
    const b = nearestDirectChild(tgtVis, commonScope);
    if (!a || !b) return undefined;
    const rA = rankMap.get(a) ?? 0;
    const rB = rankMap.get(b) ?? 0;
    const entersExpandedBus = !!link.isBus && tgtVis !== b;
    if (Math.abs(rB - rA) < 2 && !entersExpandedBus) return undefined;

    const pStart = absPos(srcVis);
    const pEnd = absPos(tgtVis);
    const srcSz = sizes.get(srcVis)!;
    const tgtSz = sizes.get(tgtVis)!;
    const yLow = Math.min(pStart.y, pEnd.y);
    const yHigh = Math.max(pStart.y + srcSz.height, pEnd.y + tgtSz.height);

    const scopeCenterX =
      commonScope && commonScope !== rootScope
        ? absPos(commonScope).x + sizes.get(commonScope)!.width / 2
        : (globalMinX + globalMaxX) / 2;
    const srcCenterX = pStart.x + srcSz.width / 2;
    const side: 'left' | 'right' =
      !entersExpandedBus && srcCenterX < scopeCenterX - 30 ? 'left' : 'right';

    let minLeft = Math.min(pStart.x, pEnd.x);
    let maxRight = Math.max(pStart.x + srcSz.width, pEnd.x + tgtSz.width);
    for (const vid of visibleSet) {
      const vItem = model.items.get(vid)!;
      if (vItem.children?.length && expanded.has(vid) && vid === commonScope) continue;
      const sp = absPos(vid);
      const ssz = sizes.get(vid)!;
      if (commonScope && commonScope !== rootScope && !getDescendants(model, commonScope).has(vid)) continue;
      if (sp.y < yHigh && sp.y + ssz.height > yLow) {
        minLeft = Math.min(minLeft, sp.x);
        maxRight = Math.max(maxRight, sp.x + ssz.width);
      }
    }

    const scopeSideKey = `${commonScope ?? '__root__'}::${side}`;
    const busKey = `${scopeSideKey}::${link.source}`;
    let laneIdx = scopeSourceLane.get(busKey);
    if (laneIdx === undefined) {
      laneIdx = scopeLaneCount.get(scopeSideKey) ?? 0;
      scopeSourceLane.set(busKey, laneIdx);
      scopeLaneCount.set(scopeSideKey, laneIdx + 1);
    }
    const laneX =
      side === 'left'
        ? minLeft - 36 - laneIdx * 24
        : maxRight + 36 + laneIdx * 24;
    if (side === 'left') minAllocatedLeftX = Math.min(minAllocatedLeftX, laneX);
    return { laneX, side, laneIdx, busKey };
  };

  const edgeMap = new Map<string, DsparkFlowEdge>();
  const orderedLinks = [...model.links].sort(
    (a, b) => Number(!!a.isCycleBack) - Number(!!b.isCycleBack)
  );

  for (const link of orderedLinks) {
    if (!inScopeSet.has(link.source) || !inScopeSet.has(link.target)) continue;
    const srcVis = visibleFor.get(link.source);
    const tgtVis = visibleFor.get(link.target);
    if (!srcVis || !tgtVis || srcVis === tgtVis) continue;

    const srcOriginItem = model.items.get(link.source)!;
    const skipInfo = computeSkipLane(srcVis, tgtVis, link);
    const useLeftSide = skipInfo?.side === 'left';
    const useRightSide = skipInfo?.side === 'right';

    const sourceHandle = useLeftSide
      ? `left-out:${link.source}`
      : useRightSide
        ? `side-out:${link.source}`
        : `out:${link.source}`;
    const targetHandle = useLeftSide
      ? `left-in:${link.source}:${link.target}`
      : useRightSide
        ? `side-in:${link.source}:${link.target}`
        : `in:${link.source}`;

    addPort(outputsMap, srcVis, {
      id: sourceHandle,
      name: srcOriginItem.tensorName,
      tensorId: link.source,
      side: useLeftSide || useRightSide,
    });
    addPort(inputsMap, tgtVis, {
      id: targetHandle,
      name: srcOriginItem.tensorName,
      tensorId: link.source,
      side: useLeftSide || useRightSide,
    });

    const edgeKey = `${srcVis}>${tgtVis}:${sourceHandle}:${targetHandle}`;
    if (edgeMap.has(edgeKey)) continue;

    const isDown = trace.downstream.has(link.target) || selectedMembers.has(link.source);
    const traced =
      !!selectedId &&
      (trace.activeLinks.has(link.id) ||
        (selectedMembers.has(link.source) && trace.downstream.has(link.target)) ||
        (selectedMembers.has(link.target) && trace.upstream.has(link.source)));

    const isMaskBus = !!link.isBus && link.source.includes('flex_mask');
    let stroke = '#8fa4ba';
    if (link.isCycleBack) stroke = '#0d8a78';
    else if (isMaskBus) stroke = '#7c4dff';
    else if (link.isBus) stroke = '#c97a16';
    if (selectedId && traced) {
      stroke = isDown && !selectedMembers.has(link.target) ? '#078675' : '#2b6cb0';
    }

    // Deduplicate labels on shared fan-out trunks (e.g. C_target / M_flex tapping into Layer 0..4)
    let edgeLabel = link.label;
    if (edgeLabel && skipInfo && !link.isCycleBack) {
      const trunkLabelKey = `${skipInfo.busKey}::${edgeLabel}`;
      if (labeledTrunks.has(trunkLabelKey)) {
        edgeLabel = undefined;
      } else {
        labeledTrunks.add(trunkLabelKey);
      }
    }

    edgeMap.set(edgeKey, {
      id: edgeKey,
      type: 'dsparkEdge',
      source: srcVis,
      target: tgtVis,
      sourceHandle,
      targetHandle,
      label: edgeLabel,
      markerEnd: {
        type: MarkerType.ArrowClosed,
        color: stroke,
        width: 15,
        height: 15,
      },
      style: {
        stroke,
        strokeWidth: traced ? 2.4 : 1.45,
        opacity: selectedId && !traced ? 0.22 : 0.94,
        strokeDasharray: link.isBus || link.isCycleBack ? '6 4' : undefined,
      },
      data: {
        laneX: skipInfo?.laneX,
        laneSide: skipInfo?.side,
        busLaneIdx: skipInfo?.laneIdx,
        isCycleBack: link.isCycleBack,
        isBus: link.isBus,
        isMaskBus,
        active: traced,
      },
    });
  }

  // Sort bottom/top primary ports horizontally by their opposite connected node X so entry/exit fans never twist!
  const sortPrimaryPorts = (map: Map<string, DsparkPort[]>, isInput: boolean) => {
    for (const [nodeId, list] of map.entries()) {
      list.sort((p1, p2) => {
        if (!!p1.side !== !!p2.side) return p1.side ? 1 : -1;
        const peerX = (p: DsparkPort) => {
          for (const e of edgeMap.values()) {
            if (isInput && e.target === nodeId && e.targetHandle === p.id) {
              return absPos(e.source).x + sizes.get(e.source)!.width / 2;
            }
            if (!isInput && e.source === nodeId && e.sourceHandle === p.id) {
              return absPos(e.target).x + sizes.get(e.target)!.width / 2;
            }
          }
          return 0;
        };
        return peerX(p1) - peerX(p2);
      });
    }
  };
  sortPrimaryPorts(inputsMap, true);
  sortPrimaryPorts(outputsMap, false);

  const nodes: DsparkFlowNode[] = [];
  const emitNode = (id: string) => {
    if (!visibleSet.has(id)) return;
    const item = model.items.get(id)!;
    const open = !!item.children?.length && expanded.has(id);
    const sz = sizes.get(id)!;
    const members = getDescendants(model, id);
    const hasAny = (set: Set<string>) => [...members].some((m) => set.has(m));

    let traceState: DsparkTraceState = 'none';
    if (selectedId) {
      if (selectedMembers.has(id) || members.has(selectedId)) traceState = 'selected';
      else if (hasAny(trace.upstream)) traceState = 'upstream';
      else if (hasAny(trace.downstream)) traceState = 'downstream';
      else traceState = 'muted';
    }

    const outs = [...(outputsMap.get(id) ?? [])];
    if (!open && !outs.some((p) => !p.side)) {
      outs.unshift({ id: `out:${id}`, name: item.tensorName, tensorId: id });
    }

    // Build clean orange loop return arrow & frame for open Repeat modules (like RepeatGuide in old branch!)
    let loopPath: string | undefined;
    let loopFrame: DsparkFlowNodeData['loopFrame'];
    if (open && item.repeat && !item.repeat.unrolled && item.children?.length) {
      const childRects = item.children
        .filter((cid) => relPos.has(cid))
        .map((cid) => ({ p: relPos.get(cid)!, s: sizes.get(cid)! }));
      if (childRects.length >= 2) {
        const first = childRects[0];
        // Loop spans up to the main loop exit (before draft_crop / final_norm if present)
        const loopBodyChildren = item.children.filter(
          (cid) => !cid.endsWith('/final_norm') && !cid.endsWith('/draft_crop') && relPos.has(cid)
        );
        const lastCid = loopBodyChildren.at(-1) ?? item.children.at(-1)!;
        const last = { p: relPos.get(lastCid)!, s: sizes.get(lastCid)! };
        const topY = first.p.y;
        const botY = last.p.y + last.s.height;
        const laneX = 24;
        const startX = last.p.x + last.s.width / 2;
        const endX = first.p.x + first.s.width / 2;
        loopFrame = {
          x: 12,
          y: topY - 16,
          width: sz.width - 24,
          height: botY - topY + 32,
        };
        loopPath = `M ${startX} ${botY} V ${botY + 14} H ${laneX} V ${topY - 14} H ${endX} V ${topY}`;
      }
    }

    const parentInFlow = item.parent && item.parent !== focusScopeId ? item.parent : undefined;

    nodes.push({
      id,
      type: 'dsparkNode',
      parentId: parentInFlow,
      position: relPos.get(id)!,
      width: sz.width,
      height: sz.height,
      style: { width: sz.width, height: sz.height },
      draggable: false,
      selectable: false,
      zIndex: open ? 0 : 2,
      data: {
        item,
        isRootLevel: !parentInFlow && !focusScopeId,
        group: !!item.children?.length,
        open,
        width: sz.width,
        height: sz.height,
        inputs: inputsMap.get(id) ?? [],
        outputs: outs,
        trace: traceState,
        loopPath,
        loopFrame,
      },
    });

    if (open) {
      for (const child of item.children!) emitNode(child);
    }
  };

  for (const r of effectiveRoots) emitNode(r);
  return { nodes, edges: [...edgeMap.values()] };
}
