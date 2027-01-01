import type { KimiProfile } from "../models/kimi-config";
import { kimiMediaPlan, type KimiMedia } from "../mechanisms/kimi-vision";
import type { MlaPath } from "../mechanisms/mla";

type Props = {
  profile: KimiProfile;
  path: MlaPath;
  setPath: (path: MlaPath) => void;
  media: KimiMedia;
  setMedia: (media: KimiMedia) => void;
};
export default function KimiSettings({
  profile: c,
  path,
  setPath,
  media,
  setMedia,
}: Props) {
  const plan = kimiMediaPlan(c, media);
  return (
    <section className="tensor-r1-settings" aria-label="Kimi 模型设置">
      <h3>
        {c.name} · {c.size}
      </h3>
      <p>
        {c.layers} 层，隐藏宽度 {c.hidden}。前 {c.dense} 层为稠密前馈，其余层有{" "}
        {c.moe.experts} 个路由专家，每 token 激活 {c.moe.topK} 个，另有{" "}
        {c.moe.sharedExperts} 个共享专家。
      </p>
      <h3>MLA 执行形式</h3>
      <select
        aria-label="MLA 执行形式"
        value={path}
        onChange={(e) => setPath(e.target.value as MlaPath)}
      >
        <option value="absorbed">矩阵吸收 · 压缩缓存</option>
        <option value="explicit">显式 K/V · 等价计算</option>
      </select>
      <p>
        MLA 的查询头宽为 128+64，Value 头宽 128。压缩缓存包含 512 通道潜变量与
        64 通道共享 Key 分支。各层使用独立权重与推理状态。
      </p>
      {c.kind === "classic" ? (
        <p>
          位置分支使用 θ={c.attention.theta} 的
          YaRN，相邻输入通道配对并按参考实现重排输出。扩展倍数 {c.yarn?.factor}
          ，β_fast={c.yarn?.betaFast}，β_slow={c.yarn?.betaSlow}。
        </p>
      ) : (
        <p>
          NoPE MLA 保留 64 通道的原始共享 Key 分支。KDA 占{" "}
          {c.layerTypes.filter((type) => type === "kda").length} 层，采用{" "}
          {c.kdaHeads} 头 × 128、4 词短卷积与 FP32
          递归状态。最后一层采用全注意力。
        </p>
      )}
      {c.kind === "k3" && (
        <>
          <p>
            Attention Residuals 每 {c.attnResBlockSize}{" "}
            层保存一个完整块，在深度方向对完整块与当前块前缀打分、softmax
            并汇聚。输入层与输出层分别展示对应的深度状态。
          </p>
          <p>
            LatentMoE 在 {c.moe.latentWidth} 通道空间执行路由专家，混合结果先
            RMSNorm 再升回 {c.hidden}
            。路由分数读取完整隐藏状态，共享专家在完整隐藏宽度计算。SiTU 使用
            β=4，线性分支使用 25·tanh(u/25)。
          </p>
          <p>
            注意力输出在最终投影之前使用逐通道 Sigmoid 门。K3.1 Pro
            的全注意力层另有 32 头 DSA，选择最多 2048 个原始词位置。
          </p>
        </>
      )}
      {c.vision && (
        <>
          <h3>媒体预填充示例</h3>
          <select
            aria-label="Kimi 输入示例"
            value={media}
            onChange={(e) => setMedia(e.target.value as KimiMedia)}
          >
            <option value="text">纯文本</option>
            <option value="image">文本 + 448×448 图像</option>
            {c.kind !== "k3" && <option value="video">文本 + 2 秒视频</option>}
          </select>
          {media !== "text" && (
            <p>
              每 batch 使用一个固定媒体示例，{plan.frames} 帧、
              {plan.visualTokens} 个视觉特征、{plan.spanTokens}{" "}
              个媒体序列位置。参数 T 表示文本 token
              数。完整序列长度参与下一步历史。
            </p>
          )}
          {c.kind === "k3" && (
            <p>
              MoonViT-V2
              按已公开的图像处理器接入。官方报告描述图像和视频架构，当前
              checkpoint 处理器与 SGLang K3 输入入口提供图像路径。
            </p>
          )}
        </>
      )}
      <details>
        <summary>版本依据与计算范围</summary>
        <p>
          模型按官方 checkpoint
          配置、论文和公开推理实现组织。图中权重使用符号，媒体采用固定示例。
        </p>
        <a href={c.source} target="_blank" rel="noreferrer">
          官方模型配置 ↗
        </a>
        <br />
        <a
          href={`https://huggingface.co/moonshotai/${c.repository}/tree/main`}
          target="_blank"
          rel="noreferrer"
        >
          官方处理器与参考代码 ↗
        </a>
      </details>
    </section>
  );
}
