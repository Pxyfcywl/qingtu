import { Recipe, axis, type Terminal } from "./recipe";
import type { Axis } from "../explorer/graph-types";
import type { QwenProfile } from "../models/qwen-config";

export function qwenTensor(r: Recipe, id: string, parent: string | undefined, title: string,
  name: string, math: string[], axes: Axis[], sources: string[], note?: string) {
  const node = r.tensor(id, parent, { title, name, math, axes, note,
    steps: math.map((latex) => ({ label: "计算关系", latex })) });
  sources.forEach((source) => r.link(source, node));
  return node;
}

export function qwenNorm(r: Recipe, id: string, parent: string | undefined,
  axes: Axis[], c: QwenProfile, zeroCentered = c.hybrid, branchWeights = false): Terminal {
  const width = axes.at(-1)!.size;
  return r.group(id, parent, zeroCentered ? "Zero-Centered RMSNorm" : "RMSNorm", axes,
    `沿最后 ${width} 个通道归一化 · ε=${c.normEps}`, (input) => {
      const weight = qwenTensor(r, id + "/weight", id, "本层归一化增益参数", "W_gamma",
        [branchWeights ? `\\gamma\\in\\mathbb R^{${c.streams}\\times${width}}` : `\\gamma\\in\\mathbb R^{${width}}`], branchWeights ? axes.slice(-2) : [axis("i", width, "通道")], [],
        zeroCentered ? "参数以零为中心，有效增益为 1+γ。" : "有效增益为 γ。");
      const rms = qwenTensor(r, id + "/rms", id, "平方、通道均值与稳定项", "rms",
        [`r=\\sqrt{\\frac1{${width}}\\sum_i X_i^2+${c.normEps}}`], axes.slice(0, -1), [input]);
      r.model.items.get(rms)!.element = (ix) => `\\sqrt{\\frac1{${width}}\\sum_{j=0}^{${width - 1}}X[${ix.join(",")},j]^2+${c.normEps}}`;
      const out = qwenTensor(r, id + "/result", id, "除以 RMS 并乘可学习增益", "X_norm",
        [branchWeights ? "Y_{r,i}=(1+\\gamma_{r,i})X_{r,i}/\\operatorname{RMS}(X_r)" : zeroCentered ? "Y_i=(1+\\gamma_i)X_i/r" : "Y_i=\\gamma_iX_i/r"], axes, [input, rms, weight]);
      r.model.items.get(out)!.element = (ix) => {
        const gamma = `\\gamma_{${(branchWeights ? ix.slice(-2) : ix.slice(-1)).join(",")}}`;
        return `${zeroCentered ? `(1+${gamma})` : gamma}X[${ix.join(",")}]/r[${ix.slice(0, -1).join(",")}]`;
      };
      return out;
    });
}

/** Positions are supplied by the same media plan as the embedding slots. */
export function qwenRope(r: Recipe, id: string, parent: string, axes: Axis[], c: QwenProfile,
  positions: string, positionAt: (t: number, component: number) => number, stride = 1): Terminal {
  const width = c.rotary, pairs = width / 2, token = axes.find((a) => a.symbol === "t" || a.symbol === "s")!;
  const component = (j: number) => c.vision && j % 3 === 1 && j < 33 ? 1 : c.vision && j % 3 === 2 && j < 30 ? 2 : 0;
  return r.group(id, parent, `${c.vision ? "交错 M-RoPE" : "RoPE"} · 前后半配对 · ${width} 通道`, axes,
    `首 ${width} 通道旋转 · θ=${c.theta} · 其余通道直接传递`, (input) => {
      const frequency = qwenTensor(r, id + "/frequency", id, "通道对频率与位置轴来源", "omega",
        [`\\omega_j=1/${c.theta}^{2j/${width}},\\quad 0\\le j<${pairs}`,
          c.vision ? "a(j)=\\begin{cases}h&j\\bmod3=1,\\ j<33\\\\w&j\\bmod3=2,\\ j<30\\\\t&\\text{其余}\\end{cases}" : "p_t=P+t"],
        [axis("j", pairs, "通道对")], [positions],
        c.vision ? "32 对频率按 11/11/10 分配给时间、高度、宽度。纯文本三条位置轴相同。" : "配置决定频率，运行时决定绝对词位置。");
      r.model.items.get(frequency)!.valueAt = ([j]) => 1 / Math.pow(c.theta, 2 * j / width);
      const coefficients = ["cos", "sin"].map((fn) => {
        const node = qwenTensor(r, id + "/" + fn, id, fn === "cos" ? "余弦系数" : "正弦系数", fn === "cos" ? "C" : "S",
          [`${fn === "cos" ? "C" : "S"}_{t,j}=\\${fn}(p^{a(j)}_t\\omega_j)`],
          [token, axis("j", pairs, "通道对")], [positions, frequency]);
        r.model.items.get(node)!.valueAt = ([t, j]) => Math[fn as "cos" | "sin"](positionAt(t * stride, component(j)) / Math.pow(c.theta, 2 * j / width));
        r.model.items.get(node)!.element = ([t, j]) => `\\${fn}(${positionAt(t * stride, component(j))}/${c.theta}^{${2 * j}/${width}})`;
        return node;
      });
      const out = qwenTensor(r, id + "/rotate", id, "取前后半通道、乘加并放回", "Z_rot",
        [`(u_j,v_j)=(Z_j,Z_{j+${pairs}})`, "u'_j=u_jC_{t,j}-v_jS_{t,j}", "v'_j=v_jC_{t,j}+u_jS_{t,j}"],
        axes, [input, ...coefficients], "系数沿批次和注意力头广播。旋转只改变指定通道对中的数值。");
      r.model.items.get(out)!.element = (ix) => {
        const i = ix.at(-1)!;
        if (i >= width) return `X[${ix.join(",")}]`;
        const j = i % pairs, prefix = ix.slice(0, -1).join(","), t = ix[axes.indexOf(token)];
        return i < pairs ? `X[${prefix},${j}]C_{${t},${j}}-X[${prefix},${j + pairs}]S_{${t},${j}}`
          : `X[${prefix},${j}]S_{${t},${j}}+X[${prefix},${j + pairs}]C_{${t},${j}}`;
      };
      return out;
    }, [positions]);
}
