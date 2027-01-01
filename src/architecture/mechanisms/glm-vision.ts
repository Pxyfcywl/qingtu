import { Recipe, axis, type Terminal } from "./recipe";

export type GlmMedia = "text" | "image" | "video";
// Fixed 448×448 examples. The two timestamp strings are encoded with the official tokenizer.
export function glmMediaPlan(media: GlmMedia) {
  const groups = media === "text" ? 0 : media === "video" ? 2 : 1;
  return {
    groups,
    frames: media === "text" ? 0 : media === "video" ? 4 : 1,
    patches: groups * 1024,
    visualTokens: groups * 256,
    spanTokens: media === "text" ? 0 : media === "video" ? 526 : 258,
  };
}
export function glmVision(
  r: Recipe,
  id: string,
  media: Exclude<GlmMedia, "text">,
  embeddings: string,
): Terminal {
  const plan = glmMediaPlan(media),
    B = r.dims.B;
  const feature = (width: number, n = plan.patches) => [
    axis("b", B, "批次"),
    axis("s", n, "视觉位置"),
    axis("i", width, "通道"),
  ];
  const terminal = r.group(
    id,
    undefined,
    media === "video"
      ? "视频前端 · GLM-5.3-Flash ViT"
      : "图像前端 · GLM-5.3-Flash ViT",
    [],
    media === "video"
      ? "2 秒示例 · 2 fps 抽取 4 帧 · 每 2 帧合成一个时间块"
      : "448×448 图像示例 · 复制到 2 个时间槽",
    (input) => {
      const add = (
        key: string,
        title: string,
        name: string,
        math: string[],
        axes: ReturnType<typeof axis>[],
        sources: string[],
        note?: string,
        owner = id,
      ) => {
        const node = r.tensor(id + "/" + key, owner, {
          title,
          name,
          math,
          axes,
          note,
        });
        sources.forEach((source) => r.link(source, node));
        return node;
      };
      const prep = add(
        "preprocess",
        media === "video"
          ? "按时间戳抽帧、RGB 缩放与归一化"
          : "RGB 缩放、归一化与时间槽复制",
        "pixels_norm",
        [
          "x_c=(RGB_c/255-\\mu_c)/\\sigma_c",
          "\\mu=(0.48145466,0.4578275,0.40821073)",
          "\\sigma=(0.26862954,0.26130258,0.27577711)",
        ],
        [
          axis("b", B, "批次"),
          axis("f", media === "video" ? 4 : 2, "时间槽"),
          axis("h", 448, "高"),
          axis("w", 448, "宽"),
          axis("c", 3, "RGB"),
        ],
        [input],
        media === "video"
          ? "示例在 0、0.5、1、1.5 秒取帧，相邻两帧组成时间块。实际处理器按元数据采样，尾部不足 2 帧时重复末帧。"
          : "单图沿时间维复制到 2 个槽位，预处理保持 28 的空间对齐。图像与视频采用处理器规定的通道均值和标准差。",
      );
      const patch = add(
        "patch",
        "2×14×14 时空 patch 与 Conv3D 投影",
        "V_0",
        [
          "3\\cdot2\\cdot14\\cdot14=1176",
          "V_0=\\operatorname{Conv3D}_{kernel=stride=(2,14,14)}(x)",
          `[B,${plan.groups},32,32,1024]`,
        ],
        feature(1024),
        [prep],
        "每个时间块有 32×32 个空间 patch，按 2×2 合并所需的组内顺序排列。",
      );
      const vit = r.group(
        id + "/vit",
        id,
        "24 层视觉 Transformer · 2D RoPE",
        feature(1024),
        "1024 通道 · 16 头 × 64 · QK-Norm · 裁剪 SwiGLU 4096",
        (entry) => {
          const owner = id + "/vit";
          const norm = add(
            "vit/norm",
            "视觉注意力前 RMSNorm",
            "V_norm",
            ["U=\\operatorname{RMSNorm}(V),\\quad\\epsilon=10^{-5}"],
            feature(1024),
            [entry],
            undefined,
            owner,
          );
          const qkv = add(
            "vit/qkv",
            "Q/K/V 投影、分头与 QK-Norm",
            "QKV_vision",
            [
              "[Q,K,V]=UW_{QKV}+b_{QKV}",
              "[B,N,1024]\\to[B,N,16,64]",
              "Q,K\\leftarrow\\operatorname{RMSNorm}_{64}(Q,K)",
            ],
            [
              ...feature(1024).slice(0, 2),
              axis("h", 16, "视觉头"),
              axis("i", 64, "每头通道"),
            ],
            [norm],
            undefined,
            owner,
          );
          const rope = add(
            "vit/rope",
            "行列坐标形成轴向 2D RoPE",
            "QK_2d",
            [
              "\\omega_j=1/10000^{2j/32}",
              "\\phi=[row\\cdot\\omega;col\\cdot\\omega]",
              "u=z_{0:32},\\quad v=z_{32:64}",
              "z'_{0:32}=u\\cos\\phi-v\\sin\\phi",
              "z'_{32:64}=v\\cos\\phi+u\\sin\\phi",
            ],
            [
              ...feature(1024).slice(0, 2),
              axis("h", 16, "视觉头"),
              axis("i", 64, "每头通道"),
            ],
            [qkv],
            "行、列各提供 16 个角度，前后半配对旋转全部 64 个头通道。",
            owner,
          );
          const attn = add(
            "vit/attention",
            "视觉双向注意力与残差",
            "V_attn",
            [
              "A=\\operatorname{softmax}(QK^\\top/8)",
              "V'=V+\\operatorname{concat}(AV)W_O+b_O",
            ],
            feature(1024),
            [entry, qkv, rope],
            "视觉注意力按处理器提供的时间块边界组织，文本骨干仍按词位置执行因果注意力。",
            owner,
          );
          const ffn = add(
            "vit/ffn",
            "裁剪 SwiGLU 与残差",
            "V_next",
            [
              "U'=\\operatorname{RMSNorm}(V')",
              "g=\\min(U'W_g+b_g,10)",
              "u=\\operatorname{clip}(U'W_u+b_u,-10,10)",
              "V_{l+1}=V'+(\\operatorname{SiLU}(g)\\odot u)W_d+b_d",
            ],
            feature(1024),
            [attn],
            "视觉 FFN 的中间宽度为 4096。每个视觉层分别拥有权重。",
            owner,
          );
          return add(
            "vit/repeat",
            "完成 24 层并最终 RMSNorm",
            "V_24",
            [
              "V_{24}=\\operatorname{RMSNorm}((F_{24}\\circ\\cdots\\circ F_1)(V_0))",
            ],
            feature(1024),
            [ffn],
            "上方展示一个视觉层的结构模板，共执行 24 层。",
            owner,
          );
        },
      );
      r.link(patch, vit.entry);
      const down = add(
        "downsample",
        "2×2 空间 Conv2D 下采样",
        "V_downsample",
        [`[B,${plan.groups},32,32,1024]`, `\\to[B,${plan.groups},16,16,4096]`],
        feature(4096, plan.visualTokens),
        [vit.exit],
        "可学习卷积核与步长均为 2。每 2×2 个视觉 patch 形成一个语言位置的输入特征。",
      );
      const norm = add(
        "projectorNorm",
        "视觉映射、LayerNorm 与 GELU",
        "V_projected",
        ["U=\\operatorname{GELU}(\\operatorname{LayerNorm}(V_{down}W_P))"],
        feature(4096, plan.visualTokens),
        [down],
      );
      const projection = add(
        "projector",
        "裁剪 SwiGLU 视觉连接器",
        "E_visual",
        [
          "g=\\min(UW_g,10)",
          "u=\\operatorname{clip}(UW_u,-10,10)",
          "E_{visual}=(\\operatorname{SiLU}(g)\\odot u)W_d",
          "4096\\to10240\\to4096",
        ],
        feature(4096, plan.visualTokens),
        [norm],
      );
      return add(
        "span",
        media === "video"
          ? "帧块边界、时间戳和视觉槽位合并"
          : "图像边界和视觉槽位合并",
        "visual_span",
        [
          media === "video" ? "T_{span}=512+4+8+2=526" : "T_{span}=256+2=258",
          "V_{span,j}=\\begin{cases}E_{visual,v(j)}&j\\in\\mathcal V\\\\E_{tokens,T_{text}+j}&\\text{其余位置}\\end{cases}",
        ],
        [
          axis("b", B, "批次"),
          axis("s", plan.spanTokens, "媒体跨度位置"),
          axis("i", 4096, "语言通道"),
        ],
        [projection, embeddings],
        media === "video"
          ? "每个时间块用图像起止标记包装，再接时间戳。官方分词器将 0.0 seconds 与 1.0 seconds 各编码为 4 个 token。外层另有视频起止标记。视觉槽位与文本跨度按原序进入语言骨干。"
          : "图像起止标记为 154830 / 154831，内部视觉占位编号为 154854。连接器输出替换视觉槽位，边界使用词嵌入。",
      );
    },
    [embeddings],
  );
  r.axes(terminal.entry, [
    axis("b", B, "批次"),
    axis("f", plan.frames, "原始帧"),
    axis("h", 448, "高"),
    axis("w", 448, "宽"),
    axis("c", 3, "RGB"),
  ]);
  const axes = [
    axis("b", B, "批次"),
    axis("s", plan.spanTokens, "媒体跨度位置"),
    axis("i", 4096, "语言通道"),
  ];
  r.axes(id, axes);
  r.axes(terminal.exit, axes);
  return terminal;
}
