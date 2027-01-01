import { Recipe, axis, type Terminal } from "./recipe";
import { glmLinear } from "./glm-attention";
import { qwenTensor as tensor } from "./qwen-ops";
import type { QwenProfile } from "../models/qwen-config";

export type QwenMedia = "text" | "image" | "video";

/** A fixed unpadded example: 256² RGB, or four pre-sampled frames at 2 fps. */
export function qwenMediaPlan(media: QwenMedia, textTokens = 0) {
  const groups = media === "text" ? 0 : media === "image" ? 1 : 2;
  const coordinates: number[][] = Array.from({ length: textTokens }, (_, t) => [t, t, t]);
  const visualSlots: number[] = [];
  let position = textTokens;
  for (let frame = 0; frame < groups; frame++) {
    const prefix = media === "video" ? 7 : 1; // Six timestamp tokens, then vision_start.
    for (let i = 0; i < prefix; i++) coordinates.push([position, position, position]), position++;
    for (let i = 0; i < 64; i++) {
      visualSlots.push(coordinates.length);
      coordinates.push([position, position + Math.floor(i / 8), position + i % 8]);
    }
    position += 8;
    coordinates.push([position, position, position]); position++;
  }
  return { groups, frames: media === "video" ? 4 : media === "image" ? 2 : 0,
    patches: groups * 256, visualTokens: groups * 64,
    spanTokens: coordinates.length - textTokens, visualSlots, coordinates,
    delta: position - coordinates.length,
  };
}

