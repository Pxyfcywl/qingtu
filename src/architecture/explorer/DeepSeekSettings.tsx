import type { DeepSeekProfile } from "../models/deepseek-config";
import type { MlaPath } from "../mechanisms/mla";
import { imagePlan } from "../mechanisms/deepseek-vision";
import R1Settings from "./R1Settings";

type Props = {
  profile?: DeepSeekProfile;
  path: MlaPath;
  factor: number;
  expert: number;
  setPath: (value: MlaPath) => void;
  setFactor: (value: number) => void;
  setExpert: (value: number) => void;
  includeImage: boolean;
  setIncludeImage: (value: boolean) => void;
  imageWidth: number;
  imageHeight: number;
  setImageWidth: (value: number) => void;
  setImageHeight: (value: number) => void;
};
export default function DeepSeekSettings(props: Props) {
  const c = props.profile;
  if (!c) return <R1Settings {...props} />;
  const classic = c.family === "v3" || c.family === "v32";
  const image = imagePlan(props.imageWidth, props.imageHeight);
  return (
    <section className="tensor-r1-settings" aria-label="DeepSeek 模型设置">
      <h3>
        {c.name} · {c.size}
      </h3>
      <p>{c.summary}</p>
      <p>
        隐藏宽度 {c.hidden}，{c.heads} 个注意力头。路由专家 {c.moe.experts}{" "}
        个，每 token 激活 {c.moe.topK} 个，另有 1 个共享专家。
      </p>
      <p>
        同构专家共用一个展开模板。维度 {c.hidden} → {c.moe.expertWidth} →{" "}
        {c.hidden}，各层及各专家分别拥有独立权重。
      </p>
      {classic && (
        <>
          <h3>MLA 执行形式</h3>
          <select
            aria-label="MLA 执行形式"
            value={props.path}
            onChange={(event) => props.setPath(event.target.value as MlaPath)}
          >
            <option value="absorbed">矩阵吸收 · 压缩缓存</option>
            <option value="explicit">显式 K/V · 等价计算</option>
          </select>
          <label>
            YaRN 扩展倍数
            <input
              aria-label="YaRN 扩展倍数"
              type="number"
              min={1}
              max={1000}
              value={props.factor}
              onChange={(event) => {
                const value = Number(event.target.value);
                if (Number.isFinite(value) && value >= 1 && value <= 1000)
                  props.setFactor(value);
              }}
            />
          </label>
          {c.family === "v32" && (
            <p>
              DSA 使用 64 个 128 维索引头，每查询选择最多 2048
              个因果键位置。索引 Key 有独立缓存，前 64 通道采用前后半 RoPE
              配对。
            </p>
          )}
        </>
      )}
      {!classic && (
        <>
          <p>
            主注意力共享 K=V，头宽 512，后 64 通道参与 RoPE。压缩注意力使用
            θ=160000、YaRN 16 倍和 65536 原始上下文，窗口为 128。
          </p>
          {c.family === "v4" ? (
            <p>
              第 1–3 层使用 Hash 路由，后续层按 SqrtSoftplus
              分数选专家。切换循环内层号，可查看各层的 SWA、CSA 4 倍压缩或 HCA
              128 倍压缩配置。
            </p>
          ) : (
            <>
              <p>
                界面层号从 1 开始。主 KV 所有者为第 3、9、15、21
                层。索引结果来源为第 3、9、15、21、25、29、33、37 层，间隔层按
                Full、Reindex、Reuse 配置读取共享状态。
              </p>
              <label>
                <input
                  aria-label="启用图像输入示例"
                  type="checkbox"
                  checked={props.includeImage}
                  onChange={(event) =>
                    props.setIncludeImage(event.target.checked)
                  }
                />
                图像预填充示例
              </label>
              {(
                [
                  ["宽", props.imageWidth, props.setImageWidth],
                  ["高", props.imageHeight, props.setImageHeight],
                ] as const
              ).map(([label, value, setter]) => (
                <label key={label}>
                  原图{label}
                  <input
                    aria-label={`示例图像${label}`}
                    type="number"
                    min={14}
                    max={8192}
                    value={value}
                    onChange={(event) => {
                      const n = Number(event.target.value);
                      if (Number.isInteger(n) && n >= 14 && n <= 8192)
                        setter(n);
                    }}
                  />
                </label>
              ))}
              <p>
                示例每个 batch 一张图像，预处理为 {image.width}×{image.height}，
                {image.patchH}×{image.patchW} 个 patch，产生{" "}
                {image.visualTokens} 个视觉特征与 {image.spanTokens}{" "}
                个序列位置。T 按完整合并序列计数，参数实验中的 T
                表示文本词数。图像只在预填充时进入。
              </p>
              <p>
                Engram 位于第 2、15 层，图像位置跳过条件记忆。Single-Pass mHC
                把混合系数传给下一子层。SWA Bounded Replay
                用于恢复近期窗口状态，图中缓存状态按持续推理表达。
              </p>
            </>
          )}
        </>
      )}
      <details>
        <summary>版本依据与计算范围</summary>
        <p>
          教学图展示主干前向与缓存关系，权重使用符号。MTP、DSpark
          属于独立预测分支，本版主图覆盖自回归主干。
        </p>
        <a href={c.source} target="_blank" rel="noreferrer">
          官方配置 ↗
        </a>
        <br />
        <a href={c.implementation} target="_blank" rel="noreferrer">
          官方推理实现 ↗
        </a>
      </details>
    </section>
  );
}
