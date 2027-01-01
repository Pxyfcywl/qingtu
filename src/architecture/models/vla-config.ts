import { id, makePart, type ArchitectureDocument } from "../model";
import { teaching, type Dimensions } from "../computation/types";

export type VlaProfile = {
  id: string;
  name: string;
  family: "pi" | "openvla";
  method: "flow" | "fast" | "tokens" | "regression";
  backbone: string;
  hidden: number;
  layers: number;
  expertWidth?: number;
  horizon: number;
  actionDim: number;
  stateDim: number;
  cameras: number;
  imageSize: number;
  steps: number;
  fusedVision?: boolean;
  film?: boolean;
  adaptive?: boolean;
  hierarchy?: boolean;
  gemma3?: boolean;
  recap?: boolean;
  memory?: boolean;
  availability: string;
  scope: string;
  sources: { title: string; url: string }[];
};
const openpi = "https://github.com/Physical-Intelligence/openpi/tree/215abfb217dbac7d5f1273282331b9b1866c0479";
const openvla = "https://github.com/openvla/openvla/tree/c8f03f48af692657d3060c19588038c7220e9af9";
const oft = "https://github.com/moojink/openvla-oft/tree/e4287e94541f459edc4feabc4e181f537cd569a8";
const piBase = {
  family: "pi", method: "flow", backbone: "PaliGemma · Gemma 2B", hidden: 2048, layers: 18,
  expertWidth: 1024, horizon: 50, actionDim: 32, stateDim: 32, cameras: 3, imageSize: 224, steps: 10,
  availability: "公开源码与基础权重",
  scope: "按固定版本 openpi 的连续动作推理路径展开。32 维为模型补齐宽度，机器人适配器选取实际控制维度。",
} as const;
const piNew = {
  ...piBase, backbone: "Gemma3 4B 初始化骨干", hidden: 2560, layers: 34,
  expertWidth: undefined, cameras: 3, imageSize: 448, actionDim: 14, stateDim: 14, steps: 5,
  adaptive: true, hierarchy: true, gemma3: true, availability: "公开论文／模型卡",
  scope: "按公开架构绘制。动作专家约 860M，其通道宽度与逐层参数使用符号 d_A。14 维与三路摄像头为双臂运行时示例。内部 VLM 保留公开模型卡粒度。",
} as const;
const ovBase = {
  family: "openvla", method: "tokens", backbone: "Llama 2 · 7B", hidden: 4096, layers: 32,
  horizon: 1, actionDim: 7, stateDim: 0, cameras: 1, imageSize: 224, steps: 7,
  fusedVision: true, availability: "公开源码与权重",
  scope: "原版 OpenVLA 的单图像与语言输入，按七维动作逐 token 解码。动作统计量由所选机器人数据集提供。",
} as const;
export const vlaProfiles: VlaProfile[] = [
  { ...piBase, id: "pi0", name: "π₀", sources: [
    { title: "π₀ 官方架构与论文", url: "https://www.pi.website/blog/pi0" },
    { title: "openpi 固定版本源码与基础权重清单", url: openpi },
  ] },
  { ...piBase, id: "pi0-fast", name: "π₀-FAST", method: "fast", horizon: 32, steps: 256,
    scope: "按 openpi 的 π₀-FAST 默认配置展示。自回归生成可变长动作 token，最多 256 个，EOS 提前结束。经 BPE 解码与逆 DCT 还原 32×32 动作块。",
    sources: [{ title: "FAST 动作分词论文与说明", url: "https://www.pi.website/research/fast" }, { title: "openpi 固定版本源码", url: openpi }] },
  { ...piBase, id: "pi05", name: "π₀.₅", adaptive: true, hierarchy: true,
    scope: "主图采用公开 openpi 的知识隔离版本连续动作头。状态离散化进文本前缀，时间经 adaRMSNorm 注入。高层子任务作为上下文输入，论文中的高层生成过程单列说明。",
    sources: [{ title: "π₀.₅ 官方论文与高低层控制", url: "https://www.pi.website/blog/pi05" }, { title: "openpi 固定版本实现", url: openpi }, { title: "Knowledge Insulation", url: "https://www.pi.website/research/knowledge_insulation" }] },
  { ...piNew, id: "pi06", name: "π₀.₆", sources: [
    { title: "π₀.₆ 官方模型卡", url: "https://website.pi-asset.com/pi06star/PI06_model_card.pdf" },
    { title: "π₀.₆ 与 RECAP 官方说明", url: "https://www.pi.website/blog/pistar06" },
  ] },
  { ...piNew, id: "pi06-star", name: "π*₀.₆", recap: true, sources: [
    { title: "π*₀.₆ 官方论文与 RECAP", url: "https://www.pi.website/blog/pistar06" },
    { title: "基础 π₀.₆ 模型卡", url: "https://website.pi-asset.com/pi06star/PI06_model_card.pdf" },
  ] },
  { ...piNew, id: "pi07", name: "π₀.₇", memory: true,
    scope: "按 π₀.₇ 论文图 2、VI-B 与附录 B 展示。包括 MEM 历史视觉压缩、连续历史状态投影、子目标图像和元数据上下文。MEM 内部及 860M 专家使用论文公开的模块粒度。专家通道宽度与头数未公开，以符号 d_A 表示。实时动作块读取上一轮待执行动作。",
    sources: [{ title: "π₀.₇ 官方论文、架构与推理流程", url: "https://www.pi.website/blog/pi07" }, { title: "MEM 记忆系统", url: "https://www.pi.website/research/memory" }] },
  { ...ovBase, id: "openvla-v01-7b", name: "OpenVLA-v0.1 · 7B", backbone: "Vicuna v1.5 · 7B", fusedVision: false, availability: "公开源码与历史模型说明",
    sources: [{ title: "官方初版与正式版差异及权重入口", url: openvla }] },
  { ...ovBase, id: "openvla-7b", name: "OpenVLA · 7B", sources: [
    { title: "OpenVLA 论文与架构", url: "https://openvla.github.io/" }, { title: "官方固定版本源码", url: openvla },
    { title: "官方 checkpoint 配置", url: "https://huggingface.co/openvla/openvla-7b/blob/main/config.json" },
  ] },
  { ...ovBase, id: "openvla-oft", name: "OpenVLA-OFT · 7B", method: "regression", horizon: 8, stateDim: 8, cameras: 2, steps: 1,
    scope: "采用官方 LIBERO 双相机加本体状态设置。一次前向并行预测 8×7 连续动作块，以 L1 目标训练 MLP ResNet 动作头。",
    sources: [{ title: "OFT 官方论文与架构", url: "https://openvla-oft.github.io/" }, { title: "OFT 固定版本源码与任务配置", url: oft }] },
  { ...ovBase, id: "openvla-oft-plus", name: "OpenVLA-OFT+ · 7B", method: "regression", horizon: 25, actionDim: 14, stateDim: 14, cameras: 3, steps: 1, film: true,
    scope: "采用官方 ALOHA 双臂设置，25×14 动作块。OFT+ 在 OFT 上加入语言条件 FiLM，调制视觉编码中的特征。",
    sources: [{ title: "OFT+ 官方论文、FiLM 与 ALOHA 实验", url: "https://openvla-oft.github.io/" }, { title: "OFT+ 固定版本源码", url: oft }] },
];
export const vlaProfile = (doc: ArchitectureDocument) => vlaProfiles.find(c => doc.nodes.some(n => n.data.kind === c.id));
export const vlaDimensions = (c: VlaProfile): Dimensions => ({
  ...teaching, B: 1, T: 8, P: 0, D: c.hidden, Hq: c.family === "pi" ? 8 : 32,
  Hkv: c.family === "pi" ? 1 : 32, dh: c.family === "pi" ? 256 : 128,
  rotary: c.family === "pi" ? 256 : 128, theta: 10000, I: c.family === "pi" ? 16384 : 11008,
});
export function vlaDocument(c: VlaProfile): ArchitectureDocument {
  const node = makePart("custom");
  node.data.kind = c.id;
  node.data.label = c.name;
  node.data.params = { 型号: c.name, 类型: "视觉语言动作模型", 资料范围: c.availability, 来源: c.sources[0].url, 计算范围: c.scope };
  return { id: id(), title: c.name, nodes: [node], edges: [], updatedAt: Date.now() };
}
