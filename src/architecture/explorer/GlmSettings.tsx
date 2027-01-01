import type { GlmProfile } from "../models/glm-config";
import { glmMediaPlan, type GlmMedia } from "../mechanisms/glm-vision";
import type { MlaPath } from "../mechanisms/mla";

type Props = {
  profile: GlmProfile;
  media: GlmMedia;
  setMedia: (value: GlmMedia) => void;
  path: MlaPath;
  setPath: (value: MlaPath) => void;
};

export default function GlmSettings({
  profile: c,
  media,
  setMedia,
  path,
  setPath,
}: Props) {
  const plan = glmMediaPlan(media);
  return (
    <section className="tensor-r1-settings" aria-label="GLM 模型设置">
      <h3>
        {c.name} · {c.size}
      </h3>
      <p>{c.summary}</p>
      <p>
        隐藏宽度 {c.hidden}，前 {c.dense} 层使用稠密 SwiGLU。其余层有{" "}
        {c.moe.experts} 个路由专家，每 token 激活 {c.moe.topK} 个，另有 1
        个共享专家。各层和专家的权重分别独立。
      </p>
      {c.style === "gqa" ? (
        <p>
          96 个查询头与 8 个 KV 头，每头 128 通道。首 64 通道使用前后半配对
          RoPE，θ={c.theta}。
          {c.qkNorm
            ? "Query / Key 各头使用 RMSNorm。"
            : "本型号按发布配置直接旋转 Q / K。"}
        </p>
      ) : (
        <>
          <h3>MLA 执行形式</h3>
          <select
            aria-label="MLA 执行形式"
            value={path}
            onChange={(event) => setPath(event.target.value as MlaPath)}
          >
            <option value="absorbed">矩阵吸收 · 压缩缓存</option>
            <option value="explicit">显式 K/V · 等价计算</option>
          </select>
          <p>
            主 KV 潜变量 512 通道
            {c.position
              ? "，另存 64 通道的位置 Key。主注意力与独立索引器使用相邻配对 RoPE。"
              : "。NoPE DSA 按原始 token 位置访问主 KV。"}
          </p>
          {c.id === "glm-5.2" && (
            <p>
              IndexShare 按发布配置复用前一 Full 层的本步 Top-K 位置。主 KV
              缓存和注意力计算仍逐层独立。
            </p>
          )}
        </>
      )}
      {c.style === "hybrid" && (
        <>
          <p>
            KDA 使用 64 头 × 128 通道，4 词短卷积与固定大小 FP32
            递归状态。每四层的第 4 层采用 NoPE DSA，索引 Key 每 4
            词池化，选择最多 512 个池并加入可见尾词。最后一层为 KDA。
          </p>
          <label>
            输入示例
            <select
              aria-label="GLM 输入示例"
              value={media}
              onChange={(event) => setMedia(event.target.value as GlmMedia)}
            >
              <option value="text">纯文本</option>
              <option value="image">文本 + 448×448 图像</option>
              <option value="video">文本 + 2 秒视频</option>
            </select>
          </label>
          {media !== "text" && (
            <p>
              每个 batch 使用固定示例。
              {media === "image"
                ? "单图复制为两个时间槽"
                : "视频以 2 fps 抽取 4 帧，相邻两帧组成时间块"}
              ，产生 {plan.visualTokens} 个视觉特征、{plan.spanTokens}{" "}
              个媒体序列位置。参数 T 表示文本 token
              数。媒体前端在预填充时进入，下一步继承完整序列历史。
            </p>
          )}
        </>
      )}
      <details>
        <summary>版本依据与计算范围</summary>
        <p>
          主图展示教学符号前向和推理状态，采用发布 checkpoint
          的配置。训练方法与附加预测分支在来源资料中说明。
        </p>
        {c.style === "mla" && (
          <p>
            GLM-5 论文列出 80 层，当前发布配置列出 78
            个主干层。本图采用发布配置的 78 层。
          </p>
        )}
        <a href={c.source} target="_blank" rel="noreferrer">
          官方配置 ↗
        </a>
        <br />
        <a href={c.implementation} target="_blank" rel="noreferrer">
          Transformers 参考实现 ↗
        </a>
        <br />
        <a
          href={
            c.style === "gqa"
              ? "https://arxiv.org/abs/2508.06471"
              : "https://arxiv.org/abs/2602.15763"
          }
          target="_blank"
          rel="noreferrer"
        >
          GLM 技术报告 ↗
        </a>
      </details>
    </section>
  );
}
