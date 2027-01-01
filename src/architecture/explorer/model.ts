import { MarkerType } from "@xyflow/react";
import type { ArchitectureDocument } from "../model";
import type { Dimensions } from "../computation/types";
import type {
  TensorModel,
  ExplorerFlowNode,
  ExplorerFlowEdge,
  ExplorerPort,
  ExplorerData,
} from "./graph-types";
import { buildCurrentModel } from "./current-model";
import { buildR1Model } from "../models/deepseek-r1";
import { deepseekProfile } from "../models/deepseek-config";
import { buildDeepSeekModel } from "../models/deepseek";
import { glmProfile } from "../models/glm-config";
import { buildGlmModel, type ModelBuildOptions } from "../models/glm";
import { kimiProfile } from "../models/kimi-config";
import { buildKimiModel } from "../models/kimi";
import { qwenProfile } from "../models/qwen-config";
import { buildQwenModel } from "../models/qwen";
import { vlaProfile } from "../models/vla-config";
import { buildVlaModel } from "../models/vla";
export type * from "./graph-types";
export { configurable } from "./current-model";

const phaseColors = {
  initial: "#326fcd",
  iteration: "#c87b20",
  result: "#078675",
};

export function buildTensorModel(
  doc: ArchitectureDocument,
  dims: Dimensions,
  options: ModelBuildOptions = {},
) {
  const profile = deepseekProfile(doc);
  const model = vlaProfile(doc) ? buildVlaModel(doc, dims, options)
    : qwenProfile(doc) ? buildQwenModel(doc, dims, options)
    : kimiProfile(doc) ? buildKimiModel(doc, dims, options)
    : glmProfile(doc) ? buildGlmModel(doc, dims, options)
    : profile && ["v4", "v41"].includes(profile.family) ? buildDeepSeekModel(doc, dims, options)
    : profile || doc.nodes.some(n => n.data.kind === "deepseek-r1") ? buildR1Model(doc, dims, options)
    : buildCurrentModel(doc, dims);
  const outgoing = new Set(model.links.map(edge => edge.source));
  for (const item of model.items.values()) {
    if (item.endpoint === "logits") item.continuation = "模型输出";
    if (item.children || outgoing.has(item.id)) continue;
    if (item.id.endsWith("/head/out") || item.context.kind === "architecture" && item.context.key === "output")
      item.continuation = "模型输出";
    else if (item.id.endsWith("/preOut") || item.id.endsWith("/bankNext"))
      item.continuation = "后续层交接";
    else if (item.role === "状态交接" || /\/(?:[CRKV][Nn]ext|nextPosition|convNext|tokenNext|next)$/.test(item.id))
      item.continuation = "下一步状态";
  }
  return model;
}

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

const linkIndexes = new WeakMap<
  TensorModel,
  {
    up: Map<string, TensorModel["links"]>;
    down: Map<string, TensorModel["links"]>;
  }
>();
function indexLinks(model: TensorModel) {
  let index = linkIndexes.get(model);
  if (index) return index;
  index = { up: new Map(), down: new Map() };
  for (const edge of model.links) {
    const incoming = index.up.get(edge.target) ?? [],
      outgoing = index.down.get(edge.source) ?? [];
    incoming.push(edge);
    outgoing.push(edge);
    index.up.set(edge.target, incoming);
    index.down.set(edge.source, outgoing);
  }
  linkIndexes.set(model, index);
  return index;
}
export function traceTensor(model: TensorModel, selected: string | null) {
  const upstream = new Set<string>(),
    downstream = new Set<string>(),
    edges = new Set<string>();
  if (!selected) return { upstream, downstream, edges };
  const members = descendants(model, selected),
    seeds = [...members].filter((id) => !model.items.get(id)?.children);
  function walk(direction: "up" | "down") {
    const queue = [...seeds],
      seen = new Set(queue),
      result = direction === "up" ? upstream : downstream;
    const index = indexLinks(model)[direction === "up" ? "up" : "down"];
    for (let cursor = 0; cursor < queue.length; cursor++) {
      const id = queue[cursor];
      for (const e of index.get(id) ?? []) {
        edges.add(e.id);
        const next = direction === "up" ? e.source : e.target;
        if (!seen.has(next)) {
          seen.add(next);
          result.add(next);
          queue.push(next);
        }
      }
    }
  }
  walk("up");
  walk("down");
  return { upstream, downstream, edges };
}

