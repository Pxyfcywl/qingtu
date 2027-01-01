import { Recipe, axis, hiddenAxes, type Terminal } from "./recipe";
import { glmRope, type YarnConfig } from "./glm-rope";
import type { GlmProfile } from "../models/glm-config";
import type { MlaPath } from "./mla";

export type AttentionConfig = Pick<
  GlmProfile,
  | "style"
  | "hidden"
  | "heads"
  | "kvHeads"
  | "qkNorm"
  | "theta"
  | "position"
  | "content"
  | "value"
  | "queryRank"
  | "kvRank"
  | "indexHeads"
  | "indexTopK"
  | "indexerTypes"
>;
type AttentionOptions = {
  sparse?: boolean;
  rotatePosition?: boolean;
  indexRope?: boolean;
  yarn?: YarnConfig;
  outputGate?: boolean;
  title?: string;
};

export function glmLinear(
  r: Recipe,
  id: string,
  parent: string,
  title: string,
  input: string,
  rows: number,
  columns: number,
  axes: ReturnType<typeof axis>[],
  bias = false,
) {
  const headAxis = axes.findIndex((a) => a.symbol === "h");
  const splitHeads = headAxis >= 0 && axes.at(-1)!.symbol !== "h";
  const headWidth = axes.at(-1)!.size;
  const weight = r.tensor(id + "/weight", parent, {
    title: title + "权重",
    name: "W_" + id.split("/").at(-1),
    axes: [axis("i", rows, "输入通道"), axis("j", columns, "输出通道")],
    math: [`W\\in\\mathbb R^{${rows}\\times${columns}}`],
    role: "权重",
  });
  const out = r.tensor(id, parent, {
    title,
    name: id.split("/").at(-1)!,
    axes,
    math: [bias ? "Y=XW+b" : "Y=XW"],
    note: `沿 ${rows} 个输入通道乘加，得到 ${columns} 个输出通道。`,
    element: (indices) => {
      const b = indices[axes.findIndex((a) => a.symbol === "b")];
      const t = indices[axes.findIndex((a) => a.symbol === "t")];
      const column =
        indices.at(-1)! + (splitHeads ? indices[headAxis] * headWidth : 0);
      return `\\sum_{j=0}^{${rows - 1}}X^{flat}_{${b},${t},j}W_{j,${column}}${bias ? `+b_{${column}}` : ""}`;
    },
  });
  r.link(input, out);
  r.link(weight, out);
  if (splitHeads || r.model.items.get(input)!.axes.length > 3)
    r.model.items.get(out)!.note += splitHeads
      ? `投影列 j=${headWidth}h+i，再按标注轴顺序排列。`
      : "输入各头按原顺序展平为输入通道。";
  if (bias) {
    const b = r.tensor(id + "/bias", parent, {
      title: title + "偏置",
      name: "b_proj",
      axes: [axis("j", columns, "投影通道")],
      math: [`b\\in\\mathbb R^{${columns}}`],
      role: "权重",
    });
    r.link(b, out);
  }
  return out;
}

function cache(
  r: Recipe,
  id: string,
  parent: string,
  name: string,
  current: string,
  axes: ReturnType<typeof axis>[],
) {
  const pastAxes = axes.map((a) =>
    a.symbol === "t"
      ? { ...a, symbol: "s", size: r.dims.P, name: "历史词位置" }
      : a,
  );
  const history = r.tensor(id + "/past", parent, {
    title: name + "历史",
    name: name + "_past",
    axes: pastAxes,
    math: [`P=${r.dims.P}`],
    role: "历史输入",
    note: "来自本层上一生成步。P=0 时为空缓存。",
  });
  const allAxes = pastAxes.map((a) =>
    a.symbol === "s"
      ? { ...a, size: r.dims.P + r.dims.T, name: "全部词位置" }
      : a,
  );
  const out = r.tensor(id, parent, {
    title: name + "拼接缓存",
    name: name + "_cache",
    axes: allAxes,
    math: ["C_{cache}=[C_{past};C_{current}]_{\\text{词位置}}"],
    role: "缓存拼接",
    element: (ix) => {
      const n = allAxes.findIndex((a) => a.symbol === "s"),
        s = ix[n],
        indices = [...ix];
      indices[n] = s < r.dims.P ? s : s - r.dims.P;
      return `${name}_{${s < r.dims.P ? "past" : "current"}}[${indices.join(",")}]`;
    },
  });
  r.link(history, out);
  r.link(current, out);
  const next = r.tensor(id + "/next", parent, {
    title: name + "交给下一步",
    name: name + "_next",
    axes: allAxes,
    math: ["C_{next}=C_{cache}"],
    role: "状态交接",
  });
  r.link(out, next);
  return out;
}

