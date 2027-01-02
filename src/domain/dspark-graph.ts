import { MarkerType, type Edge, type Node } from '@xyflow/react';
import { DSPARK_MODEL_PRESETS, type DsparkMode, type DsparkModelPreset } from './dspark-cases';

// ============================================================================
// 1. Original ArchitectureExplorer Graph Types & Math Formatting Rules
// ============================================================================

export type Axis = {
  name: string;
  symbol: string;
  size: number;
};

export type DsparkCardColor = 'blue' | 'green' | 'purple' | 'neutral';

export type RepeatDefinition = {
  start: number;
  end: number;
  iteration: number;
  bodyId: string;
  bodyIds?: string[];
  unit?: 'step' | 'token';
  label?: string;
  bounded?: boolean;
  step?: number;
  selectionId?: string;
  note?: string;
  leftLoop?: boolean;
  footnote?: string;
  initial: string;
  current: string;
  next: string;
  result: string;
  supportsUnroll?: boolean;
  unrolled?: boolean;
};

export type TensorItem = {
  id: string;
  parent?: string;
  children?: string[];
  title: string;
  name: string;
  formula: string;
  math?: string[];
  note?: string;
  role?: string;
  shape: string;
  symbolicShape?: string;
  axes: Axis[];
  color: DsparkCardColor;
  isAddOperator?: boolean;
  repeat?: RepeatDefinition;
  boundaryState?: boolean;
  boundarySource?: string;
  sideState?: boolean;
  continuation?: '模型输出' | '下一步状态' | '后续层交接';
  endpoint?: 'tokens' | 'logits';
  phase?: 'initial' | 'iteration' | 'result';
  inputs?: { id: string; name: string }[];
  batchPreview?: { B: number; T: number };
};

export type TensorLink = {
  id: string;
  source: string;
  target: string;
  port: string;
  label?: string;
};

export type TensorModel = {
  id: string;
  mode: DsparkMode;
  items: Map<string, TensorItem>;
  links: TensorLink[];
  roots: string[];
};

export type ExplorerPort = {
  id: string;
  name: string;
  tensorId: string;
  side?: boolean;
  shared?: boolean;
};

export type ExplorerTrace = 'selected' | 'upstream' | 'downstream' | 'muted' | 'none';

export interface ExplorerData extends Record<string, unknown> {
  item: TensorItem;
  open: boolean;
  width: number;
  height: number;
  inputs: ExplorerPort[];
  outputs: ExplorerPort[];
  trace: ExplorerTrace;
  group: boolean;
  loopPath?: string;
  loopFrame?: { x: number; y: number; width: number; height: number };
}

export interface ExplorerEdgeData extends Record<string, unknown> {
  links: string[];
  tensorId: string;
  phase?: TensorItem['phase'];
  lane?: number;
}

export type ExplorerFlowNode = Node<ExplorerData, 'tensorItem'>;
export type ExplorerFlowEdge = Edge<ExplorerEdgeData, 'tensorLink'>;

export const axisColors: Record<string, string> = {
  b: '#2674b8',
  h: '#0a8478',
  t: '#bd6712',
  s: '#a1732c',
  n: '#a1732c',
  k: '#bd6712',
  j: '#8551b6',
  i: '#b84f73',
  v: '#7b4bb7',
  c: '#617995',
  neutral: '#60768c',
};

export function axisColor(symbol: string): string {
  return axisColors[symbol] ?? axisColors.neutral;
}

export const tint = (symbol: string, latex: string): string =>
  `{\\color{${axisColor(symbol)}}{${latex}}}`;

