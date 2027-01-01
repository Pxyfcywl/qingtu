import type { VlaProfile } from "../models/vla-config";

export default function VlaSettings({ profile: c }: { profile: VlaProfile }) {
  return <section className="tensor-r1-settings" aria-label="VLA 模型设置">
    <h3>{c.name} · 视觉语言动作模型</h3>
    <p>{c.availability}</p>
    <p>本例 {c.cameras} 路相机，图像 {c.imageSize}×{c.imageSize}，动作块 {c.horizon} 步 × {c.actionDim} 维。</p>
    <p>{c.method === "flow" ? `${c.steps} 步 Flow Matching 连续动作去噪，各步共享专家参数。`
      : c.method === "fast" ? "FAST 自回归动作 token 经 BPE 解码和逆 DCT 还原动作块，遇 EOS 结束。"
      : c.method === "tokens" ? "首个动作 token 使用前缀末态，后续 token 逐个解码，再还原离散动作区间中心。"
      : "动作查询在一次前向中并行计算，由 MLP ResNet 回归连续动作块。"}</p>
    {c.film && <p>OFT+ 的语言嵌入经 FiLM 调制视觉 Transformer 的注意力残差，随后进入视觉前馈。</p>}
    {c.memory && <p>MEM 压缩历史视觉帧，历史本体状态经连续投影进入前缀。子目标图像和元数据一起作为上下文，RTC 衔接上一轮待执行动作。</p>}
    {c.recap && <p>π*₀.₆ 的基础架构与 π₀.₆ 一致，RECAP 训练引入优势条件。图中展示推理使用的正优势 token，价值函数用于训练标签生成。</p>}
    <h3>资料与绘图范围</h3>
    <p>{c.scope}</p>
    {c.sources.map(source => <p key={source.url}><a href={source.url} target="_blank" rel="noreferrer">{source.title} ↗</a></p>)}
  </section>;
}
