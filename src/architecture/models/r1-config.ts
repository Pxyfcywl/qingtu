import { id, makePart, type ArchitectureDocument } from "../model";
import { teaching, type Dimensions } from "../computation/types";

export const r1Config = {
  layers: 61,
  denseLayers: 3,
  hidden: 7168,
  heads: 128,
  queryRank: 1536,
  kvRank: 512,
  content: 128,
  position: 64,
  value: 128,
  denseWidth: 18432,
  expertWidth: 2048,
  experts: 256,
  shared: 1,
  topK: 8,
  groups: 8,
  keptGroups: 4,
  routeScale: 2.5,
  vocabulary: 129280,
  yarnFactor: 40,
  originalContext: 4096,
  betaFast: 32,
  betaSlow: 1,
} as const;
export const r1Sources = {
  config: "https://huggingface.co/deepseek-ai/DeepSeek-R1/raw/main/config.json",
  implementation:
    "https://github.com/deepseek-ai/DeepSeek-V3/blob/main/inference/model.py",
  report: "https://arxiv.org/abs/2412.19437",
};
export const r1Dimensions = (): Dimensions => ({
  ...teaching,
  D: r1Config.hidden,
  Hq: r1Config.heads,
  Hkv: 1,
  dh: r1Config.position,
  rotary: r1Config.position,
  theta: 10000,
  I: r1Config.denseWidth,
});
export function r1Document(): ArchitectureDocument {
  const node = makePart("custom");
  node.data.kind = "deepseek-r1";
  node.data.label = "DeepSeek-R1 · 671B";
  node.data.params = {
    型号: "DeepSeek-R1",
    版本: "2025-01",
    来源: r1Sources.config,
    说明: "完整文本前向 · 61 层 · MLA · DeepSeekMoE",
  };
  return {
    id: id(),
    title: "DeepSeek-R1 · 671B",
    nodes: [node],
    edges: [],
    updatedAt: Date.now(),
  };
}
