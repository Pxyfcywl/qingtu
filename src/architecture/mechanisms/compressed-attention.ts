import { Recipe, axis, hiddenAxes, type Terminal } from "./recipe";
import { partialRope } from "./partial-rope";
import type { DeepSeekProfile } from "../models/deepseek-config";

const kvSources = [2, 8, 14, 20];
const indexSources = [2, 8, 14, 20, 24, 28, 32, 36];
export function attentionMode(c: DeepSeekProfile, index: number) {
  const ratio = c.ratios[index];
  if (!ratio) return "SWA";
  if (c.family !== "v41") return ratio === 4 ? "CSA" : "HCA";
  if (kvSources.includes(index)) return "Full";
  return indexSources.includes(index) ? "Reindex" : "Reuse";
}

function compressor(
  r: Recipe,
  id: string,
  parent: string,
  c: DeepSeekProfile,
  ratio: number,
  headWidth = 512,
): Terminal {
  const d = r.dims,
    S = d.P + d.T,
    overlap = c.family === "v4" && ratio === 4;
  const token = (width: number, n: number, symbol = "t") => [
    axis("b", d.B, "批次"),
    axis(symbol, n, "词位置或块"),
    axis("i", width, "通道"),
  ];
  const terminal = r.group(
    id,
    parent,
    `${headWidth === 128 ? "索引 Key" : "KV"} 压缩器 · ${ratio === 1 ? "逐词投影" : `${ratio} 倍${overlap ? "重叠" : "分块"}`}`,
    hiddenAxes(d),
    `完整块 ${Math.floor(S / ratio)} 个 · 尾部 ${S % ratio} 个词跨步保留`,
    (input) => {
      const add = (
        key: string,
        title: string,
        name: string,
        math: string[],
        axes: ReturnType<typeof token>,
        sources: string[],
        note?: string,
      ) => {
        const node = r.tensor(`${id}/${key}`, id, {
          title,
          name,
          axes,
          math,
          note,
        });
        sources.forEach((source) => r.link(source, node));
        return node;
      };
      const width = (overlap ? 2 : 1) * headWidth;
      const history = add(
        "history",
        "本所有者已完成的历史压缩块",
        "C_past",
        [
          `C_{past}\\in\\mathbb R^{B\\times\\lfloor P/${ratio}\\rfloor\\times${headWidth}}`,
        ],
        token(headWidth, Math.floor(d.P / ratio), "s"),
        [],
        "来自本层或共享所有者的上一生成步，保留已归一化的压缩潜变量身份。",
      );
      const weight = add(
        "weight",
        "KV 与压缩门控的独立权重",
        "W_compress",
        [
          `W_C\\in\\mathbb R^{${d.D}\\times${width}}`,
          ...(ratio > 1 ? [`W_Z\\in\\mathbb R^{${d.D}\\times${width}}`] : []),
        ],
        [],
        [],
      );
      const projected = add(
        "project",
        "投影为 KV 候选",
        "C_raw",
        ["C=XW_C"],
        token(width, d.T),
        [input, weight],
      );
      let pooled = projected;
      if (ratio > 1) {
        const score = add(
          "gate",
          "逐通道压缩门控",
          "Z_pool",
          [c.family === "v4" ? `Z=XW_Z+B_{position\\bmod${ratio}}` : "Z=XW_Z"],
          token(width, d.T),
          [input, weight],
          c.family === "v4"
            ? "B 为块内位置的可学习偏置。"
            : "CSA2 的压缩门控由输入投影形成。",
        );
        const past = add(
          "pastState",
          "历史部分块与历史完整块",
          "pool_state_past",
          [
            `r_{past}=P\\bmod${ratio},\\quad C_{past}=\\lfloor P/${ratio}\\rfloor`,
          ],
          [],
          [],
          "包含本所有者的历史完整块，以及尚未成块的 KV 和分数缓冲。重叠压缩额外保留前一块。",
        );
        const state = add(
          "nextState",
          "更新部分块并交给下一步",
          "pool_state_next",
          [
            `r_{next}=(P+T)\\bmod${ratio}`,
            `\\Delta C=\\lfloor(P+T)/${ratio}\\rfloor-\\lfloor P/${ratio}\\rfloor`,
          ],
          token(width, S % ratio),
          [past, projected, score],
          "只有完整块参与压缩。尾部继续保留到后续 token 补齐；P=0 时历史状态为空。",
        );
        pooled = add(
          "pool",
          overlap
            ? "拼接前一块与当前块后逐通道池化"
            : "块内逐通道 softmax 加权池化",
          "C_pooled",
          overlap
            ? [
                "[C'_j,Z'_j]=[C^a_{j-1},Z^a_{j-1};C^b_j,Z^b_j]",
                "\\alpha_{j,u,i}=\\operatorname{softmax}_{u}(Z'_{j,u,i})",
                "\\overline C_{j,i}=\\sum_u\\alpha_{j,u,i}C'_{j,u,i}",
              ]
            : [
                `\\alpha_{j,u,i}=\\frac{\\exp Z_{${ratio}j+u,i}}{\\sum_{v=0}^{${ratio - 1}}\\exp Z_{${ratio}j+v,i}}`,
                `\\overline C_{j,i}=\\sum_{u=0}^{${ratio - 1}}\\alpha_{j,u,i}C_{${ratio}j+u,i}`,
              ],
          token(
            headWidth,
            Math.floor(S / ratio) - Math.floor(d.P / ratio),
            "s",
          ),
          [projected, score, state],
          overlap
            ? "首块之前补零 KV 和负无穷分数。每次前进 4 个词，融合相邻两个 4 词块的不同投影分支。"
            : `每个通道分别沿块内 token 轴归一化，池化后得到一个 ${headWidth} 维向量。`,
        );
      }
      return add(
        "norm",
        "压缩潜变量 RMSNorm 与历史拼接",
        "C_latent",
        [
          "C_{new}=\\operatorname{RMSNorm}(\\overline C_{new})",
          "C_{all}=[C_{past}\\mid C_{new}]",
        ],
        token(headWidth, Math.floor(S / ratio), "s"),
        [pooled, history],
        `缓存属于当前 Full 层。本步新增 floor((P+T)/${ratio})−floor(P/${ratio}) 个完整块。历史块直接延续。`,
      );
    },
  );
  const axes = token(headWidth, Math.floor(S / ratio), "s");
  r.axes(id, axes);
  r.axes(terminal.exit, axes);
  r.model.items.get(terminal.exit)!.name = "C_latent";
  return terminal;
}

