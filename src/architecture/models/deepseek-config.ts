import { id, makePart, type ArchitectureDocument } from "../model";
import { teaching, type Dimensions } from "../computation/types";
import configs from "./deepseek-configs.json";

export type DeepSeekId = keyof typeof configs;
export type MoeConfig = {
  experts: number;
  topK: number;
  expertWidth: number;
  routeScale: number;
  groups: number;
  keptGroups: number;
  scoring: "sigmoid" | "sqrtsoftplus";
  limit: number;
  hash?: boolean;
  multimodal?: boolean;
  name?: string;
  normalizationEpsilon?: number;
  sharedExperts?: number;
  latentWidth?: number;
  situ?: { beta: number; linearBeta: number };
};
export type DeepSeekProfile = {
  id: DeepSeekId;
  name: string;
  size: string;
  family: "v3" | "v32" | "v4" | "v41";
  hidden: number;
  normEps: number;
  layers: number;
  heads: number;
  queryRank: number;
  vocabulary: number;
  factor: number;
  originalContext: number;
  theta: number;
  compressedTheta: number;
  indexHeads: number;
  indexTopK: number;
  outputGroups: number;
  outputRank: number;
  ratios: number[];
  moe: MoeConfig;
  summary: string;
  source: string;
  implementation: string;
};

const descriptions = {
  "deepseek-v3": ["DeepSeek-V3", "671B", "v3", "61 层 · MLA · 分组 MoE"],
  "deepseek-v3.2": [
    "DeepSeek-V3.2",
    "671B",
    "v32",
    "61 层 · DSA 稀疏索引 · MLA · 分组 MoE",
  ],
  "deepseek-v4-flash": [
    "DeepSeek-V4-Flash",
    "284B",
    "v4",
    "43 层 · CSA/HCA · mHC · Hash MoE",
  ],
  "deepseek-v4-pro": [
    "DeepSeek-V4-Pro",
    "1.6T",
    "v4",
    "61 层 · CSA/HCA · mHC · Hash MoE",
  ],
  "deepseek-v4.1-flash": [
    "DeepSeek-V4.1-Flash",
    "552B",
    "v41",
    "图文输入 · 20 层编码器 + 20 层解码器 · CSA2 · Engram",
  ],
} as const;

export const deepseekProfiles: DeepSeekProfile[] = (
  Object.keys(configs) as DeepSeekId[]
).map((key) => {
  const raw = configs[key];
  const c = "text_config" in raw ? raw.text_config : raw;
  const [name, size, family, summary] = descriptions[key];
  const modern = family === "v4" || family === "v41";
  return {
    id: key,
    name,
    size,
    family,
    summary,
    hidden: c.hidden_size,
    normEps: c.rms_norm_eps,
    layers: c.num_hidden_layers,
    heads: c.num_attention_heads,
    queryRank: c.q_lora_rank,
    vocabulary: c.vocab_size,
    factor: c.rope_scaling.factor,
    originalContext: c.rope_scaling.original_max_position_embeddings,
    theta: c.rope_theta,
    compressedTheta:
      "compress_rope_theta" in c ? c.compress_rope_theta : c.rope_theta,
    indexHeads: "index_n_heads" in c ? c.index_n_heads : 0,
    indexTopK: "index_topk" in c ? c.index_topk : 0,
    outputGroups: "o_groups" in c ? c.o_groups : 1,
    outputRank: "o_lora_rank" in c ? c.o_lora_rank : 0,
    ratios:
      "compress_ratios" in c
        ? c.compress_ratios.slice(0, c.num_hidden_layers)
        : [],
    moe: {
      experts: c.n_routed_experts,
      topK: c.num_experts_per_tok,
      expertWidth: c.moe_intermediate_size,
      routeScale: c.routed_scaling_factor,
      groups: "n_group" in c ? c.n_group : 1,
      keptGroups: "topk_group" in c ? c.topk_group : 1,
      scoring: modern ? "sqrtsoftplus" : "sigmoid",
      limit: "swiglu_limit" in c ? c.swiglu_limit : 0,
      multimodal: family === "v41",
    },
    source: `https://huggingface.co/deepseek-ai/${name}/raw/main/config.json`,
    implementation:
      family === "v3"
        ? "https://github.com/deepseek-ai/DeepSeek-V3/blob/main/inference/model.py"
        : family === "v32"
          ? "https://github.com/deepseek-ai/DeepSeek-V3.2/blob/main/inference/model.py"
          : `https://huggingface.co/deepseek-ai/${name}/blob/main/inference/model.py`,
  };
});

export function deepseekProfile(doc: ArchitectureDocument) {
  return deepseekProfiles.find((profile) =>
    doc.nodes.some((node) => node.data.kind === profile.id),
  );
}
export function isBuiltinModel(doc: ArchitectureDocument) {
  return (
    !!deepseekProfile(doc) ||
    doc.nodes.some((node) => node.data.kind === "deepseek-r1")
  );
}
export function deepseekDimensions(profile: DeepSeekProfile): Dimensions {
  return {
    ...teaching,
    D: profile.hidden,
    Hq: profile.heads,
    Hkv: 1,
    dh: 64,
    rotary: 64,
    theta: profile.theta,
    I: profile.moe.expertWidth,
  };
}
export function deepseekDocument(
  profile: DeepSeekProfile,
): ArchitectureDocument {
  const node = makePart("custom");
  node.data.kind = profile.id;
  node.data.label = `${profile.name} · ${profile.size}`;
  node.data.params = {
    型号: profile.name,
    来源: profile.source,
    实现: profile.implementation,
    说明: profile.summary,
    Epsilon: String(profile.normEps),
  };
  return {
    id: id(),
    title: node.data.label,
    nodes: [node],
    edges: [],
    updatedAt: Date.now(),
  };
}