export function qwenVision(r: Recipe, id: string, c: QwenProfile, media: QwenMedia, iteration = 1): Terminal {
  const v = c.vision!, plan = qwenMediaPlan(media), d = r.dims;
  const pixels = [axis("b", d.B, "批次"), axis("f", plan.frames, "帧"), axis("c", 3, "RGB"), axis("y", 256, "像素高度"), axis("x", 256, "像素宽度")];
  const patchAxes = [axis("b", d.B, "批次"), axis("t", plan.patches, "视觉 patch"), axis("i", v.hidden_size, "视觉通道")];
  const outputAxes = [axis("b", d.B, "批次"), axis("t", plan.visualTokens, "合并后的视觉位置"), axis("i", c.hidden, "语言隐藏通道")];
  const terminal = r.group(id, undefined, "Qwen Vision · 图像 / 视频编码前端", pixels,
    `${media === "image" ? "单图复制两帧" : "4 帧 / 2 fps"} · 2×16×16 patch · 27 层 ViT · 2×2 合并`, (input) => {
      r.model.items.get(input)!.role = "媒体输入";
      r.model.items.get(input)!.math = ["X_{pixel}\\in\\{0,\\ldots,255\\}^{B\\times F\\times3\\times256\\times256}"];
      const normalized = tensor(r, id + "/normalize", id, "RGB 转换、缩放与通道归一化", "pixels_norm",
        ["X'=(X/255-0.5)/0.5"], pixels, [input], "本例尺寸已满足 32 像素倍数和处理器像素限制。图像复制为两帧，视频使用已抽样的四帧。");
      const weight = tensor(r, id + "/patchWeight", id, "时空 patch 投影权重", "W_patch",
        [`W\\in\\mathbb R^{${v.hidden_size}\\times3\\times2\\times16\\times16}`], [], []);
      const patches = tensor(r, id + "/patches", id, "2×16×16 时空分块并投影", "P_visual",
        ["P_{f,y,x,i}=\\sum_{c,u,v,w}W_{i,c,u,v,w}X'_{2f+u,c,16y+v,16x+w}"], patchAxes, [normalized, weight],
        `${plan.groups} 组时空 patch，每组 16×16=${256} 个。按 2×2 空间块排列，后续合并保持相同顺序。`);
      const positionWeight = tensor(r, id + "/positionWeight", id, "可学习视觉位置表", "W_visualPosition",
        [`E_{pos}\\in\\mathbb R^{${v.num_position_embeddings}\\times${v.hidden_size}}`], [], []);
      const positioned = tensor(r, id + "/positions", id, "二维位置表插值并加入 patch", "P_positioned",
        ["P'=P+\\operatorname{Bilinear}_{16\\times16}(E_{pos})"], patchAxes, [patches, positionWeight]);
      const layer = Math.max(1, Math.min(v.depth, iteration));
      const encoder = r.group(id + "/encoder", id, `ViT 层循环 ×${v.depth}`, patchAxes,
        `${v.num_heads} 头 × ${v.hidden_size / v.num_heads} · LayerNorm · GELU FFN`, (x) => {
          const blockId = id + "/encoder/layer" + layer;
          const block = r.group(blockId, id + "/encoder", `第 ${layer} 层视觉 Transformer`, patchAxes,
            "同一时空组内双向注意力，两条残差，各层参数独立", (z) => {
              const norm = (key: string, source: string) => {
                const gamma = tensor(r, blockId + "/" + key + "Weight", blockId, "LayerNorm 增益与偏置", "W_" + key,
                  [`\\gamma,\\beta\\in\\mathbb R^{${v.hidden_size}}`], [], []);
                return tensor(r, blockId + "/" + key, blockId, "视觉 LayerNorm", key,
                  ["\\mu=\\operatorname{mean}_iX_i", "s=\\sqrt{\\operatorname{mean}_i(X_i-\\mu)^2+10^{-6}}", "Y_i=\\gamma_i(X_i-\\mu)/s+\\beta_i"], patchAxes, [source, gamma]);
              };
              const n1 = norm("norm1", z);
              const qkv = ["q", "k", "v"].map((key) => glmLinear(r, blockId + "/" + key, blockId, "视觉 " + key.toUpperCase() + " 投影", n1,
                v.hidden_size, v.hidden_size, [...patchAxes.slice(0, 2), axis("h", v.num_heads, "视觉头"), axis("i", v.hidden_size / v.num_heads, "每头通道")], true));
              const rope = tensor(r, blockId + "/rope", blockId, "视觉二维 RoPE · 高度与宽度", "QK_visual_rot",
                ["\\omega_j=1/10000^{2j/36}", "\\phi^y_{y,j}=y\\omega_j,\\quad\\phi^x_{x,j}=x\\omega_j", "Q'=Q\\cos\\phi+\\operatorname{rotateHalf}(Q)\\sin\\phi", "K'=K\\cos\\phi+\\operatorname{rotateHalf}(K)\\sin\\phi"],
                r.model.items.get(qkv[0])!.axes, [qkv[0], qkv[1], positioned],
                "每头 72 通道。频率先按高度 18 对、宽度 18 对排列，再复制到前后半，以 (j,j+36) 配对。");
              const attention = tensor(r, blockId + "/attention", blockId, "每个时空组内双向 Softmax Attention", "O_visual",
                ["A_{h,t,s}=\\operatorname{softmax}_s(Q'_{t,h}\\cdot K'_{s,h}/\\sqrt{72}+M_{t,s})", "O_{t,h,i}=\\sum_s A_{h,t,s}V_{s,h,i}"],
                r.model.items.get(qkv[0])!.axes, [rope, qkv[2]], "同一 256-patch 组内互相可见，组间掩码为 −∞。图像有一组，视频有两组。");
              const projected = glmLinear(r, blockId + "/output", blockId, "视觉注意力输出投影", attention, v.hidden_size, v.hidden_size, patchAxes, true);
              const sum = tensor(r, blockId + "/residual1", blockId, "视觉注意力残差", "H_visual", ["H=X+O W_o+b_o"], patchAxes, [z, projected]);
              const n2 = norm("norm2", sum);
              const up = glmLinear(r, blockId + "/up", blockId, "视觉 FFN 上投影", n2, v.hidden_size, v.intermediate_size,
                [...patchAxes.slice(0, 2), axis("i", v.intermediate_size, "FFN 通道")], true);
              const gelu = tensor(r, blockId + "/gelu", blockId, "GELU-tanh 激活", "G_visual",
                ["a=\\sqrt{2/\\pi}(u+0.044715u^3)", "G(u)=\\frac u2(1+\\tanh a)"], r.model.items.get(up)!.axes, [up]);
              const down = glmLinear(r, blockId + "/down", blockId, "视觉 FFN 下投影", gelu, v.intermediate_size, v.hidden_size, patchAxes, true);
              return tensor(r, blockId + "/residual2", blockId, "视觉前馈残差", "Y_visual", ["Y=H+\\operatorname{FFN}(\\operatorname{LN}(H))"], patchAxes, [sum, down]);
            }, [positioned]);
          r.link(x, block.entry); return block.exit;
        });
      const encoderItem = r.model.items.get(id + "/encoder")!;
      encoderItem.repeat = { start: 1, end: v.depth, iteration: layer, bodyId: id + "/encoder/layer" + layer,
        initial: "P_0", current: `P_${layer - 1}`, next: `P_${layer}`, result: `P_${v.depth}` };
      encoderItem.note = `完整执行 ${v.depth} 层，当前展开第 ${layer} 层。每层参数独立。`;
      const loopInput = r.model.items.get(encoder.entry)!, loopOutput = r.model.items.get(encoder.exit)!;
      loopInput.role = "循环输入";
      loopInput.phase = layer === 1 ? "initial" : "iteration";
      loopInput.math = [layer === 1 ? "P_0=P_{positioned}" : `P_{${layer - 1}}=(F_{${layer - 1}}\\circ\\cdots\\circ F_1)(P_0)`];
      loopOutput.role = "循环结果";
      loopOutput.phase = "result";
      loopOutput.math = [layer === v.depth ? `P_{${v.depth}}=F_{${layer}}(P_{${layer - 1}})` : `P_{${v.depth}}=(F_{${v.depth}}\\circ\\cdots\\circ F_{${layer + 1}})(P_{${layer}})`];
      r.link(positioned, encoder.entry);
      const mergerWeight = tensor(r, id + "/mergerWeight", id, "视觉合并器权重与偏置", "W_merger",
        [`W_1\\in\\mathbb R^{4608\\times4608},\\quad W_2\\in\\mathbb R^{4608\\times${c.hidden}}`], [], []);
      return tensor(r, id + "/merge", id, "LayerNorm、相邻 2×2 patch 拼接与两层投影", "V_visual",
        ["Z=\\operatorname{concat}_{2\\times2}(\\operatorname{LN}(P))", "V=\\operatorname{GELU}(ZW_1+b_1)W_2+b_2"], outputAxes, [encoder.exit, mergerWeight],
        `${plan.patches} 个 patch 合并为 ${plan.visualTokens} 个视觉特征，输出宽度 ${c.hidden}。使用同一空间排列替换语言序列中的媒体槽位。`);
    });
  r.axes(id, outputAxes); r.axes(terminal.exit, outputAxes);
  return terminal;
}
