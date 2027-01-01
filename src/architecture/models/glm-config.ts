import { id, makePart, type ArchitectureDocument } from "../model";
import { teaching, type Dimensions } from "../computation/types";
import type { MoeConfig } from "./deepseek-config";
import configs from "./glm-configs.json";

export type GlmId = keyof typeof configs;
export type GlmProfile = {
  id: GlmId;
  name: string;
  size: string;
  style: "gqa" | "mla" | "hybrid";
  hidden: number;
  layers: number;
  dense: number;
  denseWidth: number;
  heads: number;
  kvHeads: number;
  headWidth: number;
  content: number;
  position: number;
  value: number;
  queryRank: number;
  kvRank: number;
  vocabulary: number;
  normEps: number;
  theta: number;
  qkNorm: boolean;
  indexHeads: number;
  indexTopK: number;
  layerTypes: string[];
  indexerTypes: string[];
  moe: MoeConfig;
  source: string;
  implementation: string;
  summary: string;
};
const sizes: Record<GlmId, string> = {
  "glm-4.5": "355B",
  "glm-4.5-air": "106B",
  "glm-4.7": "355B",
  "glm-5": "744B",
  "glm-5.1": "744B",
  "glm-5.2": "744B",
  "glm-5.3-flash": "320B",
};
export const glmProfiles: GlmProfile[] = (Object.keys(sizes) as GlmId[]).map(
  (id) => {
    const raw = configs[id],
      c = "text_config" in raw ? raw.text_config : raw;
    const hybrid = id === "glm-5.3-flash",
      gqa = c.model_type === "glm4_moe";
    const name = id
      .replace(/^glm/, "GLM")
      .replace(/air$/, "Air")
      .replace(/flash$/, "Flash");
    return {
      id,
      name,
      size: sizes[id],
      style: hybrid ? "hybrid" : gqa ? "gqa" : "mla",
      hidden: c.hidden_size,
      layers: c.num_hidden_layers,
      dense: c.first_k_dense_replace,
      denseWidth: c.intermediate_size,
      heads: c.num_attention_heads,
      kvHeads: c.num_key_value_heads,
      headWidth: gqa ? c.head_dim : 256,
      content: "qk_nope_head_dim" in c ? c.qk_nope_head_dim : 64,
      position: "qk_rope_head_dim" in c ? c.qk_rope_head_dim : 64,
      value: "v_head_dim" in c ? c.v_head_dim : 128,
      queryRank: "q_lora_rank" in c ? c.q_lora_rank : 0,
      kvRank: "kv_lora_rank" in c ? c.kv_lora_rank : 0,
      vocabulary: c.vocab_size,
      normEps: c.rms_norm_eps,
      theta:
        "rope_theta" in c
          ? c.rope_theta
          : "rope_parameters" in c
            ? c.rope_parameters.rope_theta
            : 1000000,
      qkNorm: "use_qk_norm" in c ? c.use_qk_norm : false,
      indexHeads: "index_n_heads" in c ? c.index_n_heads : 0,
      indexTopK: "index_topk" in c ? c.index_topk : 0,
      layerTypes:
        "layer_types" in c
          ? c.layer_types
          : Array(c.num_hidden_layers).fill(gqa ? "gqa" : "dsa"),
      indexerTypes:
        "indexer_types" in c
          ? c.indexer_types
          : Array(c.num_hidden_layers).fill("full"),
      moe: {
        experts: c.n_routed_experts,
        topK: c.num_experts_per_tok,
        expertWidth: c.moe_intermediate_size,
        routeScale: c.routed_scaling_factor,
        groups: c.n_group,
        keptGroups: c.topk_group,
        scoring: "sigmoid",
        limit: "swiglu_limit" in c ? c.swiglu_limit : 0,
        name: "GLM MoE",
        normalizationEpsilon: 1e-20,
      },
      source: `https://huggingface.co/zai-org/${name}/raw/main/config.json`,
      implementation: `https://github.com/huggingface/transformers/blob/main/src/transformers/models/${hybrid ? "glm5_next" : gqa ? "glm4_moe" : "glm_moe_dsa"}/modeling_${hybrid ? "glm5_next" : gqa ? "glm4_moe" : "glm_moe_dsa"}.py`,
      summary: hybrid
        ? "45 层 · 34 KDA + 11 NoPE DSA · mHC · 图像 / 视频"
        : gqa
          ? `${c.num_hidden_layers} 层 · GQA 96/8 · ${"use_qk_norm" in c && c.use_qk_norm ? "QK-Norm" : "逐头投影"} · MoE`
          : `78 层 · MLA-256 · DSA 32 头${id === "glm-5.2" ? " · IndexShare" : ""}`,
    };
  },
);
export const glmProfile = (doc: ArchitectureDocument) =>
  glmProfiles.find((c) => doc.nodes.some((node) => node.data.kind === c.id));
export const glmDimensions = (c: GlmProfile): Dimensions => ({
  ...teaching,
  P: 0,
  D: c.hidden,
  Hq: c.heads,
  Hkv: c.style === "gqa" ? c.kvHeads : 1,
  dh: c.headWidth,
  rotary: 64,
  theta: c.theta,
  I: c.denseWidth,
});
export function glmDocument(c: GlmProfile): ArchitectureDocument {
  const node = makePart("custom");
  node.data.kind = c.id;
  node.data.label = `${c.name} · ${c.size}`;
  node.data.params = {
    型号: c.name,
    来源: c.source,
    实现: c.implementation,
    说明: c.summary,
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