function indexer(
  r: Recipe,
  id: string,
  parent: string,
  c: AttentionConfig,
  input: string,
  queryLow: string,
  rotateIndex = true,
): Terminal {
  const d = r.dims,
    S = d.P + d.T,
    pool = c.style === "hybrid",
    capacity = pool ? 2051 : Math.min(c.indexTopK, S);
  const bt = [axis("b", d.B, "批次"), axis("t", d.T, "查询位置")],
    token = (width: number) => [...bt, axis("i", width, "通道")];
  const terminal = r.group(
    id,
    parent,
    pool ? "池化索引器 · 4 词一组 + 可见尾部" : "DSA 索引器 · 32 头 · Top-2048",
    hiddenAxes(d),
    pool
      ? "池化压缩仅作用于索引 Key，主 KV 仍保留每个原始词位置"
      : "独立索引 Key、因果筛选与跨步缓存",
    (entry) => {
      const add = (
        key: string,
        title: string,
        name: string,
        math: string[],
        axes: ReturnType<typeof axis>[],
        sources: string[],
        note?: string,
      ) => {
        const node = r.tensor(id + "/" + key, id, {
          title,
          name,
          math,
          axes,
          note,
        });
        sources.forEach((source) => r.link(source, node));
        return node;
      };
      const q = glmLinear(
        r,
        id + "/q",
        id,
        "索引查询升维",
        queryLow,
        c.queryRank,
        c.indexHeads * 128,
        [...bt, axis("h", 32, "索引头"), axis("i", 128, "索引通道")],
      );
      const kRaw = glmLinear(
        r,
        id + "/kRaw",
        id,
        "索引 Key 投影",
        entry,
        c.hidden,
        128,
        token(128),
      );
      const normWeight = add(
        "kNormWeight",
        "索引 LayerNorm 的增益与偏移",
        "W_indexNorm",
        ["\\gamma,\\beta\\in\\mathbb R^{128}"],
        [axis("i", 128, "索引通道")],
        [],
      );
      const k = add(
        "kNorm",
        "索引 Key LayerNorm",
        "K_index",
        [
          "K^I=\\gamma\\frac{K_{raw}-\\mu}{\\sqrt{\\operatorname{Var}(K_{raw})+10^{-6}}}+\\beta",
        ],
        token(128),
        [kRaw, normWeight],
        "索引 Key 使用带可学习偏移的 LayerNorm，主 MLA 的潜变量使用 RMSNorm。",
      );
      let query = q,
        key = k;
      if (!pool && rotateIndex) {
        const qr = glmRope(
            r,
            id + "/qRope",
            id,
            r.model.items.get(q)!.axes,
            c.theta,
            false,
          ),
          kr = glmRope(r, id + "/kRope", id, token(128), c.theta, false);
        r.link(q, qr.entry);
        r.link(k, kr.entry);
        query = qr.exit;
        key = kr.exit;
      }
      let cached = cache(r, id + "/cache", id, "KI", key, token(128));
      let candidates = cached;
      if (pool) {
        const gate = glmLinear(
          r,
          id + "/poolGate",
          id,
          "索引池化门控",
          entry,
          c.hidden,
          128,
          token(128),
        );
        const gateCache = cache(
          r,
          id + "/gateCache",
          id,
          "ZI",
          gate,
          token(128),
        );
        const position = add(
          "poolPosition",
          "池内可学习位置偏置",
          "B_pool",
          ["B\\in\\mathbb R^{4\\times128}"],
          [axis("u", 4, "组内位置"), axis("i", 128, "索引通道")],
          [],
          "完整组以第一个有效词为起点，每组 4 个有效 token。padding 和未来位置被排除。",
        );
        candidates = add(
          "pool",
          "完整组的逐通道加权索引 Key",
          "K_pool",
          [
            "a_{j,u,i}=\\operatorname{softmax}_{u}(Z^I_{4j+u,i}+B_{u,i})",
            "\\overline K^I_{j,i}=\\sum_{u=0}^3 a_{j,u,i}K^I_{4j+u,i}",
          ],
          [
            axis("b", d.B, "批次"),
            axis("s", Math.floor(S / 4), "完整索引池"),
            axis("i", 128, "索引通道"),
          ],
          [cached, gateCache, position],
          "只对因果可见的完整 4 词组打分。未完成组的可见词位置作为尾部强制加入。",
        );
      }
      const weights = glmLinear(
        r,
        id + "/headWeights",
        id,
        "索引头混合权重",
        entry,
        c.hidden,
        32,
        [...bt, axis("h", 32, "索引头")],
      );
      const score = add(
        "scores",
        "加权 ReLU 索引分数",
        "I_score",
        [
          "z_{b,t,h,s}=\\langle Q^I_{b,t,h},K^I_{b,s}\\rangle/\\sqrt{128}",
          "I_{b,t,s}=\\frac1{\\sqrt{32}}\\sum_h (XW_w)_{b,t,h}\\operatorname{ReLU}(z_{b,t,h,s})",
          pool ? "4s+3\\le P+t" : "s\\le P+t",
        ],
        [
          ...bt,
          axis("s", pool ? Math.floor(S / 4) : S, pool ? "索引池" : "原词位置"),
        ],
        [query, candidates, weights],
        "在每个查询位置先屏蔽未来和无效项，再进行 Top-K 选择。",
      );
      let selection = add(
        "chosen",
        pool ? "选择至多 512 个完整索引池" : "选择至多 2048 个键位置",
        "index_ids",
        [
          pool
            ? "\\mathcal P_t=\\operatorname{Top}_{512}(I_{t,:})"
            : "\\mathcal I_t=\\operatorname{Top}_{\\min(2048,P+t+1)}(I_{t,:})",
        ],
        [
          ...bt,
          axis(
            "k",
            pool ? Math.min(512, Math.floor(S / 4)) : Math.min(2048, S),
            pool ? "选中池槽位" : "选中词位置",
          ),
        ],
        [score],
      );
      if (pool) {
        selection = add(
          "expand",
          "展开完整组并补上当前可见尾部",
          "raw_token_ids",
          [
            "\\mathcal I_t=\\{4j+u:j\\in\\mathcal P_t,u=0,1,2,3\\}",
            "\\mathcal I_t\\leftarrow\\mathcal I_t\\cup\\{4\\lfloor(P+t+1)/4\\rfloor,\\ldots,P+t\\}",
          ],
          [...bt, axis("k", capacity, "原始位置槽位")],
          [selection, cached],
          "固定最多 2048+3=2051 个槽位，无效项为 −1。主注意力按这些原始 token 编号读取独立的主 KV。",
        );
      }
      return selection;
    },
    [queryLow],
  );
  r.axes(terminal.entry, r.model.items.get(input)!.axes);
  r.axes(terminal.exit, [...bt, axis("k", capacity, "原始键位置槽位")]);
  r.axes(id, r.model.items.get(terminal.exit)!.axes);
  r.model.items.get(terminal.exit)!.name = "index_ids";
  return terminal;
}