function layoutTensorModel(
  model: TensorModel,
  expanded: Set<string>,
  selected: string | null,
  direction: "both" | "upstream" | "downstream" = "both",
): {
  nodes: ExplorerFlowNode[];
  edges: ExplorerFlowEdge[];
  visibleFor: Map<string, string>;
} {
  const visibleFor = new Map<string, string>(),
    visible = new Set<string>(),
    sizes = new Map<string, { width: number; height: number }>(),
    positions = new Map<string, { x: number; y: number }>();
  function reveal(id: string, collapsed?: string) {
    const item = model.items.get(id)!;
    if (item.boundaryState) {
      visibleFor.set(id, collapsed ?? item.parent!);
      return;
    }
    visibleFor.set(id, collapsed ?? id);
    if (!collapsed) visible.add(id);
    for (const child of item.children ?? [])
      reveal(child, collapsed ?? (expanded.has(id) ? undefined : id));
  }
  model.roots.forEach((id) => reveal(id));
  for (const item of model.items.values())
    if (item.boundarySource)
      visibleFor.set(item.id, visibleFor.get(item.boundarySource)!);
  const stateNodes = new Set<string>();
  for (const edge of model.links) {
    if (!(model.items.get(edge.source)!.boundaryState || model.items.get(edge.source)!.sideState) || model.items.get(edge.target)!.boundaryState) continue;
    const source = visibleFor.get(edge.source)!, target = visibleFor.get(edge.target)!;
    if (source !== target) { stateNodes.add(source); stateNodes.add(target); }
  }
  const nearestChild = (id: string, scope?: string) => {
    let item = model.items.get(id);
    while (item && item.parent !== scope)
      item = item.parent ? model.items.get(item.parent) : undefined;
    return item?.id;
  };
  function layout(scope?: string): { width: number; height: number } {
    const children =
        ((scope ? model.items.get(scope)!.children : model.roots) ?? []).filter(id => !model.items.get(id)!.boundaryState),
      isRoot = !scope;
    if (!children.length) return { width: 220, height: 124 };
    for (const id of children) {
      const item = model.items.get(id)!,
        dimensions =
          !item.children &&
          !!item.detail &&
          ["pair", "merge", "transpose", "stack"].includes(item.detail),
        longFormula = ["pair", "merge", "stack", "out"].includes(
          item.context.key,
        );
      const key = item.context.key,
        attention = item.context.kind === "attention",
        heads = attention && /heads$/.test(key),
        mergeHeads = attention && key === "merge",
        wide = heads || mergeHeads || key === "pair";
      const recipe = key === "recipe";
      const width = item.endpoint
        ? item.endpoint === "tokens"
          ? 420
          : 500
        : (item.repeat || item.layerView) && !isRoot
          ? 430
        : recipe && isRoot
          ? 300
          : recipe && !isRoot && !item.children
            ? 430
            : isRoot && key === "add"
              ? 64
              : isRoot
                ? 224
                : wide
                  ? 460
                  : dimensions ||
                      longFormula ||
                      ["bc", "bs"].includes(key) ||
                      (attention && /cache$/.test(key))
                    ? 430
                    : 320;
      const plainNote = (item.note ?? "")
          .replace(/\\[a-z]+/gi, "")
          .replace(/[{}$]/g, ""),
        noteLength = [...plainNote].reduce(
          (sum, c) => sum + (/[\u3400-\u9fff]/.test(c) ? 1 : 0.55),
          0,
        );
      const noteLines = plainNote
        ? Math.ceil(noteLength / Math.floor((width - 28) / 12))
        : 0;
      const reading =
        key === "tokenCount" || (key === "offset" && item.inputs?.length);
      const base = reading
        ? 178
        : heads
          ? 248
          : mergeHeads
            ? 250
            : key === "pair" || key === "stack"
              ? 248
              : dimensions
                ? 220
                : ["bc", "bs"].includes(key)
                  ? 148
                  : attention && /cache$|align$/.test(key)
                    ? 170
                    : key === "omega"
                      ? 130
                      : 118;
      const height =
        item.phase && !item.children
          ? 132 + noteLines * 19
          : item.endpoint
            ? item.endpoint === "tokens"
              ? 190
              : 236
            : item.repeat || item.layerView
              ? isRoot ? 106 : 200
              : recipe && !isRoot && !item.children
                ? 180 + Math.max(0, (item.math?.length ?? 1) - 2) * 42 + noteLines * 19 + (noteLines ? 8 : 0)
                : isRoot
                  ? key === "add"
                    ? 64
                    : 82
                  : item.children
                    ? 134
                    : base + noteLines * 19 + (noteLines ? 8 : 0) + 18;
      sizes.set(
        id,
        item.children && expanded.has(id) ? layout(id) : { width: width + (stateNodes.has(id) ? 108 : 0), height: height + (stateNodes.has(id) ? 40 : 0) },
      );
    }
    const pairs = new Set<string>();
    for (const e of model.links) {
      const a = nearestChild(e.source, scope),
        b = nearestChild(e.target, scope);
      if (a && b && a !== b && children.includes(a) && children.includes(b)) pairs.add(a + "\t" + b);
    }
    const ranks = new Map(children.map((id) => [id, 0])),
      incoming = new Map(children.map((id) => [id, 0])),
      adj = new Map<string, string[]>();
    for (const pair of pairs) {
      const [a, b] = pair.split("\t");
      incoming.set(b, incoming.get(b)! + 1);
      adj.set(a, [...(adj.get(a) ?? []), b]);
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
    const rows = new Map<number, string[]>();
    for (const id of children) {
      const rank = ranks.get(id)!;
      rows.set(rank, [...(rows.get(rank) ?? []), id]);
    }
    const gapX = 40,
      gapY = isRoot ? 30 : 62,
      pad = isRoot ? 22 : 28,
      top = isRoot ? 22 : model.items.get(scope!)?.layerView && !model.items.get(scope!)?.repeat ? 142 : 78;
    const repeat = model.items.get(scope ?? "")?.repeat;
    const loopSpace = repeat ? 260 : 0;
    const leftSpace = repeat?.leftLoop ? 70 : 0;
    const width =
      Math.max(
        ...[...rows.values()].map(
          (ids) =>
            ids.reduce((sum, id) => sum + sizes.get(id)!.width, 0) +
            (ids.length - 1) * gapX,
        ),
      ) +
      pad * 2;
    let y = top;
    const order = [...rows.keys()].sort((a, b) => a - b);
    for (let r = 0; r < order.length; r++) {
      const ids = rows.get(order[r])!,
        rowWidth =
          ids.reduce((sum, id) => sum + sizes.get(id)!.width, 0) +
          (ids.length - 1) * gapX;
      if (repeat?.leftLoop && ids.includes(`${scope}/out`)) {
        const first = positions.get(repeat.bodyId);
        if (first) y = Math.max(y, first.y + 340);
      }
      let x = leftSpace + (width - rowWidth) / 2;
      for (const id of ids) {
        positions.set(id, { x, y });
        x += sizes.get(id)!.width + gapX;
      }
      const nearAdd =
        isRoot &&
        [...ids, ...(rows.get(order[r + 1]) ?? [])].some(
          (id) => model.items.get(id)!.context.key === "add",
        );
      y +=
        Math.max(...ids.map((id) => sizes.get(id)!.height), repeat && model.items.get(scope!)?.layerView && ids.includes(`${scope}/x`) ? 260 : 0) +
        (nearAdd ? 56 : gapY);
    }
    const sideStates = isRoot ? children.filter(id => model.items.get(id)!.sideState) : [];
    for (const id of sideStates) positions.get(id)!.x = width + 40;
    const sideWidth = sideStates.length ? Math.max(...sideStates.map(id => sizes.get(id)!.width)) + 40 : 0;
    return { width: width + loopSpace + leftSpace + sideWidth, height: y - gapY + pad };
  }
  layout();
  const absolute = (id: string): { x: number; y: number } => {
    const p = positions.get(id)!;
    const parent = model.items.get(id)!.parent;
    if (!parent) return p;
    const origin = absolute(parent);
    return { x: p.x + origin.x, y: p.y + origin.y };
  };
  const residualLane = (source: string, target: string) => {
    const parents = new Set<string | undefined>();
    let item = model.items.get(source);
    while (item) {
      parents.add(item.parent);
      item = item.parent ? model.items.get(item.parent) : undefined;
    }
    let scope = model.items.get(target)?.parent;
    while (scope && !parents.has(scope)) scope = model.items.get(scope)?.parent;
    const a = nearestChild(source, scope)!,
      b = nearestChild(target, scope)!,
      start = absolute(a),
      end = absolute(b),
      low = Math.min(start.y, end.y),
      high = Math.max(start.y, end.y) + sizes.get(b)!.height;
    const children =
      (scope ? model.items.get(scope)!.children : model.roots) ?? [];
    return (
      Math.max(
        ...children
          .filter(id => positions.has(id))
          .filter((id) => {
            const p = absolute(id);
            return p.y < high && p.y + sizes.get(id)!.height > low;
          })
          .map((id) => absolute(id).x + sizes.get(id)!.width),
      ) + 55
    );
  };
  const trace = traceTensor(model, selected),
    selectedMembers = selected
      ? descendants(model, selected)
      : new Set<string>();
  const inputs = new Map<string, ExplorerPort[]>(),
    outputs = new Map<string, ExplorerPort[]>(),
    edgeMap = new Map<string, ExplorerFlowEdge>();
  const addPort = (
    map: Map<string, ExplorerPort[]>,
    id: string,
    port: ExplorerPort,
  ) => {
    const ports = map.get(id) ?? [];
    if (!ports.some((p) => p.id === port.id)) ports.push(port);
    map.set(id, ports);
  };
  for (const e of model.links) {
    if (model.items.get(e.target)!.boundaryState) continue;
    const source = visibleFor.get(e.source)!,
      target = visibleFor.get(e.target)!;
    if (source === target) continue;
    const sourceHandle = "out:" + e.source,
      targetHandle = "in:" + e.source;
    const sourceItem = model.items.get(e.source)!;
    const shared = e.port === "shared" || !!sourceItem.sideState;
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
      side: shared || e.port === "dependency" || e.source === "qwen/positions" || e.source === "qwen/embeddingWeight",
      shared: sourceItem.boundaryState || sourceItem.sideState,
    });
    const key = source + ">" + target + ":" + sourceHandle;
    const existing = edgeMap.get(key);
    if (existing) {
      existing.data!.links.push(e.id);
      continue;
    }
    const down =
        direction !== "upstream" &&
        (trace.downstream.has(e.source) || selectedMembers.has(e.source)),
      up =
        direction !== "downstream" &&
        (trace.upstream.has(e.target) || selectedMembers.has(e.target)),
      active = trace.edges.has(e.id) && (down || up);
    const phase = model.items.get(e.target)?.phase ?? sourceItem.phase;
    const color = shared ? "#6285ac" : phase
      ? phaseColors[phase]
      : active
        ? down
          ? "#078675"
          : "#326fcd"
        : "#a4b4c5";
    const stateKind = e.source.split("/").at(-1)!.replace(/\d+$/, "");
    const stateLanes: Record<string, number> = { kv: 0, indexKey: 14, pool: 28, mix: 42, topk: 56, bank: 0 };
    edgeMap.set(key, {
      id: key,
      type: "tensorLink",
      source,
      target,
      sourceHandle,
      targetHandle,
      label:
        (shared ? undefined : e.label) ??
        (sourceItem.context.kind === "architecture" &&
        sourceItem.context.key === "add"
          ? sourceItem.name
          : undefined),
      data: {
        links: [e.id],
        tensorId: e.source,
        phase,
        lane: shared || e.label?.startsWith("残差")
          ? residualLane(source, target) + (shared ? stateLanes[stateKind] ?? 0 : 0)
          : undefined,
      },
      style: {
        stroke: color,
        strokeWidth: active ? 2.5 : 1.35,
        opacity: selected && !active ? 0.22 : 1,
        strokeDasharray: shared ? "5 4" : undefined,
      },
      markerEnd: { type: MarkerType.ArrowClosed, color },
      pathOptions: { borderRadius: 8, offset: 24 },
      className: active ? "tensor-edge-active" : "",
    });
  }
  const nodes: ExplorerFlowNode[] = [];
  function render(id: string) {
    if (!visible.has(id)) return;
    const item = model.items.get(id)!,
      open = !!item.children && expanded.has(id),
      size = sizes.get(id)!;
    const members = descendants(model, id),
      has = (set: Set<string>) => [...members].some((x) => set.has(x));
    const traceState: ExplorerData["trace"] =
      selectedMembers.has(id) || (!!selected && members.has(selected))
        ? "selected"
        : direction !== "downstream" && has(trace.upstream)
          ? "upstream"
          : direction !== "upstream" && has(trace.downstream)
            ? "downstream"
            : selected
              ? "muted"
              : "none";
    const exposed = outputs.get(id) ?? [];
    let loopPath: string | undefined;
    let loopFrame: ExplorerData["loopFrame"];
    if (open && item.repeat) {
      const body = positions.get(item.repeat.bodyId),
        lastId = item.repeat.bodyIds?.at(-1) ?? item.repeat.bodyId,
        last = positions.get(lastId), lastSize = sizes.get(lastId);
      if (body && last && lastSize) {
        const bodySize = sizes.get(item.repeat.bodyId)!;
        const x = body.x + bodySize.width / 2,
          top = body.y,
          bottom = last.y + lastSize.height,
          lane = item.repeat.leftLoop ? 36 : size.width - 240;
        if (item.repeat.leftLoop) {
          const out = positions.get(id + "/out")!;
          loopFrame = { x: 8, y: top - 30, width: size.width - 16, height: out.y - top };
        }
        if (item.repeat.iteration + (item.repeat.step ?? 1) <= item.repeat.end)
          loopPath = `M ${last.x + lastSize.width / 2} ${bottom} V ${bottom + 22} H ${lane} V ${top - 22} H ${x} V ${top}`;
      }
    }
    if (!open && !item.children && !exposed.length)
      exposed.push({ id: "out:" + id, name: item.name, tensorId: id });
    if (
      !open &&
      item.context.key === "recipe" &&
      item.children &&
      !exposed.length
    ) {
      const result = model.items.get(id + "/out");
      if (result)
        exposed.push({
          id: "out:" + result.id,
          name: result.name,
          tensorId: result.id,
        });
    }
    nodes.push({
      id,
      type: "tensorItem",
      parentId: item.parent,
      position: positions.get(id)!,
      style: { width: size.width, height: size.height },
      data: {
        item,
        open,
        ...size,
        inputs: inputs.get(id) ?? [],
        outputs: exposed,
        trace: traceState,
        group: !!item.children,
        loopPath,
        loopFrame,
      },
      draggable: false,
      selectable: false,
      zIndex: open ? 0 : 2,
    });
    if (open) for (const child of item.children!) render(child);
  }
  model.roots.forEach(render);
  return { nodes, edges: [...edgeMap.values()], visibleFor };
}

