import { Recipe, axis, type Terminal } from "./recipe";
import type { DeepSeekProfile } from "../models/deepseek-config";

export function partialFrequency(
  theta: number,
  j: number,
  factor: number,
  context: number,
) {
  if (factor === 1) return 1 / Math.pow(theta, (2 * j) / 64);
  const correction = (rotations: number) =>
    (64 * Math.log(context / (2 * Math.PI * rotations))) /
    (2 * Math.log(theta));
  const low = Math.max(0, Math.floor(correction(32))),
    high = Math.min(63, Math.ceil(correction(1)));
  const blend = Math.max(
    0,
    Math.min(1, (j - low) / (high === low ? 0.001 : high - low)),
  );
  return (1 - blend + blend / factor) / Math.pow(theta, (2 * j) / 64);
}

export function partialRope(
  r: Recipe,
  id: string,
  parent: string,
  inputAxes: ReturnType<typeof axis>[],
  c: DeepSeekProfile,
  compressed: boolean,
  inverse = false,
  stride = 1,
): Terminal {
  const theta = compressed ? c.compressedTheta : r.dims.theta;
  const factor = compressed ? c.factor : 1;
  const terminal = r.group(
    id,
    parent,
    inverse ? "输出逆 RoPE · 后 64 通道" : "部分 RoPE · 后 64 通道",
    inputAxes,
    `${inverse ? "按负查询位置旋转" : "相邻通道配对旋转"} · θ=${theta} · YaRN=${factor}`,
    (input) => {
      const token = inputAxes.find(
        (a) => a.symbol === "t" || a.symbol === "s",
      )!;
      const matrix = [token, axis("j", 32, "位置通道对")];
      const params = r.tensor(id + "/config", id, {
        title: "位置频率配置",
        name: "rope_config",
        axes: [],
        math: [
          `\\theta=${theta},\\quad f=${factor}`,
          `L_0=${c.originalContext},\\quad d_r=64`,
        ],
        role: "配置",
      });
      const positionAt = (index: number) =>
        stride === 1 ? (inverse ? -1 : 1) * (r.dims.P + index) : stride * index;
      const positions = r.tensor(id + "/positions", id, {
        title: "词位置或压缩块起点",
        name: "p_rope",
        axes: [token],
        math: [
          stride === 1 ? `p_t=${inverse ? "-" : ""}(P+t)` : `p_s=${stride}s`,
        ],
        role: "运行时位置",
        element: ([t]) => String(positionAt(t)),
        valueAt: ([t]) => positionAt(t),
      });
      const freq = r.tensor(id + "/frequency", id, {
        title: "频率与 YaRN 过渡",
        name: "omega_rope",
        axes: [axis("j", 32, "通道对")],
        math: [
          "\\omega_j=\\frac{1-\\lambda_j+\\lambda_j/f}{\\theta^{2j/64}}",
          `a=\\max(0,\\lfloor\\frac{64\\ln(L_0/(2\\pi\\cdot32))}{2\\ln\\theta}\\rfloor)`,
          "b=\\min(63,\\lceil\\frac{64\\ln(L_0/(2\\pi))}{2\\ln\\theta}\\rceil)",
          "\\lambda_j=\\operatorname{clip}((j-a)/(b-a),0,1)",
        ],
        note: "f=1 时回到基础频率。压缩注意力使用独立频率底数与 65536 的原始上下文。",
      });
      r.link(params, freq);
      r.model.items.get(freq)!.element = ([j]) =>
        `\\frac{1-\\lambda_{${j}}+\\lambda_{${j}}/${factor}}{${theta}^{2\\cdot${j}/64}}`;
      r.model.items.get(freq)!.valueAt = ([j]) =>
        partialFrequency(theta, j, factor, c.originalContext);
      const angle = r.tensor(id + "/angles", id, {
        title: "位置与频率逐项相乘",
        name: "phi_rope",
        axes: matrix,
        math: ["\\phi_{t,j}=p_t\\omega_j"],
        element: ([t, j]) => `${positionAt(t)}\\cdot\\omega_{${j}}`,
        valueAt: ([t, j]) =>
          positionAt(t) * partialFrequency(theta, j, factor, c.originalContext),
      });
      r.link(positions, angle);
      r.link(freq, angle);
      const cosine = r.tensor(id + "/cos", id, {
        title: "逐位置与通道对的余弦系数",
        name: "C_rope",
        axes: matrix,
        math: ["C_{t,j}=\\cos\\phi_{t,j}"],
        element: ([t, j]) => `\\cos(${positionAt(t)}\\cdot\\omega_{${j}})`,
        valueAt: ([t, j]) =>
          Math.cos(
            positionAt(t) *
              partialFrequency(theta, j, factor, c.originalContext),
          ),
      });
      const sine = r.tensor(id + "/sin", id, {
        title: "逐位置与通道对的正弦系数",
        name: "S_rope",
        axes: matrix,
        math: ["S_{t,j}=\\sin\\phi_{t,j}"],
        element: ([t, j]) => `\\sin(${positionAt(t)}\\cdot\\omega_{${j}})`,
        valueAt: ([t, j]) =>
          Math.sin(
            positionAt(t) *
              partialFrequency(theta, j, factor, c.originalContext),
          ),
      });
      r.link(angle, cosine);
      r.link(angle, sine);
      const out = r.tensor(id + "/rotate", id, {
        title: "取通道对、乘加并放回",
        name: "Z_rot",
        axes: inputAxes,
        math: [
          "(u_j,v_j)=(Z_{d-64+2j},Z_{d-64+2j+1})",
          "u'_j=u_jC_j-v_jS_j,\\quad v'_j=v_jC_j+u_jS_j",
          "Y_{d-64+2j}=u'_j,\\quad Y_{d-64+2j+1}=v'_j",
        ],
        note: "前 d−64 个通道直接传递。cos/sin 沿批次、主注意力头广播。逆旋转使用负查询位置。",
      });
      r.model.items.get(out)!.element = (indices) => {
        const width = inputAxes.at(-1)!.size,
          i = indices.at(-1)!,
          start = width - 64;
        if (i < start) return `Z[${indices.join(",")}]`;
        const j = Math.floor((i - start) / 2),
          u = [...indices.slice(0, -1), start + 2 * j],
          v = [...indices.slice(0, -1), start + 2 * j + 1];
        const t =
          indices[
            inputAxes.findIndex((a) => a.symbol === "t" || a.symbol === "s")
          ];
        return (i - start) % 2 === 0
          ? `Z[${u.join(",")}]C_{${t},${j}}-Z[${v.join(",")}]S_{${t},${j}}`
          : `Z[${v.join(",")}]C_{${t},${j}}+Z[${u.join(",")}]S_{${t},${j}}`;
      };
      r.link(input, out);
      r.link(cosine, out);
      r.link(sine, out);
      return out;
    },
  );
  return terminal;
}
