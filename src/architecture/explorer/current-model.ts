import type { ArchitectureDocument, PartNode } from "../model";
import { buildCalculation } from "../computation/graph";
import type { ComputationKind, Dimensions } from "../computation/types";
import type { Axis, Context, TensorItem, TensorModel } from "./graph-types";
export const configurable = (n: PartNode) =>
  ["attention", "rope", "ffn"].includes(n.data.kind) ||
  (n.data.kind === "norm" && n.data.params.类型 === "RMSNorm");

function axesFor(
  kind: ComputationKind,
  key: string,
  d: Dimensions,
  branch: "Q" | "K",
  hiddenNorm: boolean,
  s: string,
): Axis[] {
  const sizes = (s.match(/\d+/g) ?? []).map(Number),
    H = branch === "Q" ? d.Hq : d.Hkv;
  let labels: [string, string][] = [];
  if (kind === "rope") {
    if (["positions", "tokenIndex"].includes(key))
      labels = [
        ["词位置", "t"],
        ["单例轴", "1"],
      ];
    else if (["omega", "pairIndex"].includes(key))
      labels = [
        ["单例轴", "1"],
        ["通道对索引", "j"],
      ];
    else if (["angles", "cos", "sin"].includes(key))
      labels = [
        ["词位置", "t"],
        ["旋转维度对", "j"],
      ];
    else if (["bc", "bs"].includes(key))
      labels = [
        ["批次（广播）", "b"],
        ["头（广播）", "h"],
        ["词位置", "t"],
        ["旋转维度对", "j"],
      ];
    else
      labels = [
        ["批次", "b"],
        [`${branch} 头`, "h"],
        ["词位置", "t"],
        [
          sizes.length === 5 || sizes.at(-1) === d.rotary / 2
            ? "旋转维度对"
            : "通道",
          sizes.length === 5 || sizes.at(-1) === d.rotary / 2 ? "j" : "i",
        ],
        ...(sizes.length === 5 ? [["对内分量", "c"] as [string, string]] : []),
      ];
    if (["z", "merge", "out", "tail"].includes(key))
      labels = [
        ["批次", "b"],
        [`${branch} 头`, "h"],
        ["词位置", "t"],
        ["通道", "i"],
      ];
  } else if (kind === "attention") {
    if (sizes.length === 2)
      labels =
        key === "mask"
          ? [
              ["查询位置", "t"],
              ["键位置", "s"],
            ]
          : [
              ["输入通道", "i"],
              ["输出通道", "j"],
            ];
    else if (sizes.length === 3)
      labels = [
        ["批次", "b"],
        ["词位置", "t"],
        ["通道", "i"],
      ];
    else if (["scores", "softmax"].includes(key))
      labels = [
        ["批次", "b"],
        ["查询头", "h"],
        ["查询位置", "t"],
        ["键位置", "s"],
      ];
    else
      labels = [
        ["批次", "b"],
        [
          /align$/.test(key)
            ? "对齐后的查询头"
            : key.startsWith("K") || key.startsWith("V")
              ? "KV 头"
              : "查询头",
          "h",
        ],
        ["词位置", "t"],
        ["每头通道", "i"],
      ];
  } else if (kind === "norm") {
    labels =
      sizes.length === 1
        ? [["通道", "i"]]
        : hiddenNorm
          ? [
              ["批次", "b"],
              ["词位置", "t"],
              ["通道", "i"],
            ]
          : [
              ["批次", "b"],
              [`${branch} 头`, "h"],
              ["词位置", "t"],
              ["每头通道", "i"],
            ];
  } else
    labels =
      sizes.length === 2
        ? [
            ["输入通道", "i"],
            ["输出通道", "j"],
          ]
        : [
            ["批次", "b"],
            ["词位置", "t"],
            ["通道", "i"],
          ];
  void H;
  return sizes.map((size, i) => ({
    name: labels[i]?.[0] ?? `轴 ${i}`,
    symbol: labels[i]?.[1] ?? `a${i}`,
    size,
  }));
}

