import { expect, it } from "vitest";
import { writeFileSync } from "node:fs";
import { builtinModels, builtinDocument } from "../src/architecture/models/catalog";
import { buildTensorModel, projectTensorModel, descendants } from "../src/architecture/explorer/model";
import { teaching } from "../src/architecture/computation/types";
import { vlaProfiles, vlaDimensions } from "../src/architecture/models/vla-config";
import { r1Dimensions } from "../src/architecture/models/r1-config";
import { deepseekProfiles, deepseekDimensions } from "../src/architecture/models/deepseek-config";
import { glmProfiles, glmDimensions } from "../src/architecture/models/glm-config";
import { kimiProfiles, kimiDimensions } from "../src/architecture/models/kimi-config";
import { qwenProfiles, qwenDimensions } from "../src/architecture/models/qwen-config";
import { imagePlan } from "../src/architecture/mechanisms/deepseek-vision";
import { glmMediaPlan } from "../src/architecture/mechanisms/glm-vision";
import { kimiMediaPlan } from "../src/architecture/mechanisms/kimi-vision";
import { qwenMediaPlan } from "../src/architecture/mechanisms/qwen-vision";
import type { ModelBuildOptions } from "../src/architecture/models/glm";

it("审查全部型号的可见后续连接与终止张量", () => {
  const missing: unknown[] = [], missingEdges: unknown[] = [];
  const sinks: { model: string; id: string; title: string; role?: string; name: string; continuation?: string }[] = [];
  let builds = 0;
  for (const entry of builtinModels) {
    const ds = deepseekProfiles.find(c => c.id === entry.id), glm = glmProfiles.find(c => c.id === entry.id);
    const kimi = kimiProfiles.find(c => c.id === entry.id), qwen = qwenProfiles.find(c => c.id === entry.id);
    const vla = vlaProfiles.find(c => c.id === entry.id);
    const base = vla ? vlaDimensions(vla) : qwen ? qwenDimensions(qwen) : kimi ? kimiDimensions(kimi) : glm ? glmDimensions(glm) : ds ? deepseekDimensions(ds) : entry.id === "deepseek-r1" ? r1Dimensions() : teaching;
    const hasMedia = qwen?.vision || kimi?.vision || glm?.style === "hybrid" || ds?.family === "v41";
    const phases = ["text", "decode", "explicit", "tail", ...(hasMedia ? ["image"] : []), ...(hasMedia && !ds && kimi?.kind !== "k3" ? ["video"] : [])];
    for (const phase of phases) {
      const dims = { ...base, B: 1, T: phase === "decode" ? 1 : 3, P: phase === "decode" ? 9 : 0 };
      const options: ModelBuildOptions = { requested: new Set(), layers: { dense: 1, moe: kimi?.kind === "classic" ? 2 : 4, main: qwen?.qsa ? 2 : qwen ? 1 : 4, hash: 1, encoder: 1, decoder: 21 } };
      if (vla && phase === "decode") options.vlaStep = 3;
      if (vla && phase === "tail") options.layers = { flow: vla.steps, decode: vla.steps, layers: vla.layers, expertLayers: 18, decodeLayers: vla.layers, siglip: vla.family === "pi" ? 27 : 26, dino: 23 };
      if (phase === "explicit") options.mlaPath = "explicit";
      if (phase === "tail" && !vla) {
        const last = qwen?.layers ?? kimi?.layers ?? glm?.layers ?? ds?.layers ?? 61;
        options.layers = { ...options.layers, main: last, moe: last, encoder: 20, decoder: 40 };
      }
      if (phase === "image" || phase === "video") {
        if (qwen) { options.qwenMedia = phase; options.qwenTextTokens = 3; dims.T += qwenMediaPlan(phase).spanTokens; }
        else if (kimi) { options.kimiMedia = phase; dims.T += kimiMediaPlan(kimi, phase).spanTokens; }
        else if (glm) { options.glmMedia = phase; dims.T += glmMediaPlan(phase).spanTokens; }
        else { options.includeImage = true; dims.T += imagePlan(560, 560).spanTokens; }
      }
      const doc = builtinDocument(entry.id)!;
      let model = buildTensorModel(doc, dims, options);
      const snapshots: { level: number; model: typeof model; view: ReturnType<typeof projectTensorModel> }[] = [];
      for (let level = 0; level < 18; level++) {
        builds++;
        snapshots.push({ level, model, view: projectTensorModel(model, new Set(options.requested), null) });
        const groups = [...model.items.values()].filter(item => item.children && !options.requested!.has(item.id));
        if (!groups.length) break;
        for (const group of groups) options.requested!.add(group.id);
        model = buildTensorModel(doc, dims, options);
      }
      expect([...model.items.values()].filter(item => item.children && !options.requested!.has(item.id))).toEqual([]);
      const outgoing = new Map<string, string[]>();
      for (const edge of model.links) outgoing.set(edge.source, [...(outgoing.get(edge.source) ?? []), edge.target]);
      const seen = new Set<string>();
      for (const { level, view } of snapshots) {
        const visibleOutgoing = new Set(view.edges.map(edge => edge.source));
        for (const node of view.nodes.filter(node => !node.data.open && !visibleOutgoing.has(node.id))) {
          const members = descendants(model, node.id);
          const continuation = [...members].flatMap(id => outgoing.get(id) ?? []).filter(target => !members.has(target));
          if (continuation.length && !seen.has(node.id)) {
            missing.push({ model: entry.id, phase, level, id: node.id, title: node.data.item.title, targets: [...new Set(continuation)].slice(0, 6) });
            seen.add(node.id);
          }
        }
      }
      const edgeSeen = new Set<string>();
      for (const { level, model: partial, view } of snapshots) {
        const actual = new Set(view.edges.map(edge => edge.source + ">" + edge.target));
        const representative = (id: string): string | undefined => {
          let item = model.items.get(id);
          while (item && !partial.items.has(item.id)) item = item.parent ? model.items.get(item.parent) : undefined;
          return item ? view.visibleFor.get(item.id) : undefined;
        };
        for (const edge of model.links) {
          if (model.items.get(edge.target)!.boundaryState) continue;
          const source = representative(edge.source), target = representative(edge.target);
          const pair = source + ">" + target;
          if (source && target && source !== target && !actual.has(pair) && !edgeSeen.has(pair)) {
            missingEdges.push({ model: entry.id, phase, level, source, target, original: edge.id });
            edgeSeen.add(pair);
          }
        }
      }
      for (const item of model.items.values()) {
        if (!item.children && !outgoing.has(item.id)) sinks.push({ model: entry.id, id: item.id, title: item.title, role: item.role, name: item.name, continuation: item.continuation });
      }
    }
  }
  if (process.env.CONTINUATION_REPORT) writeFileSync(process.env.CONTINUATION_REPORT, JSON.stringify({ models: builtinModels.length, builds, missing, missingEdges, sinks }, null, 2));
  expect(missing).toEqual([]);
  expect(missingEdges).toEqual([]);
  expect(sinks.filter(item => !item.continuation)).toEqual([]);
}, 180000);

