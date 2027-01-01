import type { VlaProfile } from "../models/vla-config";

export default function VlaForwardControls({ profile, step, next, reset, locate }: {
  profile: VlaProfile;
  step: number;
  next: () => void;
  reset: () => void;
  locate: () => void;
}) {
  return <section className="tensor-forward-controls" aria-label="VLA 观察动作循环">
    <h3>观察—动作闭环</h3>
    <strong>第 {step} 轮观察</strong>
    <p>每轮读取新的相机图像与机器人状态，生成 {profile.horizon} 步 × {profile.actionDim} 维动作块，再将执行结果交给下一轮观察。</p>
    <p>前缀缓存只在本轮动作生成内复用，下一轮按新观察重新计算。</p>
    <button onClick={next}>下一轮观察与动作</button>
    <button onClick={locate}>定位动作生成</button>
    <button onClick={reset} disabled={step === 0}>回到第 0 轮观察</button>
    <p>此处推演符号数据流，机器人执行与环境反馈以交接节点表示。</p>
  </section>;
}
