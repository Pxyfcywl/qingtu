import { ArrowLeft, ArrowUpRight, Code2, Sigma } from 'lucide-react';
import CodeBlock from '../CodeBlock';
import Formula from '../Formula';
import type { DsparkModelPreset } from '../../domain/dspark-cases';
import type { DsparkTensorItem, DsparkTensorModel } from '../../domain/dspark-graph';

export interface DsparkDetailPageProps {
  model: DsparkTensorModel;
  item: DsparkTensorItem;
  preset: DsparkModelPreset;
  onJumpToItem: (id: string) => void;
  onBackToCanvas: () => void;
}

export default function DsparkInspector({
  model,
  item,
  preset,
  onJumpToItem,
  onBackToCanvas,
}: DsparkDetailPageProps) {
  const upstreamIds = [
    ...new Set(
      model.links
        .filter((l) => !l.isCycleBack && l.target === item.id)
        .map((l) => l.source)
    ),
  ];
  const downstreamIds = [
    ...new Set(
      model.links
        .filter((l) => !l.isCycleBack && l.source === item.id)
        .map((l) => l.target)
    ),
  ];

  return (
    <div className="dspark-detail-page" aria-label="张量与源码详情页">
      <div className="detail-page-bar">
        <button type="button" className="detail-back-btn" onClick={onBackToCanvas}>
          <ArrowLeft size={15} />
          <span>返回架构图</span>
        </button>

        <div className="detail-node-heading">
          <span>{item.role}</span>
          <strong>{item.title}</strong>
          <code>{item.tensorName}</code>
        </div>

        <span className="detail-shape-pill">
          <Formula latex={item.shapeLatex} inline />
        </span>
      </div>

      <div className="detail-page-scroll">
        <div className="detail-page-container">
          <section className="detail-card-panel">
            <div className="detail-panel-head">
              <h3>
                <Sigma size={15} /> 数学公式与维度绑定 ({preset.label})
              </h3>
            </div>

            <div className="spacious-formulas">
              {item.mathLatex.map((f, idx) => (
                <div key={idx} className="spacious-formula-box">
                  <Formula latex={f} />
                </div>
              ))}
            </div>

            {item.insight && <p className="detail-insight-banner">{item.insight}</p>}

            {item.source.bindings.length > 0 && (
              <table className="spacious-table">
                <thead>
                  <tr>
                    <th>张量 / 参数</th>
                    <th>配置形状</th>
                    <th>结构说明</th>
                  </tr>
                </thead>
                <tbody>
                  {item.source.bindings.map((b, idx) => (
                    <tr key={idx}>
                      <td>
                        <code>{b.symbol}</code>
                      </td>
                      <td>
                        <code>{b.shape}</code>
                      </td>
                      <td>{b.meaning}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>

          <section className="detail-card-panel">
            <div className="detail-panel-head">
              <h3>
                <Code2 size={15} /> DeepSpec 对应源码实现
              </h3>
            </div>
            <div className="source-meta-bar is-large">
              <code>{item.source.file}</code>
              <span>{item.source.symbol}</span>
            </div>
            <CodeBlock code={item.source.snippet} language="python" />
          </section>

          {(upstreamIds.length > 0 || downstreamIds.length > 0) && (
            <section className="detail-card-panel">
              <div className="detail-rel-grid">
                <div>
                  <h4>直接输入来源</h4>
                  {upstreamIds.length === 0 ? (
                    <p className="rel-empty">顶层输入 / 参数源</p>
                  ) : (
                    <div className="rel-btn-list">
                      {upstreamIds.map((uid) => {
                        const u = model.items.get(uid);
                        if (!u) return null;
                        return (
                          <button key={uid} type="button" onClick={() => onJumpToItem(uid)}>
                            <code>{u.tensorName}</code>
                            <span>{u.title}</span>
                            <ArrowUpRight size={13} />
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>

                <div>
                  <h4>后续流向去处</h4>
                  {downstreamIds.length === 0 ? (
                    <p className="rel-empty">当前链路终端输出</p>
                  ) : (
                    <div className="rel-btn-list">
                      {downstreamIds.map((did) => {
                        const d = model.items.get(did);
                        if (!d) return null;
                        return (
                          <button key={did} type="button" onClick={() => onJumpToItem(did)}>
                            <code>{d.tensorName}</code>
                            <span>{d.title}</span>
                            <ArrowUpRight size={13} />
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            </section>
          )}
        </div>
      </div>
    </div>
  );
}
