# DSpark 训练与推理源码级架构图工作台

从首页「创建新的思维导图」「创建新的知识网络」右侧并列的 **「DSpark 架构图」** 卡片进入，围绕 **DSpark: Confidence-Scheduled Speculative Decoding with Semi-Autoregressive Generation**（`arXiv:2607.05147`）及官方 **`deepseek-ai/DeepSpec`** 开源实现（`Qwen3 + VanillaMarkov + AcceptRatePredictor` 默认论文配置），提供可跑具体 Case 流向、可原地拆解 5 层双流主干、可对照真实源码的交互式架构推演台。

---

## 一、双主图总览与核心空间拓扑

顶栏支持一键切换两张主图，并可在 `Qwen3-8B (D=4096, 36L → 5L)` 与 `Qwen3-14B (D=5120, 40L → 5L)` 两套生产维度规格间实时切换：

1. **推理闭环架构 (`Inference`)**
   - 完整对齐 `deepspec/eval/dspark/evaluator.py`、`draft_ops.py`、`base_evaluator.py` 与 `utils/sampling.py`。
   - 画布按 **`❄️ Target LLM 泳道` ∥ `⇄ 跨模型共享权重与闭环桥` ∥ `🔥 DSpark Drafter 泳道`** 三列排布：
     - **Step 0 · Prefill / 增量特征交接**：Target 预填充或承接上轮确认特征，按 `target_layer_ids`（如 `[1, 10, 19, 28, 37]`，严禁取末层归一化输出）抽取 5 层拼接特征；
     - **Step 1 · 5 层双流并行主干 + Draft Cache 即时 `crop(start)`**：构造 `[output_ids[start], <MASK>×6]` 过冻结共享 `embed_tokens`，一次跑完 5 层非因果双向注意力（`is_causal=False`），算完当场执行 `past_key_values_draft.crop(start)` 裁掉末尾 7 个临时草稿槽 KV；
     - **Step 2 · 冻结 `lm_head` + `VanillaMarkov` 7 步轻量串行采样**：`lm_head` 一次并行产出 7 位 `base_logits`，`VanillaMarkov` 沿 `k = 0..6` 依次查表 `markov_w1(prev_tok)`（`rank=256`）并叠加 `markov_w2` 低秩转移偏置，消除纯并行草稿的中后段后缀崩塌；
     - **Step 3 · 置信度打分与 `_confident_prefix_length` 动态前缀截断**：拼接 `[block_hidden, W1[prev_tok]]` 经 `AcceptRatePredictor` 输出单步存活概率 $\sigma(c_k)$，在首个 `< confidence_threshold` 位置截断后缀，仅将高收益前缀 `[anchor, x̂_0 .. x̂_{m-1}]` 送检；
     - **Step 4 & 5 · Target 单次并行验证、无损拒绝/残差采样与双端同步回写**：Target 一次前向核验 $m+1$ 位，在首个被拒处调 `sample_residual(clamp(p_target − p_draft, 0))` 无损纠偏（或全过时免费采样末位 Bonus 词），推进 `start += a + 1`，执行 `past_key_values_target.crop(start)` 并仅截取新增 $\tau = a + 1$ 位的 5 层特征进入下一轮。

2. **训练全链路架构 (`Training`)**
   - 完整对齐 `scripts/data/prepare_target_cache.py`、`deepspec/modeling/dspark/common.py`、`qwen3/modeling.py`、`markov_head.py` 与 `loss.py`。
   - 清晰串联：离线 On-Policy 非思考重生成与 Target 5 层 Hook `mmap` 分片缓存 → 合法锚点采样与 `FlexAttention` 块稀疏掩码 `create_dspark_attention_mask` → `fc(5D→D) + hidden_norm` 母线广播与 5 层双流主干 → **冻结共享 `lm_head` 双路复用**（按 `safe_label_indices - 1` 现场还原 `aligned_target_logits`，免存巨型词表分数）→ Teacher-Forced 真实前驱词并行驱动 `VanillaMarkov.apply_block_logits` 与 `AcceptRatePredictor` → `eval_mask.cumprod × exp(−k/γ)` 加权混合损失（$0.9\,\mathcal{L}_{\text{L1}} + 0.1\,\mathcal{L}_{\text{CE}} + 1.0\,\mathcal{L}_{\text{BCE}}$，其中理论单步接受率真值 $\alpha_k^* = \text{clamp}(1 - \frac{1}{2}\|p-q\|_1, 0, 1).\text{detach}()$）。
   - 支持一键切换 **「→ 前向计算流 / ← 反向梯度流 `∂L/∂θ`」**，直观标出 ❄️ 冻结共享层与 `.detach()` 的梯度阻断点。

---

## 二、为什么 5 层主干「合并宏视图」与「单层原地展开」必须区分双流结构

在 `qwen3/modeling.py` 中，5 层 `Qwen3DSparkDecoderLayer` 并非传统单序列串行堆叠：

- **`C_target = hidden_norm(fc(target_hidden_states))`** 在进入第 0 层前**全局只算 1 次**，随后作为**只读广播母线**并联注入全部 5 层的 `k_proj / v_proj`（既不生成 Query，也不进入 `Qwen3MLP`，更不做层间残差更新）；
- **草稿流 `hidden_states`**（推理长度 `7`、训练长度 `N×7`）才是唯一纵向穿过 `L0 → L1 → L2 → L3 → L4`、每层计算 `q_proj` 与 `Qwen3MLP` 的演进主轴。
- 点击主干卡片右上角 **「展开」**（或双击卡片），即可在当前画布原地拆解单层内部的 `Q(仅草稿槽, 尾部切片 RoPE) ∥ KV(k_ctx + k_noise 拼接, 全长 RoPE)` 双分支结构，并支持在 `Layer 0 ~ Layer 4` 间自由切换。`VanillaMarkov`、推理验证模块与训练损失模块同样支持同画布原地展开。

---

## 三、左侧具体 Case 步进控制台与右侧不遮挡源码数据抽屉

- **实时算子驱动的具体 Case 剧本（左侧面板 + 顶部实时 Token 磁带）**：
  - 推理内置 Python 代码（中途分歧 + `sample_residual` 纠偏）、GSM8K 算式（7 词全过 + Bonus 峰值 $\tau=8$）、MT-Bench 开放对话（高熵尾部置信度截断省算力）3 组双轮真实 Case；拖动 `confidence_threshold` 或切换 `temperature`（`0.0` 贪心 / `1.0` 拒绝采样）、切换第 1/2 轮或分步播放，顶部 Token 磁带与全图节点/连线数值实时重算。
  - 训练内置常规满块、句尾越界块与多轮对话跨轮隔离块对照，支持拖动 `loss_decay_gamma` 与切换前向/反向梯度流。
- **右侧不遮挡分屏抽屉（源码 + 当前 Case 专属切面）**：
  - 单击画布任意节点，主画布保留在左侧并高亮上下游计算依赖，右侧分屏抽屉同步展示该节点在当前 Case 下的**专属交互数据切面**（如 `FlexAttention` 二维 0/1 可见性矩阵逐格悬停解释、`VanillaMarkov` 逐槽位 Base vs 修正后概率柱状对比、单步置信度与连乘校准表、残差分布重采样图、双端 `DynamicCache` 写入与 `crop` 槽位条、逐位置衰减三项损失表、Target 跨深度抽取层位图）以及对应的 `DeepSpec` 真实 Python 源码片段与公式。
