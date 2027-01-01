import type { QwenProfile } from "../models/qwen-config";
import { qwenMediaPlan, type QwenMedia } from "../mechanisms/qwen-vision";

type Props = { profile: QwenProfile; media: QwenMedia; setMedia: (media: QwenMedia) => void };
export default function QwenSettings({ profile: c, media, setMedia }: Props) {
  const plan = qwenMediaPlan(media);
  return <section className="tensor-r1-settings" aria-label="Qwen 模型设置">
    <h3>{c.name}</h3>
    <p>{c.layers} 层，隐藏宽度 {c.hidden}。{c.heads} 个 Query 头，{c.kvHeads} 个 KV 头，每头 {c.headDim} 通道。Q/K 按每头通道归一化。</p>
    <p>{c.hybrid ? `每四层由三层 Gated DeltaNet 和一层${c.qsa ? " QSA" : " Gated GQA"}组成。` : "每层包含 GQA 与前馈，各带一条残差。"}使用循环层号查看具体层的机制与独立权重。</p>
    {c.hybrid && <p>递归层有 {c.linearKeyHeads} 个 Q/K 头和 {c.linearValueHeads} 个 Value 头，状态为每头 {c.linearKeyDim}×{c.linearValueDim}。短卷积核宽 {c.convKernel}，输出使用 {c.linearGate === "sigmoid" ? "Sigmoid" : "SiLU"} 门。注意力层使用逐通道 Sigmoid 输出门。</p>}
    {c.experts ? <p>{c.experts} 个路由专家，每 token 选 {c.topK} 个，中间宽度 {c.expertWidth}。{c.sharedWidth ? `另有一个中间宽度 ${c.sharedWidth} 的门控共享专家。` : ""}专家集合共用一个可展开模板，各专家参数独立。Softmax 路由的选中概率再次归一化。</p> : <p>稠密 SwiGLU 中间宽度 {c.ffnWidth}。</p>}
    <p>位置旋转覆盖首 {c.rotary} 通道，以前后半配对，θ={c.theta}。{c.tied ? "词嵌入与输出头共享同一参数。" : "词嵌入与输出头分别拥有独立参数。"}</p>
    {c.qsa > 0 && <>
      <p>QSA 索引器将完整四词块先求均值，再归一化与旋转。每词最多选择 512 块，并保留当前未满块内的因果位置。原始 K/V、块索引和未满块尾部分别交接。</p>
      <p>四分支 Gated Residual 使用逐通道读取门与每分支标量写入门。第 2 层额外注入二元 / 三元 n-gram 查表特征，保存两词历史及九词膨胀卷积缓冲。输出端经门控读取汇为单分支。</p>
      <p>125B 主模型、约 51B n-gram 表与约 4B MTP 分别计量。本版展开主模型前向。</p>
    </>}
    {c.vision && <><h3>媒体预填充示例</h3>
      <select aria-label="Qwen 输入示例" value={media} onChange={(e) => setMedia(e.target.value as QwenMedia)}>
        <option value="text">纯文本</option><option value="image">文本 + 256×256 图像</option><option value="video">文本 + 2 秒视频 / 4 帧</option>
      </select>
      {media !== "text" && <p>每 batch 一个固定示例，{plan.visualTokens} 个视觉特征，{plan.spanTokens} 个媒体序列位置。参数 T 表示文本 token 数。图像复制为两帧，视频按 2 fps 预抽样。27 层视觉编码后每 2×2 patch 合并，再替换语言媒体槽位。</p>}
      <p>交错 M-RoPE 使用 11/11/10 对时间、高度、宽度频率。媒体完整序列长度与 RoPE 坐标偏移分别交给后续解码。</p>
    </>}
    <details><summary>版本依据与计算范围</summary>
      <p>按官方 checkpoint 配置、技术报告和公开实现核对。权重使用符号，图像与视频采用固定无填充示例。上下文配置 {c.context}。</p>
      <a href={`https://huggingface.co/Qwen/${c.repository}/blob/${c.revision}/config.json`} target="_blank" rel="noreferrer">官方固定版本配置 ↗</a><br/>
      <a href={c.qsa ? "https://github.com/QwenLM/Qwen3.8-Flash-Next" : c.hybrid ? "https://qwen.ai/blog?id=qwen3-next" : "https://arxiv.org/abs/2505.09388"} target="_blank" rel="noreferrer">系列架构说明 ↗</a><br/>
      {c.hybrid && <a href="https://arxiv.org/abs/2412.06464" target="_blank" rel="noreferrer">Gated DeltaNet 机制论文 ↗</a>}
    </details>
  </section>;
}