const escapeTexText = (value: string) =>
  value.replace(/[\\{}#$%&_~^]/g, (c) =>
    ({
      '\\': '\\textbackslash{}',
      '{': '\\{',
      '}': '\\}',
      '#': '\\#',
      $: '\\$',
      '%': '\\%',
      '&': '\\&',
      _: '\\_',
      '~': '\\textasciitilde{}',
      '^': '\\textasciicircum{}',
    })[c]!
  );

export function tensorSymbol(name: string): string {
  const numbered = name.match(/^([A-Za-z]+)_(\d+)$/);
  if (numbered) return `${numbered[1]}_{${numbered[2]}}`;
  const special: Record<string, string> = {
    'θ': '\\theta',
    'ω': '\\omega',
    'ε': '\\varepsilon',
    'γ': '\\gamma',
    'SiLU(gate)': '\\operatorname{SiLU}(g)',
  };
  if (special[name]) return special[name];
  if (/^[A-Za-z]+_[A-Za-z0-9_]+$/.test(name)) {
    const [first, ...rest] = name.split('_');
    return `${first}_{\\mathrm{${rest.join('\\_')}}}`;
  }
  return /^[A-Za-z]$/.test(name) ? name : `\\mathrm{${escapeTexText(name)}}`;
}

export function shapeLatex(item: TensorItem): string {
  if (item.symbolicShape) return item.symbolicShape;
  if (item.axes.length > 0) {
    return `\\left[${item.axes.map((a) => tint(a.symbol, String(a.size))).join(',\\,')}\\right]`;
  }
  return item.shape === '标量' ? '\\text{标量}' : '\\varnothing';
}

export const axis = (symbol: string, size: number, name: string): Axis => ({
  symbol,
  size,
  name,
});

// ============================================================================
// 2. Original Recipe & Repeat Builders (Lazy On-Demand Variable Expansion)
// ============================================================================

export type Terminal = { entry: string; exit: string };

export type TensorSpec = {
  title: string;
  name: string;
  axes: Axis[];
  math: string[];
  note?: string;
  role?: string;
  color?: DsparkCardColor;
  endpoint?: 'tokens' | 'logits';
  batchPreview?: { B: number; T: number };
  continuation?: TensorItem['continuation'];
  sideState?: boolean;
};

class Recipe {
  constructor(
    readonly model: TensorModel,
    readonly requested: Set<string>
  ) {}

  wants(id: string): boolean {
    return [...this.requested].some((key) => key === id || key.startsWith(id + '/'));
  }

  axes(id: string, axes: Axis[]) {
    const item = this.model.items.get(id)!;
    item.axes = axes;
    item.shape = axes.length ? `[${axes.map((a) => a.size).join(', ')}]` : '标量';
  }

  link(source: string, target: string, port = 'in', label?: string) {
    const id = `${source}>${target}:${port}`;
    if (!this.model.links.some((l) => l.id === id)) {
      this.model.links.push({ id, source, target, port, label });
    }
  }

  tensor(id: string, parent: string | undefined, spec: TensorSpec): string {
    const role = spec.role ?? (/^(?:W_|b_)/.test(spec.name) ? '权重' : undefined);
    const item: TensorItem = {
      id,
      parent,
      title: spec.title,
      name: spec.name,
      formula: spec.title,
      math: spec.math,
      note: spec.note,
      role,
      axes: spec.axes,
      shape: spec.axes.length ? `[${spec.axes.map((a) => a.size).join(', ')}]` : '标量',
      color: spec.color ?? (role === '权重' ? 'neutral' : 'blue'),
      endpoint: spec.endpoint,
      batchPreview: spec.batchPreview,
      continuation: spec.continuation,
      sideState: spec.sideState,
    };
    this.model.items.set(id, item);
    if (parent) {
      const p = this.model.items.get(parent)!;
      if (!p.children) p.children = [];
      p.children.push(id);
    } else {
      this.model.roots.push(id);
    }
    return id;
  }

  group(
    id: string,
    parent: string | undefined,
    title: string,
    axes: Axis[],
    summary: string,
    body: (entry: string) => string,
    dependencies: string[] = [],
    options: { color?: DsparkCardColor; outName?: string; entryAxes?: Axis[]; role?: string } = {}
  ): Terminal {
    this.tensor(id, parent, {
      title,
      name: options.outName ?? title,
      axes,
      math: [],
      note: summary,
      role: options.role,
      color: options.color ?? 'purple',
    });
    const group = this.model.items.get(id)!;
    group.children = [];
    group.formula = summary;

    const inAxes = options.entryAxes ?? axes;
    const input = this.tensor(id + '/x', id, {
      title: '输入张量',
      name: 'X',
      axes: inAxes,
      math: ['X=X_{\\mathrm{upstream}}'],
      role: '输入引用',
    });

    const result = this.wants(id) ? body(input) : input;

    const output = this.tensor(id + '/out', id, {
      title: '输出张量',
      name: options.outName ?? 'Y',
      axes,
      math: ['Y=X_{\\mathrm{result}}'],
      role: this.wants(id) ? '输出' : '模块输出',
      color: 'green',
      note: this.wants(id)
        ? '输出引用本模块最终计算结果。'
        : '展开模块后查看内部每一步变量变化。',
    });
    this.link(result, output);

    if (!this.wants(id)) {
      for (const source of dependencies) {
        this.link(source, output, 'dependency');
      }
    }
    this.model.items.get(output)!.math = undefined;
    return { entry: input, exit: output };
  }
}

function finishRecipe(model: TensorModel): TensorModel {
  for (const item of model.items.values()) item.inputs = [];
  for (const edge of model.links) {
    const tgt = model.items.get(edge.target);
    const src = model.items.get(edge.source);
    if (tgt && src) {
      tgt.inputs!.push({ id: edge.source, name: src.name });
    }
  }
  for (const item of model.items.values()) {
    if (!['输入引用', '输出'].includes(item.role ?? '') || item.inputs?.length !== 1) continue;
    const source = model.items.get(item.inputs[0].id)!;
    item.math =
      item.name === source.name
        ? [tensorSymbol(item.name)]
        : [`${tensorSymbol(item.name)}=${tensorSymbol(source.name)}`];
    item.note = '直接引用上游张量，元素数值、形状与轴顺序保持一致。';
  }
  const outgoing = new Set(model.links.map((e) => e.source));
  for (const item of model.items.values()) {
    if (item.endpoint === 'logits') item.continuation = '模型输出';
    if (item.children || outgoing.has(item.id)) continue;
    if (item.role === '状态交接') item.continuation = '下一步状态';
  }
  return model;
}

function addVar(
  r: Recipe,
  id: string,
  parent: string | undefined,
  title: string,
  name: string,
  math: string[],
  axes: Axis[],
  sources: string[],
  note?: string,
  extra: Partial<TensorSpec> = {}
): string {
  const node = r.tensor(id, parent, {
    title,
    name,
    math,
    axes,
    note,
    ...extra,
  });
  sources.forEach((src) => r.link(src, node));
  return node;
}

function dsparkLinear(
  r: Recipe,
  id: string,
  parent: string,
  title: string,
  input: string,
  rows: number,
  columns: number,
  axes: Axis[],
  options: { bias?: boolean; sharedWeightId?: string; outName?: string; frozen?: boolean } = {}
): string {
  const weight =
    options.sharedWeightId ??
    r.tensor(id + '/weight', parent, {
      title: (options.frozen ? '共享冻结' : '') + title + '权重',
      name: 'W_' + id.split('/').at(-1),
      axes: [axis('i', rows, '输入通道'), axis('j', columns, '输出通道')],
      math: [`W\\in\\mathbb{R}^{${rows}\\times ${columns}}`],
      role: '权重',
      note: options.frozen ? '复用 Target 冻结参数，训练期不更新梯度。' : undefined,
    });
  const outName = options.outName ?? id.split('/').at(-1)!;
  const out = r.tensor(id, parent, {
    title,
    name: outName,
    axes,
    math: [options.bias ? 'Y=XW+b' : 'Y=XW'],
    note: `沿 ${rows} 个输入通道乘加，得到 ${columns} 个输出通道。`,
  });
  r.link(input, out);
  r.link(weight, out);
  if (options.bias) {
    const b = r.tensor(id + '/bias', parent, {
      title: title + '偏置',
      name: 'b_' + id.split('/').at(-1),
      axes: [axis('j', columns, '输出通道')],
      math: [`b\\in\\mathbb{R}^{${columns}}`],
      role: '权重',
    });
    r.link(b, out);
  }
  return out;
}

function dsparkNorm(
  r: Recipe,
  id: string,
  parent: string | undefined,
  title: string,
  axes: Axis[],
  outName = 'X_norm',
  eps = '10^{-6}'
): Terminal {
  const width = axes.at(-1)!.size;
  return r.group(
    id,
    parent,
    title,
    axes,
    `沿最后 ${width} 个通道归一化 · ε=1e-6`,
    (input) => {
      const weight = addVar(
        r,
        id + '/weight',
        id,
        '归一化增益参数',
        'W_gamma',
        [`\\gamma\\in\\mathbb{R}^{${width}}`],
        [axis('i', width, '通道')],
        [],
        '本层独立可学习通道缩放向量。',
        { role: '权重' }
      );
      const rms = addVar(
        r,
        id + '/rms',
        id,
        '平方、通道均值与稳定开方',
        'rms',
        [`r=\\sqrt{\\frac{1}{${width}}\\sum_{i=0}^{${width - 1}} X_i^2 + ${eps}}`],
        axes.slice(0, -1),
        [input],
        '仅沿最后一轴求均方根，其余批次与序列轴逐位置独立。'
      );
      return addVar(
        r,
        id + '/result',
        id,
        '除以 RMS 并乘通道增益',
        outName,
        [`Y_i = \\gamma_i \\frac{X_i}{r}`],
        axes,
        [input, rms, weight],
        undefined,
        { color: 'green' }
      );
    },
    [],
    { color: 'green', outName }
  );
}

function dsparkRope(
  r: Recipe,
  id: string,
  parent: string,
  axes: Axis[],
  headDim: number,
  theta: number,
  positions: string,
  tailSliceLen?: number
): Terminal {
  const pairs = headDim / 2;
  const tokenAxis = axes.find((a) => a.symbol === 't' || a.symbol === 's')!;
  const isTail = tailSliceLen !== undefined;
  return r.group(
    id,
    parent,
    isTail
      ? `RoPE · Query 尾部切片 [-${tailSliceLen}:] · ${headDim} 通道`
      : `RoPE · Key 全长位置旋转 · ${headDim} 通道`,
    axes,
    isTail
      ? `切取末尾 ${tailSliceLen} 个草稿绝对位置 cos/sin · θ=${theta}`
      : `全部 ${tokenAxis.size} 个上下文+草稿位置旋转 · θ=${theta}`,
    (input) => {
      const freq = addVar(
        r,
        id + '/frequency',
        id,
        '通道对角频率',
        'omega',
        [`\\omega_j = \\frac{1}{${theta}^{2j/${headDim}}},\\quad 0\\le j<${pairs}`],
        [axis('j', pairs, '通道对')],
        [positions]
      );
      const cosNode = addVar(
        r,
        id + '/cos',
        id,
        isTail ? `尾部切片余弦 cos[..., -${tailSliceLen}:, :]` : '全长余弦系数 cos',
        'C',
        [
          isTail
            ? `C_{t,j}=\\cos(p_{\\mathrm{end}-${tailSliceLen}+t}\\,\\omega_j)`
            : `C_{s,j}=\\cos(p_s\\,\\omega_j)`,
        ],
        [tokenAxis, axis('j', pairs, '通道对')],
        [positions, freq],
        isTail
          ? 'apply_dspark_rotary_pos_emb 对 Query 仅取末尾 q_len 个位置对齐草稿槽绝对坐标。'
          : undefined,
        { color: 'purple' }
      );
      const sinNode = addVar(
        r,
        id + '/sin',
        id,
        isTail ? `尾部切片正弦 sin[..., -${tailSliceLen}:, :]` : '全长正弦系数 sin',
        'S',
        [
          isTail
            ? `S_{t,j}=\\sin(p_{\\mathrm{end}-${tailSliceLen}+t}\\,\\omega_j)`
            : `S_{s,j}=\\sin(p_s\\,\\omega_j)`,
        ],
        [tokenAxis, axis('j', pairs, '通道对')],
        [positions, freq],
        undefined,
        { color: 'purple' }
      );
      return addVar(
        r,
        id + '/rotate',
        id,
        '前后半通道成对旋转并放回',
        isTail ? 'Q_rot' : 'K_rot',
        [
          `(u_j,v_j)=(Z_j,\\,Z_{j+${pairs}})`,
          `u'_j = u_j C_{t,j} - v_j S_{t,j},\\quad v'_j = v_j C_{t,j} + u_j S_{t,j}`,
        ],
        axes,
        [input, cosNode, sinNode],
        '旋转系数沿批次与注意力头轴广播。',
        { color: 'green' }
      );
    },
    [positions],
    { color: 'green', outName: isTail ? 'Q_rot' : 'K_rot' }
  );
}

function dsparkSwiGLU(
  r: Recipe,
  id: string,
  parent: string,
  axes: Axis[],
  hiddenSize: number,
  intermediateSize: number
): Terminal {
  const interAxes = [...axes.slice(0, -1), axis('i', intermediateSize, '前馈中间通道')];
  return r.group(
    id,
    parent,
    'Qwen3MLP · 稠密 SwiGLU 前馈（仅草稿槽）',
    axes,
    `隐藏维 ${hiddenSize} → 中间维 ${intermediateSize} → ${hiddenSize}（上下文 C_target 不进入前馈）`,
    (input) => {
      const gate = dsparkLinear(
        r,
        id + '/gate',
        id,
        '门控分支线性升维 gate_proj',
        input,
        hiddenSize,
        intermediateSize,
        interAxes,
        { outName: 'gate' }
      );
      const silu = addVar(
        r,
        id + '/silu',
        id,
        'SiLU 门控激活',
        'SiLU(gate)',
        [`\\operatorname{SiLU}(g)=\\frac{g}{1+e^{-g}}`],
        interAxes,
        [gate],
        undefined,
        { color: 'purple' }
      );
      const up = dsparkLinear(
        r,
        id + '/up',
        id,
        '内容分支线性升维 up_proj',
        input,
        hiddenSize,
        intermediateSize,
        interAxes,
        { outName: 'up' }
      );
      const mul = addVar(
        r,
        id + '/mul',
        id,
        '门控逐元素相乘',
        'gated',
        [`h_{\\mathrm{mid}}=\\operatorname{SiLU}(g)\\odot u`],
        interAxes,
        [silu, up],
        undefined,
        { color: 'green' }
      );
      return dsparkLinear(
        r,
        id + '/down',
        id,
        '线性降维投影回隐藏维 down_proj',
        mul,
        intermediateSize,
        hiddenSize,
        axes,
        { outName: 'Y_ffn' }
      );
    },
    [],
    { color: 'green', outName: 'Y_ffn' }
  );
}

function composition(first: number, last: number): string {
  if (first === last) return `F_{${first}}`;
  if (last === first + 1) return `F_{${last}}\\circ F_{${first}}`;
  return `F_{${last}}\\circ\\cdots\\circ F_{${first}}`;
}

function repeatStages(
  r: Recipe,
  id: string,
  title: string,
  axes: Axis[],
  start: number,
  end: number,
  iteration: number,
  buildBody: (bodyId: string, parent: string, index0: number) => Terminal,
  options: {
    parent?: string;
    unit?: 'step';
    symbolPrefix?: string;
    dependencies?: string[];
    footnote?: string;
    note?: string;
    supportsUnroll?: boolean;
    unrolled?: boolean;
  } = {}
): Terminal {
  const unitLabel = options.unit === 'step' ? '步' : '层';
  const sym = options.symbolPrefix ?? 'H';
  const unrolled = !!options.supportsUnroll && !!options.unrolled;
  const bodyKey = options.unit === 'step' ? 'step' : 'layer';
  const bodyId = `${id}/${bodyKey}${iteration}`;

  const terminal = r.group(
    id,
    options.parent,
    title,
    axes,
    unrolled
      ? `展开全部 ${end - start + 1} ${unitLabel}串联 · 直观观察 C_target 只读并联进入每一${unitLabel}`
      : `相同结构依次执行 ${end - start + 1} ${unitLabel} · ${options.footnote ?? `各${unitLabel}拥有独立权重`}`,
    (input) => {
      if (unrolled) {
        let prev = input;
        for (let idx = start; idx <= end; idx++) {
          const lid = `${id}/${bodyKey}${idx}`;
          const stage = buildBody(lid, id, idx - 1);
          r.model.items.get(stage.entry)!.name = `${sym}_${idx - 1}`;
          r.model.items.get(stage.exit)!.name = `${sym}_${idx}`;
          r.link(prev, stage.entry);
          prev = stage.exit;
        }
        return prev;
      }
      const stage = buildBody(bodyId, id, iteration - 1);
      r.model.items.get(stage.entry)!.name = `${sym}_${iteration - 1}`;
      r.model.items.get(stage.exit)!.name = `${sym}_${iteration}`;
      r.model.items.get(stage.exit)!.phase = 'iteration';
      r.link(input, stage.entry);
      return stage.exit;
    },
    options.dependencies,
    { outName: `${sym}_${end}` }
  );

  const group = r.model.items.get(id)!;
  group.repeat = {
    start,
    end,
    iteration,
    bodyId,
    bodyIds: unrolled
      ? Array.from({ length: end - start + 1 }, (_, i) => `${id}/${bodyKey}${start + i}`)
      : [bodyId],
    unit: options.unit,
    leftLoop: true,
    footnote: options.footnote,
    note: options.note,
    initial: `${sym}_${start - 1}`,
    current: `${sym}_${iteration - 1}`,
    next: `${sym}_${iteration}`,
    result: `${sym}_${end}`,
    supportsUnroll: options.supportsUnroll,
    unrolled,
  };

  const input = r.model.items.get(terminal.entry)!;
  const output = r.model.items.get(terminal.exit)!;
  input.name = `${sym}_${ unrolled ? start - 1 : iteration - 1 }`;
  input.phase = unrolled || iteration === start ? 'initial' : 'iteration';
  input.title = unrolled || iteration === start ? `首次进入本段` : `进入第 ${iteration} ${unitLabel}`;
  input.role = '循环入口';
  input.math = [`${sym}_{${start - 1}}`];
  input.note = `上游张量作为第 ${start} ${unitLabel}的起始输入。`;
  if (!unrolled && iteration > start) {
    input.role = '循环输入';
    input.math = [`${sym}_{${iteration - 1}}=(${composition(start, iteration - 1)})(${sym}_{${start - 1}})`];
    input.note = `已依次通过前 ${iteration - start} ${unitLabel}，当前查看第 ${iteration} ${unitLabel}。`;
  }

  output.name = `${sym}_${end}`;
  output.phase = 'result';
  output.title = `全部 ${end - start + 1} ${unitLabel}执行完成`;
  output.role = '循环结果';
  output.math =
    unrolled || iteration === end
      ? [`${sym}_{${end}}=F_{${end}}(${sym}_{${end - 1}})`]
      : [`${sym}_{${end}}=(${composition(iteration + 1, end)})(${sym}_{${iteration}})`];
  output.note = unrolled
    ? `草稿流逐${unitLabel}串行更新，右侧共享上下文母线只读并联进入各${unitLabel}。`
    : `完整执行第 ${start}–${end} ${unitLabel}后交给下一模块。`;

  return terminal;
}

// ============================================================================
// 3. Shared DSpark Dual-Source Decoder Layer Recipe (qwen3/modeling.py)
// ============================================================================

function buildDsparkDecoderLayer(
  r: Recipe,
  id: string,
  parent: string,
  layerIndex0: number,
  preset: DsparkModelPreset,
  options: {
    B: number;
    qLen: number;
    ctxLen: number;
    pastLen: number;
    cTarget: string;
    positions: string;
    flexMask?: string;
  }
): Terminal {
  const { B, qLen, ctxLen, pastLen, cTarget, positions, flexMask } = options;
  const D = preset.hiddenSize;
  const Hq = preset.numAttentionHeads;
  const Hkv = preset.numKeyValueHeads;
  const dh = preset.headDim;
  const I = preset.intermediateSize;
  const theta = 1000000;
  const catLen = ctxLen + qLen;
  const fullKvLen = pastLen + catLen;
  const isInf = pastLen > 0 || !flexMask;

  const draftHidden = [axis('b', B, '批次'), axis('t', qLen, '草稿词位置'), axis('i', D, '隐藏通道')];
  const qHeads = [axis('b', B, '批次'), axis('t', qLen, '草稿词位置'), axis('h', Hq, 'Query 头'), axis('i', dh, '每头通道')];
  const kvCtxHeads = [axis('b', B, '批次'), axis('s', ctxLen, '上下文位置'), axis('h', Hkv, 'KV 头'), axis('i', dh, '每头通道')];
  const kvDraftHeads = [axis('b', B, '批次'), axis('s', qLen, '草稿词位置'), axis('h', Hkv, 'KV 头'), axis('i', dh, '每头通道')];
  const kvCatHeads = [axis('b', B, '批次'), axis('s', catLen, '双源拼接位置'), axis('h', Hkv, 'KV 头'), axis('i', dh, '每头通道')];
  const kvFullHeads = [axis('b', B, '批次'), axis('s', fullKvLen, '全部键值位置'), axis('h', Hkv, 'KV 头'), axis('i', dh, '每头通道')];
  const scoreAxes = [axis('b', B, '批次'), axis('h', Hq, 'Query 头'), axis('t', qLen, '草稿 Query 位置'), axis('s', fullKvLen, '全部 Key 位置')];

  const deps = [cTarget, positions, ...(flexMask ? [flexMask] : [])];

  return r.group(
    id,
    parent,
    `第 ${layerIndex0 + 1} 层 · Qwen3DSparkDecoderLayer`,
    draftHidden,
    `仅草稿 ${qLen} 槽算 Q 与 SwiGLU · C_target 只读拼入 K/V`,
    (input) => {
      const norm1 = dsparkNorm(
        r,
        id + '/norm1',
        id,
        'input_layernorm · RMSNorm',
        draftHidden,
        'X_norm1'
      );
      r.link(input, norm1.entry);

      const attn = r.group(
        id + '/attention',
        id,
        `Qwen3DSparkAttention · 双源 GQA (${Hq}Q / ${Hkv}KV)`,
        draftHidden,
        `Query 仅 ${qLen} 槽尾部切片旋转 · K/V 拼接上下文 ${ctxLen} + 草稿 ${qLen} 槽`,
        (xDraft) => {
          // 1. Query branch (draft stream ONLY)
          const qRaw = dsparkLinear(
            r,
            id + '/attention/q',
            id + '/attention',
            '草稿 Q 投影与分头 q_proj',
            xDraft,
            D,
            Hq * dh,
            qHeads,
            { outName: 'Q_raw' }
          );
          const qNorm = dsparkNorm(
            r,
            id + '/attention/qNorm',
            id + '/attention',
            'q_norm · 头内 RMSNorm',
            qHeads,
            'Q_norm'
          );
          r.link(qRaw, qNorm.entry);
          const qRope = dsparkRope(
            r,
            id + '/attention/qRope',
            id + '/attention',
            qHeads,
            dh,
            theta,
            positions,
            qLen
          );
          r.link(qNorm.exit, qRope.entry);

          // 2. Dual-Source Key branch (C_target and X_draft share W_k!)
          const wK = r.tensor(id + '/attention/w_k', id + '/attention', {
            title: '双源共享 Key 投影权重 W_k',
            name: 'W_k',
            axes: [axis('i', D, '输入通道'), axis('j', Hkv * dh, 'KV 投影通道')],
            math: [`W_K\\in\\mathbb{R}^{${D}\\times ${Hkv * dh}}`],
            role: '权重',
          });
          const kCtx = dsparkLinear(
            r,
            id + '/attention/kCtx',
            id + '/attention',
            '上下文母线 K 投影与分头',
            cTarget,
            D,
            Hkv * dh,
            kvCtxHeads,
            { sharedWeightId: wK, outName: 'K_ctx' }
          );
          const kDraft = dsparkLinear(
            r,
            id + '/attention/kDraft',
            id + '/attention',
            '草稿隐藏流 K 投影与分头',
            xDraft,
            D,
            Hkv * dh,
            kvDraftHeads,
            { sharedWeightId: wK, outName: 'K_draft' }
          );
          const kCat = addVar(
            r,
            id + '/attention/kCat',
            id + '/attention',
            '双源 K 沿序列轴拼接 torch.cat',
            'K_cat',
            [`K_{\\mathrm{cat}}=\\operatorname{concat}_{s}(K_{\\mathrm{ctx}},\\,K_{\\mathrm{draft}})`],
            kvCatHeads,
            [kCtx, kDraft],
            `上下文 ${ctxLen} 词在前、当前草稿 ${qLen} 槽在后，合为 ${catLen} 个键值位置。`
          );
          const kNorm = dsparkNorm(
            r,
            id + '/attention/kNorm',
            id + '/attention',
            'k_norm · 头内 RMSNorm',
            kvCatHeads,
            'K_norm'
          );
          r.link(kCat, kNorm.entry);
          const kRope = dsparkRope(
            r,
            id + '/attention/kRope',
            id + '/attention',
            kvCatHeads,
            dh,
            theta,
            positions
          );
          r.link(kNorm.exit, kRope.entry);

          // 3. Dual-Source Value branch (C_target and X_draft share W_v!)
          const wV = r.tensor(id + '/attention/w_v', id + '/attention', {
            title: '双源共享 Value 投影权重 W_v',
            name: 'W_v',
            axes: [axis('i', D, '输入通道'), axis('j', Hkv * dh, 'KV 投影通道')],
            math: [`W_V\\in\\mathbb{R}^{${D}\\times ${Hkv * dh}}`],
            role: '权重',
          });
          const vCtx = dsparkLinear(
            r,
            id + '/attention/vCtx',
            id + '/attention',
            '上下文母线 V 投影与分头',
            cTarget,
            D,
            Hkv * dh,
            kvCtxHeads,
            { sharedWeightId: wV, outName: 'V_ctx' }
          );
          const vDraft = dsparkLinear(
            r,
            id + '/attention/vDraft',
            id + '/attention',
            '草稿隐藏流 V 投影与分头',
            xDraft,
            D,
            Hkv * dh,
            kvDraftHeads,
            { sharedWeightId: wV, outName: 'V_draft' }
          );
          const vCat = addVar(
            r,
            id + '/attention/vCat',
            id + '/attention',
            '双源 V 沿序列轴拼接 torch.cat',
            'V_cat',
            [`V_{\\mathrm{cat}}=\\operatorname{concat}_{s}(V_{\\mathrm{ctx}},\\,V_{\\mathrm{draft}})`],
            kvCatHeads,
            [vCtx, vDraft]
          );

          let activeK = kRope.exit;
          let activeV = vCat;

          if (isInf) {
            const pastAxes = [axis('b', B, '批次'), axis('s', pastLen, '历史已确认位置'), axis('h', Hkv, 'KV 头'), axis('i', dh, '每头通道')];
            const cropAxes = [axis('b', B, '批次'), axis('s', pastLen + ctxLen, '裁剪后已确认位置'), axis('h', Hkv, 'KV 头'), axis('i', dh, '每头通道')];

            const kPast = addVar(
              r,
              id + '/attention/kPast',
              id + '/attention',
              '本层历史已确认 K 缓存',
              'k_past',
              [`C_{K,\\mathrm{past}}^{(${layerIndex0 + 1})}`],
              pastAxes,
              [],
              '来自上一轮已通过验证并 crop 后的草稿端 DynamicCache。',
              { role: '历史输入', color: 'purple' }
            );
            activeK = addVar(
              r,
              id + '/attention/kFull',
              id + '/attention',
              '拼接历史缓存与本轮双源 K',
              'K_full',
              [`K_{\\mathrm{full}}=\\operatorname{concat}_{s}(k_{\\mathrm{past}},\\,K_{\\mathrm{rot}})`],
              kvFullHeads,
              [kPast, kRope.exit]
            );
            addVar(
              r,
              id + '/attention/kNext',
              id + '/attention',
              '5 层跑完即 crop(start) 裁除 7 个草稿噪声槽',
              'k_next',
              [`k_{\\mathrm{next}}=K_{\\mathrm{full}}[:,\\,:${pastLen + ctxLen},\\,:,\\,:]`],
              cropAxes,
              [activeK],
              '草稿噪声 K 仅在本轮 5 层前向内临时可见，跑完立即裁掉末尾 7 槽。',
              { role: '状态交接', color: 'green' }
            );

            const vPast = addVar(
              r,
              id + '/attention/vPast',
              id + '/attention',
              '本层历史已确认 V 缓存',
              'v_past',
              [`C_{V,\\mathrm{past}}^{(${layerIndex0 + 1})}`],
              pastAxes,
              [],
              undefined,
              { role: '历史输入', color: 'purple' }
            );
            activeV = addVar(
              r,
              id + '/attention/vFull',
              id + '/attention',
              '拼接历史缓存与本轮双源 V',
              'V_full',
              [`V_{\\mathrm{full}}=\\operatorname{concat}_{s}(v_{\\mathrm{past}},\\,V_{\\mathrm{cat}})`],
              kvFullHeads,
              [vPast, vCat]
            );
            addVar(
              r,
              id + '/attention/vNext',
              id + '/attention',
              '5 层跑完即 crop(start) 保留已确认 V',
              'v_next',
              [`v_{\\mathrm{next}}=V_{\\mathrm{full}}[:,\\,:${pastLen + ctxLen},\\,:,\\,:]`],
              cropAxes,
              [activeV],
              undefined,
              { role: '状态交接', color: 'green' }
            );
          }

          // 4. GQA Attention Scores, Mask, Softmax, Value Aggregation, Output Projection
          const groupSize = Hq / Hkv;
          const scores = addVar(
            r,
            id + '/attention/scores',
            id + '/attention',
            flexMask ? 'GQA 头映射、缩放点积与块稀疏掩码' : 'GQA 头映射与块内全双向缩放点积',
            'scores',
            flexMask
              ? [
                  `g(h)=\\lfloor h/${groupSize}\\rfloor`,
                  `A_{b,h,t,s}=\\frac{\\sum_i Q_{b,t,h,i}K_{b,s,g(h),i}}{\\sqrt{${dh}}}+M^{\\mathrm{flex}}_{b,t,s}`,
                ]
              : [
                  `g(h)=\\lfloor h/${groupSize}\\rfloor,\\quad \\mathrm{is\\_causal}=\\mathrm{False}`,
                  `A_{b,h,t,s}=\\frac{\\sum_i Q_{b,t,h,i}K_{b,s,g(h),i}}{\\sqrt{${dh}}}`,
                ],
            scoreAxes,
            [qRope.exit, activeK, ...(flexMask ? [flexMask] : [])],
            `每 ${groupSize} 个 Query 头共享 1 个 KV 头。`
          );

          const probs = addVar(
            r,
            id + '/attention/softmax',
            id + '/attention',
            '沿 Key 位置轴 Softmax 归一化',
            'probs',
            [`p_{b,h,t,s}=\\frac{e^{A_{b,h,t,s}}}{\\sum_{s'} e^{A_{b,h,t,s'}}}`],
            scoreAxes,
            [scores]
          );

          const weighted = addVar(
            r,
            id + '/attention/weighted',
            id + '/attention',
            '按注意力权重汇聚双源 Value',
            'O_heads',
            [`O_{b,t,h,i}=\\sum_{s=0}^{${fullKvLen - 1}} p_{b,h,t,s}\\,V_{b,s,g(h),i}`],
            qHeads,
            [probs, activeV],
            undefined,
            { color: 'green' }
          );

          return dsparkLinear(
            r,
            id + '/attention/o_proj',
            id + '/attention',
            '合并查询头并线性投影回隐藏维 o_proj',
            weighted,
            Hq * dh,
            D,
            draftHidden,
            { outName: 'O_attn' }
          );
        },
        deps,
        { color: 'purple', outName: 'O_attn' }
      );
      r.link(norm1.exit, attn.entry);

      const res1 = addVar(
        r,
        id + '/residual1',
        id,
        '注意力残差相加',
        'H_attn',
        [`H_{\\mathrm{attn}} = X + O_{\\mathrm{attn}}`],
        draftHidden,
        [input, attn.exit],
        undefined,
        { color: 'green' }
      );

      const norm2 = dsparkNorm(
        r,
        id + '/norm2',
        id,
        'post_attention_layernorm · RMSNorm',
        draftHidden,
        'X_norm2'
      );
      r.link(res1, norm2.entry);

      const ffn = dsparkSwiGLU(r, id + '/mlp', id, draftHidden, D, I);
      r.link(norm2.exit, ffn.entry);

      return addVar(
        r,
        id + '/residual2',
        id,
        '前馈残差相加',
        'H_next',
        [`H_{\\mathrm{next}} = H_{\\mathrm{attn}} + Y_{\\mathrm{ffn}}`],
        draftHidden,
        [res1, ffn.exit],
        undefined,
        { color: 'green' }
      );
    },
    deps,
    { color: 'purple', outName: `H_${layerIndex0 + 1}` }
  );
}

// ============================================================================
// 4. Build DSpark Inference & Training Complete Variable-Flow Models
// ============================================================================

export interface BuildDsparkOptions {
  presetId?: 'qwen3-8b' | 'qwen3-14b';
  requested?: Set<string>;
  activeLayer?: number; // 1..5
  activeStep?: number;  // 1..7
  unrollLayers?: boolean;
}

export function buildDsparkInferenceTensorModel(opts: BuildDsparkOptions = {}): TensorModel {
  const preset = DSPARK_MODEL_PRESETS[opts.presetId ?? 'qwen3-14b'];
  const D = preset.hiddenSize;
  const V = preset.vocabSize;
  const rRank = preset.markovRank;
  const K = preset.targetLayerIds.length;
  const layerIdsText = preset.targetLayerIds.join(', ');

  // Concrete runtime sizes (matching qwen.ts style so every shape is a clear integer tuple!)
  const B = 1;
  const P = 8;      // Past verified KV tokens in draft cache
  const Tc = 4;     // Newly verified Target context tokens fed this round
  const G = 7;      // Single draft block size: [x_start, MASK x 6]
  const Sfull = P + Tc + G; // 19 total positions
  const Mkeep = 5;  // Kept draft tokens after confidence threshold
  const Mver = Mkeep + 1; // 6 tokens sent to Target verification
  const Tau = 4;    // 3 accepted draft tokens + 1 residual resampled token

  const model: TensorModel = {
    id: `dspark-inf-${preset.id}-l${opts.activeLayer ?? 1}-s${opts.activeStep ?? 1}-u${opts.unrollLayers ? 1 : 0}`,
    mode: 'inference',
    items: new Map(),
    links: [],
    roots: [],
  };
  const r = new Recipe(model, opts.requested ?? new Set());

  const btDraft = [axis('b', B, '批次'), axis('t', G, '草稿块槽位')];
  const draftHidden = [...btDraft, axis('i', D, '隐藏通道')];
  const ctxRawAxes = [axis('b', B, '批次'), axis('s', Tc, '新增上下文词'), axis('i', K * D, '5层拼接通道')];
  const ctxAxes = [axis('b', B, '批次'), axis('s', Tc, '新增上下文词'), axis('i', D, '隐藏通道')];

  // Root Inputs & Shared Frozen Weights
  const positions = addVar(
    r,
    'inf/positions',
    undefined,
    '绝对词位置编码索引',
    'position_ids',
    [`p_s = s,\\quad 0\\le s < ${P}+${Tc}+${G}=${Sfull}`],
    [axis('a', 1, '位置轴'), axis('b', B, '批次'), axis('s', Sfull, '全部位置')],
    [],
    `历史已确认缓存 P=${P} + 本轮新增上下文 T_c=${Tc} + 当前草稿块 G=${G}。`
  );

  const draftTokens = addVar(
    r,
    'inf/draft_tokens',
    undefined,
    '单块草稿输入 token 编号 [x_start, MASK×6]',
    'draft_input_ids',
    [`I_{\\mathrm{draft}}=[x_{\\mathrm{start}},\\,\\langle\\mathrm{MASK}\\rangle\\times 6]`],
    btDraft,
    [],
    '槽 0 放当前已确认序列末尾锚点词 x_start，其余 6 槽填 mask_token_id。',
    { endpoint: 'tokens', batchPreview: { B, T: G } }
  );

  const wEmbed = addVar(
    r,
    'inf/w_embed',
    undefined,
    '共享冻结 Token Embedding 权重',
    'W_embed',
    [`W_E\\in\\mathbb{R}^{${V}\\times ${D}}`],
    [axis('v', V, '词表'), axis('i', D, '隐藏通道')],
    [],
    '直接共享 Target 冻结词嵌入表，推理与训练全程不占额外副本。',
    { role: '权重' }
  );

  const targetRaw = addVar(
    r,
    'inf/target_raw',
    undefined,
    `Target 增量 5 层特征拼接 (${layerIdsText})`,
    'H_ctx_5L',
    [`H_{\\mathrm{ctx}}=\\operatorname{concat}_{i}\\!\\big(H^{(${preset.targetLayerIds[0]})},\\dots,H^{(${preset.targetLayerIds[4]})}\\big)`],
    ctxRawAxes,
    [],
    `首轮为 Prompt 全长，后续每轮仅传入上一轮刚通过验证的 τ=${Tc} 个新词特征。`
  );

  // 1. Draft Token Embedding
  const embedding = r.group(
    'inf/embedding',
    undefined,
    'Token Embedding · 草稿块嵌入查表',
    draftHidden,
    `词表 ${V} → 隐藏宽度 ${D}`,
    (input) =>
      addVar(
        r,
        'inf/embedding/lookup',
        'inf/embedding',
        '按草稿 token 编号读取嵌入行',
        'X_noise',
        [`X_{b,t,i} = W_E[I_{b,t},\\,i]`],
        draftHidden,
        [input, wEmbed]
      ),
    [wEmbed],
    { entryAxes: btDraft, outName: 'X_noise' }
  );
  r.link(draftTokens, embedding.entry);

  // 2. Context Fusion Bus (fc + hidden_norm)
  const fusion = r.group(
    'inf/fusion',
    undefined,
    '上下文融合降维母线 · fc + hidden_norm',
    ctxAxes,
    `${K * D} 通道 → ${D} 通道（只算 1 次，只读共享给 5 层 K/V）`,
    (input) => {
      const cRaw = dsparkLinear(
        r,
        'inf/fusion/fc',
        'inf/fusion',
        '五层特征线性压缩 self.fc',
        input,
        K * D,
        D,
        ctxAxes,
        { outName: 'C_raw' }
      );
      const cNorm = dsparkNorm(
        r,
        'inf/fusion/hidden_norm',
        'inf/fusion',
        'hidden_norm · 母线 RMSNorm',
        ctxAxes,
        'C_target'
      );
      r.link(cRaw, cNorm.entry);
      return cNorm.exit;
    },
    [],
    { entryAxes: ctxRawAxes, outName: 'C_target', color: 'green' }
  );
  r.link(targetRaw, fusion.entry);

  // 3. 5x Qwen3DSparkDecoderLayer Loop
  const activeLayer = Math.max(1, Math.min(5, opts.activeLayer ?? 1));
  const backbone = repeatStages(
    r,
    'inf/layers',
    '第 1–5 层 · Qwen3DSparkDecoderLayer 循环',
    draftHidden,
    1,
    5,
    activeLayer,
    (layerId, parentId, idx0) =>
      buildDsparkDecoderLayer(r, layerId, parentId, idx0, preset, {
        B,
        qLen: G,
        ctxLen: Tc,
        pastLen: P,
        cTarget: fusion.exit,
        positions,
      }),
    {
      dependencies: [fusion.exit, positions],
      footnote: 'C_target 只读并联进入 5 层 K/V · 跑完即 crop(start) 裁除 7 个草稿槽',
      supportsUnroll: true,
      unrolled: opts.unrollLayers,
    }
  );
  r.link(embedding.exit, backbone.entry);

  // 4. Final RMSNorm (self.norm)
  const finalNorm = dsparkNorm(
    r,
    'inf/final_norm',
    undefined,
    '最终 RMSNorm · self.norm',
    draftHidden,
    'H_block'
  );
  r.link(backbone.exit, finalNorm.entry);

  // 5. Shared Frozen LM Head (Base Draft Logits)
  const logitsAxes = [...btDraft, axis('v', V, '词表')];
  const wLm = addVar(
    r,
    'inf/w_lm',
    undefined,
    '共享冻结 LM Head 输出权重',
    'W_lm',
    [`W_{\\mathrm{lm}}\\in\\mathbb{R}^{${D}\\times ${V}}`],
    [axis('i', D, '隐藏通道'), axis('v', V, '词表')],
    [],
    '复用 Target 冻结 lm_head，7 个草稿槽一次性并行投影。',
    { role: '权重' }
  );

  const baseHead = r.group(
    'inf/base_head',
    undefined,
    '冻结 LM Head · 并行基底词表分数',
    logitsAxes,
    `7 个草稿槽一次矩阵乘得到无条件基底分数 Z_base`,
    (input) =>
      dsparkLinear(
        r,
        'inf/base_head/logits',
        'inf/base_head',
        '7 槽并行投影至词表分数 compute_logits',
        input,
        D,
        V,
        logitsAxes,
        { sharedWeightId: wLm, outName: 'Z_base', frozen: true }
      ),
    [wLm],
    { entryAxes: draftHidden, outName: 'Z_base' }
  );
  r.link(finalNorm.exit, baseHead.entry);

  // 6. 7-Step VanillaMarkov Sequential Low-Rank Sampling Loop
  const activeStep = Math.max(1, Math.min(7, opts.activeStep ?? 1));
  const stepTokenAxes = [axis('b', B, '批次'), axis('t', 1, '当前采样槽')];
  const stepRankAxes = [axis('b', B, '批次'), axis('t', 1, '当前采样槽'), axis('i', rRank, '低秩通道')];
  const stepVocabAxes = [axis('b', B, '批次'), axis('t', 1, '当前采样槽'), axis('v', V, '词表')];

  const markovLoop = repeatStages(
    r,
    'inf/markov',
    `第 1–7 步 · VanillaMarkov 低秩递推采样 (r=${rRank})`,
    btDraft,
    1,
    7,
    activeStep,
    (stepId, parentId, stepIdx0) =>
      r.group(
        stepId,
        parentId,
        `第 ${stepIdx0 + 1} 步 · 低秩转移偏置与草稿词采样`,
        btDraft,
        `不重跑 Transformer 主干，仅做 ${rRank} 维查表与词表偏置叠加`,
        (prevState) => {
          const w1 = r.tensor(stepId + '/w1', stepId, {
            title: 'Markov 前驱嵌入表权重 markov_w1',
            name: 'W_markov1',
            axes: [axis('v', V, '词表'), axis('i', rRank, '低秩通道')],
            math: [`W_1\\in\\mathbb{R}^{${V}\\times ${rRank}}`],
            role: '权重',
          });
          const prevEmb = addVar(
            r,
            stepId + '/prev_emb',
            stepId,
            stepIdx0 === 0 ? '读取锚点词 x_start 低秩嵌入' : `读取上一步采样词 x_${stepIdx0 - 1} 低秩嵌入`,
            'e_prev',
            [
              stepIdx0 === 0
                ? `e_0 = W_1[x_{\\mathrm{start}}]`
                : `e_{${stepIdx0}} = W_1[\\hat{x}_{${stepIdx0 - 1}}]`,
            ],
            stepRankAxes,
            [prevState, draftTokens, w1]
          );
          const w2 = r.tensor(stepId + '/w2', stepId, {
            title: 'Markov 词表偏置投影权重 markov_w2',
            name: 'W_markov2',
            axes: [axis('i', rRank, '低秩通道'), axis('v', V, '词表')],
            math: [`W_2\\in\\mathbb{R}^{${rRank}\\times ${V}}`],
            role: '权重',
          });
          const bias = addVar(
            r,
            stepId + '/bias',
            stepId,
            '低秩投影生成相邻词转移偏置',
            'markov_bias',
            [`\\Delta z_{${stepIdx0}} = e_{${stepIdx0}}\\,W_2`],
            stepVocabAxes,
            [prevEmb, w2]
          );
          const baseSlice = addVar(
            r,
            stepId + '/base_slice',
            stepId,
            `切片第 ${stepIdx0} 槽基底词表分数`,
            'z_base_k',
            [`z^{\mathrm{base}}_{${stepIdx0}} = Z_{\\mathrm{base}}[:,\\,${stepIdx0}: ${stepIdx0 + 1},\\,:]`],
            stepVocabAxes,
            [baseHead.exit]
          );
          const stepLogits = addVar(
            r,
            stepId + '/step_logits',
            stepId,
            '叠加基底分数与 Markov 语法偏置',
            'z_step',
            [`z_{${stepIdx0}} = z^{\\mathrm{base}}_{${stepIdx0}} + \\Delta z_{${stepIdx0}}`],
            stepVocabAxes,
            [baseSlice, bias],
            undefined,
            { color: 'purple' }
          );
          const qProb = addVar(
            r,
            stepId + '/q_prob',
            stepId,
            '温度缩放与 Softmax 草稿概率',
            'q_step',
            [`q_{${stepIdx0}} = \\operatorname{softmax}(z_{${stepIdx0}} / T)`],
            stepVocabAxes,
            [stepLogits]
          );
          const nextTok = addVar(
            r,
            stepId + '/sample',
            stepId,
            `采样第 ${stepIdx0} 槽草稿 token 并写入序列`,
            `x_step_${stepIdx0 + 1}`,
            [`\\hat{x}_{${stepIdx0}} \\sim q_{${stepIdx0}}`],
            btDraft,
            [qProb],
            undefined,
            { color: 'green' }
          );
          void stepTokenAxes;
          return nextTok;
        },
        [baseHead.exit, draftTokens],
        { outName: `x_draft_${stepIdx0 + 1}` }
      ),
    {
      unit: 'step',
      symbolPrefix: 'x_draft',
      dependencies: [baseHead.exit],
      footnote: '每步以前一位刚采样出的 token 修正下一位词表分布',
    }
  );
  r.link(draftTokens, markovLoop.entry);

  // Auxiliary stacked prev_embeddings & draft_probs summarized from the 7-step Markov head
  const ePrevAll = addVar(
    r,
    'inf/prev_embeddings',
    undefined,
    '7 步前驱词低秩嵌入栈',
    'E_prev',
    [`E_{\\mathrm{prev}}=[e_0,\\dots,e_6]`],
    [...btDraft, axis('i', rRank, '低秩通道')],
    [markovLoop.exit],
    '直接复用 Markov 采样过程中查表得到的 7 个前驱低秩向量。'
  );

  // 7. AcceptRatePredictor & Dynamic Prefix Truncation
  const verifyIdAxes = [axis('b', B, '批次'), axis('t', Mver, '截断后送检位置')];
  const confGroup = r.group(
    'inf/confidence',
    undefined,
    'AcceptRatePredictor · 置信度打分与前缀截断',
    verifyIdAxes,
    `拼接 ${D}+${rRank} 维预测单步通过率 · 遇低置信槽提前截断保留前 ${Mkeep} 词`,
    (xDraftIds) => {
      const confFeatAxes = [...btDraft, axis('i', D + rRank, '拼接特征通道')];
      const feat = addVar(
        r,
        'inf/confidence/concat',
        'inf/confidence',
        '沿通道维拼接主干隐藏态与前驱低秩嵌入',
        'F_conf',
        [`F_{\\mathrm{conf}}=\\operatorname{concat}_{i}(H_{\\mathrm{block}},\\,E_{\\mathrm{prev}})`],
        confFeatAxes,
        [finalNorm.exit, ePrevAll],
        `${D} 维语义特征 + ${rRank} 维前驱词特征 = ${D + rRank} 维。`
      );
      const rawLogit = dsparkLinear(
        r,
        'inf/confidence/proj',
        'inf/confidence',
        '置信度线性投影 Linear(D+r → 1)',
        feat,
        D + rRank,
        1,
        [...btDraft, axis('j', 1, '打分输出')],
        { bias: true, outName: 'eta_conf' }
      );
      const probs = addVar(
        r,
        'inf/confidence/sigmoid',
        'inf/confidence',
        'Sigmoid 单步预期通过概率',
        'c_probs',
        [`\\hat{c}_k = \\sigma(\\hat{\\eta}_k),\\quad 0\\le k < 7`],
        btDraft,
        [rawLogit],
        undefined,
        { color: 'green' }
      );
      return addVar(
        r,
        'inf/confidence/truncate',
        'inf/confidence',
        '_confident_prefix_length 截断并拼回锚点词',
        'I_verify',
        [
          `m = \\min\\big(\\{k : \\hat{c}_k < \\tau_{\\mathrm{thr}}\\}\\cup\\{7\\}\\big)`,
          `I_{\\mathrm{verify}} = [x_{\\mathrm{start}},\\,\\hat{x}_{0:m}]`,
        ],
        verifyIdAxes,
        [xDraftIds, draftTokens, probs],
        `本例保留前 m=${Mkeep} 个高置信草稿词，连同锚点共 ${Mver} 个位置送入 Target 并行核验。`,
        { color: 'green' }
      );
    },
    [finalNorm.exit, ePrevAll, draftTokens],
    { entryAxes: btDraft, outName: 'I_verify', color: 'green' }
  );
  r.link(markovLoop.exit, confGroup.entry);

  // 8. Target Single-Pass Parallel Verification, Residual Resampling & TargetCache Crop
  const commitAxes = [axis('b', B, '批次'), axis('t', Tau, '本轮确认推进词')];
  const verifyLogitsAxes = [axis('b', B, '批次'), axis('t', Mver, '送检位置'), axis('v', V, '词表')];
  const checkAxes = [axis('b', B, '批次'), axis('t', Mkeep, '候选草稿槽')];

  const verifyGroup = r.group(
    'inf/verify',
    undefined,
    'Target 单次并行核验、残差重采样与 Cache crop',
    commitAxes,
    `一次 Target 前向核验 ${Mver} 位 · 无损确认推进 τ=${Tau} 个真实 token`,
    (verifyIds) => {
      const pTgt = addVar(
        r,
        'inf/verify/target_probs',
        'inf/verify',
        'Target 单次并行前向求各位置真实词表概率',
        'P_target',
        [`P_{\\mathrm{tgt}}=\\operatorname{softmax}\\!\\big(\\operatorname{Target}(I_{\\mathrm{verify}},\\,\\mathcal{C}_{\\mathrm{target}})\\big)`],
        verifyLogitsAxes,
        [verifyIds, wLm]
      );
      const hVer = addVar(
        r,
        'inf/verify/target_hidden',
        'inf/verify',
        `同步抽取核验段 5 层隐藏态 (${layerIdsText})`,
        'H_verified',
        [`H_{\\mathrm{ver}}=\\operatorname{concat}_{i}\\!\\big(H_{\\mathrm{tgt}}^{(l)}\\big)`],
        [axis('b', B, '批次'), axis('t', Mver, '送检位置'), axis('i', K * D, '5层拼接通道')],
        [verifyIds]
      );
      const acceptProb = addVar(
        r,
        'inf/verify/accept_prob',
        'inf/verify',
        '逐槽无损拒绝采样接受率 min(1, p/q)',
        'alpha_accept',
        [`\\alpha_k = \\min\\!\\Big(1,\\,\\frac{P_{\\mathrm{tgt},k}(\\hat{x}_k)}{q_k(\\hat{x}_k)}\\Big)`],
        checkAxes,
        [pTgt, markovLoop.exit],
        undefined,
        { color: 'purple' }
      );
      const prefixMask = addVar(
        r,
        'inf/verify/cumprod',
        'inf/verify',
        'cumprod 连续通过前缀掩码与通过数 a',
        'accept_mask',
        [`a = \\sum_{k=0}^{m-1}\\prod_{j=0}^{k}\\mathbb{I}[u_j < \\alpha_j]`],
        checkAxes,
        [acceptProb]
      );
      const residualTok = addVar(
        r,
        'inf/verify/residual_sample',
        'inf/verify',
        '拒绝位残差重采样 sample_residual(p−q) 或末位 Bonus 词',
        'x_bonus',
        [`p_{\\mathrm{res}}(v)=\\frac{\\max(0,\\,P_{\\mathrm{tgt},a}(v)-q_a(v))}{\\sum_{v'}\\max(0,\\,P_{\\mathrm{tgt},a}(v')-q_a(v'))}`],
        [axis('b', B, '批次'), axis('t', 1, '纠偏/Bonus词')],
        [pTgt, markovLoop.exit, prefixMask],
        '严格保证最终输出分布与纯 Target 自回归解码 100% 数学一致。',
        { color: 'purple' }
      );
      addVar(
        r,
        'inf/verify/cache_crop',
        'inf/verify',
        'TargetCache.crop(s+τ) 并切片下轮增量 5 层特征',
        'H_ctx_next',
        [`\\mathcal{C}_{\\mathrm{target}}.\\operatorname{crop}(s+\\tau),\\quad H_{\\mathrm{next}}=H_{\\mathrm{ver}}[:,\\,:\\tau,\\,:]`],
        [axis('b', B, '批次'), axis('t', Tau, '新增确认词'), axis('i', K * D, '5层拼接通道')],
        [hVer, prefixMask],
        `裁除被拒绝草稿留在 Target 缓存尾部的无效 KV，并将前 τ=${Tau} 位特征交给下一轮。`,
        { role: '状态交接', color: 'green' }
      );
      return addVar(
        r,
        'inf/verify/committed',
        'inf/verify',
        '拼接通过前缀与纠偏词得本轮正式输出',
        'y_committed',
        [`y_{0:\\tau}=[\\hat{x}_{0:a},\\,x^\\star],\\quad \\tau = a + 1`],
        commitAxes,
        [verifyIds, prefixMask, residualTok],
        undefined,
        { color: 'green' }
      );
    },
    [wLm, markovLoop.exit],
    { entryAxes: verifyIdAxes, outName: 'y_committed', color: 'green' }
  );
  r.link(confGroup.exit, verifyGroup.entry);

  return finishRecipe(model);
}

export function buildDsparkTrainingTensorModel(opts: BuildDsparkOptions = {}): TensorModel {
  const preset = DSPARK_MODEL_PRESETS[opts.presetId ?? 'qwen3-14b'];
  const D = preset.hiddenSize;
  const V = preset.vocabSize;
  const rRank = preset.markovRank;
  const K = preset.targetLayerIds.length;
  const layerIdsText = preset.targetLayerIds.join(', ');

  // Concrete representative dimensions (exact integer shapes at every step!)
  const B = 2;
  const S = 16;          // Context sequence length
  const N = 4;           // Sampled anchors per sequence in dimension display (production N=512)
  const G = 7;           // Block size
  const Q = N * G;       // 28 flattened draft query slots
  const KV = S + Q;      // 44 concatenated context + draft KV positions

  const model: TensorModel = {
    id: `dspark-trn-${preset.id}-l${opts.activeLayer ?? 1}-u${opts.unrollLayers ? 1 : 0}`,
    mode: 'training',
    items: new Map(),
    links: [],
    roots: [],
  };
  const r = new Recipe(model, opts.requested ?? new Set());

  const bsAxes = [axis('b', B, '批次'), axis('s', S, '完整序列位置')];
  const ctxRawAxes = [...bsAxes, axis('i', K * D, '5层拼接通道')];
  const ctxAxes = [...bsAxes, axis('i', D, '隐藏通道')];
  const flatDraftAxes = [axis('b', B, '批次'), axis('t', Q, '展平草稿槽 N×7'), axis('i', D, '隐藏通道')];
  const block4dHidden = [axis('b', B, '批次'), axis('n', N, '采样锚点块'), axis('k', G, '块内槽位'), axis('i', D, '隐藏通道')];
  const block4dVocab = [axis('b', B, '批次'), axis('n', N, '采样锚点块'), axis('k', G, '块内槽位'), axis('v', V, '词表')];
  const block3dAxes = [axis('b', B, '批次'), axis('n', N, '采样锚点块'), axis('k', G, '块内槽位')];

  // Root Inputs & Shared Frozen Weights
  const positions = addVar(
    r,
    'trn/positions',
    undefined,
    '前文与多锚点草稿块绝对词位置',
    'position_ids',
    [`p=[0,\\dots,S-1\\;\\|\\;(a_n+0,\\dots,a_n+6)_{n=0..N-1}]`],
    [axis('a', 1, '位置轴'), axis('b', B, '批次'), axis('s', KV, '上下文+草稿位置')],
    [],
    `前 S=${S} 位为原序列位置，后 N×7=${Q} 位按各锚点起点 a_n 连续编号。`
  );

  const tokens = addVar(
    r,
    'trn/tokens',
    undefined,
    'On-Policy 样本序列 token 编号',
    'input_ids',
    [`I\\in\\{0,\\dots,${V - 1}\\}^{${B}\\times ${S}}`],
    bsAxes,
    [],
    '由 Target 自生成回答并经对话模板解析器对齐。',
    { endpoint: 'tokens', batchPreview: { B, T: S } }
  );

  const lossMask = addVar(
    r,
    'trn/loss_mask',
    undefined,
    'Assistant 回复区间损失掩码',
    'loss_mask',
    [`m^{\\mathrm{loss}}_{b,s}\\in\\{0,1\\}`],
    bsAxes,
    [],
    '仅对 Assistant 回复 token 置 1，Prompt 与 User 轮次全部置 0。'
  );

  const wEmbed = addVar(
    r,
    'trn/w_embed',
    undefined,
    '共享冻结 Token Embedding 权重',
    'W_embed',
    [`W_E\\in\\mathbb{R}^{${V}\\times ${D}}`],
    [axis('v', V, '词表'), axis('i', D, '隐藏通道')],
    [],
    'requires_grad=False，与 Target 共享词嵌入矩阵。',
    { role: '权重' }
  );

  const wLm = addVar(
    r,
    'trn/w_lm',
    undefined,
    '共享冻结 LM Head 输出权重',
    'W_lm',
    [`W_{\\mathrm{lm}}\\in\\mathbb{R}^{${D}\\times ${V}}`],
    [axis('i', D, '隐藏通道'), axis('v', V, '词表')],
    [],
    '同时用于还原教师目标分布 P_target 与计算草稿基底分数 Z_base。',
    { role: '权重' }
  );

  // 1. Offline Target Feature Extraction (prepare_target_cache.py)
  const offline = r.group(
    'trn/offline_cache',
    undefined,
    `离线 Target 特征缓存 · 5 层拼接 (${layerIdsText})`,
    ctxRawAxes,
    `Target 无梯度前向一次抽取 5 层特征 H_ctx 与末层隐藏态 H_last`,
    (seqIn) =>
      addVar(
        r,
        'trn/offline_cache/hook_concat',
        'trn/offline_cache',
        `抽取 [${layerIdsText}] 层并沿通道拼接`,
        'H_ctx',
        [`H_{\\mathrm{ctx}}=\\operatorname{concat}_{i}\\!\\big(H^{(${preset.targetLayerIds[0]})},\\dots,H^{(${preset.targetLayerIds[4]})}\\big)`],
        ctxRawAxes,
        [seqIn],
        '禁用最末层，避免最终 RMSNorm 抹平跨深度特征尺度。'
      ),
    [],
    { entryAxes: bsAxes, outName: 'H_ctx' }
  );
  r.link(tokens, offline.entry);

  const hLast = addVar(
    r,
    'trn/h_last',
    undefined,
    '离线缓存 Target 末层隐藏态',
    'H_last',
    [`H_{\\mathrm{last}}=\\operatorname{Target}_{\\mathrm{final}}(I)`],
    ctxAxes,
    [tokens],
    '仅缓存 D 维末层特征，免存 V=151936 维巨型词表分数（节省约 30 倍磁盘）。'
  );

  // 2. Multi-Anchor Sampling & Noise Block Embedding (common.py)
  const anchorAxes = [axis('b', B, '批次'), axis('n', N, '采样锚点')];
  const anchorsNode = addVar(
    r,
    'trn/anchors',
    undefined,
    '合法 Assistant 锚点位置随机采样',
    'anchors',
    [`a_{b,n}\\sim\\big\\{s < S-1 : m^{\\mathrm{loss}}_{b,s}=1 \\wedge m^{\\mathrm{loss}}_{b,s+1}=1\\big\\}`],
    anchorAxes,
    [lossMask],
    '确保每个锚点位于有效回复区间且后面至少紧跟 1 个有效目标词（生产默认 N=512）。'
  );

  const noiseGroup = r.group(
    'trn/noise_embed',
    undefined,
    '多锚点草稿块构造与冻结嵌入 · create_noise_embed',
    flatDraftAxes,
    `每个锚点构造 [I_{a_n}, MASK×6] 并展平为 ${Q} 个并行查询槽`,
    (seqIn) => {
      const flatIdsAxes = [axis('b', B, '批次'), axis('t', Q, '展平草稿槽 N×7')];
      const noiseIds = addVar(
        r,
        'trn/noise_embed/ids',
        'trn/noise_embed',
        '构造 N 个 [锚点词, MASK×6] 草稿输入序列',
        'I_noise',
        [`I^{\\mathrm{noise}}_{b,\\,7n:7n+7}=[I_{b,a_{b,n}},\\,\\langle\\mathrm{MASK}\\rangle\\times 6]`],
        flatIdsAxes,
        [seqIn, anchorsNode]
      );
      return addVar(
        r,
        'trn/noise_embed/lookup',
        'trn/noise_embed',
        '按编号查共享冻结词嵌入表',
        'X_noise',
        [`X^{\\mathrm{noise}}_{b,t,i}=W_E[I^{\\mathrm{noise}}_{b,t},\\,i]`],
        flatDraftAxes,
        [noiseIds, wEmbed],
        undefined,
        { color: 'green' }
      );
    },
    [anchorsNode, wEmbed],
    { entryAxes: bsAxes, outName: 'X_noise' }
  );
  r.link(tokens, noiseGroup.entry);

  // 3. Context Fusion Bus (fc + hidden_norm)
  const fusion = r.group(
    'trn/fusion',
    undefined,
    '上下文融合降维母线 · fc + hidden_norm',
    ctxAxes,
    `${K * D} 通道 → ${D} 通道（层外算 1 次，汇聚全部 5 层 K/V 回传梯度）`,
    (hCtxIn) => {
      const cRaw = dsparkLinear(
        r,
        'trn/fusion/fc',
        'trn/fusion',
        '五层特征线性融合投影 self.fc',
        hCtxIn,
        K * D,
        D,
        ctxAxes,
        { outName: 'C_raw' }
      );
      const cNorm = dsparkNorm(
        r,
        'trn/fusion/hidden_norm',
        'trn/fusion',
        'hidden_norm · 母线 RMSNorm',
        ctxAxes,
        'C_target'
      );
      r.link(cRaw, cNorm.entry);
      return cNorm.exit;
    },
    [],
    { entryAxes: ctxRawAxes, outName: 'C_target', color: 'green' }
  );
  r.link(offline.exit, fusion.entry);

  // 4. FlexAttention 2D Block-Sparse Visibility Mask (common.py)
  const maskAxes = [axis('b', B, '批次'), axis('t', Q, '草稿 Query 槽'), axis('s', KV, '上下文+草稿 Key')];
  const flexMask = r.group(
    'trn/flex_mask',
    undefined,
    'FlexAttention 二维块稀疏掩码 · create_block_mask',
    maskAxes,
    `前文严格因果 s < a_n（防锚点重复）· 同锚点块 7×7 全双向可见`,
    (ancIn) => {
      const ctxMask = addVar(
        r,
        'trn/flex_mask/ctx_rule',
        'trn/flex_mask',
        '前文严格小于锚点因果条件',
        'M_ctx',
        [`M^{\\mathrm{ctx}}_{t,s}=\\mathbb{I}\\big[s < ${S} \\;\\wedge\\; s < a_{\\lfloor t/7\\rfloor}\\big]`],
        [axis('b', B, '批次'), axis('t', Q, '草稿 Query 槽'), axis('s', S, '前文 Key')],
        [ancIn],
        '必须严格 s < a_n 而非 <=，因为锚点词本身已放在当前草稿块槽 0。'
      );
      const blkMask = addVar(
        r,
        'trn/flex_mask/blk_rule',
        'trn/flex_mask',
        '同锚点块 7×7 内部全双向可见条件',
        'M_draft',
        [`M^{\\mathrm{draft}}_{t,s}=\\mathbb{I}\\big[s \\ge ${S} \\;\\wedge\\; \\lfloor t/7\\rfloor = \\lfloor (s-${S})/7\\rfloor\\big]`],
        [axis('b', B, '批次'), axis('t', Q, '草稿 Query 槽'), axis('s', Q, '草稿 Key')],
        [ancIn],
        undefined,
        { color: 'purple' }
      );
      return addVar(
        r,
        'trn/flex_mask/combine',
        'trn/flex_mask',
        '合并块稀疏加性注意力掩码',
        'M_flex',
        [`M^{\\mathrm{flex}}_{t,s}=\\begin{cases}0 & M^{\\mathrm{ctx}}\\vee M^{\\mathrm{draft}}\\\\-\\infty & \\text{其余不可见位置}\\end{cases}`],
        maskAxes,
        [ctxMask, blkMask],
        '编译为 Triton 块稀疏内核，直接跳过全零不可见块并共享传入 5 层。',
        { color: 'green' }
      );
    },
    [],
    { entryAxes: anchorAxes, outName: 'M_flex' }
  );
  r.link(anchorsNode, flexMask.entry);

  // 5. 5x Qwen3DSparkDecoderLayer Loop
  const activeLayer = Math.max(1, Math.min(5, opts.activeLayer ?? 1));
  const backbone = repeatStages(
    r,
    'trn/layers',
    '第 1–5 层 · Qwen3DSparkDecoderLayer 循环',
    flatDraftAxes,
    1,
    5,
    activeLayer,
    (layerId, parentId, idx0) =>
      buildDsparkDecoderLayer(r, layerId, parentId, idx0, preset, {
        B,
        qLen: Q,
        ctxLen: S,
        pastLen: 0,
        cTarget: fusion.exit,
        positions,
        flexMask: flexMask.exit,
      }),
    {
      dependencies: [fusion.exit, flexMask.exit, positions],
      footnote: 'C_target 与 M_flex 只读并联广播进 5 层 · 草稿流串行穿过 5 层',
      supportsUnroll: true,
      unrolled: opts.unrollLayers,
    }
  );
  r.link(noiseGroup.exit, backbone.entry);

  // 6. Final RMSNorm & 4D Block Reshape
  const normAndReshape = r.group(
    'trn/final_norm',
    undefined,
    '最终 RMSNorm 与四维锚点块重塑',
    block4dHidden,
    `归一化后由 [${B}, ${Q}, ${D}] 重塑为 [${B}, ${N}, 7, ${D}]`,
    (h5In) => {
      const normed = dsparkNorm(
        r,
        'trn/final_norm/norm',
        'trn/final_norm',
        'self.norm · 最终 RMSNorm',
        flatDraftAxes,
        'H_norm'
      );
      r.link(h5In, normed.entry);
      return addVar(
        r,
        'trn/final_norm/reshape',
        'trn/final_norm',
        '拆分展平草稿轴为 [锚点块 N, 块内槽位 7]',
        'H_out_4d',
        [
          `[${tint('b', String(B))},\\,${tint('t', String(Q))},\\,${tint('i', String(D))}]\\xrightarrow{\\mathrm{reshape}}[${tint('b', String(B))},\\,${tint('n', String(N))},\\,${tint('k', '7')},\\,${tint('i', String(D))}]`,
        ],
        block4dHidden,
        [normed.exit],
        undefined,
        { color: 'green' }
      );
    },
    [],
    { entryAxes: flatDraftAxes, outName: 'H_out_4d', color: 'green' }
  );
  r.link(backbone.exit, normAndReshape.entry);

  // 7. Aligned Teacher Target Distribution (gather + frozen W_lm)
  const teacherGroup = r.group(
    'trn/teacher_dist',
    undefined,
    '对齐教师分布还原 · gather + 冻结 LM Head',
    block4dVocab,
    `按锚点偏移 a_n+k 采集 H_last 并乘冻结 W_lm 还原教师概率 P_target`,
    (hLastIn) => {
      const gathered = addVar(
        r,
        'trn/teacher_dist/gather',
        'trn/teacher_dist',
        '按各锚点槽位索引 a_n+k 采集末层隐藏态',
        'H_aligned',
        [`H^{\\mathrm{aligned}}_{b,n,k,:}=H^{\\mathrm{last}}_{b,\\,\\min(a_{b,n}+k,\\,S-1),\\,:}`],
        block4dHidden,
        [hLastIn, anchorsNode],
        '原序列位置 a_n+k 处的 Target 末层状态正好负责预测目标位置 a_n+k+1 的词。'
      );
      const tLogits = dsparkLinear(
        r,
        'trn/teacher_dist/logits',
        'trn/teacher_dist',
        '乘共享冻结输出头得对齐教师分数',
        gathered,
        D,
        V,
        block4dVocab,
        { sharedWeightId: wLm, outName: 'Z_target', frozen: true }
      );
      return addVar(
        r,
        'trn/teacher_dist/softmax',
        'trn/teacher_dist',
        'Softmax 归一化教师目标词表分布',
        'P_target',
        [`P_{\\mathrm{target}}=\\operatorname{softmax}(Z_{\\mathrm{target}})`],
        block4dVocab,
        [tLogits],
        undefined,
        { color: 'green' }
      );
    },
    [anchorsNode, wLm],
    { entryAxes: ctxAxes, outName: 'P_target' }
  );
  r.link(hLast, teacherGroup.entry);

  // 8. Teacher-Forced VanillaMarkov Parallel Logits & Draft Distribution
  const ePrev4dAxes = [axis('b', B, '批次'), axis('n', N, '采样锚点块'), axis('k', G, '块内槽位'), axis('i', rRank, '低秩通道')];
  const prevIdsNode = addVar(
    r,
    'trn/prev_ids',
    undefined,
    'Teacher-Forcing 真实前驱词编号',
    'I_prev',
    [`I^{\\mathrm{prev}}_{b,n,k}=I_{b,\\,a_{b,n}+k},\\quad 0\\le k < 7`],
    block3dAxes,
    [tokens, anchorsNode],
    '训练期已知真实前驱序列 [锚点词, 目标词 0..5]，故 7 槽可一次性并行查表！'
  );

  const wMarkov1 = addVar(
    r,
    'trn/w_markov1',
    undefined,
    `VanillaMarkov 低秩嵌入权重 W1 (r=${rRank})`,
    'W_markov1',
    [`W_1\\in\\mathbb{R}^{${V}\\times ${rRank}}`],
    [axis('v', V, '词表'), axis('i', rRank, '低秩通道')],
    [],
    undefined,
    { role: '权重' }
  );

  const ePrevTrn = addVar(
    r,
    'trn/e_prev',
    undefined,
    '并行查表得前驱词低秩嵌入',
    'E_prev',
    [`E^{\\mathrm{prev}}_{b,n,k,:}=W_1[I^{\\mathrm{prev}}_{b,n,k}]`],
    ePrev4dAxes,
    [prevIdsNode, wMarkov1],
    '同时提供给 Markov 词表偏置投影 W2 与置信度预测头 AcceptRatePredictor。'
  );

  const markovTrn = r.group(
    'trn/markov_head',
    undefined,
    `冻结 LM Head + VanillaMarkov 并行偏置 (r=${rRank})`,
    block4dVocab,
    `并行基底分数 Z_base 叠加低秩转移偏置 E_prev·W2 得草稿预测分布 P_draft`,
    (h4dIn) => {
      const zBase = dsparkLinear(
        r,
        'trn/markov_head/base_logits',
        'trn/markov_head',
        '乘共享冻结输出头得并行基底分数',
        h4dIn,
        D,
        V,
        block4dVocab,
        { sharedWeightId: wLm, outName: 'Z_base', frozen: true }
      );
      const bias = dsparkLinear(
        r,
        'trn/markov_head/w2_bias',
        'trn/markov_head',
        '低秩转移偏置投影 markov_w2',
        ePrevTrn,
        rRank,
        V,
        block4dVocab,
        { outName: 'Delta_Z' }
      );
      const zDraft = addVar(
        r,
        'trn/markov_head/add_bias',
        'trn/markov_head',
        '叠加基底分数与相邻词转移偏置',
        'Z_draft',
        [`Z_{\\mathrm{draft}} = Z_{\\mathrm{base}} + \\Delta Z`],
        block4dVocab,
        [zBase, bias],
        undefined,
        { color: 'purple' }
      );
      return addVar(
        r,
        'trn/markov_head/softmax',
        'trn/markov_head',
        'Softmax 归一化草稿预测词表分布',
        'P_draft',
        [`P_{\\mathrm{draft}}=\\operatorname{softmax}(Z_{\\mathrm{draft}})`],
        block4dVocab,
        [zDraft],
        undefined,
        { color: 'green' }
      );
    },
    [wLm, ePrevTrn],
    { entryAxes: block4dHidden, outName: 'P_draft' }
  );
  r.link(normAndReshape.exit, markovTrn.entry);

  // 9. AcceptRatePredictor Head
  const confTrn = r.group(
    'trn/conf_head',
    undefined,
    `AcceptRatePredictor · 单步接受率预测头 (${D}+${rRank}→1)`,
    block3dAxes,
    `拼接主干隐藏态与前驱低秩嵌入，线性预测各槽位存活分数 η_conf`,
    (h4dIn) => {
      const catAxes = [axis('b', B, '批次'), axis('n', N, '采样锚点块'), axis('k', G, '块内槽位'), axis('i', D + rRank, '拼接特征通道')];
      const cat = addVar(
        r,
        'trn/conf_head/concat',
        'trn/conf_head',
        '沿通道轴拼接主干特征与前驱嵌入',
        'F_conf',
        [`F_{\\mathrm{conf}}=\\operatorname{concat}_{i}(H_{\\mathrm{out}},\\,E_{\\mathrm{prev}})`],
        catAxes,
        [h4dIn, ePrevTrn]
      );
      const raw = dsparkLinear(
        r,
        'trn/conf_head/proj',
        'trn/conf_head',
        '线性打分投影 Linear(D+r → 1)',
        cat,
        D + rRank,
        1,
        [...block3dAxes, axis('j', 1, '打分通道')],
        { bias: true, outName: 'eta_raw' }
      );
      return addVar(
        r,
        'trn/conf_head/squeeze',
        'trn/conf_head',
        '压缩末维单例轴得置信度 Logits',
        'eta_conf',
        [`\\hat{\\eta}_{b,n,k}=\\mathrm{eta\\_raw}_{b,n,k,0}`],
        block3dAxes,
        [raw],
        undefined,
        { color: 'green' }
      );
    },
    [ePrevTrn],
    { entryAxes: block4dHidden, outName: 'eta_conf', color: 'green' }
  );
  r.link(normAndReshape.exit, confTrn.entry);

  // 10. Position-Decayed Hybrid Loss (0.9*L1 + 0.1*CE + 1.0*BCE)
  const lossGroup = r.group(
    'trn/loss',
    undefined,
    '位置衰减混合损失 · 0.9·L1 + 0.1·CE + 1.0·BCE',
    [],
    `cumprod 连续有效前缀 × exp(-k/4) 位置衰减 · 自蒸馏接受率 .detach() 监督置信度`,
    (pDraftIn) => {
      const valid = addVar(
        r,
        'trn/loss/slot_valid',
        'trn/loss',
        '单槽未越界且位于 Assistant 回复区判据',
        'slot_valid',
        [`v_{b,n,k}=\\mathbb{I}\\big[a_{b,n}+k+1 < S \\;\\wedge\\; m^{\\mathrm{loss}}_{b,\\,a_{b,n}+k+1}=1\\big]`],
        block3dAxes,
        [lossMask, anchorsNode]
      );
      const cumMask = addVar(
        r,
        'trn/loss/cumprod',
        'trn/loss',
        '沿块内槽位轴 cumprod 连续有效前缀掩码',
        'eval_mask',
        [`e_{b,n,k}=\\prod_{j=0}^{k} v_{b,n,j}`],
        block3dAxes,
        [valid],
        '一旦某槽离开回复区或越界，其后所有槽权重永久归零，匹配推理期前缀拒绝机制。'
      );
      const weightMask = addVar(
        r,
        'trn/loss/decay_weight',
        'trn/loss',
        '乘指数位置衰减权重 exp(-k / 4.0)',
        'w_loss',
        [`w_{b,n,k}=e_{b,n,k}\\cdot \\exp(-k/4.0)`],
        block3dAxes,
        [cumMask]
      );
      const l1Loss = addVar(
        r,
        'trn/loss/l1',
        'trn/loss',
        '总变差 L1 词表分布对齐损失',
        'L_l1',
        [`\\mathcal{L}_{\\mathrm{L1}}=\\frac{\\sum w_{b,n,k}\\|P_{\\mathrm{draft},b,n,k}-P_{\\mathrm{target},b,n,k}\\|_1}{\\sum w_{b,n,k}}`],
        [],
        [pDraftIn, teacherGroup.exit, weightMask],
        '最小化 L1 距离等价于直接最大化拒绝采样理论接受率 1 - 0.5·L1。'
      );
      const ceLoss = addVar(
        r,
        'trn/loss/ce',
        'trn/loss',
        '目标词交叉熵辅助损失',
        'L_ce',
        [`\\mathcal{L}_{\\mathrm{CE}}=\\frac{\\sum w_{b,n,k}\\big(-\\log P_{\\mathrm{draft}}(I_{b,a_{b,n}+k+1})\\big)}{\\sum w_{b,n,k}}`],
        [],
        [pDraftIn, tokens, anchorsNode, weightMask]
      );
      const alphaStar = addVar(
        r,
        'trn/loss/alpha_detach',
        'trn/loss',
        '自蒸馏理论接受率真值（.detach() 停止梯度）',
        'alpha_star',
        [`\\alpha^*_{b,n,k}=\\operatorname{sg}\\!\\Big[\\operatorname{clamp}\\!\\big(1-\\tfrac{1}{2}\\|P_{\\mathrm{draft}}-P_{\\mathrm{target}}\\|_1,\\,0,\\,1\\big)\\Big]`],
        block3dAxes,
        [pDraftIn, teacherGroup.exit],
        '必须 .detach() 截断梯度，防止 BCE 反向把草稿词表分布故意拉差来迎合低置信预测。',
        { color: 'purple' }
      );
      const bceLoss = addVar(
        r,
        'trn/loss/bce',
        'trn/loss',
        '置信度二元交叉熵损失 BCEWithLogits',
        'L_bce',
        [`\\mathcal{L}_{\\mathrm{BCE}}=\\frac{\\sum w_{b,n,k}\\operatorname{BCEWithLogits}(\\hat{\\eta}_{b,n,k},\\,\\alpha^*_{b,n,k})}{\\sum w_{b,n,k}}`],
        [],
        [confTrn.exit, alphaStar, weightMask]
      );
      return addVar(
        r,
        'trn/loss/total',
        'trn/loss',
        '加权混合总损失 backward()',
        'L_total',
        [`\\mathcal{L}_{\\mathrm{total}}=0.9\\,\\mathcal{L}_{\\mathrm{L1}}+0.1\\,\\mathcal{L}_{\\mathrm{CE}}+1.0\\,\\mathcal{L}_{\\mathrm{BCE}}`],
        [],
        [l1Loss, ceLoss, bceLoss],
        '反向传播更新 fc、hidden_norm、5 层双流主干、Markov W1/W2 与置信度头。',
        { color: 'green' }
      );
    },
    [teacherGroup.exit, confTrn.exit, lossMask, anchorsNode, tokens],
    { entryAxes: block4dVocab, outName: 'L_total', color: 'green' }
  );
  r.link(markovTrn.exit, lossGroup.entry);

  return finishRecipe(model);
}

// ============================================================================
// 5. Descendants, Dependency Tracing & Original Hierarchical Layout Projection
// ============================================================================

const phaseColors: Record<NonNullable<TensorItem['phase']>, string> = {
  initial: '#326fcd',
  iteration: '#c87b20',
  result: '#078675',
};

const descendantCache = new WeakMap<TensorModel, Map<string, Set<string>>>();
export function descendants(model: TensorModel, id: string): Set<string> {
  let cache = descendantCache.get(model);
  if (!cache) {
    cache = new Map();
    descendantCache.set(model, cache);
  }
  const existing = cache.get(id);
  if (existing) return existing;
  const found = new Set<string>();
  const visit = (key: string) => {
    if (found.has(key)) return;
    found.add(key);
    for (const child of model.items.get(key)?.children ?? []) visit(child);
  };
  visit(id);
  cache.set(id, found);
  return found;
}

export function traceTensor(model: TensorModel, selected: string | null) {
  const upstream = new Set<string>();
  const downstream = new Set<string>();
  const edges = new Set<string>();
  if (!selected || !model.items.has(selected)) return { upstream, downstream, edges };

  const members = descendants(model, selected);
  const seeds = [...members].filter((id) => !model.items.get(id)?.children);
  const upMap = new Map<string, TensorLink[]>();
  const downMap = new Map<string, TensorLink[]>();
  for (const e of model.links) {
    upMap.set(e.target, [...(upMap.get(e.target) ?? []), e]);
    downMap.set(e.source, [...(downMap.get(e.source) ?? []), e]);
  }

  const walk = (dir: 'up' | 'down') => {
    const queue = [...seeds];
    const seen = new Set(queue);
    const bucket = dir === 'up' ? upstream : downstream;
    const index = dir === 'up' ? upMap : downMap;
    for (let cursor = 0; cursor < queue.length; cursor++) {
      const id = queue[cursor];
      for (const e of index.get(id) ?? []) {
        edges.add(e.id);
        const next = dir === 'up' ? e.source : e.target;
        if (!seen.has(next)) {
          seen.add(next);
          bucket.add(next);
          queue.push(next);
        }
      }
    }
  };
  walk('up');
  walk('down');
  return { upstream, downstream, edges };
}

function estimateCardSize(item: TensorItem, isRoot: boolean, hasStates: boolean): { width: number; height: number } {
  if (isRoot && item.isAddOperator) return { width: 64, height: 64 };
  if (item.endpoint === 'tokens') return { width: 420 + (hasStates ? 108 : 0), height: 192 };
  if (item.endpoint === 'logits') return { width: 500 + (hasStates ? 108 : 0), height: 236 };

  if (isRoot) {
    const titleVisualLen = [...item.title].reduce((s, c) => s + (/[\u3400-\u9fff]/.test(c) ? 1 : 0.56), 0);
    const rootW = Math.max(304, Math.min(388, Math.ceil(titleVisualLen * 14.2 + 92)));
    const rootH = item.repeat ? 108 : 84;
    return { width: rootW + (hasStates ? 108 : 0), height: rootH + (hasStates ? 32 : 0) };
  }

  if (item.children) {
    const subTitleLen = [...item.title].reduce((s, c) => s + (/[\u3400-\u9fff]/.test(c) ? 1 : 0.56), 0);
    const subW = item.repeat ? 436 : Math.max(340, Math.min(440, Math.ceil(subTitleLen * 14.2 + 96)));
    return {
      width: subW + (hasStates ? 108 : 0),
      height: (item.repeat ? 168 : 134) + (hasStates ? 32 : 0),
    };
  }

  // Leaf recipe card with 20px \displaystyle KaTeX formula(s) & optional note
  const mathLines = item.math?.length ?? 1;
  const maxFormulaChars = Math.max(
    18,
    ...(item.math ?? [item.formula]).map((m) =>
      m
        .replace(/\\(?:operatorname|mathrm|mathbb|mathcal|left|right|color|lfloor|rfloor|dots|quad|;|!|,)/g, '')
        .replace(/#[0-9a-fA-F]{6}/g, '').length
    )
  );
  const width = Math.max(430, Math.min(520, 260 + maxFormulaChars * 5));
  const plainNote = (item.note ?? '').replace(/\\[a-z]+/gi, '').replace(/[{}$]/g, '');
  const noteVisualLen = [...plainNote].reduce((sum, c) => sum + (/[\u3400-\u9fff]/.test(c) ? 1 : 0.55), 0);
  const noteLines = plainNote ? Math.ceil(noteVisualLen / Math.floor((width - 28) / 12.2)) : 0;

  if (item.phase) {
    return { width: 410, height: 136 + noteLines * 19 };
  }
  const tallMathBonus = (item.math ?? []).reduce(
    (bonus, m) =>
      bonus + (/\\(?:frac|prod|sum_|begin\{cases\})/.test(m) ? 24 : 0),
    0
  );
  const height =
    176 + Math.max(0, mathLines - 1) * 42 + tallMathBonus + noteLines * 19 + (noteLines ? 8 : 0);
  return { width: width + (hasStates ? 108 : 0), height: height + (hasStates ? 32 : 0) };
}

function layoutTensorModel(model: TensorModel, expanded: Set<string>): {
  nodes: ExplorerFlowNode[];
  edges: ExplorerFlowEdge[];
  visibleFor: Map<string, string>;
} {
  const visibleFor = new Map<string, string>();
  const visible = new Set<string>();
  const sizes = new Map<string, { width: number; height: number }>();
  const positions = new Map<string, { x: number; y: number }>();

  function reveal(id: string, collapsed?: string) {
    const item = model.items.get(id)!;
    if (item.boundaryState) {
      visibleFor.set(id, collapsed ?? item.parent!);
      return;
    }
    visibleFor.set(id, collapsed ?? id);
    if (!collapsed) visible.add(id);
    for (const child of item.children ?? []) {
      reveal(child, collapsed ?? (expanded.has(id) ? undefined : id));
    }
  }
  model.roots.forEach((id) => reveal(id));
  for (const item of model.items.values()) {
    if (item.boundarySource) visibleFor.set(item.id, visibleFor.get(item.boundarySource)!);
  }

  const stateNodes = new Set<string>();
  for (const edge of model.links) {
    const srcItem = model.items.get(edge.source)!;
    const tgtItem = model.items.get(edge.target)!;
    if (!(srcItem.boundaryState || srcItem.sideState) || tgtItem.boundaryState) continue;
    const source = visibleFor.get(edge.source)!;
    const target = visibleFor.get(edge.target)!;
    if (source !== target) {
      stateNodes.add(source);
      stateNodes.add(target);
    }
  }

  const nearestChild = (id: string, scope?: string) => {
    let item = model.items.get(id);
    while (item && item.parent !== scope) {
      item = item.parent ? model.items.get(item.parent) : undefined;
    }
    return item?.id;
  };

  function layout(scope?: string): { width: number; height: number } {
    const children = ((scope ? model.items.get(scope)!.children : model.roots) ?? []).filter(
      (id) => !model.items.get(id)!.boundaryState
    );
    const isRoot = !scope;
    if (!children.length) return { width: 240, height: 124 };

    for (const id of children) {
      const item = model.items.get(id)!;
      sizes.set(
        id,
        item.children && expanded.has(id) ? layout(id) : estimateCardSize(item, isRoot, stateNodes.has(id))
      );
    }

    const pairs = new Set<string>();
    for (const e of model.links) {
      const a = nearestChild(e.source, scope);
      const b = nearestChild(e.target, scope);
      if (a && b && a !== b && children.includes(a) && children.includes(b)) {
        pairs.add(a + '\t' + b);
      }
    }

    const ranks = new Map(children.map((id) => [id, 0]));
    const incoming = new Map(children.map((id) => [id, 0]));
    const adj = new Map<string, string[]>(children.map((id) => [id, []]));
    const rev = new Map<string, string[]>(children.map((id) => [id, []]));
    for (const pair of pairs) {
      const [a, b] = pair.split('\t');
      incoming.set(b, incoming.get(b)! + 1);
      adj.get(a)!.push(b);
      rev.get(b)!.push(a);
    }
    const queue = children.filter((id) => incoming.get(id) === 0);
    while (queue.length) {
      const id = queue.shift()!;
      for (const next of adj.get(id) ?? []) {
        ranks.set(next, Math.max(ranks.get(next)!, ranks.get(id)! + 1));
        incoming.set(next, incoming.get(next)! - 1);
        if (incoming.get(next) === 0) queue.push(next);
      }
    }

    // Tighten zero-indegree weight / history nodes directly to (minConsumerRank - 1) so weights sit right above their operator
    for (const id of children) {
      const preds = rev.get(id) ?? [];
      const succs = adj.get(id) ?? [];
      if (preds.length === 0 && succs.length > 0 && id !== `${scope}/x`) {
        const minSuccRank = Math.min(...succs.map((s) => ranks.get(s) ?? 1));
        if (minSuccRank > 1) {
          ranks.set(id, minSuccRank - 1);
        }
      }
    }

    const maxRank = Math.max(0, ...children.map((id) => ranks.get(id) ?? 0));
    const rowList: string[][] = Array.from({ length: maxRank + 1 }, () => []);
    for (const id of children) {
      rowList[ranks.get(id)!].push(id);
    }

    const gapX = 40;
    const gapY = isRoot ? 34 : 58;
    const pad = isRoot ? 24 : 28;
    const top = isRoot ? 24 : 82;

    // Gentle 2-pass barycenter ordering to keep parallel weight/projection columns aligned cleanly
    const origOrder = new Map(children.map((id, i) => [id, i]));
    const approxX = new Map<string, number>();
    const refreshX = () => {
      for (const ids of rowList) {
        let cx = 0;
        for (const id of ids) {
          const w = sizes.get(id)!.width;
          approxX.set(id, cx + w / 2);
          cx += w + gapX;
        }
      }
    };
    refreshX();
    for (let pass = 0; pass < 2; pass++) {
      for (let r = 1; r <= maxRank; r++) {
        const bary = new Map<string, number>();
        for (const id of rowList[r]) {
          const preds = rev.get(id) ?? [];
          bary.set(
            id,
            preds.length
              ? preds.reduce((s, p) => s + (approxX.get(p) ?? 0), 0) / preds.length
              : approxX.get(id) ?? 0
          );
        }
        rowList[r].sort((a, b) => bary.get(a)! - bary.get(b)! || origOrder.get(a)! - origOrder.get(b)!);
        refreshX();
      }
      for (let r = maxRank - 1; r >= 0; r--) {
        const bary = new Map<string, number>();
        for (const id of rowList[r]) {
          const succs = adj.get(id) ?? [];
          bary.set(
            id,
            succs.length
              ? succs.reduce((s, c) => s + (approxX.get(c) ?? 0), 0) / succs.length
              : approxX.get(id) ?? 0
          );
        }
        rowList[r].sort((a, b) => bary.get(a)! - bary.get(b)! || origOrder.get(a)! - origOrder.get(b)!);
        refreshX();
      }
    }

    const repeat = model.items.get(scope ?? '')?.repeat;
    const loopSpace = repeat ? 256 : 0;
    const leftSpace = repeat?.leftLoop && !repeat.unrolled ? 68 : 0;
    const width =
      Math.max(
        240,
        ...rowList
          .filter((ids) => ids.length > 0)
          .map((ids) => ids.reduce((sum, id) => sum + sizes.get(id)!.width, 0) + (ids.length - 1) * gapX)
      ) +
      pad * 2;

    let y = top;
    for (let r = 0; r < rowList.length; r++) {
      const ids = rowList[r];
      if (!ids.length) continue;
      const rowWidth = ids.reduce((sum, id) => sum + sizes.get(id)!.width, 0) + (ids.length - 1) * gapX;
      if (repeat?.leftLoop && !repeat.unrolled && ids.includes(`${scope}/out`)) {
        const first = positions.get(repeat.bodyId);
        if (first) y = Math.max(y, first.y + 340);
      }
      let x = leftSpace + (width - rowWidth) / 2;
      for (const id of ids) {
        positions.set(id, { x, y });
        x += sizes.get(id)!.width + gapX;
      }
      y += Math.max(...ids.map((id) => sizes.get(id)!.height)) + gapY;
    }

    return { width: width + loopSpace + leftSpace, height: y - gapY + pad };
  }

  layout();

  const absolute = (id: string): { x: number; y: number } => {
    const p = positions.get(id)!;
    const parent = model.items.get(id)!.parent;
    if (!parent) return p;
    const origin = absolute(parent);
    return { x: p.x + origin.x, y: p.y + origin.y };
  };

  const laneAlloc = new Map<string, number>();
  const laneCounts = new Map<string, number>();

  const sideLaneX = (source: string, target: string, tensorKey: string) => {
    const parents = new Set<string | undefined>();
    let item = model.items.get(source);
    while (item) {
      parents.add(item.parent);
      item = item.parent ? model.items.get(item.parent) : undefined;
    }
    let scope = model.items.get(target)?.parent;
    while (scope && !parents.has(scope)) scope = model.items.get(scope)?.parent;
    const a = nearestChild(source, scope)!;
    const b = nearestChild(target, scope)!;
    const start = absolute(a);
    const end = absolute(b);
    const low = Math.min(start.y, end.y);
    const high = Math.max(start.y + sizes.get(a)!.height, end.y + sizes.get(b)!.height);
    const children = (scope ? model.items.get(scope)!.children : model.roots) ?? [];
    const maxRight = Math.max(
      start.x + sizes.get(a)!.width,
      end.x + sizes.get(b)!.width,
      ...children
        .filter((id) => positions.has(id))
        .filter((id) => {
          const p = absolute(id);
          return p.y < high && p.y + sizes.get(id)!.height > low;
        })
        .map((id) => absolute(id).x + sizes.get(id)!.width)
    );
    const scopeKey = scope ?? '__root__';
    const allocKey = `${scopeKey}::${tensorKey}`;
    let idx = laneAlloc.get(allocKey);
    if (idx === undefined) {
      idx = laneCounts.get(scopeKey) ?? 0;
      laneAlloc.set(allocKey, idx);
      laneCounts.set(scopeKey, idx + 1);
    }
    return maxRight + 42 + idx * 18;
  };

  const inputs = new Map<string, ExplorerPort[]>();
  const outputs = new Map<string, ExplorerPort[]>();
  const edgeMap = new Map<string, ExplorerFlowEdge>();
  const addPort = (map: Map<string, ExplorerPort[]>, id: string, port: ExplorerPort) => {
    const ports = map.get(id) ?? [];
    if (!ports.some((p) => p.id === port.id)) ports.push(port);
    map.set(id, ports);
  };

  for (const e of model.links) {
    if (model.items.get(e.target)!.boundaryState) continue;
    const source = visibleFor.get(e.source)!;
    const target = visibleFor.get(e.target)!;
    if (source === target) continue;

    const sourceHandle = 'out:' + e.source;
    const targetHandle = 'in:' + e.source;
    const sourceItem = model.items.get(e.source)!;
    const isDependencySide =
      e.port === 'dependency' ||
      e.port === 'shared' ||
      !!sourceItem.sideState ||
      e.source.endsWith('/positions') ||
      e.source.endsWith('/w_embed') ||
      e.source.endsWith('/w_lm');

    addPort(outputs, source, {
      id: sourceHandle,
      name: sourceItem.name,
      tensorId: e.source,
      side: sourceItem.boundaryState || sourceItem.sideState,
    });
    addPort(inputs, target, {
      id: targetHandle,
      name: sourceItem.name,
      tensorId: e.source,
      side: isDependencySide,
      shared: sourceItem.boundaryState || sourceItem.sideState,
    });

    const key = `${source}>${target}:${sourceHandle}`;
    const existing = edgeMap.get(key);
    if (existing) {
      existing.data!.links.push(e.id);
      continue;
    }

    const phase = model.items.get(e.target)?.phase ?? sourceItem.phase;
    const color = isDependencySide ? '#7c99b8' : phase ? phaseColors[phase] : '#a4b4c5';
    const useLane = isDependencySide || e.label?.startsWith('残差');

    edgeMap.set(key, {
      id: key,
      type: 'tensorLink',
      source,
      target,
      sourceHandle,
      targetHandle,
      label: isDependencySide ? undefined : e.label,
      data: {
        links: [e.id],
        tensorId: e.source,
        phase,
        lane: useLane ? sideLaneX(source, target, e.source) : undefined,
      },
      style: {
        stroke: color,
        strokeWidth: 1.35,
        opacity: 1,
        strokeDasharray: isDependencySide ? '5 4' : undefined,
      },
      markerEnd: { type: MarkerType.ArrowClosed, color },
    });
  }

  const nodes: ExplorerFlowNode[] = [];
  function render(id: string) {
    if (!visible.has(id)) return;
    const item = model.items.get(id)!;
    const open = !!item.children && expanded.has(id);
    const size = sizes.get(id)!;
    const exposed = [...(outputs.get(id) ?? [])];

    let loopPath: string | undefined;
    let loopFrame: ExplorerData['loopFrame'];
    if (open && item.repeat && !item.repeat.unrolled) {
      const body = positions.get(item.repeat.bodyId);
      const lastId = item.repeat.bodyIds?.at(-1) ?? item.repeat.bodyId;
      const last = positions.get(lastId);
      const lastSize = sizes.get(lastId);
      if (body && last && lastSize) {
        const bodySize = sizes.get(item.repeat.bodyId)!;
        const x = body.x + bodySize.width / 2;
        const topY = body.y;
        const bottomY = last.y + lastSize.height;
        const lane = item.repeat.leftLoop ? 34 : size.width - 240;
        if (item.repeat.leftLoop) {
          const out = positions.get(id + '/out');
          if (out) {
            loopFrame = { x: 10, y: topY - 26, width: size.width - 252, height: out.y - topY + 6 };
          }
        }
        if (item.repeat.iteration + (item.repeat.step ?? 1) <= item.repeat.end) {
          loopPath = `M ${last.x + lastSize.width / 2} ${bottomY} V ${bottomY + 20} H ${lane} V ${topY - 20} H ${x} V ${topY}`;
        }
      }
    }

    if (!open && !item.children && !exposed.length) {
      exposed.push({ id: 'out:' + id, name: item.name, tensorId: id });
    }
    if (!open && item.children && !exposed.length) {
      const result = model.items.get(id + '/out');
      if (result) {
        exposed.push({ id: 'out:' + result.id, name: result.name, tensorId: result.id });
      }
    }

    nodes.push({
      id,
      type: 'tensorItem',
      parentId: item.parent,
      position: positions.get(id)!,
      width: size.width,
      height: size.height,
      style: { width: size.width, height: size.height },
      data: {
        item,
        open,
        width: size.width,
        height: size.height,
        inputs: inputs.get(id) ?? [],
        outputs: exposed,
        trace: 'none',
        group: !!item.children,
        loopPath,
        loopFrame,
      },
      draggable: false,
      selectable: false,
      zIndex: open ? 0 : 2,
    });

    if (open) {
      for (const child of item.children!) render(child);
    }
  }

  model.roots.forEach(render);
  return { nodes, edges: [...edgeMap.values()], visibleFor };
}

const projectionCache = new WeakMap<
  TensorModel,
  { key: string; value: ReturnType<typeof layoutTensorModel> }
>();

export function projectTensorModel(
  model: TensorModel,
  expanded: Set<string>,
  selected: string | null
) {
  const key = [...expanded].sort().join('\n');
  let cached = projectionCache.get(model);
  if (!cached || cached.key !== key) {
    cached = { key, value: layoutTensorModel(model, expanded) };
    projectionCache.set(model, cached);
  }
  const base = cached.value;
  if (!selected || !model.items.has(selected)) return base;

  const trace = traceTensor(model, selected);
  const members = descendants(model, selected);
  const linksById = new Map(model.links.map((e) => [e.id, e]));

  const nodes = base.nodes.map((node) => {
    const inside = descendants(model, node.id);
    const has = (set: Set<string>) => [...inside].some((id) => set.has(id));
    const state: ExplorerTrace =
      members.has(node.id) || inside.has(selected)
        ? 'selected'
        : has(trace.upstream)
          ? 'upstream'
          : has(trace.downstream)
            ? 'downstream'
            : 'muted';
    return { ...node, data: { ...node.data, trace: state } };
  });

  const edges = base.edges.map((edge) => {
    const originals = edge.data!.links.map((id) => linksById.get(id)!).filter(Boolean);
    const down = originals.some((e) => trace.downstream.has(e.source) || members.has(e.source));
    const up = originals.some((e) => trace.upstream.has(e.target) || members.has(e.target));
    const active = originals.some((e) => trace.edges.has(e.id)) && (down || up);
    const color = edge.data!.phase
      ? phaseColors[edge.data!.phase]
      : active
        ? down
          ? '#078675'
          : '#326fcd'
        : '#a4b4c5';
    return {
      ...edge,
      style: {
        ...edge.style,
        stroke: color,
        strokeWidth: active ? 2.5 : 1.35,
        opacity: active ? 1 : 0.22,
      },
      markerEnd: { type: MarkerType.ArrowClosed, color },
      className: active ? 'tensor-edge-active' : '',
    };
  });

  return { ...base, nodes, edges };
}
