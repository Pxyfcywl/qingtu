import { Recipe, axis, type Terminal } from "./recipe";
import type { KimiProfile } from "../models/kimi-config";

export type KimiMedia = "text" | "image" | "video";
export function kimiMediaPlan(c: KimiProfile, media: KimiMedia) {
  if (media === "text")
    return { frames: 0, patches: 0, visualTokens: 0, spanTokens: 0 };
  if (!c.vision || (c.kind === "k3" && media === "video"))
    throw new Error("当前公开处理器提供的输入路径与所选示例不匹配");
  return {
    frames: media === "video" ? 4 : 1,
    patches: media === "video" ? 4096 : 1024,
    visualTokens: 256,
    spanTokens: media === "video" ? 267 : c.kind === "k3" ? 264 : 260,
  };
}

export function kimiVision(
  r: Recipe,
  id: string,
  c: KimiProfile,
  media: Exclude<KimiMedia, "text">,
): Terminal {
  const plan = kimiMediaPlan(c, media),
    v = c.vision!,
    k3 = c.kind === "k3",
    width = v.vt_hidden_size;
  const heads = v.vt_num_attention_heads,
    headWidth = k3 ? 128 : 72;
  const feature = (n = plan.patches, D = width) => [
    axis("b", r.dims.B, "批次"),
    axis("s", n, "视觉位置"),
    axis("i", D, "视觉通道"),
  ];
  const terminal = r.group(
    id,
    undefined,
    `${media === "video" ? "视频" : "图像"}前端 · ${k3 ? "MoonViT-V2" : "MoonViT-3D"}`,
    feature(256, c.hidden),
    "448×448 固定示例 · 27 层视觉 Transformer · 空间合并与语言投影",
    (input) => {
      const add = (
        key: string,
        title: string,
        name: string,
        math: string[],
        axes: ReturnType<typeof axis>[],
        sources: string[],
        note?: string,
        parent = id,
      ) => {
        const node = r.tensor(id + "/" + key, parent, {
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
        "RGB 缩放、patch 对齐与归一化",
        "pixels",
        ["x_c=(RGB_c/255-0.5)/0.5"],
        [
          axis("b", r.dims.B, "批次"),
          axis("f", plan.frames, "帧"),
          axis("h", 448, "高"),
          axis("w", 448, "宽"),
          axis("c", 3, "RGB"),
        ],
        [input],
        media === "video"
          ? "2 秒、2 fps、4 帧组成一个媒体块，示例第一帧时间戳为 00:00:00.000。"
          : "单图为一个时间位置，输入宽高按 28 像素对齐。",
      );
      const patch = add(
        "patch",
        "14×14 Conv2D patch 投影",
        "V_patch",
        [`[B,${plan.frames},448,448,3]\\to[B,${plan.patches},${width}]`],
        feature(),
        [prep],
        k3 ? "卷积投影无偏置。" : "卷积投影带偏置。",
      );
      const spatial = add(
        "positionWeight",
        "可学习二维位置表",
        "W_position",
        [`W_{pos}\\in\\mathbb R^{64\\times64\\times${width}}`],
        [
          axis("h", 64, "位置高"),
          axis("w", 64, "位置宽"),
          axis("i", width, "视觉通道"),
        ],
        [],
      );
      const position = add(
        "position",
        "空间插值与固定时间位置相加",
        "V_0",
        ["V_0=V_{patch}+\\operatorname{Interp}(W_{pos})+E_{time}"],
        feature(),
        [patch, spatial],
        `${k3 ? "双线性" : "双三次"}插值到 32×32。单图跳过时间项，多帧使用固定 sin/cos 时间位置。`,
      );
      const vit = r.group(
        id + "/vit",
        id,
        "27 层视觉 Transformer · 2D RoPE",
        feature(),
        `${width} 隐藏通道 · ${heads} 头 × ${headWidth} · 中间宽度 ${v.vt_intermediate_size}`,
        (entry) => {
          const parent = id + "/vit",
            normName = k3 ? "RMSNorm" : "LayerNorm";
          const norm = add(
            "vit/norm",
            `视觉注意力前 ${normName}`,
            "V_norm",
            [`U=\\operatorname{${normName}}(V)`],
            feature(),
            [entry],
            k3
              ? "参考实现使用 torch.nn.RMSNorm 的 dtype 默认 epsilon。"
              : "LayerNorm 默认 epsilon 为 1e-5。",
            parent,
          );
          const qkv = add(
            "vit/qkv",
            "Q/K/V 投影与分头",
            "QKV_vision",
            [
              `[Q,K,V]=UW_{QKV}${k3 ? "" : "+b_{QKV}"}`,
              `[B,N,${width}]\\to[B,N,3,${heads},${headWidth}]`,
            ],
            [
              ...feature().slice(0, 2),
              axis("c", 3, "Q/K/V 分支"),
              axis("h", heads, "视觉头"),
              axis("i", headWidth, "每头通道"),
            ],
            [norm],
            undefined,
            parent,
          );
          const rope = add(
            "vit/rope",
            "交替行列频率的相邻通道旋转",
            "QK_rot",
            [
              `\\omega_j=1/10000^{4j/${headWidth}}`,
              "\\phi_{2j}=col\\cdot\\omega_j,\\quad\\phi_{2j+1}=row\\cdot\\omega_j",
              "(q_{2u},q_{2u+1})\\mapsto R(\\phi_u)(q_{2u},q_{2u+1})",
            ],
            [
              ...feature().slice(0, 2),
              axis("c", 2, "Q/K 分支"),
              axis("h", heads, "视觉头"),
              axis("i", headWidth, "每头通道"),
            ],
            [qkv],
            "空间 RoPE 在同一媒体块的各帧间重复，覆盖全部头通道。",
            parent,
          );
          const attention = add(
            "vit/attention",
            "块内双向时空注意力与残差",
            "V_attn",
            [`A=\\operatorname{softmax}(QK^\\top/\\sqrt{${headWidth}})`],
            feature(),
            [entry, qkv, rope],
            `每个媒体块内 ${plan.patches} 个 patch 共同参与双向注意力，汇聚 V 后投影回 ${width} 通道并与输入相加。`,
            parent,
          );
          const ffn = add(
            "vit/ffn",
            "GELU 两层前馈与残差",
            "V_next",
            [
              `U'=\\operatorname{${normName}}(V')`,
              `V_{l+1}=V'+\\operatorname{GELU}(U'W_1${k3 ? "" : "+b_1"})W_2${k3 ? "" : "+b_2"}`,
              `${width}\\to${v.vt_intermediate_size}\\to${width}`,
            ],
            feature(),
            [attention],
            k3
              ? "GELU 使用 tanh 近似，线性映射无偏置。"
              : "视觉前馈使用 GELU，线性映射带偏置。",
            parent,
          );
          return add(
            "vit/repeat",
            "完成 27 层并最终归一化",
            "V_27",
            [
              `V_{27}=\\operatorname{${normName}}((F_{27}\\circ\\cdots\\circ F_1)(V_0))`,
            ],
            feature(),
            [ffn],
            "展开内容为单层结构模板，每层拥有独立权重。",
            parent,
          );
        },
      );
      r.link(position, vit.entry);
      const pooled = add(
        "pool",
        "按空间位置对帧取平均",
        "V_time",
        ["\\overline V_{h,w,i}=\\frac1F\\sum_{f=0}^{F-1}V_{f,h,w,i}"],
        feature(1024),
        [vit.exit],
        "当前媒体块中的全部帧在时间维取平均，单图 F=1。",
      );
      let patches = pooled;
      if (!k3)
        patches = add(
          "projectorNorm",
          "每个视觉 patch 做 LayerNorm",
          "V_preNorm",
          ["U=\\operatorname{LayerNorm}(\\overline V),\\quad\\epsilon=10^{-5}"],
          feature(1024),
          [pooled],
        );
      const merged = add(
        "merge",
        "2×2 空间块拼到通道维",
        "V_merged",
        [`[B,32,32,${width}]\\to[B,16,16,${4 * width}]`],
        feature(256, 4 * width),
        [patches],
        "每个视觉 token 包含相邻 2×2 patch 的通道，得到 256 个 token。",
      );
      let out = add(
        "projector",
        "两层 GELU 视觉连接器",
        "E_visual",
        [
          `U=\\operatorname{GELU}(V_{merged}W_1${k3 ? "" : "+b_1"})`,
          `E_{visual}=UW_2${k3 ? "" : "+b_2"}`,
          `${4 * width}\\to${4 * width}\\to${c.hidden}`,
        ],
        feature(256, c.hidden),
        [merged],
      );
      if (k3)
        out = add(
          "projectorNorm",
          "语言投影后 RMSNorm",
          "E_visual_norm",
          ["E'=\\operatorname{RMSNorm}(E_{visual}),\\quad\\epsilon=10^{-5}"],
          feature(256, c.hidden),
          [out],
        );
      return out;
    },
  );
  r.axes(terminal.entry, [
    axis("b", r.dims.B, "批次"),
    axis("f", plan.frames, "原始帧"),
    axis("h", 448, "高"),
    axis("w", 448, "宽"),
    axis("c", 3, "RGB"),
  ]);
  return terminal;
}
