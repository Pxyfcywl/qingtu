import { Recipe, axis, type Terminal } from "./recipe";
import { r1Config as c } from "../models/r1-config";
import { readLengthLatex } from "../explorer/math-rules";

export function yarnFrequency(
  theta: number,
  j: number,
  factor: number,
  options = { betaFast: 32, betaSlow: 1 },
) {
  const correction = (rotations: number) =>
    (64 * Math.log(4096 / (2 * Math.PI * rotations))) / (2 * Math.log(theta));
  const low = Math.max(0, Math.floor(correction(options.betaFast))),
    high = Math.min(63, Math.ceil(correction(options.betaSlow)));
  const denominator = high === low ? 0.001 : high - low;
  const blend = Math.max(0, Math.min(1, (j - low) / denominator));
  return (1 - blend + blend / factor) / Math.pow(theta, (2 * j) / 64);
}

export function yarnRope(
  r: Recipe,
  id: string,
  parent: string,
  heads: number,
  factor: number,
): Terminal {
  const d = r.dims,
    full = [
      axis("b", d.B, "批次"),
      axis("h", heads, "头"),
      axis("t", d.T, "词位置"),
      axis("i", c.position, "位置通道"),
    ];
  const pair = [...full.slice(0, 3), axis("j", c.position / 2, "通道对")];
  const matrix = [
    axis("t", d.T, "词位置"),
    axis("j", c.position / 2, "通道对"),
  ];
  const group = r.group(
    id,
    parent,
    "YaRN RoPE",
    full,
    "仅旋转位置分支；相邻两个通道组成一对",
    (input) => {
      const add = (
        key: string,
        title: string,
        name: string,
        math: string,
        axes = matrix,
        element?: (ix: number[]) => string,
        note?: string,
      ) =>
        r.tensor(id + "/" + key, id, {
          title,
          name,
          axes,
          math: [math],
          element,
          note,
        });
      const pos = add(
        "positions",
        "绝对词位置",
        "p",
        "p_t=P+t",
        [axis("t", d.T, "词位置")],
        ([t]) => `${d.P}+${t}`,
        "$P$ 为历史缓存长度，$t$ 为本段输入的词索引。",
      );
      const past = add("offset", "历史长度", "P", `P=${d.P}`, [], () =>
        String(d.P),
      );
      r.link(past, pos);
      r.model.items.get(past)!.role = "读维度";
      r.model.items.get(past)!.math = [
        readLengthLatex([d.B, d.P, 64], 1, "历史词位置长度"),
        `P=${d.P}`,
      ];
      const count = add(
        "tokenCount",
        "读取当前输入词数",
        "T",
        readLengthLatex([d.B, heads, d.T, 64], 2, "词位置轴长度"),
        [],
        () => String(d.T),
      );
      const tokenIndex = add(
        "tokenIndex",
        "本段词索引",
        "t",
        `t=0,\\ldots,${d.T - 1}`,
        [axis("t", d.T, "词位置")],
        ([t]) => String(t),
        "小写 $t$ 从本段输入的第一个词开始计数，绝对位置为 $P+t$。",
      );
      r.link(input, count);
      r.link(count, tokenIndex);
      r.link(tokenIndex, pos);
      r.model.items.get(count)!.role = "读维度";
      r.model.items.get(tokenIndex)!.role = "索引";
      const theta = add(
        "theta",
        "频率底数",
        "θ",
        `\\theta=${d.theta}`,
        [],
        () => String(d.theta),
      );
      const width = add(
        "rotary",
        "旋转通道数",
        "d_r",
        `d_r=${c.position}`,
        [],
        () => String(c.position),
      );
      const stretch = add(
        "factor",
        "上下文扩展倍数",
        "f",
        `f=${factor}`,
        [],
        () => String(factor),
        "来自 YaRN 配置，可在视图页做参数实验。",
      );
      const original = add(
        "original",
        "原始上下文长度",
        "L_0",
        `L_0=${c.originalContext}`,
        [],
        () => String(c.originalContext),
      );
      const fast = add(
        "betaFast",
        "高频边界转数",
        "β_fast",
        `\\beta_f=${c.betaFast}`,
        [],
        () => String(c.betaFast),
      );
      const slow = add(
        "betaSlow",
        "低频边界转数",
        "β_slow",
        `\\beta_s=${c.betaSlow}`,
        [],
        () => String(c.betaSlow),
      );
      const indices = add(
        "pairIndex",
        "通道对索引",
        "j",
        "j=0,\\ldots,31",
        [axis("j", 32, "通道对")],
        ([j]) => String(j),
        "$j$ 标识相邻通道 $(2j,2j+1)$，与矩阵行位置无关。",
      );
      r.link(width, indices);
      r.model.items.get(indices)!.role = "索引";
      for (const key of [theta, width, stretch, original, fast, slow])
        r.model.items.get(key)!.role = "配置";
      const base = add(
        "baseFrequency",
        "原始频率",
        "ω",
        "\\omega_j=\\frac{1}{\\theta^{2j/d_r}}",
        [axis("j", 32, "通道对")],
        ([j]) => `\\frac{1}{${d.theta}^{2\\cdot ${j}/64}}`,
      );
      r.link(theta, base);
      r.link(width, base);
      r.link(indices, base);
      const bounds = add(
        "bounds",
        "YaRN 过渡边界",
        "bounds",
        "\\ell=\\max\\!\\left(0,\\left\\lfloor\\frac{d_r\\ln(L_0/(2\\pi\\beta_f))}{2\\ln\\theta}\\right\\rfloor\\right)",
        [],
        undefined,
        "上边界 $u$ 使用 $\\beta_s$ 并向上取整；当两边界相等时，将上边界加 $0.001$ 后计算混合比例。",
      );
      r.model.items
        .get(bounds)!
        .math!.push(
          "u=\\min\\!\\left(d_r-1,\\left\\lceil\\frac{d_r\\ln(L_0/(2\\pi\\beta_s))}{2\\ln\\theta}\\right\\rceil\\right)",
        );
      for (const source of [width, theta, original, fast, slow])
        r.link(source, bounds);
      const ramp = add(
        "ramp",
        "频率混合比例",
        "ρ",
        "\\rho_j=\\operatorname{clip}\\!\\left(\\frac{j-\\ell}{u-\\ell},0,1\\right)",
        [axis("j", 32, "通道对")],
        ([j]) =>
          `\\operatorname{clip}\\!\\left(\\frac{${j}-\\ell}{u-\\ell},0,1\\right)`,
      );
      r.link(bounds, ramp);
      r.link(indices, ramp);
      const freq = add(
        "omega",
        "YaRN 调整频率",
        "ω_yarn",
        "\\widetilde\\omega_j=\\omega_j\\!\\left(1-\\rho_j+\\frac{\\rho_j}{f}\\right)",
        [axis("j", 32, "通道对")],
        ([j]) =>
          `\\frac{1}{${d.theta}^{2\\cdot ${j}/64}}\\left(1-\\rho_{${j}}+\\frac{\\rho_{${j}}}{${factor}}\\right)`,
        "高频区域沿用原频率，低频区域除以扩展倍数，过渡区域平滑混合。",
      );
      r.link(base, freq);
      r.link(ramp, freq);
      r.link(stretch, freq);
      const frequencyExpression = (j: number) =>
        `\\frac{1}{${d.theta}^{2\\cdot ${j}/64}}\\left(1-\\rho_{${j}}+\\frac{\\rho_{${j}}}{${factor}}\\right)`;
      const angles = add(
        "angles",
        "位置乘频率",
        "Φ",
        "\\Phi_{t,j}=p_t\\widetilde\\omega_j",
        matrix,
        ([t, j]) => `(${d.P}+${t})\\cdot ${frequencyExpression(j)}`,
      );
      r.link(pos, angles);
      r.link(freq, angles);
      const cos = add(
        "cos",
        "余弦系数",
        "C",
        "C_{t,j}=\\cos\\Phi_{t,j}",
        matrix,
        ([t, j]) =>
          `\\cos\\!\\left((${d.P}+${t})\\cdot ${frequencyExpression(j)}\\right)`,
      );
      const sin = add(
        "sin",
        "正弦系数",
        "S",
        "S_{t,j}=\\sin\\Phi_{t,j}",
        matrix,
        ([t, j]) =>
          `\\sin\\!\\left((${d.P}+${t})\\cdot ${frequencyExpression(j)}\\right)`,
      );
      r.model.items.get(freq)!.valueAt = ([j]) =>
        yarnFrequency(d.theta, j, factor);
      r.model.items.get(angles)!.valueAt = ([t, j]) =>
        (d.P + t) * yarnFrequency(d.theta, j, factor);
      r.model.items.get(cos)!.valueAt = ([t, j]) =>
        Math.cos((d.P + t) * yarnFrequency(d.theta, j, factor));
      r.model.items.get(sin)!.valueAt = ([t, j]) =>
        Math.sin((d.P + t) * yarnFrequency(d.theta, j, factor));
      r.link(angles, cos);
      r.link(angles, sin);
      const u = add(
        "u",
        "取每对前一个通道",
        "u",
        "u_{b,h,t,j}=X_{b,h,t,2j}",
        pair,
        ([b, h, t, j]) => `X[${b},${h},${t},${2 * j}]`,
      );
      const v = add(
        "v",
        "取每对后一个通道",
        "v",
        "v_{b,h,t,j}=X_{b,h,t,2j+1}",
        pair,
        ([b, h, t, j]) => `X[${b},${h},${t},${2 * j + 1}]`,
      );
      r.link(input, u);
      r.link(input, v);
      r.model.items.get(u)!.role = "取值";
      r.model.items.get(v)!.role = "取值";
      r.link(indices, u);
      r.link(indices, v);
      const up = add(
        "up",
        "旋转后的前分量",
        "u′",
        "u'=u\\odot C-v\\odot S",
        pair,
        ([b, h, t, j]) =>
          `X[${b},${h},${t},${2 * j}]C[${t},${j}]-X[${b},${h},${t},${2 * j + 1}]S[${t},${j}]`,
        "二维系数沿批次和头轴广播，同一个词位置与通道对使用同一组系数。",
      );
      const vp = add(
        "vp",
        "旋转后的后分量",
        "v′",
        "v'=u\\odot S+v\\odot C",
        pair,
        ([b, h, t, j]) =>
          `X[${b},${h},${t},${2 * j}]S[${t},${j}]+X[${b},${h},${t},${2 * j + 1}]C[${t},${j}]`,
      );
      for (const target of [up, vp])
        for (const source of [u, v, cos, sin]) r.link(source, target);
      const merge = add(
        "merge",
        "按原通道顺序放回",
        "X_rot",
        "X'_{2j}=u'_j,\\quad X'_{2j+1}=v'_j",
        full,
        ([b, h, t, i]) =>
          `${i % 2 ? "v'" : "u'"}[${b},${h},${t},${Math.floor(i / 2)}]`,
      );
      r.link(up, merge);
      r.link(vp, merge);
      r.model.items.get(merge)!.role = "轴变换";
      return merge;
    },
  );
  r.model.items.get(group.exit)!.name = "X_rot";
  return group;
}