export function boundary(model: TensorModel, id: string) {
  const inside = descendants(model, id),
    incoming = model.links.filter(
      (e) => inside.has(e.target) && !inside.has(e.source),
    ),
    outgoing = model.links.filter(
      (e) => inside.has(e.source) && !inside.has(e.target),
    );
  return {
    incoming: [...new Set(incoming.map((e) => e.source))],
    outgoing: [...new Set(outgoing.map((e) => e.source))],
  };
}

const projectionCache = new WeakMap<
  TensorModel,
  { key: string; value: ReturnType<typeof layoutTensorModel> }
>();
export function projectTensorModel(
  model: TensorModel,
  expanded: Set<string>,
  selected: string | null,
  direction: "both" | "upstream" | "downstream" = "both",
) {
  const key = [...expanded].sort().join("\n");
  let cached = projectionCache.get(model);
  if (!cached || cached.key !== key) {
    cached = { key, value: layoutTensorModel(model, expanded, null) };
    projectionCache.set(model, cached);
  }
  const base = cached.value;
  if (!selected) return base;
  const trace = traceTensor(model, selected),
    members = descendants(model, selected),
    links = new Map(model.links.map((e) => [e.id, e]));
  const nodes = base.nodes.map((node) => {
    const inside = descendants(model, node.id),
      has = (set: Set<string>) => [...inside].some((id) => set.has(id));
    const state: ExplorerData["trace"] =
      members.has(node.id) || inside.has(selected)
        ? "selected"
        : direction !== "downstream" && has(trace.upstream)
          ? "upstream"
          : direction !== "upstream" && has(trace.downstream)
            ? "downstream"
            : "muted";
    return { ...node, data: { ...node.data, trace: state } };
  });
  const edges = base.edges.map((edge) => {
    const originals = edge.data!.links.map((id) => links.get(id)!);
    const down =
      direction !== "upstream" &&
      originals.some(
        (e) => trace.downstream.has(e.source) || members.has(e.source),
      );
    const up =
      direction !== "downstream" &&
      originals.some(
        (e) => trace.upstream.has(e.target) || members.has(e.target),
      );
    const active = originals.some((e) => trace.edges.has(e.id)) && (down || up),
      color = edge.data!.phase
        ? phaseColors[edge.data!.phase]
        : active
          ? down
            ? "#078675"
            : "#326fcd"
          : "#a4b4c5";
    return {
      ...edge,
      style: {
        ...edge.style,
        stroke: color,
        strokeWidth: active ? 2.5 : 1.35,
        opacity: active ? 1 : 0.22,
      },
      markerEnd: { type: MarkerType.ArrowClosed, color },
      className: active ? "tensor-edge-active" : "",
    };
  });
  return { ...base, nodes, edges };
}
