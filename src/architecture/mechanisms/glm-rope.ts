import { Recipe, axis, type Terminal } from "./recipe";
import { yarnFrequency } from "./yarn-rope";

export type YarnConfig = { factor: number; betaFast: number; betaSlow: number };

export function glmRope(
  r: Recipe,
  id: string,
  parent: string,
  axes: ReturnType<typeof axis>[],
  theta: number,
  splitHalf: boolean,
  yarn?: YarnConfig,
): Terminal {
  const frequency = (j: number) =>
    yarn
      ? yarnFrequency(theta, j, yarn.factor, yarn)
      : 1 / Math.pow(theta, (2 * j) / 64);
  return r.group(
    id,
    parent,
    `${yarn ? "YaRN RoPE" : "RoPE"} · ${splitHalf ? "前后半" : "相邻"}配对 · 64 通道`,
    axes,
    "首 64 通道旋转，其余通道直接传递",
    (input) => {
      const token = axes.find((a) => a.symbol === "t")!,
        matrix = [token, axis("j", 32, "位置通道对")];
      const config = r.tensor(id + "/config", id, {
        title: "位置与频率来源",
        name: "rope_config",
        axes: [],
        math: [
          `\\theta=${theta},\\quad d_r=64`,
          `P=${r.dims.P},\\quad p_t=P+t`,
        ],
        role: "配置与运行时",
      });
      if (yarn)
        r.model.items
          .get(config)!
          .math!.push(
            `f=${yarn.factor},\\quad\\beta_f=${yarn.betaFast},\\quad\\beta_s=${yarn.betaSlow}`,
            "L_0=4096",
          );
      const freq = r.tensor(id + "/frequency", id, {
        title: "每个通道对的频率",
        name: "omega",
        axes: [axis("j", 32, "通道对")],
        math: yarn
          ? [
              "\\ell=\\max(0,\\lfloor64\\ln(4096/(2\\pi\\beta_f))/(2\\ln\\theta)\\rfloor)",
              "u=\\min(63,\\lceil64\\ln(4096/(2\\pi\\beta_s))/(2\\ln\\theta)\\rceil)",
              "\\rho_j=\\operatorname{clip}((j-\\ell)/\\max(u-\\ell,0.001),0,1)",
              "\\omega_j=(1-\\rho_j+\\rho_j/f)/\\theta^{2j/64}",
            ]
          : ["\\omega_j=1/\\theta^{2j/64}"],
        element: ([j]) =>
          yarn
            ? `(1-\\rho_{${j}}+\\rho_{${j}}/${yarn.factor})/${theta}^{${2 * j}/64}`
            : `1/${theta}^{${2 * j}/64}`,
        valueAt: ([j]) => frequency(j),
        note: yarn
          ? "依据频率底数、扩展倍数与两个转数边界形成混合频率。此型号 mscale 与 mscale_all_dim 均为 1，cos/sin 的幅度比为 1。"
          : undefined,
      });
      r.link(config, freq);
      const angle = r.tensor(id + "/angles", id, {
        title: "词位置与频率相乘",
        name: "phi",
        axes: matrix,
        math: ["\\phi_{t,j}=(P+t)\\omega_j"],
        element: ([t, j]) => `${r.dims.P + t}\\cdot\\omega_{${j}}`,
        valueAt: ([t, j]) => (r.dims.P + t) * frequency(j),
      });
      r.link(config, angle);
      r.link(freq, angle);
      const coefficients = ["cos", "sin"].map((fn) => {
        const item = r.tensor(`${id}/${fn}`, id, {
          title: fn === "cos" ? "余弦系数" : "正弦系数",
          name: fn === "cos" ? "C" : "S",
          axes: matrix,
          math: [`${fn === "cos" ? "C" : "S"}_{t,j}=\\${fn}\\phi_{t,j}`],
          element: ([t, j]) => `\\${fn}((${r.dims.P}+${t})\\omega_{${j}})`,
          valueAt: ([t, j]) =>
            Math[fn as "cos" | "sin"]((r.dims.P + t) * frequency(j)),
        });
        r.link(angle, item);
        return item;
      });
      const out = r.tensor(id + "/rotate", id, {
        title: "取通道对、乘加并放回",
        name: "Z_rot",
        axes,
        math: [
          splitHalf
            ? "(u_j,v_j)=(Z_j,Z_{j+32})"
            : "(u_j,v_j)=(Z_{2j},Z_{2j+1})",
          "u'_j=u_jC_{t,j}-v_jS_{t,j}",
          "v'_j=v_jC_{t,j}+u_jS_{t,j}",
          "Z'_{j}=u'_j,\\quad Z'_{j+32}=v'_j",
        ],
        note: splitHalf
          ? "64 个位置通道以 (0,32)、(1,33)… 配对，系数沿前后半重复。"
          : "首 64 通道按 (0,1)、(2,3)… 取输入对。参考实现将旋转结果先排全部第一分量，再排全部第二分量。",
        element: (ix) => {
          const i = ix.at(-1)!;
          if (i >= 64) return `Z[${ix.join(",")}]`;
          const j = i % 32,
            a = splitHalf ? j : 2 * j,
            b = splitHalf ? j + 32 : 2 * j + 1,
            t = ix[axes.findIndex((a) => a.symbol === "t")],
            prefix = ix.slice(0, -1).join(",");
          return i < 32
            ? `Z[${prefix},${a}]C_{${t},${j}}-Z[${prefix},${b}]S_{${t},${j}}`
            : `Z[${prefix},${b}]C_{${t},${j}}+Z[${prefix},${a}]S_{${t},${j}}`;
        },
      });
      r.link(input, out);
      coefficients.forEach((source) => r.link(source, out));
      return out;
    },
  );
}
