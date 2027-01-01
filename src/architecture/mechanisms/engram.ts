import { Recipe, axis, type Terminal } from "./recipe";
import { streamAxes } from "./hyper-connections";

export function engram(
  r: Recipe,
  id: string,
  parent: string,
  layer: number,
  tokens: string,
  imageMask: string,
): Terminal {
  const d = r.dims,
    count = layer === 2 ? 384006168 : 384016682;
  return r.group(
    id,
    parent,
    "Engram · token 条件记忆",
    streamAxes(r),
    "2/3/4-gram × 8 个哈希头 → 查表 → 上下文门控 → 注入四条残差流",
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
      const history = add(
        "history",
        "上一步末尾文本 token 与哈希状态",
        "ngram_history",
        ["I_{past,tail},\\quad n_{max}=4"],
        [],
        [],
        "跨步保留最多 3 个前文编号。图像跨度切断 n-gram，不贡献 Engram。",
      );
      const hash = add(
        "hash",
        "压缩词表并计算多头 n-gram 哈希",
        "hash_ids",
        [
          "\\widehat I=\\operatorname{TokenizerCompress}(I)",
          "h_{n,a}=\\operatorname{Hash}_{n,a}(\\widehat I_{t-n+1:t}),\\quad n\\in\\{2,3,4\\},a=0,\\ldots,7",
        ],
        [
          axis("b", d.B, "批次"),
          axis("t", d.T, "词位置"),
          axis("a", 24, "n-gram×哈希头"),
        ],
        [tokens, imageMask, history],
        "词表压缩后的大小为 99092。哈希索引完全由 token 序列决定，查表参数属于当前 Engram 模块。",
      );
      const memory = add(
        "lookup",
        "24 个哈希位置分别查表并拼接",
        "E_ngram",
        [
          `E_{table}\\in\\mathbb R^{${count}\\times256}`,
          "E=\\operatorname{concat}_{n,a}E_{table}[h_{n,a}]",
        ],
        [
          axis("b", d.B, "批次"),
          axis("t", d.T, "词位置"),
          axis("i", 6144, "24×256 记忆通道"),
        ],
        [hash],
      );
      const kv = add(
        "projection",
        "投影为四流 Key 与共享 Value",
        "KV_memory",
        ["[K_0,K_1,K_2,K_3,V]=EW_{KV}", "6144\\to(4+1)\\cdot5120"],
        [
          axis("b", d.B, "批次"),
          axis("t", d.T, "词位置"),
          axis("i", 25600, "记忆 Key 与 Value"),
        ],
        [memory],
      );
      const gate = add(
        "gate",
        "残差流与记忆 Key 的上下文门控",
        "g_memory",
        [
          "z_r=\\frac{\\langle\\operatorname{RMSNorm}_{q}(X_r),\\operatorname{RMSNorm}_{k}(K_r)\\rangle}{\\sqrt{5120}}",
          "g_r=\\sigma(\\operatorname{sign}(z_r)\\sqrt{\\max(|z_r|,10^{-6})})",
          "g_r=0\\quad\\text{图像跨度位置}",
        ],
        [
          axis("b", d.B, "批次"),
          axis("t", d.T, "词位置"),
          axis("r", 4, "残差流"),
        ],
        [input, kv, imageMask],
      );
      return add(
        "inject",
        "门控记忆写入残差流",
        "X_engram",
        ["Y_{b,t,r,i}=X_{b,t,r,i}+g_{b,t,r}V_{b,t,i}"],
        streamAxes(r),
        [input, gate, kv],
      );
    },
    [tokens, imageMask],
  );
}
