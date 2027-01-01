import { Recipe, axis, type Terminal } from "./recipe";

// V3.2's indexer has its own keys, LayerNorm, split-half RoPE and FP8 cache.
export function sparseIndexer(
  r: Recipe,
  id: string,
  parent: string,
  input: string,
  queryLow: string,
  factor: number,
): Terminal {
  const d = r.dims,
    S = d.P + d.T,
    K = Math.min(2048, S);
  const tokens = (width: number, length = d.T) => [
    axis("b", d.B, "批次"),
    axis("s", length, "词位置"),
    axis("i", width, "通道"),
  ];
  const terminal = r.group(
    id,
    parent,
    "DSA · Lightning Indexer · Top-2048",
    tokens(K),
    "64 个索引头打分，因果筛选后选出键位置；所选位置供全部主注意力头共享",
    (entry) => {
      const add = (
        key: string,
        title: string,
        name: string,
        math: string[],
        axes: ReturnType<typeof tokens>,
        sources: string[],
        note?: string,
      ) => {
        const node = r.tensor(`${id}/${key}`, id, {
          title,
          name,
          math,
          axes,
          note,
        });
        sources.forEach((source) => r.link(source, node));
        return node;
      };
      const weights = add(
        "weights",
        "索引器独立投影权重",
        "W_index",
        [
          "W_Q^I\\in\\mathbb R^{1536\\times(64\\cdot128)}",
          `W_K^I\\in\\mathbb R^{${d.D}\\times128},\\quad W_w\\in\\mathbb R^{${d.D}\\times64}`,
        ],
        [],
        [],
        "独立于主 MLA 的 Q/K 投影，权重分别属于当前层。",
      );
      const q = add(
        "q",
        "从查询潜变量生成索引查询",
        "Q_I",
        [
          "Q^I=\\operatorname{reshape}(Q_{low,norm}W_Q^I)",
          "[B,T,8192]\\to[B,T,64,128]",
        ],
        [
          axis("b", d.B, "批次"),
          axis("t", d.T, "查询位置"),
          axis("h", 64, "索引头"),
          axis("i", 128, "每头通道"),
        ],
        [queryLow, weights],
      );
      const k = add(
        "k",
        "索引 Key 投影与 LayerNorm",
        "K_I",
        [
          "K^I=\\operatorname{LayerNorm}(XW_K^I)",
          "\\operatorname{LN}(z)=\\gamma\\frac{z-\\mu}{\\sqrt{\\operatorname{Var}(z)+\\epsilon}}+\\beta",
        ],
        tokens(128),
        [entry, weights],
      );
      const config = add(
        "config",
        "索引器位置频率配置",
        "index_rope_config",
        [`\\theta=${d.theta},\\quad f=${factor},\\quad L_0=4096,\\quad d_r=64`],
        [],
        [],
        "YaRN 频率过渡与主 MLA 的位置分支相同，索引器采用前后半配对的投影通道布局。",
      );
      const rotate = add(
        "rope",
        "索引器前 64 通道的位置旋转",
        "QK_I_rot",
        [
          "(z_j,z_{j+32})\\mapsto(z_j\\cos\\phi-z_{j+32}\\sin\\phi,\\ z_{j+32}\\cos\\phi+z_j\\sin\\phi)",
          "j=0,\\ldots,31,\\quad p=P+t",
        ],
        [],
        [q, k, config],
        "索引器对前 64 通道采用前后半配对，后 64 通道保持原值。频率沿用本层 YaRN。",
      );
      const quant = add(
        "quant",
        "Hadamard 旋转与 FP8 量化",
        "QK_I_fp8",
        [
          "\\widetilde Q^I=\\operatorname{FP8}(Q^I_{rot}\\mathcal H/\\sqrt{128})",
          "\\widetilde K^I=\\operatorname{FP8}(K^I_{rot}\\mathcal H/\\sqrt{128})",
        ],
        [],
        [rotate],
        "归一化 Hadamard 旋转分散异常值。缓存包含量化 Key 及其缩放因子。",
      );
      const past = add(
        "past",
        "本层历史索引 Key 与量化尺度",
        "KI_past",
        [`P=${d.P}`],
        tokens(128, d.P),
        [],
        "来自本层上一步，和 MLA 的 KV 潜变量缓存独立。",
      );
      const cache = add(
        "cache",
        "更新索引 Key 缓存",
        "KI_cache",
        ["K^I_{cache}=[K^I_{past}\\mid\\widetilde K^I_{current}]"],
        tokens(128, S),
        [past, quant],
      );
      const w = add(
        "headWeights",
        "每个索引头的混合权重",
        "w_I",
        ["w^I=XW_w/\\sqrt{64}"],
        [
          axis("b", d.B, "批次"),
          axis("t", d.T, "查询位置"),
          axis("h", 64, "索引头"),
        ],
        [entry, weights],
      );
      const score = add(
        "scores",
        "加权 ReLU 点积与因果限制",
        "I_score",
        [
          "I_{b,t,s}=\\frac1{\\sqrt{128}}\\sum_{h=0}^{63}w^I_{b,t,h}\\operatorname{ReLU}(\\langle Q^I_{b,t,h},K^I_{b,s}\\rangle)",
          "I_{b,t,s}=-\\infty\\quad(s>P+t)",
        ],
        [
          axis("b", d.B, "批次"),
          axis("t", d.T, "查询位置"),
          axis("s", S, "全部键位置"),
        ],
        [quant, cache, w],
        "点积按量化尺度还原。筛选始终受各查询位置的因果范围约束。",
      );
      const result = add(
        "topk",
        "选择因果范围内的键位置",
        "index_ids",
        [
          `\\mathcal I_{b,t}=\\operatorname{Top}_{\\min(2048,P+t+1)}(I_{b,t,:})`,
        ],
        [
          axis("b", d.B, "批次"),
          axis("t", d.T, "查询位置"),
          axis("k", K, "选中位置槽位"),
        ],
        [score],
        "每个查询只保留有效历史位置，短前缀不足的槽位由因果掩码屏蔽。",
      );
      return result;
    },
    [queryLow],
  );
  r.axes(terminal.entry, r.model.items.get(input)!.axes);
  const axes = [
    axis("b", d.B, "批次"),
    axis("t", d.T, "查询位置"),
    axis("k", K, "选中位置槽位"),
  ];
  r.axes(id, axes);
  r.axes(terminal.exit, axes);
  r.model.items.get(terminal.exit)!.name = "index_ids";
  return terminal;
}