function tensorName(
  kind: ComputationKind,
  key: string,
  branch: "Q" | "K",
  partial: boolean,
) {
  const names: Record<ComputationKind, Record<string, string>> = {
    attention: {
      x: "X",
      Qw: "W_Qᵀ",
      Kw: "W_Kᵀ",
      Vw: "W_Vᵀ",
      Qp: "Q_proj",
      Kp: "K_proj",
      Vp: "V_proj",
      Qheads: "Q_heads",
      Kheads: "K_heads",
      Vheads: "V_heads",
      Qnorm: "Q_norm",
      Knorm: "K_norm",
      Qrope: "Q_rot",
      Krope: "K_rot",
      Kpast: "K_past",
      Vpast: "V_past",
      Kcache: "K_cache",
      Vcache: "V_cache",
      Knext: "K_next",
      Vnext: "V_next",
      nextPosition: "P_next",
      Kalign: "K_shared",
      Valign: "V_shared",
      scores: "L",
      mask: "M",
      softmax: "A",
      weighted: "O_heads",
      merge: "O_merge",
      wo: "W_Oᵀ",
      out: "Y_attn",
    },
    rope: {
      offset: "P",
      tokenCount: "T",
      tokenIndex: "t",
      theta: "θ",
      rotary: "d_r",
      pairCount: "R",
      pairIndex: "j",
      positions: "p",
      omega: "ω",
      angles: "Φ",
      cos: "C",
      sin: "S",
      bc: "C_broadcast",
      bs: "S_broadcast",
      z: `${branch}_in`,
      pair: "Z_pairs",
      u: "u",
      v: "v",
      uC: "uC",
      vS: "vS",
      uS: "uS",
      vC: "vC",
      up: "u′",
      vp: "v′",
      stack: "Z_rot_pairs",
      merge: partial ? `${branch}_rot_part` : `${branch}_rot`,
      tail: "Z_tail",
      out: `${branch}_rot`,
    },
    norm: {
      x: "X",
      square: "X²",
      mean: "mean_square",
      eps: "ε",
      stable: "mean_square + ε",
      rsqrt: "r",
      normalize: "X_norm",
      gamma: "γ",
      out: `${branch}_norm`,
    },
    ffn: {
      x: "X",
      gate: "gate",
      up: "up",
      gateWeight: "W_gateᵀ",
      upWeight: "W_upᵀ",
      downWeight: "W_downᵀ",
      silu: "SiLU(gate)",
      mul: "gated",
      out: "Y_ffn",
    },
  };
  return names[kind][key] ?? key;
}

