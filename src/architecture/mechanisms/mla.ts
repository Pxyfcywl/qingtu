import { tensorSymbol } from "../explorer/math-rules";
import { Recipe, axis, hiddenAxes, type Terminal } from "./recipe";
import { yarnRope } from "./yarn-rope";
import { r1Config as c } from "../models/r1-config";
import { sparseIndexer } from "./sparse-indexer";

export type MlaPath = "absorbed" | "explicit";
export function mla(
  r: Recipe,
  id: string,
  parent: string,
  path: MlaPath,
  factor: number,
  sparse = false,
): Terminal {
  const d = r.dims,
    S = d.P + d.T,
    hidden = hiddenAxes(d);
  const token = (width: number, history = false) => [
    axis("b", d.B, "批次"),
    axis(
      history ? "s" : "t",
      history ? S : d.T,
      history ? "全部键位置" : "当前词位置",
    ),
    axis("i", width, "通道"),
  ];
  const heads = (width: number, history = false) => [
    axis("b", d.B, "批次"),
    axis("h", c.heads, "注意力头"),
    axis(
      history ? "s" : "t",
      history ? S : d.T,
      history ? "全部键位置" : "当前词位置",
    ),
    axis("i", width, "每头通道"),
  ];
  const terminal = r.group(
    id,
    parent,
    `${sparse ? "DSA + " : ""}MLA · ${path === "absorbed" ? "压缩缓存" : "显式 K/V"}`,
    hidden,
    "查询压缩 · 位置分支 · 潜变量缓存 · 注意力汇聚",
    (input) => {
      r.region(id + "/@history", id, "本步历史缓存", () => {});
      let qC = "",
        qLow = "",
        qR = "",
        latent = "",
        kR = "",
        uk = "",
        uv = "";
      const weight = (
        owner: string,
        key: string,
        title: string,
        rows: number,
        cols: number,
      ) =>
        r.tensor(owner + "/" + key, owner, {
          title,
          name: key,
          role: "权重",
          axes: [axis("i", rows, "输入通道"), axis("j", cols, "输出通道")],
          math: [`${key}\\in\\mathbb R^{${rows}\\times ${cols}}`],
          note: "独立的模型权重；符号图只展示权重形状及乘加关系。",
        });
      const linear = (
        owner: string,
        key: string,
        title: string,
        source: string,
        width: number,
        out: number,
        axes = token(out),
      ) => {
        const w = weight(owner, key + "Weight", title + "权重", width, out),
          name = key;
        const node = r.tensor(owner + "/" + key, owner, {
          title,
          name,
          axes,
          math: [`${name}=XW`],
          element: (ix) =>
            `\\sum_{k=0}^{${width - 1}}${tensorSymbol(r.model.items.get(source)!.name)}[${ix.slice(0, -1).join(",")},k]\\,${key}Weight[k,${ix.at(-1)}]`,
          note: `沿输入通道求和，将 ${width} 个通道投影到 ${out} 个通道。`,
        });
        r.link(source, node);
        r.link(w, node);
        return node;
      };
      r.region(id + "/@query", id, "查询压缩、归一化与分支", () => {
        const owner = id + "/@query",
          compressed = linear(
            owner,
            "qDown",
            "查询降维",
            input,
            d.D,
            c.queryRank,
          );
        const norm = r.calculation(
          owner + "/norm",
          owner,
          "查询潜变量 RMSNorm",
          "norm",
          { ...d, D: c.queryRank },
        );
        r.link(compressed, norm.entry);
        qLow = norm.exit;
        r.model.items.get(norm.exit)!.name = "Q_low_norm";
        const projected = linear(
          owner,
          "qUp",
          "查询升维",
          norm.exit,
          c.queryRank,
          c.heads * (c.content + c.position),
        );
        qC = r.tensor(owner + "/qC", owner, {
          title: "取内容查询分支",
          name: "Q_C",
          axes: heads(c.content),
          math: [
            "[B,T,128\\cdot192]\\to[B,128,T,192]",
            "Q_C=X_{\\mathrm{heads}}[\\ldots,0:128]",
          ],
          element: ([b, h, t, i]) => `qUp[${b},${t},${h * 192 + i}]`,
          note: "拆头、交换轴并取前 128 个通道。元素保持原值。",
          role: "取值",
        });
        const qPos = r.tensor(owner + "/qPos", owner, {
          title: "取位置查询分支",
          name: "Q_pos",
          axes: heads(c.position),
          math: ["Q_{\\mathrm{pos}}=X_{\\mathrm{heads}}[\\ldots,128:192]"],
          element: ([b, h, t, i]) => `qUp[${b},${t},${h * 192 + 128 + i}]`,
          role: "取值",
        });
        r.link(projected, qC);
        r.link(projected, qPos);
        const rope = yarnRope(r, owner + "/rope", owner, c.heads, factor);
        r.link(qPos, rope.entry);
        qR = rope.exit;
        r.model.items.get(qR)!.name = "Q_R";
      });
      r.region(id + "/@kv", id, "联合压缩 KV 与共享位置 Key", () => {
        const owner = id + "/@kv",
          joint = linear(
            owner,
            "kvDown",
            "联合投影",
            input,
            d.D,
            c.kvRank + c.position,
          );
        const raw = r.tensor(owner + "/latent", owner, {
          title: "取 KV 潜变量",
          name: "C_raw",
          axes: token(c.kvRank),
          math: ["C_{\\mathrm{raw}}=X_{\\mathrm{kv}}[\\ldots,0:512]"],
          element: ([b, t, i]) => `kvDown[${b},${t},${i}]`,
          role: "取值",
        });
        r.link(joint, raw);
        const norm = r.calculation(
          owner + "/norm",
          owner,
          "KV 潜变量 RMSNorm",
          "norm",
          { ...d, D: c.kvRank },
        );
        r.link(raw, norm.entry);
        latent = norm.exit;
        r.model.items.get(latent)!.name = "C_KV";
        const pos = r.tensor(owner + "/kPos", owner, {
          title: "取共享位置 Key",
          name: "K_pos",
          axes: [
            axis("b", d.B, "批次"),
            axis("h", 1, "共享头"),
            axis("t", d.T, "词位置"),
            axis("i", c.position, "位置通道"),
          ],
          math: ["[B,T,576]\\to[B,T,64]\\to[B,1,T,64]"],
          element: ([b, _h, t, i]) => `kvDown[${b},${t},${512 + i}]`,
          role: "取值",
          note: "最后 64 个通道构成位置 Key；增加单例头轴，供所有查询头共享。",
        });
        r.link(joint, pos);
        const rope = yarnRope(r, owner + "/rope", owner, 1, factor);
        r.link(pos, rope.entry);
        kR = r.tensor(owner + "/kR", owner, {
          title: "去掉共享头的单例轴",
          name: "K_R",
          axes: token(c.position),
          math: ["[B,1,T,64]\\to[B,T,64]"],
          element: ([b, t, i]) => `K_{\\mathrm{rot}}[${b},0,${t},${i}]`,
          role: "轴变换",
        });
        r.link(rope.exit, kR);
        uk = r.tensor(owner + "/uk", owner, {
          title: "内容 Key 升维权重",
          name: "W_UK",
          role: "权重",
          axes: [
            axis("h", 128, "头"),
            axis("i", 128, "内容通道"),
            axis("j", 512, "潜变量通道"),
          ],
          math: ["W_{UK}\\in\\mathbb R^{128\\times128\\times512}"],
        });
        uv = r.tensor(owner + "/uv", owner, {
          title: "Value 升维权重",
          name: "W_UV",
          role: "权重",
          axes: [
            axis("h", 128, "头"),
            axis("i", 128, "Value 通道"),
            axis("j", 512, "潜变量通道"),
          ],
          math: ["W_{UV}\\in\\mathbb R^{128\\times128\\times512}"],
        });
      });
      let contentQuery = qC,
        contentCache = "",
        valueCache = "",
        positionCache = "";
      r.region(id + "/@cache", id, "历史缓存、本步拼接与下一步状态", () => {
        const owner = id + "/@cache";
        const cache = (
          key: string,
          title: string,
          source: string,
          currentAxes: ReturnType<typeof token>,
        ) => {
          const pastAxes = currentAxes.map((a) =>
            a.symbol === "t"
              ? { ...a, symbol: "s", size: d.P, name: "历史词位置" }
              : a,
          );
          const past = r.tensor(owner + "/" + key + "Past", id + "/@history", {
            title: title + "历史",
            name: key + "_past",
            axes: pastAxes,
            math: [`P=${d.P}`],
            role: "历史输入",
            note: "来自本层上一步；各层拥有独立缓存。",
          });
          const axes = currentAxes.map((a) =>
            a.symbol === "t"
              ? { ...a, symbol: "s", size: S, name: "全部键位置" }
              : a,
          );
          const joined = r.tensor(owner + "/" + key, owner, {
            title: title + "拼接",
            name: key + "_cache",
            axes,
            math: [
              `${key}_{\\mathrm{cache}}=[${key}_{\\mathrm{past}}\\mid ${key}_{\\mathrm{current}}]_{\\text{词位置轴}}`,
            ],
            element: (ix) => {
              const sAxis = axes.findIndex((a) => a.symbol === "s"),
                s = ix[sAxis],
                indices = [...ix];
              indices[sAxis] = s < d.P ? s : s - d.P;
              return `${key}_{\\mathrm{${s < d.P ? "past" : "current"}}}[${indices.join(",")}]`;
            },
            role: "拼接",
          });
          r.link(past, joined, "历史");
          r.link(source, joined, "当前");
          const next = r.tensor(owner + "/" + key + "Next", owner, {
            title: title + "交给下一步",
            name: key + "_next",
            axes,
            math: [`${key}_{\\mathrm{next}}=${key}_{\\mathrm{cache}}`],
            element: (ix) => `${key}_{\\mathrm{cache}}[${ix.join(",")}]`,
            role: "状态交接",
          });
          r.link(joined, next);
          return { joined, past };
        };
        const pos = cache("R", "位置 Key", kR, token(c.position));
        positionCache = pos.joined;
        for (const rope of [id + "/@query/rope", id + "/@kv/rope"])
          r.link(pos.past, r.model.items.has(rope + "/offset") ? rope + "/offset" : rope + "/out", "dependency");
        if (path === "absorbed") {
          contentCache = cache(
            "C",
            "归一化 KV 潜变量",
            latent,
            token(c.kvRank),
          ).joined;
          valueCache = contentCache;
          contentQuery = r.tensor(owner + "/qAbsorb", owner, {
            title: "将 Key 升维吸收到查询侧",
            name: "Q_abs",
            axes: heads(c.kvRank),
            math: [
              "\\widetilde Q_{h,t,c}=\\sum_{i=0}^{127}Q^C_{h,t,i}W^{UK}_{h,i,c}",
            ],
            element: ([b, h, t, i]) =>
              `\\sum_{k=0}^{127}Q_C[${b},${h},${t},k]W_{UK}[${h},k,${i}]`,
            note: "原内容点积可重排为 $(Q^CW^{UK})C^{KV}$；因此缓存中保留 512 维潜变量。",
          });
          r.link(qC, contentQuery);
          r.link(uk, contentQuery);
        } else {
          const expand = (key: string, w: string, title: string) => {
            const node = r.tensor(owner + "/" + key, owner, {
              title,
              name: key,
              axes: heads(128),
              math: [
                `${tensorSymbol(key)}[b,h,t,i]=\\sum_{c=0}^{511}C^{KV}_{b,t,c}W_{h,i,c}`,
              ],
              element: ([b, h, t, i]) =>
                `\\sum_{c=0}^{511}C_{KV}[${b},${t},c]${key === "K_C" ? "W_{UK}" : "W_{UV}"}[${h},${i},c]`,
            });
            r.link(latent, node);
            r.link(w, node);
            return node;
          };
          contentCache = cache(
            "K",
            "内容 Key",
            expand("K_C", uk, "显式恢复内容 Key"),
            heads(128),
          ).joined;
          valueCache = cache(
            "V",
            "Value",
            expand("V_current", uv, "显式恢复 Value"),
            heads(128),
          ).joined;
        }
        const next = r.tensor(owner + "/nextPosition", owner, {
          title: "下一步绝对位置",
          name: "P_next",
          axes: [],
          math: [`P_{\\mathrm{next}}=P+T=${S}`],
          element: () => String(S),
          role: "读维度",
        });
        r.link(contentCache, next);
      });
      let attention = "";
      r.region(id + "/@scores", id, "内容分数、位置分数与因果注意力", () => {
        const owner = id + "/@scores",
          axes = [...heads(1).slice(0, 3), axis("s", S, "键位置")];
        const dim = path === "absorbed" ? 512 : 128;
        const scoreC = r.tensor(owner + "/content", owner, {
          title: "内容点积",
          name: "L_C",
          axes,
          math: [
            `L^C_{b,h,t,s}=\\sum_{i=0}^{${dim - 1}}Q_{b,h,t,i}K_{b,${path === "absorbed" ? "" : "h,"}s,i}`,
          ],
          element: ([b, h, t, s]) =>
            `\\sum_{i=0}^{${dim - 1}}${path === "absorbed" ? "Q_{abs}" : "Q_C"}[${b},${h},${t},i]${path === "absorbed" ? "C_{cache}" : "K_{cache}"}[${b},${path === "absorbed" ? "" : h + ","}${s},i]`,
        });
        r.link(contentQuery, scoreC);
        r.link(contentCache, scoreC);
        const scoreR = r.tensor(owner + "/position", owner, {
          title: "位置点积",
          name: "L_R",
          axes,
          math: ["L^R_{b,h,t,s}=\\sum_{i=0}^{63}Q^R_{b,h,t,i}K^R_{b,s,i}"],
          element: ([b, h, t, s]) =>
            `\\sum_{i=0}^{63}Q_R[${b},${h},${t},i]R_{cache}[${b},${s},i]`,
          note: "位置 Key 无头轴，同一个键位置供所有查询头共享。",
        });
        r.link(qR, scoreR);
        r.link(positionCache, scoreR);
        const scale = r.tensor(owner + "/scale", owner, {
          title: "原 Q/K 维度与 YaRN 缩放",
          name: "α",
          axes: [],
          math: [`\\alpha=\\frac{(1+0.1\\ln ${factor})^2}{\\sqrt{128+64}}`],
          element: () => `\\frac{(1+0.1\\ln ${factor})^2}{\\sqrt{192}}`,
          note: "缩放仍依据原 Q/K 的 128+64 个通道；矩阵吸收后的 512 维不会改变该缩放依据。",
        });
        const scores = r.tensor(owner + "/scaled", owner, {
          title: "相加并缩放",
          name: "L",
          axes,
          math: ["L=\\alpha(L_C+L_R)"],
          element: (ix) => `\\alpha(L_C[${ix.join(",")}]+L_R[${ix.join(",")}])`,
        });
        for (const source of [scoreC, scoreR, scale]) r.link(source, scores);
        const indexer = sparse ? sparseIndexer(r, id + "/indexer", id, input, qLow, factor) : undefined;
        if (indexer) r.link(input, indexer.entry);
        const mask = r.tensor(owner + "/mask", owner, {
          title: "因果掩码",
          name: "M",
          axes: [axis("t", d.T, "查询位置"), axis("s", S, "键位置")],
          math: [
            "M_{t,s}=\\begin{cases}0&s\\le P+t\\\\-\\infty&s>P+t\\end{cases}",
          ],
          element: ([t, s]) => (s <= d.P + t ? "0" : "-\\infty"),
        });
        if (indexer) {
          r.axes(mask, [axis("b", d.B, "批次"), axis("t", d.T, "查询位置"), axis("s", S, "键位置")]);
          r.model.items.get(mask)!.math = ["M_{b,t,s}=\\begin{cases}0&s\\le P+t,\\ s\\in\\mathcal I_{b,t}\\\\-\\infty&\\text{其余位置}\\end{cases}"];
          r.model.items.get(mask)!.element = ([b, t, s]) => s > d.P + t ? "-\\infty" : `\\begin{cases}0&${s}\\in\\mathcal I_{${b},${t}}\\\\-\\infty&\\text{其余}\\end{cases}`;
          r.link(indexer.exit, mask);
        }
        attention = r.tensor(owner + "/softmax", owner, {
          title: "沿键位置归一化",
          name: "A",
          axes,
          math: [
            "A_{t,s}=\\frac{\\exp(L_{t,s}+M_{t,s})}{\\sum_v\\exp(L_{t,v}+M_{t,v})}",
          ],
          element: ([b, h, t, s]) =>
            `\\frac{\\exp(L[${b},${h},${t},${s}]+M[${t},${s}])}{\\sum_{v=0}^{${S - 1}}\\exp(L[${b},${h},${t},v]+M[${t},v])}`,
        });
        r.link(scores, attention);
        r.link(mask, attention);
        if (sparse) {
          r.model.items.get(attention)!.math = ["A_{b,h,t,s}=\\frac{\\exp(L_{b,h,t,s}+M_{b,t,s})}{\\sum_v\\exp(L_{b,h,t,v}+M_{b,t,v})}"];
          r.model.items.get(attention)!.element = ([b, h, t, s]) => `\\frac{\\exp(L[${b},${h},${t},${s}]+M[${b},${t},${s}])}{\\sum_v\\exp(L[${b},${h},${t},v]+M[${b},${t},v])}`;
        }
      });
      let output = "";
      r.region(id + "/@aggregate", id, "按注意力汇聚与输出投影", () => {
        const owner = id + "/@aggregate",
          width = path === "absorbed" ? 512 : 128;
        const weighted = r.tensor(owner + "/weighted", owner, {
          title: path === "absorbed" ? "汇聚缓存潜变量" : "汇聚 Value",
          name: "O_weighted",
          axes: heads(width),
          math: ["O_{b,h,t,i}=\\sum_s A_{b,h,t,s}V_{b,s,i}"],
          element: ([b, h, t, i]) =>
            `\\sum_{s=0}^{${S - 1}}A[${b},${h},${t},s]${path === "absorbed" ? "C_{cache}" : "V_{cache}"}[${b},${path === "absorbed" ? "" : h + ","}s,${i}]`,
        });
        r.link(attention, weighted);
        r.link(valueCache, weighted);
        let values = weighted;
        if (path === "absorbed") {
          values = r.tensor(owner + "/values", owner, {
            title: "汇聚后恢复 Value 通道",
            name: "O_heads",
            axes: heads(128),
            math: ["O^V_{b,h,t,i}=\\sum_{c=0}^{511}O_{b,h,t,c}W^{UV}_{h,i,c}"],
            element: ([b, h, t, i]) =>
              `\\sum_{c=0}^{511}O_{weighted}[${b},${h},${t},c]W_{UV}[${h},${i},c]`,
          });
          r.link(weighted, values);
          r.link(uv, values);
        }
        const merged = r.tensor(owner + "/merge", owner, {
          title: "交换轴并合并各头",
          name: "O_merge",
          axes: token(128 * 128),
          math: ["[B,128,T,128]\\to[B,T,128,128]\\to[B,T,16384]"],
          element: ([b, t, i]) =>
            `O_{heads}[${b},${Math.floor(i / 128)},${t},${i % 128}]`,
          role: "轴变换",
        });
        r.link(values, merged);
        output = linear(
          owner,
          "Y_attn",
          "输出映射回隐藏宽度",
          merged,
          16384,
          d.D,
          hidden,
        );
      });
      return output;
    },
  );
  r.model.items.get(terminal.exit)!.name = "Y_attn";
  return terminal;
}
