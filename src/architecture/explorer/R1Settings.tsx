import type { MlaPath } from "../mechanisms/mla";

type Props = {
  path: MlaPath;
  factor: number;
  expert: number;
  setPath: (path: MlaPath) => void;
  setFactor: (value: number) => void;
  setExpert: (value: number) => void;
};
export default function R1Settings({
  path,
  factor,
  expert,
  setPath,
  setFactor,
  setExpert,
}: Props) {
  return (
    <section className="tensor-r1-settings" aria-label="R1 机制设置">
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
        {path === "absorbed"
          ? "缓存 [B,S,512] 潜变量与 [B,S,64] 位置 Key。"
          : "先恢复每头 K/V，再缓存。此形式便于对照矩阵吸收。"}
      </p>
      <label>
        YaRN 扩展倍数
        <input
          aria-label="YaRN 扩展倍数"
          type="number"
          min={1}
          max={1000}
          value={factor}
          onChange={(e) => {
            const n = Number(e.target.value);
            if (Number.isFinite(n) && n >= 1 && n <= 1000) setFactor(n);
          }}
        />
      </label>
      <details>
      <summary>按需定位专家编号</summary>
      <label>
        专家定位编号
        <input
          aria-label="展开查看专家编号"
          type="number"
          min={0}
          max={255}
          value={expert}
          onChange={(e) => {
            const n = Number(e.target.value);
            if (Number.isInteger(n) && n >= 0 && n < 256) setExpert(n);
          }}
        />
      </label>
      </details>
      <p>主图使用一个同构专家模板，展示 256 个专家的共同结构与 7168 → 2048 → 7168 维度。每个 token 激活 8 个路由专家，各自权重独立。</p>
      <details>
        <summary>与当前残差块的主要区别</summary>
        <p>
          完整 61 层，前 3 层为稠密 SwiGLU，后 58 层为 MoE。GQA 换为 MLA，KV
          缓存改为潜变量与位置分支。MoE 每词选择 8 个路由专家，再加 1
          个共享专家。R1 的强化学习体现于训练所得权重。
        </p>
      </details>
    </section>
  );
}