export function buildCurrentModel(
  doc: ArchitectureDocument,
  dims: Dimensions,
): TensorModel {
  const model: TensorModel = {
    items: new Map(),
    links: [],
    roots: doc.nodes.map((n) => n.id),
    notes: [],
  };
  const terminals = new Map<string, { entry: string; exit: string }>();
  const link = (source: string, target: string, port = "in", label?: string) =>
    model.links.push({
      id: `${source}>${target}:${port}`,
      source,
      target,
      port,
      label,
    });
  for (const n of doc.nodes) {
    if (configurable(n))
      terminals.set(
        n.id,
        appendCalculationModule(
          model,
          dims,
          n.id,
          n.data.label,
          n.data.kind as ComputationKind,
          undefined,
          n,
          "Q",
          n.data.kind === "norm",
        ),
      );
    else {
      const index = doc.nodes
          .filter((a) => a.data.kind === "add")
          .findIndex((a) => a.id === n.id),
        input = /^输入/.test(n.data.label),
        output = /^输出/.test(n.data.label);
      const name = input
        ? "X"
        : output
          ? "Y"
          : n.data.kind === "add"
            ? index === 0
              ? "H_residual"
              : "Y_residual"
            : n.data.label;
      const s =
        input || output || n.data.kind === "add"
          ? `[${dims.B}, ${dims.T}, ${dims.D}]`
          : (n.data.params.张量形状
              ?.replace("B", String(dims.B))
              .replace("T", String(dims.T)) ??
            `[${dims.B}, ${dims.T}, ${dims.D}]`);
      model.items.set(n.id, {
        id: n.id,
        title: n.data.label,
        name,
        formula:
          n.data.kind === "add"
            ? "逐元素相加"
            : input
              ? "当前残差块的输入隐藏状态"
              : output
                ? "当前残差块的输出隐藏状态"
                : n.data.label,
        shape: s,
        axes: [
          { name: "批次", symbol: "b", size: dims.B },
          { name: "词位置", symbol: "t", size: dims.T },
          { name: "隐藏通道", symbol: "i", size: dims.D },
        ],
        color: n.data.color,
        context: {
          kind: "architecture",
          key: input ? "input" : output ? "output" : n.data.kind,
          branch: "Q",
          dims,
          hiddenNorm: false,
          sourceId: n.id,
        },
      });
      terminals.set(n.id, { entry: n.id, exit: n.id });
    }
  }
  for (const e of doc.edges) {
    const a = terminals.get(e.source),
      b = terminals.get(e.target);
    if (a && b)
      link(
        a.exit,
        b.entry,
        e.targetHandle ?? "in",
        typeof e.label === "string" ? e.label : undefined,
      );
  }
  const incomingNames = new Map<string, { id: string; name: string }[]>();
  for (const edge of model.links) {
    const list = incomingNames.get(edge.target) ?? [];
    list.push({ id: edge.source, name: model.items.get(edge.source)!.name });
    incomingNames.set(edge.target, list);
  }
  for (const item of model.items.values()) {
    item.inputs = incomingNames.get(item.id) ?? [];
    if (
      item.context.kind !== "architecture" &&
      ["x", "z"].includes(item.context.key) &&
      item.inputs.length === 1
    ) {
      item.note =
        "直接引用上游张量作为本模块输入；元素、顺序和形状均保持不变。";
    }
  }
  return model;
}

