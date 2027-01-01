import type { TensorItem } from "./graph-types";
import TensorMath from "./TensorMath";

export default function EndpointPreview({ item }: { item: TensorItem }) {
  const { B, T } = item.context.dims;
  const batches = Array.from({ length: Math.min(B, 2) }, (_, b) => b);
  const tokens = Array.from({ length: Math.min(T, 4) }, (_, t) => t);
  if (item.endpoint === "actions") {
    const horizon = item.axes.find(a => a.symbol === "h")?.size ?? 1;
    const channels = item.axes.find(a => a.symbol === "a")?.size ?? 1;
    return <div className="tensor-endpoint-preview" aria-label="机器人动作块">
      <p><b>{horizon}</b> 个动作时间步 × <b>{channels}</b> 维控制量</p>
      <TensorMath latex={`a_{k:k+H}\\in\\mathbb R^{${B}\\times${horizon}\\times${channels}}`}/>
      <p>交给机器人控制器执行，再获取下一轮观察。</p>
    </div>;
  }
  if (item.endpoint === "tokens")
    return (
      <div
        className="tensor-endpoint-preview"
        aria-label="输入批次与 token 排列"
      >
        <p>
          <b>{B}</b> 组序列 <span>×</span> 每组 <b>{T}</b> 个 token
        </p>
        <div className="tensor-token-batches">
          {batches.map((b) => (
            <div key={b}>
              <span className="tensor-batch-label">
                序列 {b + 1}
                <small>b={b}</small>
              </span>
              <div>
                {tokens.map((t) => (
                  <span
                    className="tensor-token-pill"
                    key={t}
                    title={`token 编号 I[${b},${t}]`}
                  >
                    <TensorMath latex={`I_{${b},${t}}`} />
                    <small>t={t}</small>
                  </span>
                ))}
                {T > 4 && <span className="tensor-token-more">…</span>}
              </div>
            </div>
          ))}
        </div>
        {B > 2 && (
          <small className="tensor-endpoint-more">… 共 {B} 组序列</small>
        )}
      </div>
    );
  const vocabulary = item.axes.at(-1)?.size ?? 0;
  return (
    <div
      className="tensor-endpoint-preview tensor-logits-preview"
      aria-label="每个 token 的词表分数向量"
    >
      <p>
        每个词位置 <span>→</span> <b>{vocabulary.toLocaleString("en-US")}</b>{" "}
        个词表分数
      </p>
      <div className="tensor-logits-batches">
        {batches.map((b) => (
          <div key={b}>
            <span className="tensor-batch-label">
              序列 {b + 1}
              <small>b={b}</small>
            </span>
            {tokens.slice(0, 3).map((t) => (
              <div className="tensor-logits-row" key={t}>
                <span>t={t}</span>
                <div>
                  <TensorMath
                    latex={String.raw`[\ell_{${b},${t},0},\ \ell_{${b},${t},1},\ \ldots]`}
                  />
                </div>
              </div>
            ))}
            {T > 3 && <small>… 共 {T} 个词位置</small>}
          </div>
        ))}
      </div>
      {B > 2 && <small className="tensor-endpoint-more">… 共 {B} 组序列</small>}
    </div>
  );
}
