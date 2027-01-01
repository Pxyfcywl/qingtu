import { useState } from "react";
import { routeExperts } from "../mechanisms/routing";
import TensorMath from "./TensorMath";
import type { MoeConfig } from "../models/deepseek-config";
import { r1Moe } from "../mechanisms/deepseek-moe";

export default function RoutingExperiment({
  prefix,
  tokens,
  inspect,
  config = r1Moe,
}: {
  prefix: string;
  tokens: number;
  inspect: (id: string) => void;
  config?: MoeConfig;
}) {
  const [token, setToken] = useState(0),
    [expert, setExpert] = useState(0),
    [affinityOverride, setAffinityOverride] = useState<number>(),
    [bias, setBias] = useState(0);
  const effectiveToken = Math.min(token,tokens-1);
  const affinities = Array.from(
    { length: config.experts },
    (_, e) =>
      0.08 + (0.84 * (1 + Math.sin((e + 1) * 1.71 + (effectiveToken + 1) * 2.13))) / 2,
  );
  if (affinityOverride !== undefined) affinities[expert] = affinityOverride;
  const biases = Array(config.experts).fill(0);
  biases[expert] = bias;
  const result = routeExperts(affinities, biases, config);
  const choose = (e: number) => {
    setExpert(e);
    setAffinityOverride(undefined);
    setBias(0);
  };
  return (
    <section className="tensor-routing-demo" aria-label="MoE 路由示例实验">
      <h3>让一个 token 走一遍路由</h3>
      <p>以下使用示例分数，展示选择与汇合规则。模型权重未载入。</p>
      <div className="tensor-routing-controls">
        <label>
          示例词位置
          <input
            aria-label="路由示例词位置"
            type="number"
            min={0}
            max={tokens - 1}
            value={Math.min(token, tokens - 1)}
            onChange={(e) => {
              setToken(
                Math.max(0, Math.min(tokens - 1, Number(e.target.value))),
              );
              setAffinityOverride(undefined);
              setBias(0);
            }}
          />
        </label>
        <span>选中专家 {expert}</span>
        <label>
          原始亲和分数
          <input
            aria-label="示例亲和分数"
            type="number"
            min={0.001}
              max={config.scoring === "sigmoid" ? 0.999 : 4}
            step={0.01}
            value={Number(affinities[expert].toFixed(3))}
            onChange={(e) => {
              const n = Number(e.target.value);
              if (n > 0 && n < (config.scoring === "sigmoid" ? 1 : 4)) setAffinityOverride(n);
            }}
          />
        </label>
        <label>
          选择修正偏置
          <input
            aria-label="示例选择偏置"
            type="number"
            min={-2}
            max={2}
            step={0.05}
            value={bias}
            onChange={(e) => {
              const n = Number(e.target.value);
              if (Number.isFinite(n) && Math.abs(n) <= 2) setBias(n);
            }}
          />
        </label>
      </div>
      <div className="tensor-routing-groups">
        {result.groupScores.map((score, g) => (
          <div key={g} className={result.groups.includes(g) ? "is-kept" : ""}>
            <header>
              <b>{config.groups === 1 ? "全体专家" : `第 ${g} 组`}</b>
              <span>{config.groups === 1 ? `直接选择 Top-${config.topK}` : `Top2 之和 ${score.toFixed(3)}`}</span>
              <em>{result.groups.includes(g) ? "保留" : "过滤"}</em>
            </header>
            <div>
              {Array.from({ length: config.experts / config.groups }, (_, j) => {
                const e = g * (config.experts / config.groups) + j;
                return (
                  <button
                    key={e}
                    aria-label={`示例专家 ${e}`}
                    aria-pressed={e === expert}
                    className={result.ids.includes(e) ? "is-routed" : ""}
                    title={`专家 ${e} · s=${affinities[e].toFixed(3)} · a=${result.selection[e].toFixed(3)}`}
                    onClick={() => choose(e)}
                  >
                    {e}
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </div>
      <div className="tensor-routing-selected">
        {result.ids.map((e, k) => (
          <button key={e} onClick={() => inspect(`${prefix}/experts/e${e}`)}>
            <b>专家 {e} ↗</b>
            <TensorMath
              latex={`w_{${k}}=${config.routeScale}\\frac{${affinities[e].toFixed(3)}}{${result.ids.map((i) => affinities[i].toFixed(3)).join("+")}}`}
            />
            <strong>{result.coefficients[k].toFixed(3)}</strong>
          </button>
        ))}
      </div>
      <p>
        <TensorMath latex={`\\sum_{k=0}^{${config.topK - 1}}w_k=${config.routeScale}`} />
        。点击专家格子改变它的示例分数与偏置，点击下方选中专家查看其 SwiGLU
        结构。
      </p>
    </section>
  );
}