export function glmAttention(
  r: Recipe,
  id: string,
  parent: string,
  c: AttentionConfig,
  layer: number,
  path: MlaPath,
  options: AttentionOptions = {},
): Terminal {
  const d = r.dims,
    S = d.P + d.T,
    hidden = hiddenAxes(d),
    bt = hidden.slice(0, 2);
  const token = (width: number) => [...bt, axis("i", width, "通道")];
  const heads = (n: number, width: number) => [
    axis("b", d.B, "批次"),
    axis("h", n, "注意力头"),
    axis("t", d.T, "当前词位置"),
    axis("i", width, "每头通道"),
  ];
  const gqa = c.style === "gqa",
    sparse = options.sparse ?? !gqa,
    shared = c.indexerTypes[layer] === "shared";
  return r.group(
    id,
    parent,
    options.title ??
      (gqa
        ? `GQA · ${c.heads} Q / ${c.kvHeads} KV`
        : `${c.position ? "MLA-256 + DSA" : "NoPE MLA + 池化 DSA"} · ${shared ? "IndexShare" : path === "absorbed" ? "压缩缓存" : "显式 K/V"}`),
    hidden,
    gqa
      ? "独立 Q/K/V 投影，KV 头按查询组共享"
      : sparse
        ? "本层独立主 KV，索引按配置本层计算或从前一 Full 层复用"
        : "本层独立 MLA 缓存与全因果注意力",
    (input) => {
      const add = (
        key: string,
        title: string,
        name: string,
        math: string[],
        axes: ReturnType<typeof axis>[],
        sources: string[],
        note?: string,
      ) => {
        const node = r.tensor(id + "/" + key, id, {
          title,
          name,
          math,
          axes,
          note,
        });
        sources.forEach((source) => r.link(source, node));
        return node;
      };
      let q = "",
        key = "",
        value = "",
        posKey = "",
        qPosition = "",
        queryLow = "",
        uk = "",
        uv = "";
      if (gqa) {
        q = glmLinear(
          r,
          id + "/q",
          id,
          "Query 投影与分头",
          input,
          c.hidden,
          c.heads * 128,
          heads(c.heads, 128),
          true,
        );
        key = glmLinear(
          r,
          id + "/k",
          id,
          "Key 投影与分头",
          input,
          c.hidden,
          c.kvHeads * 128,
          heads(c.kvHeads, 128),
          true,
        );
        value = glmLinear(
          r,
          id + "/v",
          id,
          "Value 投影与分头",
          input,
          c.hidden,
          c.kvHeads * 128,
          heads(c.kvHeads, 128),
          true,
        );
        if (c.qkNorm) {
          const gammaQ = add(
            "qGamma",
            "Query 归一化权重",
            "W_gammaQ",
            ["\\gamma_Q\\in\\mathbb R^{128}"],
            [axis("i", 128, "每头通道")],
            [],
            "本层所有 Query 头使用同一组 128 通道增益。",
          );
          const gammaK = add(
            "kGamma",
            "Key 归一化权重",
            "W_gammaK",
            ["\\gamma_K\\in\\mathbb R^{128}"],
            [axis("i", 128, "每头通道")],
            [],
            "本层所有 Key 头使用同一组 128 通道增益。",
          );
          q = add(
            "qNorm",
            "每个 Query 头 RMSNorm",
            "Q_norm",
            ["Q'=\\gamma_Q\\odot Q/\\sqrt{\\operatorname{mean}_iQ^2+10^{-5}}"],
            heads(c.heads, 128),
            [q, gammaQ],
          );
          key = add(
            "kNorm",
            "每个 Key 头 RMSNorm",
            "K_norm",
            ["K'=\\gamma_K\\odot K/\\sqrt{\\operatorname{mean}_iK^2+10^{-5}}"],
            heads(c.kvHeads, 128),
            [key, gammaK],
          );
        }
        const qr = glmRope(
            r,
            id + "/qRope",
            id,
            heads(c.heads, 128),
            c.theta,
            true,
          ),
          kr = glmRope(
            r,
            id + "/kRope",
            id,
            heads(c.kvHeads, 128),
            c.theta,
            true,
          );
        r.link(q, qr.entry);
        r.link(key, kr.entry);
        q = qr.exit;
        key = cache(
          r,
          id + "/keyCache",
          id,
          "K",
          kr.exit,
          heads(c.kvHeads, 128),
        );
        value = cache(
          r,
          id + "/valueCache",
          id,
          "V",
          value,
          heads(c.kvHeads, 128),
        );
      } else {
        let projected: string;
        if (c.queryRank) {
          const low = glmLinear(
            r,
            id + "/qDown",
            id,
            "查询降维",
            input,
            c.hidden,
            c.queryRank,
            token(c.queryRank),
          );
          const qNorm = r.calculation(
            id + "/qNorm",
            id,
            "查询潜变量 RMSNorm",
            "norm",
            { ...d, D: c.queryRank },
            c.style === "hybrid" ? 1e-5 : 1e-6,
          );
          r.link(low, qNorm.entry);
          queryLow = qNorm.exit;
          projected = glmLinear(
            r,
            id + "/qUp",
            id,
            "查询升维与分头",
            queryLow,
            c.queryRank,
            c.heads * (c.content + c.position),
            heads(c.heads, c.content + c.position),
          );
        } else
          projected = glmLinear(
            r,
            id + "/qDirect",
            id,
            "直接查询投影与分头",
            input,
            c.hidden,
            c.heads * (c.content + c.position),
            heads(c.heads, c.content + c.position),
          );
        q = add(
          "qContent",
          "取内容查询",
          "Q_C",
          [`Q_C=Q_{heads}[\\ldots,0:${c.content}]`],
          heads(c.heads, c.content),
          [projected],
        );
        const joint = glmLinear(
          r,
          id + "/kvDown",
          id,
          "联合 KV 压缩投影",
          input,
          c.hidden,
          c.kvRank + c.position,
          token(c.kvRank + c.position),
        );
        const raw = add(
          "latentRaw",
          "取 KV 潜变量",
          "C_raw",
          [`C_{raw}=X_{joint}[\\ldots,0:${c.kvRank}]`],
          token(c.kvRank),
          [joint],
        );
        const norm = r.calculation(
          id + "/kvNorm",
          id,
          "KV 潜变量 RMSNorm",
          "norm",
          { ...d, D: c.kvRank },
          c.style === "hybrid" ? 1e-5 : 1e-6,
        );
        r.link(raw, norm.entry);
        const latent = cache(
          r,
          id + "/latentCache",
          id,
          "C",
          norm.exit,
          token(c.kvRank),
        );
        if (c.position) {
          const qp = add(
            "qPosition",
            options.rotatePosition === false
              ? "取共享分支查询（保持原值）"
              : "取位置查询",
            "Q_R",
            [`Q_R=Q_{heads}[\\ldots,${c.content}:${c.content + c.position}]`],
            heads(c.heads, 64),
            [projected],
          );
          const kp = add(
            "kPosition",
            options.rotatePosition === false
              ? "取全头共享 Key（保持原值）"
              : "取全头共享位置 Key",
            "K_R",
            ["K_R=X_{joint}[\\ldots,512:576]"],
            token(64),
            [joint],
          );
          if (options.rotatePosition === false) {
            qPosition = qp;
            posKey = cache(
              r,
              id + "/positionCache",
              id,
              "K_shared",
              kp,
              token(64),
            );
          } else {
            const qr = glmRope(
              r,
              id + "/qRope",
              id,
              heads(c.heads, 64),
              c.theta,
              false,
              options.yarn,
            );
            const kr = glmRope(
              r,
              id + "/kRope",
              id,
              token(64),
              c.theta,
              false,
              options.yarn,
            );
            r.link(qp, qr.entry);
            r.link(kp, kr.entry);
            qPosition = qr.exit;
            posKey = cache(
              r,
              id + "/positionCache",
              id,
              "R",
              kr.exit,
              token(64),
            );
          }
        }
        uk = add(
          "uk",
          "内容 Key 升维权重",
          "W_UK",
          [`W_{UK}\\in\\mathbb R^{${c.heads}\\times${c.content}\\times512}`],
          [
            axis("h", c.heads, "头"),
            axis("i", c.content, "内容通道"),
            axis("j", 512, "潜变量"),
          ],
          [],
        );
        uv = add(
          "uv",
          "Value 升维权重",
          "W_UV",
          [`W_{UV}\\in\\mathbb R^{${c.heads}\\times${c.value}\\times512}`],
          [
            axis("h", c.heads, "头"),
            axis("i", c.value, "Value 通道"),
            axis("j", 512, "潜变量"),
          ],
          [],
        );
        if (path === "absorbed") {
          q = add(
            "absorb",
            "把 Key 升维吸收到查询侧",
            "Q_abs",
            [
              `\\widehat Q_{b,h,t,j}=\\sum_{i=0}^{${c.content - 1}}Q^C_{b,h,t,i}W^{UK}_{h,i,j}`,
            ],
            heads(c.heads, 512),
            [q, uk],
          );
          key = latent;
          value = latent;
        } else {
          const allHeads = (width: number) =>
            heads(c.heads, width).map((a) =>
              a.symbol === "t"
                ? { ...a, symbol: "s", size: S, name: "全部词位置" }
                : a,
            );
          key = add(
            "expandedKey",
            "显式恢复各头内容 Key",
            "K_C",
            ["K^C_{b,h,s,i}=\\sum_j C_{b,s,j}W^{UK}_{h,i,j}"],
            allHeads(c.content),
            [latent, uk],
          );
          value = add(
            "expandedValue",
            "显式恢复各头 Value",
            "V",
            ["V_{b,h,s,i}=\\sum_j C_{b,s,j}W^{UV}_{h,i,j}"],
            allHeads(c.value),
            [latent, uv],
          );
        }
      }
      let chosen = "";
      if (sparse) {
        if (shared) {
          const owner =
            c.indexerTypes.slice(0, layer + 1).lastIndexOf("full") + 1;
          const ownerInput = add(
            "indexShareInput",
            `第 ${owner} 层的本步 Top-K 输入`,
            "index_ids_owner",
            [`\\mathcal I^{(${owner})}_{b,t}`],
            [...bt, axis("k", Math.min(2048, S), "来源层原词位置")],
            [],
            "来自本轮前一 Full 层的计算结果。循环模板中以跨层输入表示。",
          );
          r.model.items.get(ownerInput)!.role = "跨层输入";
          chosen = add(
            "indexShare",
            `引用第 ${owner} 层的本步索引`,
            "index_ids_shared",
            [`\\mathcal I_{b,t}=\\mathcal I^{(${owner})}_{b,t}`],
            [...bt, axis("k", Math.min(2048, S), "共享原词位置")],
            [ownerInput],
            "IndexShare 共享同一生成步的 Top-K 选择。本层继续生成自己的 Q、KV 和注意力输出。各层主 KV 缓存分别独立。",
          );
        } else {
          const ix = indexer(
            r,
            id + "/indexer",
            id,
            c,
            input,
            queryLow,
            options.indexRope ?? true,
          );
          r.link(input, ix.entry);
          chosen = ix.exit;
        }
      }
      const scoreAxes = [
        axis("b", d.B, "批次"),
        axis("h", c.heads, "查询头"),
        axis("t", d.T, "查询位置"),
        axis("s", S, "原始键位置"),
      ];
      const scale = options.yarn
        ? add(
            "yarnScale",
            "YaRN 注意力缩放补偿",
            "a_yarn",
            [`a=(1+0.1\\ln ${options.yarn.factor})^2`],
            [],
            [],
          )
        : undefined;
      const score = add(
        "scores",
        "内容点积与共享分支分数",
        "L",
        [
          gqa
            ? "L_{b,h,t,s}=\\frac{\\sum_i Q_{b,h,t,i}K_{b,\\lfloor h/12\\rfloor,s,i}}{\\sqrt{128}}"
            : `L=${options.yarn ? "a" : ""}\\frac{\\langle ${path === "absorbed" ? "Q_{abs},C_{cache}" : "Q_C,K_C"}\\rangle${c.position ? "+\\langle Q_R,R_{cache}\\rangle" : ""}}{\\sqrt{${c.content + c.position}}}`,
        ],
        scoreAxes,
        [
          q,
          key,
          ...(posKey ? [posKey, qPosition] : []),
          ...(scale ? [scale] : []),
        ],
        gqa
          ? "96 个查询头分成 8 组，每组 12 个头共享一份 Key 与 Value。"
          : "即使矩阵吸收后点积位于 512 维潜空间，缩放仍依据原始 Q/K 头宽。",
      );
      const mask = add(
        "mask",
        "因果与稀疏位置掩码",
        "M",
        [
          sparse
            ? "M_{b,t,s}=\\begin{cases}0&s\\le P+t,\\ s\\in\\mathcal I_{b,t}\\\\-\\infty&\\text{其余}\\end{cases}"
            : "M_{b,t,s}=\\begin{cases}0&s\\le P+t\\\\-\\infty&s>P+t\\end{cases}",
        ],
        [...bt, axis("s", S, "键位置")],
        chosen ? [chosen] : [],
        "未来词位置始终屏蔽，所有查询头共用各 token 的选择结果。",
      );
      const prob = add(
        "softmax",
        "沿键位置归一化",
        "A",
        [
          "A_{b,h,t,s}=\\frac{\\exp(L_{b,h,t,s}+M_{b,t,s})}{\\sum_v\\exp(L_{b,h,t,v}+M_{b,t,v})}",
        ],
        scoreAxes,
        [score, mask],
      );
      let out = add(
        "weighted",
        "按注意力权重汇聚 Value",
        "O_heads",
        [
          gqa
            ? "O_{b,h,t,i}=\\sum_s A_{b,h,t,s}V_{b,\\lfloor h/12\\rfloor,s,i}"
            : path === "absorbed"
              ? "O_{b,h,t,j}=\\sum_s A_{b,h,t,s}C_{b,s,j}"
              : "O_{b,h,t,i}=\\sum_s A_{b,h,t,s}V_{b,h,s,i}",
        ],
        heads(c.heads, gqa ? 128 : path === "absorbed" ? 512 : c.value),
        [prob, value],
      );
      if (!gqa && path === "absorbed")
        out = add(
          "restoreValue",
          "汇聚后恢复 Value 通道",
          "O_value",
          ["O^V_{b,h,t,i}=\\sum_jO_{b,h,t,j}W^{UV}_{h,i,j}"],
          heads(c.heads, c.value),
          [out, uv],
        );
      let merged = add(
        "merge",
        "交换轴并合并注意力头",
        "O_merged",
        [
          `[B,${c.heads},T,${gqa ? 128 : c.value}]\\to[B,T,${c.heads * (gqa ? 128 : c.value)}]`,
        ],
        token(c.heads * (gqa ? 128 : c.value)),
        [out],
      );
      if (options.outputGate) {
        const gate = glmLinear(
          r,
          id + "/outputGate",
          id,
          "逐头通道输出门投影",
          input,
          c.hidden,
          c.heads * c.value,
          token(c.heads * c.value),
        );
        merged = add(
          "outputGated",
          "Sigmoid 门作用于输出投影之前",
          "O_gated",
          ["O'=O_{merged}\\odot\\sigma(XW_G)"],
          token(c.heads * c.value),
          [merged, gate],
        );
      }
      return glmLinear(
        r,
        id + "/output",
        id,
        "输出投影",
        merged,
        c.heads * (gqa ? 128 : c.value),
        c.hidden,
        hidden,
      );
    },
  );
}
