# DSpark 训练与推理层级张量架构图指南

本文档说明轻图内置独立工作区 **「DSpark 架构图」**（首页顶部第 3 张并列入口卡片，支持挂载至顶部标签栏与 PDF 论文、思维导图、知识网络并排切换）的设计语法、源码映射与多级展开交互。

架构模型严格对齐半自回归块并行投机解码论文 **DSpark**（`arXiv:2607.05147`）及官方 **`deepseek-ai/DeepSpec`** 仓库默认配置（`Qwen3-8B / Qwen3-14B` Target + 5 层双流 `Qwen3DSparkDecoderLayer` + 低秩 `VanillaMarkov` + `AcceptRatePredictor`）。

---

## 一、核心视觉语法：顶层极简清爽 · 展开看数学拼接与维度演化

为了彻底解决单屏堆砌文字与公式导致的视觉过载，「DSpark 架构图」采用**按需分层披露（Progressive Hierarchical Tensor DAG）**语法：

1. **顶层收起态（只看模块骨架与输出变量形状）**
   - 顶层模块卡不堆砌长段文字或复杂公式，仅保留**功能角色徽标**、**完整无截断模块名**、**底部输出张量变量胶囊**（如 `H_ctx`、`C_target`、`M_flex`、`H_out`、`x_draft`、`I_verify`、`L_total`）及**五色语义维度**。
   - **五色语义轴图例**（常驻顶栏）：
     - `B`（蓝 `#2674b8`）：Batch 批大小
     - `H`（青 `#0a8478`）：注意力头数（如 `Qwen3-14B` 下 $H_q=40,\,H_{kv}=8$）
     - `S/T`（橙 `#bd6712`）：序列 / 锚点 / 草稿块槽位长度（如 $S$、$N\cdot 7$、$T_c$、$\tau$）
     - `D/r`（玫红 `#b84f73`）：隐藏通道维 / 中间维 / Markov 低秩维（如 $5120$、$25600$、$r=256$）
     - `V`（紫 `#7b4bb7`）：词表维度 $151936$ 或标量损失

2. **多级原地展开（In-Place Container Expansion）与算子圆节点**
   - 点击任意模块卡右上角 **`›`**（或双击模块卡），即可在当前画布内原地撑开子容器，外部连线自动重投影到容器内部真实输入/输出子节点。
   - 展开后的内部变量卡聚焦展示**纯粹的 KaTeX 数学变换公式**、**维度过渡箭头**与必要的单行源码防坑提示（如 `.detach()` 虚线截断梯度框、Query RoPE 尾部 `-q_len` 切片说明），残差相加与门控逐元素乘则以简洁的圆形 **`+` / `⊙`** 算子呈现。
   - 支持**多级嵌套继续展开**：例如展开 `5× Qwen3DSparkDecoderLayer` 后，可继续在内部原地展开 `input_layernorm (RMSNorm)`、`Qwen3DSparkAttention` 或 `Qwen3MLP (SwiGLU)`。

3. **子模块独立聚焦（`⤢` Focus）与源码公式详情（`</>`）**
   - 在任意展开容器右上角点击 **`⤢`**（或底部悬浮选中条的「聚焦子图」），可将当前子模块独立铺满全画布检视，并通过顶栏内联面包屑一键退回父级或「全局总览」。
   - 点击变量卡右上角 **`</>`**（或双击叶子变量卡），可打开对应 `DeepSpec` 源文件、函数符号、核心 Python 代码片段、变量维度绑定表及上下游依赖跳转面板。

---

## 二、`qwen3/modeling.py` 五层双流主干的两种结构视角

针对 `Qwen3DSparkModel._forward_backbone` 中 5 层 `Qwen3DSparkDecoderLayer` 的双流异构拓扑，展开主干容器后可在子栏一键切换两种互补视角：

1. **「单层循环 ×5」视角（深挖单层内部算子与 `L0 ~ L4` 切层）**
   - 以橙色虚线循环回边展示草稿流 $h^{(l)} \to h^{(l+1)}$ 的 5 次迭代（推理期在 5 层刚结束时立即分支执行 `past_key_values_draft.crop(start)` 裁除 7 个未验证草稿噪声槽）。
   - 点击子栏 `L0 / L1 / L2 / L3 / L4` 可切换当前检视层编号，并继续下钻查看：
     - **仅草稿槽生成 Query**：`q_proj` $\to$ `q_norm` $\to$ `apply_dspark_rotary_pos_emb`（仅切末尾 `-q_len` 旋转位置对齐草稿绝对坐标）；
     - **双源序列拼接 K/V**：同一组 `k_proj / v_proj` 同时投影只读母线 $C_{\mathrm{target}}$ 与当前层草稿态 $\hat{h}^{(l)}$ 并沿序列维 `torch.cat`；
     - **仅草稿槽运行 SwiGLU MLP**：长上下文 $C_{\mathrm{target}}$ 完全不进入 `Qwen3MLP`，使前馈计算量仅与草稿槽数成正比。

2. **「5层串联母线」视角（全局对比串行草稿流与并联只读母线）**
   - 将 `Layer #0 → Layer #1 → Layer #2 → Layer #3 → Layer #4` 全部展开串联排布：
     - 中间主轴清晰呈现草稿隐藏流 $h_0 \to h_1 \to h_2 \to h_3 \to h_4 \to h_5$ 的逐层串行演化；
     - 右侧琥珀色虚线 **`C_target` 只读广播母线**（及训练期紫色虚线 **`M_flex` 块稀疏掩码母线**）由层外单次 `hidden_norm(fc(H_ctx))` 产出后，并联横插全部 5 层的双源注意力 K/V 端口，直观揭示“上下文特征不在层间覆写、五层共享同一份融合母线”的源码结构。

