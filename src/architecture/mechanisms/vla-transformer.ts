import type { Axis } from "../explorer/graph-types";
import { Recipe, axis, type Terminal } from "./recipe";
import { repeatLayers } from "./repeat";
import { qwenTensor as tensor } from "./qwen-ops";

export type VlaBlockSpec = {
  width?: number;
  intermediate?: number;
  heads?: number;
  kvHeads?: number;
  headDim?: number;
  vision?: boolean;
  activation?: "silu" | "gelu";
  mask: string;
  cache?: string;
  time?: string;
  film?: string;
  weights?: string;
  collectCache?: boolean;
};
export function vlaAxes(r: Recipe, length: number, width?: number): Axis[] {
  const axes = [axis("b", r.dims.B, "批次"), axis("t", length, "序列位置")];
  return width === undefined ? axes : [...axes, axis("i", width, "隐藏通道")];
}

/** Select one concrete layer while retaining each side-input dependency when closed. */
export function vlaBlock(r: Recipe, id: string, parent: string, index: number, axes: Axis[], c: VlaBlockSpec): Terminal {
  const dependencies = [c.cache, c.time, c.film, c.weights].filter((value): value is string => !!value);
  const terminal = r.group(id, parent, `第 ${index + 1} 层 · ${c.vision ? "视觉 Transformer" : "注意力与门控前馈"}`, axes,
    c.mask, input => {
      const add = (key: string, title: string, math: string[], sources: string[], outAxes = axes) =>
        tensor(r, id + "/" + key, id, title, key, math, outAxes, sources);
      const parameters = add("weights", "本层投影与归一化参数", ["W_Q,W_K,W_V,W_O,W_{up},W_{down},\\gamma"], c.weights ? [c.weights] : [], []);
      r.model.items.get(parameters)!.role = "权重";
      const x = c.collectCache
        ? add("hidden", "读取本层隐藏状态", ["X=\\operatorname{hidden}(S_{l-1})"], [input]) : input;
      const norm = (key: string, source: string) => {
        const modulation = c.time ? add(key + "Modulation", "时间条件生成缩放、偏移与残差门", ["[s,b,g]=\\operatorname{Linear}(e_t)"], [c.time, parameters], []) : undefined;
        const value = add(key, c.vision ? "LayerNorm" : modulation ? "adaRMSNorm" : "RMSNorm",
          [c.vision ? "N=\\gamma\\odot(X-\\mu)/\\sqrt{\\operatorname{Var}(X)+\\epsilon}+\\beta"
            : modulation ? "N=(1+s)\\odot X/\\operatorname{RMS}(X)+b" : "N=\\gamma\\odot X/\\operatorname{RMS}(X)"],
          [source, parameters, ...(modulation ? [modulation] : [])]);
        return { value, modulation };
      };
      const n1 = norm("norm1", x);
      const headAxes = c.heads && c.headDim ? [
        ...axes.slice(0, 2), axis("h", c.heads, "Query 头"), axis("i", c.headDim, "每头通道"),
      ] : [];
      const q = add("query", "Query 投影与分头", ["Q=\\operatorname{splitHeads}(NW_Q)"], [n1.value, parameters], headAxes);
      const k = add("key", "Key 投影与分头", ["K=\\operatorname{splitHeads}(NW_K)"], [n1.value, parameters], c.kvHeads && c.headDim ? [
        ...axes.slice(0, 2), axis("h", c.kvHeads, "KV 头"), axis("i", c.headDim, "每头通道"),
      ] : headAxes);
      const v = add("value", "Value 投影与分头", ["V=\\operatorname{splitHeads}(NW_V)"], [n1.value, parameters], r.model.items.get(k)!.axes);
      const rotated = c.vision ? undefined : add("rope", "Q、K 的 RoPE 位置旋转", [
        "Q'=\\operatorname{RoPE}(Q,p),\\quad K'=\\operatorname{RoPE}(K,p)",
        "(u,v)\\mapsto(u\\cos\\phi-v\\sin\\phi,\\ v\\cos\\phi+u\\sin\\phi)",
      ], [q, k], headAxes);
      const cached = c.cache ? add("prefixKV", `读取前缀第 ${index + 1} 层的 K/V`, [`(K^p,V^p)=C_{prefix}[${index + 1}]`], [c.cache], []) : undefined;
      const scores = add("scores", "QK 点积与缩放", [cached ? "L=Q'[K^p;K']^\\top/\\sqrt{d_h}" : c.vision ? "L=QK^\\top/\\sqrt{d_h}" : "L=Q'K'^\\top/\\sqrt{d_h}"],
        [...(rotated ? [rotated] : [q, k]), ...(cached ? [cached] : [])], []);
      const mask = add("mask", "可见性掩码", ["M_{t,s}=\\begin{cases}0&\\text{允许读取}\\\\-\\infty&\\text{禁止读取}\\end{cases}"], [x], []);
      r.model.items.get(mask)!.note = c.mask;
      const probabilities = add("softmax", "沿 Key 位置 Softmax", ["A_{t,s}=\\frac{\\exp(L_{t,s}+M_{t,s})}{\\sum_j\\exp(L_{t,j}+M_{t,j})}"], [scores, mask], []);
      const attended = add("weighted", "注意力权重加权 Value", [cached ? "O=A[V^p;V]" : "O=AV"], [probabilities, v, ...(cached ? [cached] : [])], headAxes);
      const projected = add("projection", "合并注意力头并作输出投影", ["Y=\\operatorname{mergeHeads}(O)W_O"], [attended, parameters]);
      let residual = add("residual1", "注意力残差相加", [n1.modulation ? "H=X+g_{attn}\\odot Y" : "H=X+Y"], [x, projected, ...(n1.modulation ? [n1.modulation] : [])]);
      if (c.film) residual = add("film", "FiLM · 语言条件调制视觉特征", ["[\\gamma,\\beta]=[W_\\gamma\\bar E_{lang},W_\\beta\\bar E_{lang}]", "H'=(1+\\gamma)\\odot H+\\beta"], [residual, c.film, parameters]);
      const n2 = norm("norm2", residual);
      const upAxes = c.intermediate ? [...axes.slice(0, 2), axis("j", c.intermediate, "前馈通道")] : [];
      const up = add("up", "前馈上投影", ["U=NW_{up}"], [n2.value, parameters], upAxes);
      const activated = c.vision ? add("activation", "GELU 激活", ["Z=\\operatorname{GELU}(U)"], [up], upAxes) : add("activation", c.activation === "silu" ? "SwiGLU 门控" : "GeGLU 门控",
        [c.activation === "silu" ? "Z=\\operatorname{SiLU}(NW_g)\\odot U" : "Z=\\operatorname{GELU}(NW_g)\\odot U"], [up, n2.value, parameters], upAxes);
      const down = add("down", "前馈下投影", ["F=ZW_{down}"], [activated, parameters]);
      const result = add("residual2", "前馈残差相加", [n2.modulation ? "Y=H+g_{ffn}\\odot F" : "Y=H+F"], [residual, down, ...(n2.modulation ? [n2.modulation] : [])]);
      if (!c.collectCache) return result;
      const bundle = add("cacheCollection", "携带隐藏状态并收集本层 K/V", ["S_l=(Y,C_{1:l})", "C_{1:l}=[C_{1:l-1},(K'_l,V_l)]"], [input, result, rotated ?? k, v], []);
      r.model.items.get(bundle)!.symbolicShape = "(H_l, KV_{1:l})";
      return bundle;
    }, dependencies);
  const symbolic: Record<string, string> = {
    query: "[B,S,H_q,d_h]", key: "[B,S,H_{kv},d_h]", value: "[B,S,H_{kv},d_h]",
    scores: "[B,H_q,S_q,S_k]", mask: "[B,S_q,S_k]", softmax: "[B,H_q,S_q,S_k]",
    weights: "\\{\\theta_l\\}", prefixKV: "(K^p_l,V^p_l)",
  };
  for (const item of r.model.items.values()) {
    if (item.parent !== id || item.children) continue;
    const key = item.id.slice(id.length + 1);
    if (symbolic[key]) item.symbolicShape = symbolic[key];
    else if (axes.length < 2 && !item.symbolicShape) item.symbolicShape = "[B,S,d]";
  }
  if (c.width === undefined) for (const key of [id, terminal.entry, terminal.exit])
    r.model.items.get(key)!.symbolicShape = "[B, S, d_A]";
  return terminal;
}

export function vlaStack(r: Recipe, id: string, parent: string | undefined, title: string,
  axes: Axis[], count: number, selected: number, c: VlaBlockSpec): Terminal {
  const layer = Math.max(1, Math.min(count, Math.floor(selected)));
  const result = repeatLayers(r, id, title, 1, count, layer,
    (layerId, owner, index) => vlaBlock(r, layerId, owner, index, axes, c),
    { parent, dependencies: [c.cache, c.time, c.film, c.weights].filter((x): x is string => !!x), leftLoop: true });
  for (const key of [id, result.entry, result.exit]) r.axes(key, axes);
  if (c.collectCache) {
    for (const key of [result.entry, result.exit]) r.model.items.get(key)!.symbolicShape = "(H, KV_{1:l})";
    r.model.items.get(result.exit)!.note = "循环携带隐藏状态和逐层 K/V，后续动作生成读取与当前专家层对应的前缀 K/V。";
  }
  if (c.width === undefined) for (const key of [id, result.entry, result.exit])
    r.model.items.get(key)!.symbolicShape = "[B, S, d_A]";
  return result;
}
