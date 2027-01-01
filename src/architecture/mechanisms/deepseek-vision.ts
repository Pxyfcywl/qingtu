import { Recipe, axis, type Terminal } from "./recipe";

export function imagePlan(width: number, height: number) {
  const p = 14,
    ratio = 3,
    limit = 1024;
  let w = width,
    h = height;
  if (w * h < 295936) {
    const scale = Math.sqrt(295936 / (w * h));
    w = Math.floor(w * scale);
    h = Math.floor(h * scale);
  }
  let resizedW = Math.ceil(w / p) * p,
    resizedH = Math.ceil(h / p) * p;
  const count = () =>
    Math.ceil(resizedH / p / ratio) * (Math.ceil(resizedW / p / ratio) + 1) + 2;
  if (count() > limit) {
    const aspect = h / w;
    const maxW = Math.sqrt((limit - 2) / aspect + 0.25) - 0.5,
      maxH = maxW * aspect;
    if (maxW < 1) {
      resizedH = Math.floor((limit - 2) / 2) * p * ratio;
      resizedW = p * ratio;
    } else if (maxH < 1) {
      resizedH = p * ratio;
      resizedW = (limit - 3) * p * ratio;
    } else {
      const scale = Math.min(
        (Math.floor(maxW) * p * ratio) / w,
        (Math.floor(maxH) * p * ratio) / h,
      );
      resizedH = Math.floor((h * scale) / p) * p;
      resizedW = Math.floor((w * scale) / p) * p;
    }
  }
  const patchH = resizedH / p,
    patchW = resizedW / p;
  const gridH = Math.ceil(patchH / 3),
    gridW = Math.ceil(patchW / 3);
  return {
    width: resizedW,
    height: resizedH,
    patchH,
    patchW,
    gridH,
    gridW,
    visualTokens: gridH * gridW,
    spanTokens: gridH * (gridW + 1) + 2,
  };
}

