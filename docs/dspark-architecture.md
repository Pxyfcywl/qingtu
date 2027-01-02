# DSpark 从左往右纯数学变量流架构图指南

本文档说明轻图内置独立工作区 **「DSpark 架构图」**（首页顶部第 3 张并列入口卡片，挂载至顶栏持久文档标签）的**从左往右纯数学原理图语法**、**正交无穿卡总线布线**与**双击居中可关闭说明弹窗**。

架构模型严格对齐 **DSpark**（`arXiv:2607.05147`）及官方 **`deepseek-ai/DeepSpec`** 源码（`Qwen3-8B / Qwen3-14B` + 5 层双流 `Qwen3DSparkDecoderLayer` + 低秩 `VanillaMarkov` + `AcceptRatePredictor`）。

---

## 一、核心视觉语法：一图从左到右 + 5 类正交图元

整个工作区隐藏左侧目录栏与顶部工具栏，100% 为可横向滚动/拖拽缩放的点阵画布（左下角保留 `推理 / 训练`、`Qwen3-14B / 8B` 与 `阅读比例 / 全局总览` 迷你切换胶囊）：

1. **顶部水平拉伸彩色机制椭圆条（`stageOval`）**
   - 画布最上方按列宽横向排列不同长度的彩色胶囊椭圆（如 `输入与历史缓存`、`草稿块嵌入 & 母线降维`、`RMSNorm`、`双源 Q / K / V 投影 & QK-Norm`、`RoPE 旋转位置编码`、`GQA 双向注意力 & 残差`、`SwiGLU 门控前馈 & 残差`、`缓存切分 & 冻结 LM Head`、`VanillaMarkov 低秩采样`、`AcceptRatePredictor 置信截断`、`Target 并行核验 & 残差采样`），下方垂落列边界虚线导引，只点明当前列公式所属机制，不堆砌长段文字。
2. **圆角矩形变量框（`varCard`）与框内虚线改名（`┄▸`）**
   - 采用柔和圆角矩形，框内仅展示**代码变量名**与 **KaTeX 多色维度**（如 `H_ctx` $\left[1,\,4,\,25600\right]$）。
   - 当变量进入/流出循环仅改变别名或归集维度时（如 `X_noise ┄▸ h_in`、`h_out ┄▸ H_5`、`e_k [1, 1, 256] ┄▸ E_prev [1, 7, 256]`），直接在同一个圆角变量框内通过水平虚线分隔展示改名，消除冗余中转节点；跨轮交接状态（如 `↪ 下轮 K_past, V_past`、`↪ 下轮 x_start`、`↪ 下轮 H_ctx`）以尾端胶囊标明，不拉跨全图的回环乱线。
3. **尖角上下分格纯数学公式框（`formulaCard`）**
   - 采用更方正的 `4px` 尖角矩形，通过水平横线分为上下两格，右侧输出实线箭头 `──►` 直接代表赋值 `=`：
     - **横线上方（主计算式）**：只写**唯一一个纯初等数学表达式**（求和、分式、根号、$\cos/\sin$、指数、分段函数 `\begin{cases}...\end{cases}`），杜绝 `RMSNorm(...)`、`RoPE(...)`、`SiLU(...)`、`Softmax(...)` 等黑盒函数名，也不在同一格混排两条等式。
     - **横线下方（局部中间量与参数规格）**：放置主式引用的局部中间符号定义（如 $L_{h,t,s}$、$O_{t,h,i}$、$g, u$、$\Delta_{a,v}$）以及独享权重维度与常数具体数值（如 $c_{\mathrm{mask}} = 151669$、$W_{\mathrm{fc}}\in\mathbb{R}^{25600\times 5120}$、$\varepsilon=10^{-6}$、$T=1.0$、切分长度守恒 $19 = 12 + 7$），严格保证**公式中出现的每一个符号要么左侧有对应同名变量连线进入、要么在横线下方有明确定义或数值**。
4. **`×5` / `×7` 循环外框（`loopFrame`）**
   - 单次执行的前置/后置运算（层外单次 `C_target` 降维归一化、5 层结束后的 `DraftCache.crop(12)`、最终 `RMSNorm` 与 `Z_base`）严格置于循环框外两侧；`×5` 框包裹解码层列，`×7` 框包裹 `VanillaMarkov` 逐步递推列，沿框内顶部专用通道绘制不穿卡的橙色虚线回传箭头。
5. **严格单向零折返多色正交总线 + 单击流向追踪 + 双击居中说明弹窗**
   - 所有正向计算依赖严格满足列号单调递增（`f.col > sv.col`），**零 U 形向右绕出再折返回左侧的折返线**；跨列长连线按最短垂直曼哈顿距离自动归入顶部或底部水平总线并按跨度嵌套排轨（短跨跳线贴近卡片边缘，长跨全局母线走外轨，巷道内左出右入严格分道），配合 `90°` 交叉处底色桥接间隙，确保**零连线穿过任何非端点卡片**。
   - 基于 DSATUR 冲突图着色为每个源变量分配互斥的高对比连线颜色与同色总线变量胶囊，保证进入任意多输入公式框及同一垂直巷道的所有连线颜色两两不同；**单击**任意变量框或公式框高亮其全部上下游卡片并保留各活跃输入连线的专属彩色（无关分支自动淡化），**双击**弹出居中可关闭说明卡片（支持点击遮罩、右上角 `×` 或按 `Esc` 关闭，点击弹窗内上下游变量标签可直接跳转查看），完整展示变量物理含义、各维度轴拆解表、公式对照与 `DeepSpec` 源码文件/符号定位。