---

## 三、双主图覆盖的 `DeepSpec` 源码链路索引

| 主图模式 | 顶层核心模块 | 对应 `DeepSpec` 源码锚点 |
| :--- | :--- | :--- |
| **推理闭环架构** | Target 预填充与增量 5 层特征 | `deepspec/eval/dspark/evaluator.py` · `_init_context` / `extract_context_feature` |
| **推理闭环架构** | 单块草稿输入 `[x_start, MASK×6]` | `deepspec/eval/dspark/evaluator.py` · `_propose`（共享冻结 `embed_tokens`） |
| **推理闭环架构** | 上下文降维母线 (`fc + hidden_norm`) | `deepspec/modeling/dspark/qwen3/modeling.py` · `Qwen3DSparkModel._forward_backbone` |
| **推理闭环架构** | `5× Qwen3DSparkDecoderLayer (含 crop)` | `qwen3/modeling.py` + `draft_ops.py` · `past_key_values_draft.crop(start)` |
| **推理闭环架构** | 并行基底词表分数 `compute_logits` | `deepspec/eval/dspark/draft_ops.py` · 共享冻结 `lm_head` 一次算出 7 槽 `Z_base` |
| **推理闭环架构** | `VanillaMarkov` 7 步低秩采样 (`r=256`) | `deepspec/modeling/dspark/markov_head.py` · `sample_block_tokens` |
| **推理闭环架构** | `AcceptRatePredictor` 动态前缀截断 | `deepspec/eval/dspark/draft_ops.py` · `_confident_prefix_length` |
| **推理闭环架构** | Target 单次并行核验与残差采样 | `deepspec/eval/base_evaluator.py` · `verify_draft_tokens` + `sample_residual` |
| **推理闭环架构** | `TargetCache.crop` 与下轮增量切片 | `deepspec/eval/base_evaluator.py` · `past_key_values_target.crop(s + τ)` 闭环回写 |
| **训练全链路架构** | Target 5 层 Hook 特征与 `mmap` 缓存 | `scripts/data/prepare_target_cache.py` + `deepspec/data/parser.py` |
| **训练全链路架构** | 多锚点采样与草稿嵌入 (`N=512`) | `deepspec/modeling/dspark/common.py` · `sample_anchor_positions` + `create_noise_embed` |
| **训练全链路架构** | 上下文降维母线 (`fc + hidden_norm`) | `deepspec/modeling/dspark/qwen3/modeling.py` · `5D → D` 线性压缩与归一化 |
| **训练全链路架构** | `FlexAttention` 二维可见性块掩码 | `deepspec/modeling/dspark/common.py` · `create_dspark_attention_mask` (`kv < anchor_pos`) |
| **训练全链路架构** | 对齐目标分布 (`gather + 冻结 W_lm`) | `deepspec/modeling/dspark/qwen3/modeling.py` · 按锚点偏移现场还原 `P_target` |
| **训练全链路架构** | `5× Qwen3DSparkDecoderLayer (双流主干)` | `deepspec/modeling/dspark/qwen3/modeling.py` · 展平 `N·7` 查询流与 `S+N·7` 键值流 |
| **训练全链路架构** | 冻结 LM Head + `VanillaMarkov` 偏置 | `deepspec/modeling/dspark/markov_head.py` · Teacher-Forcing 并行叠加 `W1/W2` 转移偏置 |
| **训练全链路架构** | `AcceptRatePredictor (5120+256 → 1)` | `deepspec/modeling/dspark/common.py` · 拼接主干隐藏态与前驱低秩嵌入预测存活率 |
| **训练全链路架构** | 位置衰减混合损失 (`0.9·L1 + 0.1·CE + BCE`) | `deepspec/modeling/dspark/loss.py` · `eval_mask.cumprod`、`exp(-k/4)` 与 `accept_rate_3d.detach()` |

---

## 四、代码实现目录

- `src/domain/dspark-graph.ts`：声明式多级张量层级模型（`buildDsparkInferenceModel`、`buildDsparkTrainingModel`）、五色语义轴公式编码、上下游依赖追踪（`traceDsparkDependencies`）及 Sugiyama 四遍重心防交叉自动布局与左右最近外侧母线投影引擎（`projectDsparkModel`）。
- `src/domain/dspark-cases.ts`：`Qwen3-8B / Qwen3-14B` 模型维度规格预设与 `DeepSpec` 算子数值推演引擎。
- `src/components/DsparkWorkspace.tsx`：单行极简工具栏、零闪烁受控视口（`computeFittedViewport`）、多级展开/聚焦面包屑与底部悬浮快捷选中条。
- `src/components/dspark/DsparkNode.tsx`：双行无截断浅彩张量卡、圆形 `+` / `⊙` 算子节点、带循环回边与「单层循环 ×5 ⇄ 5层串联母线」切换子栏的原地展开容器。
- `src/components/dspark/DsparkEdge.tsx`：平滑正交连线、左/右外侧跳线通道与广播母线去重标签渲染器。
- `src/components/dspark/DsparkInspector.tsx`：节点 `DeepSpec` 源码片段、KaTeX 公式、张量维度绑定表与上下游计算依赖跳转页。
- `src/styles-dspark.css`：全画幅浅彩张量图、容器控制子栏与母线配色样式。
