# DSpark 训练与推理逐变量演化架构图指南

本文档说明轻图内置独立工作区 **「DSpark 架构图」**（首页顶部第 3 张并列入口卡片，挂载至顶栏文档标签）的视觉规范、逐变量配方体系与多级原地展开交互。

架构模型严格对齐 **DSpark**（`arXiv:2607.05147`）及官方 **`deepseek-ai/DeepSpec`** 源码（`Qwen3-8B / Qwen3-14B` + 5 层双流 `Qwen3DSparkDecoderLayer` + 低秩 `VanillaMarkov` + `AcceptRatePredictor`）。

---

## 一、核心设计：原版 `TensorNode` 逐变量演化 + 无左栏无顶栏纯净画布

1. **无左侧栏、无顶部栏的全画幅点阵画布**
   - 移除左侧结构面板与顶部工具条，整个工作区 100% 为纯粹的 React Flow 点阵变量画布；仅在左下角保留与右下角缩放控件对称的迷你悬浮胶囊（`推理 / 训练` 切换、`Qwen3-14B / 8B` 维度切换与展开态 `↺` 一键全收起）。
2. **每一个权重与每一次张量变换均为独立节点（`Recipe` 逐变量粒度）**
   - 顶层提供原版 `EndpointPreview` 模型输入批次序列卡片、独立共享冻结权重卡（`W_embed`、`W_lm`、`W_markov1`）、位置编码卡与模块组卡，所有张量均标注具体多色整数形状（如 `[1, 7, 5120]`、`[1, 11, 8, 128]`、`[2, 28, 44]`、`[2, 4, 7, 151936]`）。
   - 每个可展开模块组均以显式 **`输入引用`（`X`）** 与 **`输出`（`Y`）** 节点界定边界，展开后内部以 `20px \displaystyle` KaTeX 公式直接呈现每一步线性投影、权重矩阵、分头、归一化、旋转、序列拼接、缓存裁剪与损失归约。
   - **最里层叶子节点不跳详情页**：双击任意模块组（`group`）在当前画布原地展开/收起（最多可四级下钻至 `RMSNorm` 内部 `W_gamma / rms / X_norm` 与 `RoPE` 内部 `omega / cos / sin / rotate`）；最里层叶子变量双击不再跳进独立计算详情页，单击任意节点或底部输出标签直接在画布上高亮上游来源（蓝）与下游去向（绿）。
3. **原版 `RepeatGuide` 循环导览与 5 层串联一键对照**
   - `第 1–5 层 · Qwen3DSparkDecoderLayer 循环` 与 `第 1–7 步 · VanillaMarkov 低秩递推采样` 展开后，左侧绘制循环回接虚线箭头，右侧配备原版 `RepeatGuide` 导览栏（下拉选择具体查看 `第 1..5 层` 或 `第 1..7 步`），并在 5 层主干导览栏内支持一键 **「展开全部 5 层串联 / 合并为单层循环 ×5」**，直观对比草稿流逐层串行更新与右侧 `C_target`（及 `M_flex`）只读并联广播。

---

## 二、推理与训练逐变量配方覆盖范围

- **推理变量流（`buildDsparkInferenceTensorModel`）**：`position_ids`、`draft_input_ids [x_start, MASK×6]`、共享冻结 `W_embed`、`Target` 增量 5 层拼接特征 `H_ctx_5L`、`Token Embedding`、`fc + hidden_norm` 母线降维 `C_target`、`5× Qwen3DSparkDecoderLayer`（含 `input_layernorm`、仅草稿 Q 尾部切片 `RoPE [-7:]`、双源共享 `W_k / W_v` 序列拼接 `K_cat / V_cat`、历史 `k_past / v_past` 拼接与 5 层跑完即刻 `crop(start)` 产出 `k_next / v_next`、全双向 GQA 点积汇聚、`post_attention_layernorm`、仅草稿槽 `SwiGLU` 与双残差相加）、最终 `RMSNorm`、共享冻结 `W_lm` 并行基底分数 `Z_base`、`7× VanillaMarkov` 逐步 `W_1 / W_2` 低秩偏置与采样、7 步前驱嵌入栈 `E_prev`、`AcceptRatePredictor` 通道拼接打分与 `_confident_prefix_length` 前缀截断 `I_verify`，以及 `Target` 单次并行核验、`min(1, p/q)`、`cumprod`、`sample_residual(p-q)` 与 `TargetCache.crop(s+τ)`。
- **训练变量流（`buildDsparkTrainingTensorModel`）**：`position_ids`、On-Policy `input_ids`、`loss_mask`、共享冻结 `W_embed / W_lm`、离线 5 层 Hook 特征 `H_ctx` 与末层 `H_last`、合法锚点采样 `anchors`、`create_noise_embed` 展平草稿嵌入 `X_noise`、`fc + hidden_norm` 母线 `C_target`、`FlexAttention` 二维块稀疏掩码 `M_ctx / M_draft / M_flex`、`5× Qwen3DSparkDecoderLayer`、末尾 `RMSNorm` 与四维重塑 `[B, N, 7, D]`、`gather + W_lm` 还原对齐教师分布 `P_target`、Teacher-Forcing 真实前驱 `I_prev` 与 `W_1` 低秩嵌入 `E_prev`、`W_lm + W_2` 并行草稿分布 `P_draft`、`AcceptRatePredictor` 存活分数 `eta_conf`，以及 `slot_valid → cumprod → exp(-k/4.0)` 位置衰减权重、`L_l1`、`L_ce`、`accept_rate.detach()` 停止梯度真值 `alpha_star`、`L_bce` 与加权总损失 `L_total`。

---

## 三、代码实现目录

- `src/domain/dspark-graph.ts`：原版 `Recipe` / `repeatStages` 惰性逐变量构建器、五色维度轴规则、推理与训练完整变量流配方、权重就近紧缩层次布局（`layoutTensorModel`）与依赖追踪投影（`projectTensorModel`、`traceTensor`）。
- `src/domain/dspark-cases.ts`：`Qwen3-8B / Qwen3-14B` 模型规格预设与 `DeepSpec` 算子数值推演引擎。
- `src/components/DsparkWorkspace.tsx`：无左栏无顶栏全画幅 React Flow 容器、多级展开视口平滑跟随与左下角极简视图胶囊。
- `src/components/dspark/DsparkNode.tsx`：原版 `TensorNode`、`20px \displaystyle` `TensorMath`、`EndpointPreview` 与 `RepeatGuide` 组件（叶子节点禁用双击跳详情页）。
- `src/components/dspark/DsparkEdge.tsx`：原版 `TensorEdge` 正交圆角连线与右侧状态通道渲染器。
- `src/styles-dspark.css`：原版 `explorer.css` + `tensor-boundaries.css` 卡片、公式、循环框与端点预览样式。
