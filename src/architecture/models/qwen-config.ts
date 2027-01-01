import { id, makePart, type ArchitectureDocument } from "../model";
import { teaching, type Dimensions } from "../computation/types";
import profiles from "./qwen-configs.json";

export type QwenProfile = (typeof profiles)[number];
export const qwenProfiles = profiles;
export const qwenProfile = (doc: ArchitectureDocument) =>
  qwenProfiles.find((c) => doc.nodes.some((node) => node.data.kind === c.id));
export const qwenDimensions = (c: QwenProfile): Dimensions => ({
  ...teaching, P: 0, D: c.hidden, Hq: c.heads, Hkv: c.kvHeads,
  dh: c.headDim, rotary: c.rotary, theta: c.theta,
  I: c.ffnWidth || c.expertWidth,
});
export function qwenDocument(c: QwenProfile): ArchitectureDocument {
  const node = makePart("custom");
  node.data.kind = c.id;
  node.data.label = c.name;
  node.data.params = { 型号: c.name, 来源: c.source, Revision: c.revision, Epsilon: String(c.normEps) };
  return { id: id(), title: c.name, nodes: [node], edges: [], updatedAt: Date.now() };
}