export function appendCalculationModule(
  model: TensorModel,
  dims: Dimensions,
  id: string,
  title: string,
  kind: ComputationKind,
  parent: string | undefined,
  source: PartNode,
  branch: "Q" | "K" = "Q",
  hiddenNorm = false,
): { entry: string; exit: string } {
  const link = (source: string, target: string, port = "in", label?: string) =>
    model.links.push({
      id: `${source}>${target}:${port}`,
      source,
      target,
      port,
      label,
    });
  const context: Context = {
    kind,
    key: "module",
    branch,
    dims,
    hiddenNorm,
    sourceId: source.id,
  };
  const options = {
    norm: source.data.params["QK-Norm"] === "true",
    rope: source.data.params.位置编码 === "RoPE" || kind === "rope",
  };
  const g = buildCalculation(
    kind,
    dims,
    new Set(),
    branch,
    hiddenNorm,
    options,
  );
  if (kind === "norm" && source.data.params.Epsilon) {
    const eps = g.nodes.find((n) => n.id === "eps");
    if (eps) eps.data.formula = "ε = " + source.data.params.Epsilon;
  }
  const group: TensorItem = {
    id,
    title,
    name: title,
    formula:
      kind === "rope"
        ? "根据位置，成对旋转通道"
        : kind === "attention"
          ? "Q/K/V → 注意力权重 → 汇聚与输出"
          : kind === "norm"
            ? "沿最后一轴归一化"
            : "门控分支逐元素相乘",
    shape: "",
    axes: [],
    color: kind === "attention" ? "purple" : "green",
    parent,
    children: [],
    context,
  };
  model.items.set(id, group);
  const stages =
    kind === "attention"
      ? [
          {
            key: "projection",
            title: "Q / K / V 投影与分头",
            keys: [
              "Qw",
              "Kw",
              "Vw",
              "Qp",
              "Kp",
              "Vp",
              "Qheads",
              "Kheads",
              "Vheads",
              "Qnorm",
              "Knorm",
            ],
          },
          { key: "history", title: "本步历史缓存", keys: ["Kpast", "Vpast"] },
          {
            key: "cache",
            title: "KV 缓存与分组共享",
            keys: ["Kcache", "Vcache", "Kalign", "Valign"],
          },
          {
            key: "next",
            title: "交给下一步的缓存与位置",
            keys: ["Knext", "Vnext", "nextPosition"],
          },
          {
            key: "mix",
            title: "注意力权重与加权汇聚",
            keys: ["scores", "mask", "softmax", "weighted"],
          },
          {
            key: "output",
            title: "合并多头与输出投影",
            keys: ["merge", "wo", "out"],
          },
        ]
      : kind === "rope"
        ? [
            {
              key: "rotation",
              title: "广播、配对与旋转",
              keys: [
                "bc",
                "bs",
                "pair",
                "u",
                "v",
                "uC",
                "vS",
                "uS",
                "vC",
                "up",
                "vp",
                "stack",
                "merge",
                "tail",
                "out",
              ],
            },
          ]
        : [];
  for (const stage of stages) {
    const stageId = `${id}/@${stage.key}`;
    model.items.set(stageId, {
      id: stageId,
      title: stage.title,
      name: stage.title,
      formula: "展开查看变量、公式和形状变化",
      shape: "",
      axes: [],
      color: "blue",
      parent: id,
      children: [],
      context: { ...context, key: "@" + stage.key },
    });
    group.children!.push(stageId);
  }
  const refs = new Map<string, { entry: string; exit: string }>();
  for (const n of g.nodes) {
    const childId = `${id}/${n.id}`,
      stage = stages.find((s) => s.keys.includes(n.id)),
      owner = stage ? `${id}/@${stage.key}` : id;
    if (n.data.drill) {
      refs.set(
        n.id,
        appendCalculationModule(
          model,
          dims,
          childId,
          n.data.title,
          n.data.drill,
          owner,
          source,
          n.data.branch ?? branch,
        ),
      );
    } else {
      const c = { ...context, key: n.id },
        name =
          kind === "norm" && hiddenNorm && n.id === "out"
            ? `${source.data.label}.out`
            : tensorName(kind, n.id, branch, dims.rotary < dims.dh);
      model.items.set(childId, {
        id: childId,
        title: n.data.title,
        name,
        formula: n.data.formula,
        shape: n.data.shape,
        axes: axesFor(kind, n.id, dims, branch, hiddenNorm, n.data.shape),
        color: n.data.color,
        parent: owner,
        detail: n.data.detail,
        entries: n.data.entries,
        note: n.data.note,
        context: c,
      });
      refs.set(n.id, { entry: childId, exit: childId });
    }
    model.items.get(owner)!.children!.push(childId);
  }
  for (const e of g.edges)
    link(
      refs.get(e.source)!.exit,
      refs.get(e.target)!.entry,
      e.targetHandle ?? "in",
      typeof e.label === "string" ? e.label : undefined,
    );
  if (kind === "attention" && options.rope)
    for (const b of ["Q", "K"]) {
      const position = model.items.get(`${id}/${b}rope/offset`);
      if (position) {
        link(`${id}/Kpast`, position.id, "历史缓存");
        position.note =
          "起始位置 $P$ 来自历史缓存的词位置轴长度；本步 Q/K 使用相同的绝对位置起点。";
      }
    }
  const entry = refs.get(kind === "rope" ? "z" : "x")!.entry,
    exit = refs.get(
      g.nodes.some((n) => n.id === "out") ? "out" : "merge",
    )!.exit;
  group.shape = model.items.get(exit)!.shape;
  group.axes = model.items.get(exit)!.axes;
  // A stage exposes the tensors crossing its boundary, not a second copy of them.
  for (const stage of stages) {
    const s = model.items.get(`${id}/@${stage.key}`)!;
    const last = stage.keys
      .map((k) => refs.get(k)?.exit)
      .filter(Boolean)
      .at(-1);
    if (last) {
      s.shape = model.items.get(last!)!.shape;
      s.axes = model.items.get(last!)!.axes;
    }
  }
  return { entry, exit };
}
