import { id, makePart, type ArchitectureDocument } from "../model";
import { teaching, type Dimensions } from "../computation/types";
import type { AttentionConfig } from "../mechanisms/glm-attention";
import type { MoeConfig } from "./deepseek-config";
import profiles from "./kimi-configs.json";

export type KimiProfile = Omit<
  (typeof profiles)[number],
  "attention" | "moe" | "kind"
> & {
  attention: AttentionConfig;
  moe: MoeConfig;
  kind: "classic" | "linear" | "k3";
};
export const kimiProfiles = profiles as KimiProfile[];
export const kimiProfile = (doc: ArchitectureDocument) =>
  kimiProfiles.find((c) => doc.nodes.some((node) => node.data.kind === c.id));
export const kimiDimensions = (c: KimiProfile): Dimensions => ({
  ...teaching,
  P: 0,
  D: c.hidden,
  Hq: c.attention.heads,
  Hkv: 1,
  dh: 192,
  rotary: 64,
  theta: c.attention.theta,
  I: c.denseWidth,
});
export function kimiDocument(c: KimiProfile): ArchitectureDocument {
  const node = makePart("custom");
  node.data.kind = c.id;
  node.data.label = `${c.name} · ${c.size}`;
  node.data.params = {
    型号: c.name,
    来源: c.source,
    Epsilon: String(c.normEps),
  };
  return {
    id: id(),
    title: node.data.label,
    nodes: [node],
    edges: [],
    updatedAt: Date.now(),
  };
}