export function deepseekVision(
  r: Recipe,
  id: string,
  width: number,
  height: number,
): Terminal {
  const p = imagePlan(width, height),
    B = r.dims.B;
  const patches = [
    axis("b", B, "批次"),
    axis("s", p.patchH * p.patchW, "图像 patch"),
    axis("i", 1024, "视觉通道"),
  ];
  const terminal = r.group(
    id,
    undefined,
    "图像前端 · DeepSeek-ViT + MLP",
    [],
    `示例每批次一张 ${width}×${height} 图像 → ${p.spanTokens} 个图像序列位置`,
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
        const node = r.tensor(
          `${id}/${key}`,
          key.startsWith("vit/") ? id + "/vit" : id,
          { title, name, math, axes, note },
        );
        sources.forEach((source) => r.link(source, node));
        return node;
      };
      const resize = add(
        "resize",
        "RGB 转换、缩放补边与归一化",
        "pixels_norm",
        [
          `[${height},${width},3]\\to[${p.height},${p.width},3]`,
          "x=(RGB/255-0.5)/0.5",
        ],
        [
          axis("b", B, "批次"),
          axis("h", p.height, "图像高"),
          axis("w", p.width, "图像宽"),
          axis("c", 3, "RGB"),
        ],
        [input],
        "按官方处理器补到 14 的整数倍，最小像素数 295936，图像跨度最多 1024 个位置。",
      );
      const patch = add(
        "patch",
        "14×14 patch 展平与线性投影",
        "V_0",
        [
          "[B,H,W,3]\\to[B,N,588]",
          "V_0=\\operatorname{flatten}(patch)W_P+b_P",
          "W_P\\in\\mathbb R^{588\\times1024}",
        ],
        patches,
        [resize],
      );
      const vit = r.group(
        id + "/vit",
        id,
        "32 层视觉 Transformer · 双向注意力",
        patches,
        "每层独立权重 · 1024 通道 · 16 头 × 64 · SwiGLU 2816 · 2D RoPE",
        (entry) => {
          const norm = add(
            "vit/norm1",
            "视觉注意力前 RMSNorm",
            "V_norm",
            ["U=\\operatorname{RMSNorm}(V)"],
            patches,
            [entry],
          );
          const qkv = add(
            "vit/qkv",
            "视觉 Q/K/V 投影与分头",
            "QKV_vision",
            ["[Q,K,V]=UW_{QKV}+b_{QKV}", "[B,N,1024]\\to[B,N,16,64]"],
            [
              ...patches.slice(0, 2),
              axis("h", 16, "视觉头"),
              axis("i", 64, "每头通道"),
            ],
            [norm],
          );
          const rope = add(
            "vit/rope",
            "行列位置生成 2D RoPE",
            "QK_2d",
            [
              "\\omega_j=1/10000^{2j/32}",
              "\\phi_{u,v}=[u\\omega;v\\omega]",
              "(z_{0:32},z_{32:64})\\mapsto(z_1\\cos\\phi-z_2\\sin\\phi,z_2\\cos\\phi+z_1\\sin\\phi)",
            ],
            [
              ...patches.slice(0, 2),
              axis("h", 16, "视觉头"),
              axis("i", 64, "每头通道"),
            ],
            [qkv],
            "视觉 RoPE 按前后半通道配对。行、列坐标各提供 16 个角度，拼成 32 个角度。",
          );
          const attn = add(
            "vit/attention",
            "同一图像内全局双向注意力",
            "V_attn",
            [
              "A=\\operatorname{softmax}(QK^\\top/8)",
              "V'=V+\\operatorname{concat}(AV)W_O+b_O",
            ],
            patches,
            [qkv, rope, entry],
          );
          const ffn = add(
            "vit/ffn",
            "视觉前馈与残差",
            "V_next",
            [
              "U'=\\operatorname{RMSNorm}(V')",
              "V_{l+1}=V'+(\\operatorname{SiLU}(U'W_g)\\odot U'W_u)W_d",
              "1024\\to2816\\to1024",
            ],
            patches,
            [attn],
          );
          return add(
            "vit/repeat",
            "重复执行至第 32 层并最终归一化",
            "V_32",
            [
              "V_{32}=\\operatorname{RMSNorm}((F_{32}\\circ\\cdots\\circ F_1)(V_0))",
            ],
            patches,
            [ffn],
            "上方展示一个视觉层的结构模板。32 层分别拥有独立权重，注意力只在同一张图像内计算。",
          );
        },
      );
      r.link(patch, vit.entry);
      const grid = add(
        "unshuffle",
        "补齐网格并作 3×3 Pixel-Unshuffle",
        "V_unshuffle",
        [
          `[B,${p.patchH},${p.patchW},1024]\\to[B,${p.gridH},${p.gridW},9216]`,
          "U_{a,b,:}=\\operatorname{concat}_{u,v=0}^2 V_{3a+u,3b+v,:}",
        ],
        [
          axis("b", B, "批次"),
          axis("s", p.visualTokens, "视觉位置"),
          axis("i", 9216, "3×3 视觉通道"),
        ],
        [vit.exit],
        "网格右侧与下侧补零到 3 的倍数，按行优先排列。每个新 token 汇集 9 个 patch 的通道。",
      );
      const projection = add(
        "projector",
        "两层 MLP 映射到语言隐藏空间",
        "V_language",
        [
          "E_{image}=\\operatorname{GELU}(UW_1+b_1)W_2+b_2",
          "9216\\to5120\\to5120",
        ],
        [
          axis("b", B, "批次"),
          axis("s", p.visualTokens, "视觉 token"),
          axis("i", 5120, "语言通道"),
        ],
        [grid],
      );
      return add(
        "span",
        "加入图像起止与逐行换行嵌入",
        "E_image_span",
        [
          "[E_{start},(E_{row},E_{newline})_{row},E_{end}]",
          `T_{image}=${p.gridH}\\cdot(${p.gridW}+1)+2=${p.spanTokens}`,
        ],
        [
          axis("b", B, "批次"),
          axis("s", p.spanTokens, "图像跨度位置"),
          axis("i", 5120, "语言通道"),
        ],
        [projection],
        "IMAGE 位置填投影视觉特征。起止和换行位置填独立的可学习嵌入。输入编号均为 129264，由 token_types 区分角色。",
      );
    },
  );
  r.axes(terminal.entry, [
    axis("b", B, "批次"),
    axis("h", height, "原图高"),
    axis("w", width, "原图宽"),
    axis("c", 3, "RGB"),
  ]);
  r.model.items.get(terminal.entry)!.role = "图像输入";
  const axes = [
    axis("b", B, "批次"),
    axis("s", p.spanTokens, "图像跨度位置"),
    axis("i", 5120, "语言通道"),
  ];
  r.axes(id, axes);
  r.axes(terminal.exit, axes);
  return terminal;
}