export function compressedAttention(
  r: Recipe,
  id: string,
  parent: string,
  c: DeepSeekProfile,
  index: number,
  encoderKV?: string,
): Terminal {
  const d = r.dims,
    S = d.P + d.T,
    ratio = c.ratios[index],
    mode = attentionMode(c, index),
    v41 = c.family === "v41";
  const owner = v41
    ? (kvSources.filter((layer) => layer <= index).at(-1) ?? index)
    : index;
  const indexOwner = v41
    ? (indexSources.filter((layer) => layer <= index).at(-1) ?? index)
    : index;
  const C = ratio ? Math.floor(S / ratio) : 0;
  const token = (width: number, length = d.T, symbol = "t") => [
    axis("b", d.B, "批次"),
    axis(symbol, length, "词位置或块"),
    axis("i", width, "通道"),
  ];
  const heads = [
    axis("b", d.B, "批次"),
    axis("t", d.T, "查询位置"),
    axis("h", c.heads, "主注意力头"),
    axis("i", 512, "每头通道"),
  ];
  const terminal = r.group(
    id,
    parent,
    `${v41 && ratio ? "CSA2 · " : ""}${mode} · ${ratio ? `压缩 ${ratio}× + ` : ""}SWA 128`,
    hiddenAxes(d),
    `共享 K=V · ${c.heads} 个查询头 · ${ratio ? `主 KV 所有者第 ${owner + 1} 层` : "本层窗口缓存"}`,
    (input) => {
      const add = (
        key: string,
        title: string,
        name: string,
        math: string[],
        axes: ReturnType<typeof token>,
        sources: string[],
        note?: string,
      ) => {
        const node = r.tensor(`${id}/${key}`, id, {
          title,
          name,
          axes,
          math,
          note,
        });
        sources.forEach((source) => r.link(source, node));
        return node;
      };
      const weight = add(
        "weights",
        "查询、窗口 KV 与分组输出权重",
        "W_attn",
        [
          `W_{DQ}\\in\\mathbb R^{${d.D}\\times${c.queryRank}}`,
          `W_{UQ}\\in\\mathbb R^{${c.queryRank}\\times(${c.heads}\\cdot512)}`,
          `W_{win}\\in\\mathbb R^{${d.D}\\times512}`,
          `W_{OA}\\in\\mathbb R^{${c.outputGroups}\\times${(512 * c.heads) / c.outputGroups}\\times${c.outputRank}},\\quad W_{OB}\\in\\mathbb R^{${c.outputGroups * c.outputRank}\\times${d.D}}`,
        ],
        [],
        [],
      );
      const qr = add(
        "qLow",
        "查询压缩与 RMSNorm",
        "Q_low",
        ["Q_{low}=\\operatorname{RMSNorm}(XW_{DQ})"],
        token(c.queryRank),
        [input, weight],
      );
      const q = add(
        "qHeads",
        v41 ? "查询升维并分头" : "查询升维、分头与逐头归一化",
        "Q_heads",
        [
          "Q=\\operatorname{reshape}(Q_{low}W_{UQ})",
          ...(!v41
            ? ["Q\\leftarrow Q/\\sqrt{\\operatorname{mean}_i Q^2+\\epsilon}"]
            : []),
        ],
        heads,
        [qr, weight],
      );
      const qRope = partialRope(r, id + "/qRope", id, heads, c, !!ratio);
      r.link(q, qRope.entry);
      const windowRaw = add(
        "windowRaw",
        "本层窗口 KV 投影与 RMSNorm",
        "KV_win_raw",
        ["C_{win}=\\operatorname{RMSNorm}(XW_{win})"],
        token(512),
        [input, weight],
      );
      const windowRope = partialRope(
        r,
        id + "/windowRope",
        id,
        token(512),
        c,
        !!ratio,
      );
      r.link(windowRaw, windowRope.entry);
      const past = add(
        "windowPast",
        "本层上一步窗口缓存",
        "KV_win_past",
        [`L_{past}=\\min(P,128)=${Math.min(d.P, 128)}`],
        token(512, Math.min(d.P, 128), "s"),
        [],
        "各层分别拥有窗口 KV。缓存以环形缓冲保存最近 128 个 token。",
      );
      const window = add(
        "window",
        "写入本步窗口 KV 并交给下一步",
        "KV_win_next",
        [
          "C_{win,next}=\\operatorname{tail}_{128}([C_{win,past};C_{win,current}])",
          v41
            ? "C_{win}\\leftarrow\\operatorname{FP8}(C_{win})"
            : "C_{win,0:448}\\leftarrow\\operatorname{FP8}(C_{win,0:448})",
        ],
        token(512, Math.min(S, 128), "s"),
        [past, windowRope.exit],
        "各查询读取自身位置向前最多 128 个词。预填充还可读取本 chunk 中尚未被环形缓存覆盖的有效窗口位置。",
      );
      let compressed = "",
        selected = "";
      if (ratio) {
        let latent = "";
        if (v41 && index >= 20 && encoderKV) {
          latent = add(
            "sharedKV",
            "引用编码器末态生成的共享主 KV",
            "KV_shared_21",
            ["C^{main}=C^{(21)}(H_{enc,20})"],
            token(512, S, "s"),
            [encoderKV],
            "第 21 层拥有解码器主 KV，后续解码层复用。所有解码器全局 KV 的数据来源是因果编码器末态。",
          );
          compressed = latent;
        } else if (mode === "Reuse" || mode === "Reindex") {
          latent = add(
            "sharedKV",
            `引用第 ${owner + 1} 层的主 KV`,
            `KV_shared_${owner + 1}`,
            [`C^{main}=C^{(${owner + 1})}_{cache}`],
            token(512, C, "s"),
            [],
            `所有者第 ${owner + 1} 层。当前层共享同一份主 KV 与 indexer K，当前层另算查询和窗口 KV。`,
          );
          compressed = latent;
        } else {
          const pool = compressor(r, id + "/compressor", id, c, ratio);
          r.link(input, pool.entry);
          latent = pool.exit;
          const rope = partialRope(
            r,
            id + "/compressRope",
            id,
            token(512, C, "s"),
            c,
            true,
            false,
            ratio,
          );
          r.link(latent, rope.entry);
          compressed = add(
            "compressCache",
            "主 KV 缓存与量化格式",
            "KV_main_cache",
            [
              v41
                ? "C_{cache}=\\operatorname{FP4}_{16,E4M3}(\\operatorname{RoPE}(C_{latent}))"
                : "C_{cache,0:448}=\\operatorname{FP8}(C_{rot,0:448})",
            ],
            token(512, C, "s"),
            [rope.exit],
            v41
              ? "FP4 E2M1，每 16 通道一个 E4M3 尺度。共享 K=V。"
              : "位置通道保留 BF16。压缩缓存只在完整块形成后追加。",
          );
        }
        if (mode === "HCA") {
          selected = add(
            "allBlocks",
            "读取全部因果可见的重压缩块",
            "block_ids",
            [`\\mathcal I_t=\\{j:0\\le j<\\lfloor(P+t+1)/${ratio}\\rfloor\\}`],
            [
              axis("b", d.B, "批次"),
              axis("t", d.T, "查询位置"),
              axis("k", C, "完整块槽位"),
            ],
            [compressed],
            "HCA 对全部完整的历史压缩块做注意力。",
          );
        } else if (mode === "Reuse") {
          selected = add(
            "reuseIndices",
            `复用第 ${indexOwner + 1} 层的 Top-${c.indexTopK}`,
            `index_ids_${indexOwner + 1}`,
            [`\\mathcal I_t=\\mathcal I_t^{(${indexOwner + 1})}`],
            [
              axis("b", d.B, "批次"),
              axis("t", d.T, "查询位置"),
              axis("k", Math.min(C, c.indexTopK), "索引槽位"),
            ],
            [compressed],
            "复用本步同一查询的索引结果。此模式直接使用已有 Top-K，主查询与窗口 KV 仍由本层生成。",
          );
        } else {
          let indexLatent = latent;
          if (!v41) {
            const indexPool = compressor(
              r,
              id + "/indexCompressor",
              id,
              c,
              ratio,
              128,
            );
            r.link(input, indexPool.entry);
            const indexRope = partialRope(
              r,
              id + "/indexRope",
              id,
              token(128, C, "s"),
              c,
              true,
              false,
              ratio,
            );
            r.link(indexPool.exit, indexRope.entry);
            indexLatent = indexRope.exit;
          }
          const indexK = add(
            "indexK",
            v41
              ? `主 KV 潜变量生成或引用第 ${owner + 1} 层索引 Key`
              : "独立索引压缩器生成 Key",
            "K_index",
            [
              v41
                ? "K^I=\\operatorname{FP4}(\\operatorname{RoPE}(\\operatorname{RMSNorm}(C_{latent}W_K^I)))"
                : "K^I=\\operatorname{FP4}(\\operatorname{Hadamard}(C^I_{rot}))",
            ],
            token(128, C, "s"),
            v41 && index >= 20 && encoderKV
              ? ["ds/bridge/indexKOut"]
              : [indexLatent],
            v41
              ? `投影 512 → 128，索引 Key 由第 ${owner + 1} 层拥有。Reindex 直接引用该 Key。`
              : "索引压缩器与主 KV 压缩器使用独立权重，压缩率同为 4。",
          );
          if (mode === "Reindex") {
            r.model.items.get(indexK)!.math = [
              `K^I=K^{I,(${owner + 1})}_{cache}`,
            ];
          }
          if (v41 && index >= 20 && encoderKV) {
            r.model.items.get(indexK)!.math = ["K^I=K^{I,(21)}_{cache}"];
          }
          const iq = add(
            "indexQ",
            `生成 ${c.indexHeads} 个索引查询头`,
            "Q_index",
            [
              "Q^I_{rot}=\\operatorname{RoPE}(\\operatorname{reshape}(Q_{low}W_Q^I))",
              v41
                ? "Q^I=\\operatorname{FP4}(Q^I_{rot})"
                : "Q^I=\\operatorname{FP4}(\\operatorname{Hadamard}(Q^I_{rot}))",
              `w^I=XW_w/\\sqrt{128\\cdot${c.indexHeads}}`,
            ],
            [
              axis("b", d.B, "批次"),
              axis("t", d.T, "查询位置"),
              axis("h", c.indexHeads, "索引头"),
              axis("i", 128, "索引通道"),
            ],
            [qr, input],
            "位置旋转使用后 64 通道。FP4 Key 与 Query 带量化尺度。V4 索引分支另做归一化 Hadamard 旋转。",
          );
          const score = add(
            "indexScore",
            "索引打分与因果筛选",
            "index_score",
            [
              "I_{t,j}=\\sum_h w^I_{t,h}\\operatorname{ReLU}(\\langle Q^I_{t,h},K^I_j\\rangle)",
              `I_{t,j}=-\\infty\\quad(j\\ge\\lfloor(P+t+1)/${ratio}\\rfloor)`,
            ],
            [
              axis("b", d.B, "批次"),
              axis("t", d.T, "查询位置"),
              axis("s", C, "压缩块"),
            ],
            [iq, indexK],
          );
          let candidates = score;
          if (v41 && index >= 20) {
            candidates = add(
              "candidates",
              index === 20
                ? "首个解码 Full 层建立分层候选池"
                : "引用第 21 层的分层候选池",
              "candidate_pool",
              [
                "G_b=\\max_{j\\in[8b,8b+8)}I_{t,j}",
                "\\mathcal C_t=\\bigcup_{b\\in\\operatorname{Top2048}(G)}[8b,8b+8)",
              ],
              [
                axis("b", d.B, "批次"),
                axis("t", d.T, "查询位置"),
                axis("k", Math.min(C, 16384), "候选位置"),
              ],
              index === 20 ? [score] : [],
              "第 21 层先在完整因果范围建立候选池，最多 16384 个位置。后续 Reindex 仅在同一候选池内选择 Top-512。",
            );
            if (index > 20) {
              r.model.items.get(candidates)!.math = [
                "\\mathcal C_t=\\mathcal C_t^{(21)}",
              ];
              r.link(candidates, score);
              r.axes(score, [
                axis("b", d.B, "批次"),
                axis("t", d.T, "查询位置"),
                axis("u", Math.min(C, 16384), "候选池槽位"),
              ]);
              r.model.items.get(score)!.math = [
                "I_{t,u}=\\sum_h w^I_{t,h}\\operatorname{ReLU}(\\langle Q^I_{t,h},K^I_{\\mathcal C_t[u]}\\rangle)",
              ];
              r.model.items.get(score)!.note =
                "只评估第 21 层候选池中的有效位置，槽位 u 映射到原全局位置 C_t[u]。因果范围由共享候选池保留。";
            }
          }
          selected = add(
            "topk",
            `选择 Top-${c.indexTopK} 压缩位置`,
            "index_ids",
            [
              `\\mathcal I_t=\\operatorname{Top}_{${c.indexTopK}}\\{I_{t,j}:j\\in${v41 && index >= 20 ? "\\mathcal C_t" : "\\text{因果范围}"}\\}`,
            ],
            [
              axis("b", d.B, "批次"),
              axis("t", d.T, "查询位置"),
              axis("k", Math.min(C, c.indexTopK), "索引槽位"),
            ],
            [...new Set([score, candidates])],
            "有效块不足 Top-K 时只使用有效位置，未来或无效槽位屏蔽。索引结果由全部主注意力头共享。",
          );
        }
      }
      const visible =
        Math.min(S, 128) + (mode === "HCA" ? C : Math.min(C, c.indexTopK));
      const scoreAxes = [
        ...heads.slice(0, 3),
        axis("k", visible, "有效窗口与压缩槽位上限"),
      ];
      const scores = add(
        "scores",
        "窗口与压缩 KV 共同参与注意力",
        "L_attn",
        [
          "\\mathcal W_t=[\\max(0,P+t-127),P+t]",
          "\\mathcal V_t=\\mathcal W_t\\cup\\mathcal I_t",
          "L_{t,h,k}=\\langle Q_{t,h},C_k\\rangle/\\sqrt{512}",
        ],
        scoreAxes,
        [
          qRope.exit,
          windowRope.exit,
          window,
          ...(compressed ? [compressed, selected] : []),
        ],
        "槽位轴展示本 chunk 的最大有效数，各查询另受位置掩码限制。压缩块与窗口项分别有位置身份。",
      );
      const sink = add(
        "sink",
        "每头可学习 Attention Sink",
        "z_sink",
        [`z^{sink}\\in\\mathbb R^{${c.heads}}`],
        [axis("h", c.heads, "注意力头")],
        [],
      );
      const prob = add(
        "softmax",
        "含 Sink 的归一化权重",
        "A_attn",
        [
          "A_{t,h,k}=\\frac{\\exp L_{t,h,k}}{\\exp z^{sink}_h+\\sum_{v\\in\\mathcal V_t}\\exp L_{t,h,v}}",
        ],
        scoreAxes,
        [scores, sink],
        "Sink 只在 softmax 分母中占权重，对应的 Value 贡献为零。",
      );
      const weighted = add(
        "weighted",
        "以同一 KV 向量作为 Value 汇聚",
        "O_heads",
        ["O_{t,h,i}=\\sum_{k\\in\\mathcal V_t}A_{t,h,k}C_{k,i}"],
        heads,
        [prob, windowRope.exit, ...(compressed ? [compressed] : [])],
      );
      const reverse = partialRope(
        r,
        id + "/inverseRope",
        id,
        heads,
        c,
        !!ratio,
        true,
      );
      r.link(weighted, reverse.entry);
      const grouped = add(
        "groupOutput",
        "分组低秩输出投影",
        "O_grouped",
        [
          `[B,T,${c.heads},512]\\to[B,T,${c.outputGroups},${(512 * c.heads) / c.outputGroups}]`,
          `U_{b,t,g,r}=\\sum_i O_{b,t,g,i}W^{OA}_{g,i,r}`,
        ],
        [
          ...heads.slice(0, 2),
          axis("g", c.outputGroups, "输出组"),
          axis("i", c.outputRank, "输出低秩通道"),
        ],
        [reverse.exit, weight],
        `每组只读取自己的 ${c.heads / c.outputGroups} 个注意力头。`,
      );
      return add(
        "project",
        "合并输出组并投影回隐藏宽度",
        "Y_attention",
        ["Y=\\operatorname{concat}_g(U)W_{OB}"],
        hiddenAxes(d),
        [grouped, weight],
      );
    },
  );
  return terminal;
}