---

## 二、推理（23 列）与训练（16 列）覆盖范围

- **推理全图（`buildDsparkInferenceSchematic`，列 `0..22`）**：起点输入与历史缓存（`x_start`、`W_E`、`H_ctx`、`pos_ids`、`K_past`、`V_past`、`W_lm`）→ 草稿 7 槽词编号序列拼装 `I_draft [1, 7]`（显式拼接 `x_start` 与 6 个固定掩码常数 $c_{\mathrm{mask}} = 151669$）及 `H_ctx W_fc` 线性降维 `C_raw` → 冻结词嵌入查表 $W_E[I_{\mathrm{draft},t},:]$ 得 `X_noise [1, 7, 5120] ┄▸ h_in` 与层外单次 `RMSNorm` 得只读母线 `C_target` → **`×5` 双流解码层**（输入 `RMSNorm` `h_norm` → 仅草稿 Q 与双源拼接 K/V 投影及头内 `RMSNorm` → Query 末尾 7 位切片 `RoPE` 与新增 11 位 Key `RoPE` 拼 `K_past` → GQA 全双向缩放点积指数归一化 `A_probs` 与多头加权残差 `H_attn` → 前馈前 `RMSNorm` `a_norm` → 仅草稿槽初等分式 `SwiGLU` `G_mid` 与第二残差 `h_out ┄▸ H_5`）→ 层后即时切片 `KV_next`（裁除 7 槽草稿噪声）与最终 `RMSNorm` `H_block` → 并行基底分数 `Z_base` → **`×7` `VanillaMarkov` 低秩递推采样**（逐列单向展开 $W_1[\tilde{x}_k,:]$ 查表 `e_k ┄▸ E_prev` → 叠加 $e_k W_2$ 温度归一化 `q_k ┄▸ Q_draft` → 分段采样 `x_k ┄▸ x_draft`）→ `AcceptRatePredictor` 指数分式存活率 `c_probs` → 高置信前缀长度 `m` → 送检序列 `I_verify` → `Target` 单次并行核验产出 `P_target` + 5 层拼接特征 `H_ver` → 重要性比值前缀累乘通过数 `a` → 分段残差/Bonus 无损采样 `x_star` 与下轮特征切片 `H_ctx_next` → 正式提交序列 `y_committed`。
- **训练全图（`buildDsparkTrainingSchematic`，列 `0..15`）**：离线缓存样本与冻结权重（`input_ids`、`loss_mask`、`H_ctx`、`H_last`、`pos_ids`、`W_E`、`W_lm`）→ 合法回复区间无放回均匀锚点采样 `anchors` → 多锚点展平草稿词编号序列拼装 `I_noise [2, 28]`（$c_{\mathrm{mask}} = 151669$）与 `FlexAttention` 二维分段块稀疏掩码 `M_flex`（`0 / -∞`）→ 冻结词嵌入查表 `X_noise ┄▸ h_in` 与只读母线 `C_target` → **`×5` 双流解码层**（带加性掩码 $L_{h,t,s} + M_{\\mathrm{flex},t,s}$ 的块稀疏注意力与仅草稿槽 `SwiGLU`）→ 末尾 `RMSNorm` 按 $t=7n+k$ 四维重塑 `H_out_4d` 与 Teacher-Forcing 并行前驱低秩查表 `E_prev` → 并行草稿分布 `P_draft`、末层特征对齐还原教师分布 `P_target` 与置信度分数 `eta_conf` → 连续有效前缀累乘与 $e^{-k/\gamma_{\mathrm{decay}}}$ 位置衰减权重 `w_loss` 及停止梯度（$\nabla_\theta\mathrm{alpha\_star}=0$）总变差接受率真值 `alpha_star` → $0.9\,\ell_{\mathrm{L1}} + 0.1\,\ell_{\mathrm{CE}} + 1.0\,\ell_{\mathrm{BCE}}$ 加权混合总损失 `L_total`。

---

## 三、代码实现目录

- `src/domain/dspark-graph.ts`：从左往右列式原理图编译器（`SchematicBuilder`）、上下独立总线与同源扇出正交路由器、`buildDsparkInferenceSchematic`、`buildDsparkTrainingSchematic` 与 `highlightDsparkSchematic`。
- `src/domain/dspark-cases.ts`：`Qwen3-8B / Qwen3-14B` 模型维度预设与 `DeepSpec` 算子推演规格。
- `src/components/DsparkWorkspace.tsx`：无左栏无顶栏全画幅 React Flow 容器、`阅读比例 / 全局总览` 视口适配与双击居中可关闭说明弹窗 `DsparkModalDialog`。
- `src/components/dspark/DsparkNode.tsx`：`StageOvalNode`、`LoopFrameNode`、`VarCardNode` 与 `FormulaCardNode` 四类原理图节点组件。
- `src/components/dspark/DsparkEdge.tsx`：带底色桥接间隙光晕的正交圆角连线与总线/回传标签渲染器。
- `src/styles-dspark.css`：彩色顶部椭圆、分格公式框、圆角变量改名框、循环框与居中弹窗样式。
