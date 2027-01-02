# 更新记录

## v0.1.53 · Anki 级知识网络「今日回顾」间隔记忆卡片、顶栏精简与连线星标升级

2027-01-02，公开发布（macOS Apple Silicon 原生安装包 + 跨平台源码）。

- **Anki / FSRS-4.5 + 同日重练「今日回顾」记忆卡片系统**：新增无循环依赖的 `src/domain/srs.ts`、`src/components/AnkiReviewWorkspace.tsx` 与 `src/styles-srs.css`，并在 `LibraryHome.tsx` 右上角新增「今日回顾」实时统计卡片及顶栏持久标签；新题每日默认限额 `10` 道（支持完成后按需加练）并按 `createdAt` 与 `networkEdges` 追加顺序**优先抽取最近新加入的未入卡问题**；独立存储 `MindNode.srs`（前后端同步校验，**与知识网络人工 `✕ / ○ / ✓` 标记完全隔离互不修改**）；答题页采用 `Q → 显示答案 (Space) → A (<RichContent> 完整公式/代码/表格渲染)` 流程，提供 `1 完全忘记 / 2 记住一半 / 3 能说出来 / 4 轻轻松松` 四档评分（前两档自动排入当日 `1 分钟 / 5~10 分钟` 同日重练队列直至答出后两档，支持 `⌘Z` 撤回评分及一键跳转原节点/编辑答案）。
- **知识网络顶栏精简与连线模式亮星/暗星标识**：在 `App.tsx` 中隐藏知识网络画布顶栏冗余的「Markdown 编辑」与「网络演示」按钮；在 `KnowledgeNetwork.tsx` 与 `styles-network.css` 中移除连线模式下的「`✓ 已连 · 点此断开` / `+ 点击连接`」文字胶囊，统一替换为高辨识度金色发光亮星（配暖金卡片边框）与暗淡灰星。

161 项前端单元测试（34 个测试套件）、5 项核心 Playwright 浏览器端到端回归与 34 项 Rust 后端单元测试通过；macOS 构建通过 `codesign --strict` 签名校验、`hdiutil verify` 镜像校验与编译路径脱敏检查。

## v0.1.52 · 知识网络跨卡连线自动弧线避障与连线模式极简去横幅

2027-01-02，公开发布（macOS Apple Silicon 原生安装包 + 跨平台源码）。

- **跨卡连线自动弧线避障与无遮挡交错排布**：在 `src/domain/network.ts` 新增 `segmentHitsCardBox`（Liang-Barsky 精确线段卡片碰撞检测）与 `buildObstacleAvoidingEdgePath`（三次贝塞尔自动避障弧线路由），并在 `KnowledgeNetwork.tsx` 接入全部可见边与连线悬停预览线——当两个直连节点之间存在中间卡片时，连线自动沿行间空隙平滑绕过中间卡片，彻底消除直线从 `2层` 卡片背后穿过造成“`✓ — 2层 — 1层`”的视觉错觉；同时升级 `findOpenHoneycombSlot`、`layoutNetworkHoneycomb` 与蜂窝间距（`248 × 124`），当单节点关联超过 6 个子问题时自动优先落入无视线遮挡的交错槽位。
- **去除连线模式顶部黄色提示横幅**：移除 `KnowledgeNetwork.tsx` 与 `styles-network.css` 中的 `.network-link-banner` 顶部悬浮横幅，仅通过右上角工具栏「连线 ⇄ 完成连线」状态与卡片角标完成零遮挡交互。

159 项前端单元测试（33 个测试套件）、Playwright 浏览器端到端回归与 34 项 Rust 后端单元测试通过；macOS 构建通过 `codesign --strict` 签名校验、`hdiutil verify` 镜像校验与编译路径脱敏检查。

## v0.1.51 · 原位文字评论极简 Markdown 升级与 DSpark 严格单向零折返多色连线优化

2027-01-02，公开发布（macOS Apple Silicon 原生安装包 + 跨平台源码）。

- **原位文字评论无图标栏极简 Markdown 编辑与渲染**：新增 `src/domain/comment-markdown.ts` 与按需懒加载的 `src/components/CommentMarkdownEditor.tsx`（保持冷启动零公式包预载不变量），并升级 `CommentPopover.tsx`、`CommentExtension.ts`、`App.tsx`、`MarkdownPresentation.tsx` 与 `styles-comments.css`；保持无繁琐格式图标栏的清爽气泡外观，完整支持 Typora 级即时 Markdown 输入、网页富文本/手动拖选公式 `⌘V` 与右键「粘贴」、浏览态 `<RichContent>` 渲染（含评论内 `- [ ]` 待办直接勾选持久化）、公式编辑浮窗共存及评论框内独立 `⌘Z / ⇧⌘Z` 撤销重做。
- **DSpark 严格从左往右「零折返连线」与 DSATUR 多色变量布线**：重构 `src/domain/dspark-graph.ts`、`src/components/dspark/DsparkEdge.tsx` 与 `src/styles-dspark.css`；将全部同列依赖拆分为严格向右推进的独立列（推理 `23` 列 `0..22`、训练 `16` 列 `0..15`，编译器级强制 `f.col > sv.col` 并通过全图非回环边 `dx >= 0` 单调不变量单测）；引入最短曼哈顿距离顶/底总线归属、VLSI 跨度嵌套排轨与巷道左出右入分道，并基于 DSATUR 冲突图着色为每个源变量分配互斥高对比连线色与同色总线胶囊（多输入公式所有入线 100% 异色，单击流向高亮时保留各变量专属彩色并淡化无关分支）。

158 项前端单元测试（33 个测试套件）、Playwright 浏览器端到端回归与 34 项 Rust 后端单元测试通过；macOS 构建通过 `codesign --strict` 签名校验、`hdiutil verify` 镜像校验与编译路径脱敏检查。

## v0.1.50 · DSpark 草稿序列两步拼装拆分与全图公式符号 100% 闭合性对齐

2027-01-02，公开发布（macOS Apple Silicon 原生安装包 + 跨平台源码）。

- **草稿块编号拼装与词嵌入查表两步拆分**：升级 `src/domain/dspark-graph.ts`，推理侧拆出 `I_draft [1, 7]`（由 `x_start [1, 1]` 与 6 个固定掩码常数 $c_{\mathrm{mask}} = 151669$ 显式拼接，再经 $W_E[I_{\mathrm{draft},t},:]$ 查表产出 `X_noise [1, 7, 5120] ┄▸ h_in` 直连 `×5` 循环首列），训练侧同步拆出多锚点展平草稿编号序列 `I_noise [2, 28]`，去除多余 `b` 下标与易误解的 `c_mask × 6` 简写。
- **全图公式符号与常数 100% 闭合清查**：统一推理（17 列）与训练（15 列）所有公式框内的变量符号与左侧连入变量卡严格同名（`Q_norm`、`K_norm`、`pos_ids`、`x_draft`、`x_star`、`input_ids`、`loss_mask`、`anchors`、`P_draft`、`P_target`、`eta_conf`、`alpha_star`、`w_loss`），将 `RoPE` 统一为无内部等号的纯分段通道表达式，并在横线下方补齐全部常数取值与权重规格（$c_{\mathrm{mask}}=151669$、$\varepsilon=10^{-6}$、$\gamma_q^{(l)}/\gamma_k^{(l)}$、$T=1.0$），通过全节点 DOM 零溢出核验。

157 项前端单元测试（33 个测试套件）、Playwright 浏览器端到端回归与 34 项 Rust 后端单元测试通过；macOS 构建通过 `codesign --strict` 签名校验、`hdiutil verify` 镜像校验与编译路径脱敏检查。

## v0.1.49 · DSpark 从左往右纯数学架构图重构（顶部机制椭圆 · 上下分格初等数学公式框 · 正交无穿卡总线 · 双击居中说明弹窗）

2027-01-02，公开发布（macOS Apple Silicon 原生安装包 + 跨平台源码）。

- **从左往右纯数学原理图引擎与五类正交图元**：重构 `src/domain/dspark-graph.ts`、`src/components/dspark/DsparkNode.tsx`、`DsparkEdge.tsx`、`DsparkWorkspace.tsx` 与 `src/styles-dspark.css`；采用顶部水平拉伸彩色机制椭圆条（`stageOval`）、仅展示代码名与 KaTeX 多色维度及框内虚线改名 `┄▸` 的柔和圆角变量框（`varCard`）、横线上方仅写唯一初等数学表达式且横线下方收纳局部中间量定义与独享权重/常数的尖角上下分格公式框（`formulaCard`，零 `RMSNorm/RoPE/SiLU/Softmax` 黑盒函数调用），以及包裹重复列的 `×5 / ×7` 循环外框（`loopFrame`），完整摊开 DSpark 推理（17 列）与训练（15 列）全链路。
- **无穿卡正交分轨总线、阅读/全局双视口与双击居中可关闭说明弹窗**：`SchematicBuilder` 自动为跨列依赖分配顶部/底部及循环内底部独立水平总线轨道，共享同源垂直扇出主干并在 `DsparkEdge.tsx` 渲染底色交叉桥接间隙（通过全图非端点卡片零几何碰撞单测校验）；默认以左起清晰阅读比例打开并支持触控板横向滚动及左下角 `全局总览 / 阅读比例` 一键切换；单击节点追踪高亮上下游链路，双击任意变量框或公式框弹出居中可关闭说明卡片（支持遮罩/`×`/`Esc` 关闭与上下游变量标签跳转，展示物理含义、维度轴拆解表、公式对照与 `DeepSpec` 源码定位）。

157 项前端单元测试（33 个测试套件）、Playwright 浏览器端到端回归与 34 项 Rust 后端单元测试通过；macOS 构建通过 `codesign --strict` 签名校验、`hdiutil verify` 镜像校验与编译路径脱敏检查。

## v0.1.48 · DSpark 原版逐变量演化架构图回归（无左栏无顶栏全画幅 · 四级逐变量展开 · 最里层双击不跳详情页）

2027-01-02，公开发布（macOS Apple Silicon 原生安装包 + 跨平台源码）。

- **迁回原架构分支 `Recipe + TensorNode` 逐变量演化引擎与原版样式**：重构 `src/domain/dspark-graph.ts`、`src/components/dspark/DsparkNode.tsx`、`DsparkEdge.tsx`、`DsparkWorkspace.tsx` 与 `src/styles-dspark.css`（移除 `DsparkInspector.tsx` 独立详情页及左侧栏/顶部工具条，仅左下角保留与右下角缩放控件对称的 `推理 / 训练` 与 `Qwen3-14B / 8B` 胶囊）；完整还原原版 `EndpointPreview`、`RepeatGuide`（支持切层/切步与「展开全部 5 层串联」切换）、`输入引用 / 输出` 模块边界、`20px \displaystyle` KaTeX 公式排版与具体多色整数张量形状，并加入零入度权重/历史节点就近紧缩排布与右侧虚线依赖通道全视野适配。
- **DSpark 推理与训练四级逐变量配方覆盖 & 最里层防误跳**：按 `DeepSpec` 源码逐变量建模共享冻结 `W_embed / W_lm`、`fc + hidden_norm` 母线、5 层 `Qwen3DSparkDecoderLayer`（可四级下钻至 `RMSNorm` 内部 `W_gamma / rms / X_norm`、Query 尾部切片 `RoPE` 内部 `omega / cos / sin / Q_rot`、双源共享 `W_k / W_v` 序列拼接、草稿缓存即时 `crop(start)` 与 `SwiGLU`）、7 步 `VanillaMarkov` `W1/W2`、`AcceptRatePredictor`、拒绝采样 `sample_residual` 及 `cumprod × exp(-k/4)` 混合损失（含 `.detach()` 停止梯度真值）；最里层叶子节点禁用双击跳转详情页，单击直接高亮上下游依赖流。

156 项前端单元测试（33 个测试套件）、Playwright 浏览器端到端回归与 34 项 Rust 后端单元测试通过；macOS 构建通过 `codesign --strict` 签名校验、`hdiutil verify` 镜像校验与编译路径脱敏检查。

## v0.1.47 · DSpark 清爽多级张量流架构画布重构（全画幅无侧栏 · 多级原地展开 · 单层循环 ×5 ⇄ 5 层串联母线对比）

2027-01-02，公开发布（macOS Apple Silicon 原生安装包 + 跨平台源码）。

- **全画幅纯净中心画布与分层渐进披露张量卡**：重构 `DsparkWorkspace.tsx`、`DsparkNode.tsx`、`DsparkEdge.tsx`、`DsparkInspector.tsx` 与 `styles-dspark.css`（移除挤压画布的 `DsparkCasePanel.tsx` 侧栏与多行顶栏，保留 `46px` 单行不换行工具栏与零闪烁同步受控视口 `computeFittedViewport`）；顶层采用无公式干扰的双行无截断浅彩模块卡、底部输出张量胶囊与 `B/H/T/D/V` 五色语义维度，点击 `›` 多级原地展开后再呈现内部变量 KaTeX 公式、圆形 `+` / `⊙` 算子节点与 `.detach()` 停止梯度虚线卡，并修复 `@xyflow/react` v12 动态更新时顶层 `width/height` 缺失导致的双击穿透问题。
- **全量 `DeepSpec` 多级张量 DAG、`5层串联母线` 对照与 Sugiyama 防交叉自动布局**：重构 `src/domain/dspark-graph.ts`，完整建模推理闭环与训练全链路三级子模块（覆盖 `prepare_target_cache.py`、`parser.py`、`common.py`、`qwen3/modeling.py`、`markov_head.py`、`loss.py`、`draft_ops.py`、`evaluator.py`、`base_evaluator.py`、`sampling.py`），在 `5× Qwen3DSparkDecoderLayer` 容器子栏提供「单层循环 ×5（`L0..L4`）⇄ 5层串联母线（`Layer #0..#4` 串行草稿流对比右侧 `C_target` / `M_flex` 并联只读广播干线）」即时切换；内置递归 Sugiyama 四遍重心排序、左/右最近外侧跳线通道自动分流、广播母线标签去重、`⤢` 子图独立聚焦面包屑与双击检视源码公式详情。

156 项前端单元测试（33 个测试套件）、Playwright 浏览器端到端回归与 34 项 Rust 后端单元测试通过；macOS 构建通过 `codesign --strict` 签名校验、`hdiutil verify` 镜像校验与编译路径脱敏检查。

## v0.1.46 · DSpark 训练与推理源码级双流架构图工作台（5 层双流主干原地拆解 · 实时算子 Case 推演 · 不遮挡源码数据抽屉）

2027-01-01，公开发布（macOS Apple Silicon 原生安装包 + 跨平台源码）。

- **首页并列「DSpark 架构图」工作台与双主图三泳道画布**：在 `LibraryHome.tsx` 与 `App.tsx` 新增并列第 3 张首页入口卡片及顶部持久工作区标签；新增 `src/domain/dspark-graph.ts`、`src/components/DsparkWorkspace.tsx`、`DsparkNode.tsx`、`DsparkEdge.tsx` 与 `src/styles-dspark.css`，按 `Target LLM ∥ 跨模型共享桥 ∥ DSpark Drafter` 三列泳道构建「推理闭环架构」与「训练全链路架构」双主图，真实呈现 `C_target` 五叉只读广播母线与草稿串行流异构拓扑，并支持 `5× Qwen3DSparkDecoderLayer`（含 `Layer 0..4` 切层）、`VanillaMarkov`、验证模块与混合损失模块的同画布原地展开及训练期 `∂L/∂θ` 反向梯度流染色。
- **源码算子实时 Case 推演引擎与右侧不遮挡分屏抽屉**：新增 `src/domain/dspark-cases.ts`、`DsparkCasePanel.tsx` 与 `DsparkInspector.tsx`；推理侧按 `DeepSpec` 算子实时演算 `VanillaMarkov.sample_block_tokens`、`AcceptRatePredictor`、`_confident_prefix_length`、`verify_draft_tokens`、`sample_residual` 与双端 `DynamicCache` `crop(start)`，训练侧实时演算 `create_dspark_attention_mask`、`build_eval_mask`（`.cumprod`）与指数衰减 $0.9\,\mathcal{L}_{\text{L1}} + 0.1\,\mathcal{L}_{\text{CE}} + 1.0\,\mathcal{L}_{\text{BCE}}$；单击节点在右侧不遮挡抽屉内同步呈现专属数据切面（二维 0/1 块掩码热力格、Markov 概率偏移柱状图、残差重采样分布、双 Cache 内存槽位条、三项损失拆解表、Target 抽取层位图）与 `DeepSpec` 核心 Python 源码对照。

156 项前端单元测试（33 个测试套件）、Playwright 浏览器端到端回归与 34 项 Rust 后端单元测试通过；macOS 构建通过 `codesign --strict` 签名校验、`hdiutil verify` 镜像校验与编译路径脱敏检查。

## v0.1.45 · Gemini/ChatGPT/DeepSeek 网页手动拖选公式逆向还原与知识网络中心卡片极简优化

2027-01-01，公开发布（macOS Apple Silicon 原生安装包 + 跨平台源码）。

- **网页手动拖选公式 KaTeX 视觉层 & MathML 逆向还原引擎**：新增 `src/domain/katex-html-to-latex.ts` 并升级 `MathExtension.ts`（`normalizeMathHTML`）与 `FormattedPaste.ts`；当在 Gemini（`output: "html"` 无 `<annotation>`）或 ChatGPT / DeepSeek 网页端手动鼠标框选公式（浏览器选区落在 `.katex-html` 视觉层或裸 `span.base` 片段而丢失 `.katex-mathml` `<annotation>`）时，自动从 `.msupsub` 基线偏移、`.mfrac`、`.sqrt`、`.mop.op-limits`、`.accent / .overline / .munder / .mover`、`.mtable` 矩阵/分段函数与纯 `<math>` MathML 逆向重建标准可编辑 LaTeX 公式；同时在 `src-tauri/src/lib.rs`、`bridge.ts`、`CommentPopover.tsx` 与 `editing.ts` 中新增 `read_clipboard_html`（macOS `NSPasteboard` `public.html`），使右键菜单「粘贴」与 `⌘V` 具备一致的富文本公式/代码解析能力。
- **知识网络中心聚焦卡片精简**：精简 `KnowledgeNetwork.tsx` 与 `styles-network.css` 中中心聚焦节点（`hop-0`）的卡片信息——移除底部 `直连 X 项 · 迷雾隐藏 Y` 统计文字，将左上角 `✓ 当前聚焦 / 核心聚焦` 胶囊精简为纯 `✓` 圆形图标，并保留被单击节点的 `📌 点亮` 徽标。

151 项前端单元测试（32 个测试套件）、Playwright 浏览器端到端回归与 34 项 Rust 后端单元测试通过；macOS 构建通过 `codesign --strict` 签名校验、`hdiutil verify` 镜像校验与编译路径脱敏检查。

## v0.1.44 · 全局关闭 macOS 系统英文拼写自动更正（杜绝技术术语被乱改 · 仅公式区保留 LaTeX 语法纠错）

2027-01-01，公开发布（macOS Apple Silicon 原生安装包 + 跨平台源码）。

- **三层关闭 macOS `WKWebView` 与全编辑框原生英文拼写自动更正**：`src-tauri/src/lib.rs` 新增 `disable_macos_webview_autocorrect`（仅在轻图自身 `kCFPreferencesCurrentApplication` 应用域关闭 `WebContinuousSpellCheckingEnabled`、`WebAutomaticSpellingCorrectionEnabled`、`NSAutomaticSpellingCorrectionEnabled` 及智能引号/破折号自动替换）；前端新增 `src/domain/input-hygiene.ts` 并在 `index.html`、`Editor.tsx`、`DiagramCodeBlock.ts`、`MarkdownWorkspace.tsx`、`MathPopover.tsx`、`KnowledgeNetwork.tsx`、`MindNode.tsx`、`CommentPopover.tsx`、`TyporaExtensions.ts` 等全部输入面显式设置 `spellcheck="false" autocorrect="off" autocapitalize="off"` 并拦截非组合态 `beforeinput` `insertReplacementText`，彻底杜绝 `dspark` 被系统自动弹窗改为 `Spark`。
- **公式中文输入法纠错严格隔离**：普通正文、代码与标题零拼写篡改，仅 `MathPopover.tsx` 公式编辑弹窗内保留 `autoCorrectLatexInput`（`、frac｛a｝｛b｝` → `\frac{a}{b}`）语法纠错。

150 项前端单元测试（31 个测试套件）、Playwright 浏览器端到端回归与 34 项 Rust 后端单元测试通过；macOS 构建通过 `codesign --strict` 签名校验、`hdiutil verify` 镜像校验与编译路径脱敏检查。

## v0.1.43 · 飞书/语雀级智能代码块（外部粘贴防错位 · 一键美化格式/压缩单行 · 默认自动换行 · 两段式全选与纯文本复制）

2027-01-01，公开发布（macOS Apple Silicon 原生安装包 + 跨平台源码）。

- **外部网页代码块粘贴语言头与正文归并修复**：升级 `FormattedPaste.ts`（`normalizeCodeHTML`）与 `markdown-paste.ts`（`tryParseWebpagePlainCodeCopy`、`reuniteDetachedIndentedLanguageTokens`、`deindentStandaloneFencedSource`），兼容 `code-block` 自定义元素、多 `<code>` 行块、CodeMirror / Monaco 容器、`Google Sans Code` / `SF Mono` / `JetBrains Mono` 等宽预格式块及分离语言徽标栏，消除语言名（如 `text`）单独变成代码块而真实代码散落为下方普通段落的问题。
- **结构化数据「美化格式 / 压缩单行」与默认自动换行**：新增 `src/domain/code-format.ts`，支持单条 JSON、多条 JSONL 与平衡 Python `dict / list` 字面量的一键 2 空格标准多行缩进美化与可读单行压缩（编辑态接入 ProseMirror 可撤销事务，阅读态支持原位即时切换）；代码块默认启用 `pre-wrap` 自动换行并在常驻顶栏提供「自动换行 / 横向滚动」一键切换。
- **飞书/语雀式常驻顶栏、两段式 `⌘A` 全选与块内纯文本复制**：重构 `DiagramCodeBlock.ts`（含常用语言首屏渲染 + 全量语言按需懒加载）与 `CodeBlock.tsx`，配备语言选择器、美化格式、自动换行、全选与复制按钮；代码块内按第 1 次 `⌘A` / `Ctrl+A` 仅全选当前代码块、第 2 次扩展至全文；在 `Editor.tsx`、`CodeBlock.tsx` 与 `CommentPopover.tsx` 中拦截块内复制仅写入纯文本并标记内部代码来源（`application/x-qingtu-code-plain` + `recordInternalCodeCopy`），粘贴到正文段落/列表时直接作为普通文字插入而不误建代码块；顺带加固 `Canvas.tsx` 首帧预置视口以消除开图瞬时聚焦竞态。

148 项前端单元测试（30 个测试套件）、Playwright 浏览器端到端回归与 33 项 Rust 后端单元测试通过；macOS 构建通过 `codesign --strict` 签名校验、`hdiutil verify` 镜像校验与编译路径脱敏检查。

## v0.1.42 · 知识网络「上一节点纯红线极简标识」防遮挡与四色边框纯净度优化

2027-01-01，公开发布（macOS Apple Silicon 原生安装包 + 跨平台源码）。

- **移除「上一路径」遮挡气泡与上一节点额外红框**：精简 `KnowledgeNetwork.tsx` 与 `styles-network.css` 中的上一焦点标识——去除连线中点自动渲染的 `↩ 上一路径` 胶囊（防止遮挡相邻节点文字），去除上一节点的强制红色边框（`.is-prev-node`）、`↩ 上一题` 卡片角标与目录树粉底高亮，使红/橙/绿/紫四色边框语义纯粹不混淆，仅将连接上一节点的连线本身由常规青绿色切换为红色。

144 项前端单元测试（29 个测试套件）、Playwright 浏览器端到端回归与 33 项 Rust 后端单元测试通过；macOS 构建通过 `codesign --strict` 签名校验、`hdiutil verify` 镜像校验与编译路径脱敏检查。

## v0.1.41 · 知识网络「蜂窝探照灯迷雾」与全图可见连线模式升级

2027-01-01，公开发布（macOS Apple Silicon 原生安装包 + 跨平台源码）。

- **交错蜂窝固定世界坐标与历史自动排布**：`src/domain/network.ts` 新增轴向蜂窝网格布局器（`layoutNetworkHoneycomb`、`findOpenHoneycombSlot`、`ensureNetworkWorldPositions`），为新增问题自动分配相邻无重叠蜂窝槽位，并在打开旧版 `(0, 0)` 坐标知识网络时自动无损展开为固定世界坐标（支持 `Alt/Option + 拖动` 单节点微调与顶栏「布局」重整，左下角全局网络雷达同步映射真实空间位置）。
- **探照灯跳数迷雾、拖动视野中心聚焦与单双击分工**：新增 `computeSpotlightGraphState` 与带防抖滞回的 `findCenterFocusNodeAtViewport`；中心焦点 `✓` 与 `1、2` 跳节点保持 `100%` 清晰不变浅，`3` 跳虚线半透明（`0.42`）、`4` 跳微弱（`0.16`）、`5+` 跳自动隐藏（`0`）；鼠标拖动视野时自动聚焦屏幕中心节点（保留上一中心红线回溯），单击节点仅点亮不变浅（`pinned`）并联动右侧卡片，双击节点平滑滑行居中，且跨「展开全文」会话完整保存镜头坐标与点亮集合（`workspace-session.ts`）。
- **「连线」模式全图可见自由连断**：开启「连线」模式后锁定当前中心节点为起点并解除全图迷雾（所有层数与孤立节点 `100%` 可见），支持自由拖动全图并点击任意节点即时建立或取消关联连线（含悬停预览虚线与 `Esc` 快捷退出）。

144 项前端单元测试（29 个测试套件）、Playwright 浏览器端到端回归与 33 项 Rust 后端单元测试通过；macOS 构建通过 `codesign --strict` 签名校验、`hdiutil verify` 镜像校验与编译路径脱敏检查。

## v0.1.40 · 全页固定内置「标题一」双向同步与多级有序列表紧凑排版优化

2026-12-31，公开发布（macOS Apple Silicon 原生安装包 + 跨平台源码）。

- **全页 Markdown 顶部固定内置「标题一」双向联动**：`MarkdownWorkspace.tsx` 与 `Editor.tsx` 新增 `MarkdownPageTitle` 固定内置标题一区（覆盖即时编辑、源码与分屏预览），完整多行展示卡片或知识网络长问题标题；编辑标题一实时同步 `node.title`、顶部打开标签名与根节点文档名，完整接入统一撤销/重做栈并支持 `Enter` / `↓` / `↑` 在标题一与正文间无感流转。
- **多级有序列表（`1. / 1.1 / 1.1.1`）紧凑缩进与同级位数对齐**：`src/domain/list-numbers.ts`、`ListNumbers.ts`、`RichContent.tsx` 与 `styles-content.css` 新增 `orderedListMeta` / `orderedListLabelPad` 自适应序号留白计算，首层 `1.` 与正文左边缘平齐（消除左侧冗余空白），嵌套子级每层仅递进 `1.05em`（较旧版 `3.5em/层` 节省 `55%+` 横向空间），且同级含双数位序号（如 `10.`）时自动对齐文字起始位置。
- **编辑器挂载初始化与极速撤回同步加固**：`state.ts` 新增 `subscribeState` 直连订阅并在 `Editor.tsx` `onCreate` 锁定初始文档快照，消除挂载期冗余历史帧与 `< 90ms` 极速输入后立即撤回时的 React 批处理不同步问题。

143 项前端单元测试（29 个测试套件）、Playwright 浏览器端到端回归与 33 项 Rust 后端单元测试通过；macOS 构建通过 `codesign --strict` 签名校验、`hdiutil verify` 镜像校验与编译路径脱敏检查。

## v0.1.39 · 知识网络极简交互升级（四色与 `✕/○/✓` · 左上角目录树 · 上一题红线 · 一键展开全文）

2026-12-31，公开发布（macOS Apple Silicon 原生安装包 + 跨平台源码）。

- **四色视觉标记、三态符号与右侧极简「展开全文」悬浮卡**：移除冗余文字难度标签、双版本切换栏与底部直连节点面板，升级为 `green / orange / red / purple` 四色圆点（联动节点卡片色带）与 `✕ / ○ / ✓` 三态掌握图标；右侧精简为不遮挡主画布的悬浮控制卡，点击「展开全文」（或双击节点）直接进入 `MarkdownWorkspace` 全页三视图大纲编辑器。
- **历史省流版与完整版自动无损合并**：前后端（`src/domain/network.ts` `migrateLegacyNetworkDocument` 与 `src-tauri/src/store.rs` `merge_legacy_network_brief_bodies`）在加载或导入旧版知识网络时，自动将同时存在省流版与完整版的节点按「省流版在上 + 分隔线 + 完整版在下」无损合并至 `node.body`（仅单版有内容时直接提升为主正文）。
- **左上角可最小化目录树与「上一问题」红线定位**：新增无环 BFS 生成树算法（`buildNetworkDirectoryTree`）构建左上角可折叠/可最小化的层级目录树；新增 `resolvePreviousFocusTrail` 在同心双环画布与全局雷达中以醒目红线 + `↩ 上一题` 徽标高亮连接点击前的上一个问题（跨全页编辑往返持久保持），并优化同心环层数标签位置避免遮挡顶部节点。

142 项前端单元测试（29 个测试套件）、Playwright 浏览器端到端回归与 33 项 Rust 后端单元测试通过；macOS 构建通过 `codesign --strict` 签名校验、`hdiutil verify` 镜像校验与编译路径脱敏检查。

## v0.1.38 · 知识网络右侧卡片内联编辑白屏崩溃修复与黏性工具栏优化

2026-12-31，公开发布（macOS Apple Silicon 原生安装包 + 跨平台源码）。

- **修复知识网络抽屉点击编辑触发整页空白崩溃**：`BodyEditor`（`src/components/Editor.tsx`）新增 `inlineTools` 属性并在 `KnowledgeNetwork.tsx` 右侧抽屉中启用 `InlineEditorTools` 与原生滚动容器（`.network-card-scroll`），彻底消除在 `ReactFlowProvider` 外部挂载 `FloatingEditorTools`（调用 `@xyflow/react` 的 `useViewport()`）引发的未捕获渲染异常。
- **黏性工具栏、双击直编与端到端回归防护**：为知识网络卡片编辑器配置顶部黏性格式工具栏样式（`src/styles-network.css`），支持双击同心环节点直接进入右侧卡片编辑，补齐浏览态卡片右键「粘贴」支持（`CommentPopover.tsx`），并新增 Playwright 真实浏览器端到端回归测试（`tests/ui/knowledge-network.spec.ts`）。

142 项前端单元测试（29 个测试套件）、Playwright 浏览器端到端编辑回归与 33 项 Rust 后端单元测试通过；macOS 构建通过 `codesign --strict` 签名校验、`hdiutil verify` 镜像校验与编译路径脱敏检查。

## v0.1.37 · 同心双环 2 层「知识网络」与省流版/完整版双卡片工作区

2026-12-31，公开发布（macOS Apple Silicon 原生安装包 + 跨平台源码）。

- **首页并列「创建新的知识网络」与自由球网状模型**：在 `LibraryHome.tsx`「创建新的思维导图」右侧新增并列「创建新的知识网络」卡片入口（保留原有 `.create-map-card` 选择器兼容，同步接入顶部标签栏、文档列表与 `.qmap` 项目导入导出）；新增 `src/domain/network.ts` 与 Rust 端 `validate_network_document`（`src-tauri/src/store.rs`），支持以「我做的核心事项」为锚点向外延展问题节点、建立允许成环的自由网状关联边（`networkEdges` + 可选关系标签）、三级问题难度（`basic / medium / deep`）、三级每日自测掌握状态（`todo / learning / mastered`）及不误删邻居的单节点安全移除。
- **同心双环 2 层局部聚焦视图（2-Hop Concentric Dual-Ring）**：新增 `src/components/KnowledgeNetwork.tsx` 与 `src/styles-network.css`，基于 BFS 计算当前焦点的 `0 / 1 / 2` 层局部子图与扇区重心防碰撞排布，将 `3+` 层远端节点自动折叠为边界节点右上角 `+N` 角标；支持点击邻居丝滑移入圆心、漫游历史面包屑、「回到核心事项」、全网关键词与「待讲透」筛选器、左下角全局网络雷达缩略图、孤立节点暂存托盘、PNG 视野导出及跨标签会话状态记忆（`workspace-session.ts`）。
- **右侧「省流版（`≤ 1000 词`）」与「完整版（无限制）」双版本 Markdown 卡片**：支持在右侧可调宽抽屉中一键切换省流版与完整版；前后端采用完全一致的 Unicode 中英数与公式词数统计算法严格执行省流版 `≤ 1000 词` 门禁（编辑器实时进度条与超限一键移入完整版辅助）；通过 `encodeBodyTargetId` 打通 `BodyEditor`、`RichContent`、`CommentPopover`、`MarkdownWorkspace` 全页三视图编辑与 `presentation.ts` 网络幻灯片串联演示，双版本均完整支持轻图全部扩展 Markdown 与无损媒体能力。

142 项前端单元测试（29 个测试套件）与 33 项 Rust 后端单元测试通过；macOS 构建通过 `codesign --strict` 签名校验、`hdiutil verify` 镜像校验与编译路径脱敏检查。

## v0.1.36 · 幻灯片演示原生系统全屏修复（彻底消除 macOS WebKit `Click to Exit Full Screen` 灰屏）

2026-12-30，公开发布（macOS Apple Silicon 原生安装包 + 跨平台源码）。

- **桌面端原生窗口全屏替代 WebKit DOM 元素全屏**：新增 Rust 端 `get_window_fullscreen` / `set_window_fullscreen` 命令（`src-tauri/src/lib.rs`、`src-tauri/capabilities/default.json`）、前端桥接（`src/bridge.ts`）与全屏状态协调器（`src/domain/presentation-fullscreen.ts`）；桌面应用内幻灯片演示点击「全屏 / 退出全屏」（或按 `F11`）改为直接调用系统主窗口原生全屏（macOS `NSWindow.toggleFullScreen:`），彻底根治 `WKWebView` 下对顶层 `<dialog>` 调用 `document.documentElement.requestFullscreen()` 导致整个窗口变成 `Click to Exit Full Screen` 灰屏无法展示的问题（浏览器开发预览继续保持标准 HTML5 Fullscreen 回退）。
- **macOS 空间切换动画防抖对账、目录自动收起恢复与 `Esc` 逐级退出**：进入演示全屏时自动收起左侧「演示目录」并压缩舞台留白以最大化投影画面，退出全屏时自动还原进入前的目录开合状态；内置 macOS 全屏动画过渡保护期与动画结束自动对账，同时监听系统绿色全屏按钮 / `Ctrl+Cmd+F` 外部全屏切换；在演示发起的全屏状态下按 `Esc` 先退出全屏保留当前幻灯片，再次按 `Esc` 退出演示，直接点击「退出演示」则在卸载时自动恢复常规窗口（若进入演示前窗口本就处于系统全屏则原样保留）。

138 项前端单元测试（28 个测试套件）与 32 项 Rust 后端单元测试通过；macOS 构建通过 `codesign --strict` 签名校验、`hdiutil verify` 镜像校验与编译路径脱敏检查。

## v0.1.35 · 多文档跨标签精准位置记忆（PDF 页内段落锚点还原 · Markdown 三视图滚动与选区保持）

2026-12-30，公开发布（macOS Apple Silicon 原生安装包 + 跨平台源码）。

- **PDF 阅读器跨标签精准页码与页内段落还原**：新增 `src/domain/workspace-session.ts` 并重构 `PdfWorkspace.tsx` 会话恢复管线，修复切换标签重挂载时 `scrollTop = 0` 与初始占位宽度提前覆盖已保存页码的竞态问题；在真实容器宽度测量完成后通过 `useLayoutEffect` 于首帧绘制前按「页码 + 页内偏移比例（`pageOffsetRatio`）」同步定位（同步联动左侧页码/目录高亮滚动），即使无书签导航栏、收起侧边栏或改变窗口宽度也能精确回到原页原段；新增 8 条上限的 PDF 页面尺寸与目录元数据 LRU 缓存，消除多标签切换时对上百页 PDF 的重复页面扫描。
- **Markdown 全页编辑三视图滚动、光标选区与大纲状态保持**：修复 `BodyEditor`（`Editor.tsx`）在 `fullPage` 模式下每次挂载强制将光标设为 `0` 且无 `preventScroll` 导致滚回文首的问题；`MarkdownWorkspace.tsx` 完整持久化并还原每个标签的视图模式（即时编辑 / 源码 / 分屏）、大纲栏显隐状态、精确滚动条像素（含高度变化比例回退）与文本选区，并在卸载前通过 `useLayoutEffect` 捕获最新滚动快照。
- **画布长卡片与幻灯片演示页码会话记忆**：`MindNode.tsx` 与 `MarkdownPresentation.tsx` 接入有界 LRU 会话存储（上限 64 条纯数值记录），跨导图切换或重新打开演示时自动恢复原卡片滚动位置与上次阅读的幻灯片页码。

134 项前端单元测试（27 个测试套件）与 32 项 Rust 后端单元测试通过；macOS 构建通过 `codesign --strict` 签名校验、`hdiutil verify` 镜像校验与编译路径脱敏检查。

## v0.1.34 · 现代幻灯片演示 2.0（二维智能母版 · 三档弹性防碎页 · 零延迟有界缓存 · 导图串联路演）

2026-12-29，公开发布（macOS Apple Silicon 原生安装包 + 跨平台源码）。

- **二维空间智能母版、长公式自动等比微缩与三档弹性分页**：重构 `src/domain/presentation.ts` 并新增 `PresentationBodyView.tsx` 与 `presentation-fit.ts`，无需手写布局指令即可自动将同节内 `2~6` 个同级 `H3/H4` 小节或 `- **关键词**：说明` 结构化列表转换为双列/三列/田字格 **Bento 卡片矩阵（`bento`）**，将“说明文字 + 单图/Mermaid/代码/中等表格”转换为 **左右黄金双栏（`split`）**，将开篇标题+引言合并为 **大封面（`cover`）**，单视觉主块支持 **`r-stretch` 全高居中（`focus`）**，少字结论/引用自动放大居中（`statement`）；精简页眉与标题区占比（正文净高提升至 `554px / 634px`），对超宽数学公式（`$$...$$` 与 `$...$`）、宽表格及略高单块内容启用 `\resizebox` 式自动等比例微缩（消除横向拉动与冗余“展开长内容”按钮）；保持普通自然段语义完整不腰斩，并通过 `normal (26px) / medium (22.5px) / compact (19.5px)` 三档弹性字号自适应与短尾吸收大幅减少零碎“续页”。
- **零帧同步快速测量、有界 LRU+TTL 会话缓存与 0ms 瞬时换肤**：`presentation-measure.tsx` 预热懒加载模块并对无异步等待元素的页面启用 0 帧同步直读（排版提速 20x+）；将「青岚 / 学术 / 暗夜 / 暖调」4 套主题切换与工具栏按钮彻底从重排版依赖中解耦（0ms 纯 CSS 即时切换，零重新加载）；新增上限 6 条 + 5 分钟 TTL 自动过期的有界 LRU 排版缓存与空闲画幅预热，既秒切 `16:9` / `16:10` 与演示范围，又杜绝长期内存驻留。
- **思维导图多节点串联路演与现场演讲工具箱**：在画布顶栏与节点属性面板新增「导图演示 / 演示分支」，支持单卡片 / 当前分支 / 整张导图实时切换、总纲路线图点击直达与纯文字叶子自动聚合；内置逐条聚焦（`F`，支持 Bento 卡片、列表与表格行步进）、红色激光笔（`L`）、双击局部高清放大检视（`75% ~ 250%`）、九宫格鸟瞰总览（`O` / `G`）、`[原文]{>>评论<<}` 私密提词抽屉（`N`）与演讲计时器；标题完整渲染行内数学公式与代码标签。

131 项前端单元测试（26 个测试套件）与 32 项 Rust 后端单元测试通过；macOS 构建通过 `codesign --strict` 签名校验、`hdiutil verify` 镜像校验与编译路径脱敏检查。

## v0.1.33 · 全链路交互与落盘防卡顿深度优化

2026-12-29，公开发布（macOS Apple Silicon 原生安装包 + 跨平台源码）。

- **编辑器全选与大范围拖选 `O(1)` 工具栏状态提取**：新增 `src/components/editor-toolbar-state.ts`，通过选区 `$from / $to` 祖先栈直读与有界边缘位掩码交集一次性计算全部 19 项工具栏激活态与属性，替代原先每次 `onSelectionUpdate` / `onUpdate` 及 JSX 重绘中多达 30+ 次的 `editor.isActive(...)` 全树 `nodesBetween` 遍历。
- **阅读态与分屏预览渲染加速及右键选区有界扫描**：`src/domain/code-highlight.ts` 与 `CodeBlock.tsx` 增加 192 项 LRU 语法树缓存、10 语言快速自动识别采样与 `24,000` 字符安全上限（避免未标语言超长文本跑全量 37 语法回溯）；`list-numbers.ts` 跳过全部段落与代码块遍历；`RichContent.tsx` 引入顶层块级 `React.memo` 隔离并将 `RichTable` 的 `ResizeObserver` 绑定至不可变表格节点引用；`CommentPopover.tsx` 的 `extractBrowseSelection` 改为基于 `commonAncestorContainer` 与 `TreeWalker` 的 `O(选区长度)` 扫描并复用右键快照。
- **SQLite 自动落盘减负与并发 IPC 防阻塞**：`src-tauri/src/documents.rs` 与 `store.rs` 在 `Store::save` 中跳过 `recent_id` 未变时的冗余 `write_settings()` 原子双文件 `fsync`，跳过即将被 `upserts` 覆盖或删除节点的旧 JSON 反序列化，并对未改动兄弟卡片免除重复递归 `validate_body`；前端 `state.ts` 对超过 128 KB 的大卡片后台自动保存启用自适应合并防抖。
- **源码大纲 `O(log H)` 二分定位与画布 `O(1)` 高度/素材索引**：`outline.ts` 与 `MarkdownWorkspace.tsx` 新增零 `split` 单遍标题偏移预计算与 `findActiveHeadingIndexAtOffset` 二分检索（即时编辑选区联动同步改为 `requestAnimationFrame` 节流）；`layout.ts` 为 `blockHeight` 增加双模式 `WeakMap<RichNode, number>` 零字符串分配缓存；`state.ts` / `Media.tsx` / `Editor.tsx` / `VideoExtension.ts` 将素材查询统一升级为 `WeakMap` 驱动的 `O(1)` `getAssetById` 哈希表；`Canvas.tsx` 消除首屏资源尚未就绪期间的逐帧 `offsetWidth / offsetHeight` 强制同步回流。

124 项前端单元测试（26 个测试套件）与 32 项 Rust 后端单元测试通过；macOS 构建通过 `codesign --strict` 签名校验、`hdiutil verify` 镜像校验与编译路径脱敏检查。

## v0.1.32 · 长文档外部粘贴与撤回零卡死深度修复

2026-12-29，公开发布（macOS Apple Silicon 原生安装包 + 跨平台源码）。

- **拦截 macOS `WKWebView` 原生 `undo:` / `beforeinput` DOM 篡改**：在 macOS 应用菜单中将 `Edit → 撤销 / 重做`（`⌘Z` / `⇧⌘Z`）由系统原生 `PredefinedMenuItem`（向 `WKWebView` 发送 `sel!(undo:)` / `sel!(redo:)`）替换为轻图统一历史事件路由（保留弹窗输入框与未闭合源码草稿的局部文本撤销），并在 `BodyEditor` 与窗口捕获层拦截 `beforeinput`（`historyUndo` / `historyRedo`），彻底解决外部富文本粘贴后按 `⌘Z` 触发 WebKit 原生 C++ `CompositeEditCommand` 直接撕裂 ProseMirror DOM 并导致整篇长文档 `DOMParser` 重解析卡死的问题；同步为 `mathNodeView` 补齐 `data-math*` / `data-latex` 实时 DOM 属性。
- **双向 `WeakMap` 块级增量序列化与最小差异撤回同步**：新增 `src/components/editor-body-sync.ts`，以 `serializePmDocIncremental` 替代整树 `getJSON()`，并以 `syncEditorBodyIncremental`（支持顶层前后缀匹配及 `columns` / `callout` / 列表等嵌套容器下钻）替代整篇 `editor.commands.setContent` 全量替换。在数百上千块长文档中粘贴超过 5 块的外部章节再撤回时，未改动 `PMNode` 保持 100% `===` 引用恒等，直接命中 ProseMirror `ViewTreeUpdater.preMatch`，消除全篇 KaTeX 公式、扁平化表格 `ResizeObserver`、Mermaid 图表与 `qwidget://` 沙盒 `iframe` 的销毁重建风暴，并保持光标留在原撤销位置；同时将粘贴/拖放/插图设为独立撤销帧（粘贴前自动落盘未提交打字草稿），防止撤回粘贴时误撤回此前输入的文字。
- **代码块装饰树区间局部修补与超长源码往返加速**：`smart-code-highlight.ts` 新增内容 LRU 缓存并跳过普通文本块内联遍历，基于 `findDiffStart / findDiffEnd` 仅对变更区间重叠的代码块增量更新 `DecorationSet`（避免每次粘贴/撤回重新分配全篇上万个高亮 `Decoration`）；`markdown-document.ts` 将源码解析上限放宽至 50 MB 并增加块级序列化 `WeakMap` 缓存，`MarkdownWorkspace` 对超 2.4 万字符源码启用 `180ms` 自适应防抖提交（保存/撤销/切页仍 0ms 同步刷盘）。

120 项前端单元测试（25 个测试套件）与 31 项 Rust 后端单元测试通过；macOS 构建通过 `codesign --strict` 签名校验、`hdiutil verify` 镜像校验与编译路径脱敏检查。

## v0.1.31 · 融合式结构化阅读大纲与本地架构文档全面同步

2026-12-29，公开发布（macOS Apple Silicon 原生安装包 + 跨平台源码）。

- **标题行内公式与代码渲染**：重构大纲提取模型（`src/domain/outline.ts`），完整提取并渲染标题内的 `$...$` 行内数学公式与行内代码片段，修复标题公式在大纲中被吞掉的问题，同时修正源码视图跳转以跳过代码块内的 `#` 注释行并准确匹配带公式/粗体的标题。
- **知识库树形折叠大纲、论文自动编号与拖拽调宽**：基于祖先栈自动归一化标题视觉深度并区分主章节与子节字重、颜色及树状导引线；改为单行紧凑省略 + 悬停完整气泡；支持父章节 `▾/▸` 独立折叠与顶栏一键收起/展开全部子级；新增 `#` 按钮一键切换 `1 / 1.1 / 1.2.1` 论文式自动编号（不改写 Markdown 原文）；默认栏宽升级为 `252px` 并支持右边缘拖拽调节（`188px ~ 440px`）与双击重置。
- **实时阅读位置追踪（Scroll-Spy）与 Notion 式极简悬浮刻度条**：在即时编辑、分屏与源码模式下实时追踪滚动位置与光标所在章节，高亮青色左侧指示条并展示全文阅读进度百分比（折叠父章时自动归并高亮）；收起大纲侧栏后在左侧边缘保留极简章节进度刻度短线，鼠标悬停即滑出完整悬浮目录卡片。
- **全套本地文档与架构索引更新**：同步更新 `AGENTS.md`（补齐完整架构与核心模块速查索引）、`docs/markdown-workspace.md`、`docs/markdown-presentation.md`、`README.md` 与 `CHANGELOG.md`，清除旧版字数限制描述，方便跨对话快速衔接项目上下文。

116 项前端单元测试（24 个测试套件）与 31 项 Rust 后端单元测试通过；macOS 构建通过 `codesign --strict` 签名校验、`hdiutil verify` 镜像校验与编译路径脱敏检查。

## v0.1.30 · 超长 Markdown 单卡片防卡顿深度优化

2026-12-29，公开发布（macOS Apple Silicon 原生安装包 + 跨平台源码）。

- **多级有序列表零 `toJSON()` 遍历与单文本块增量映射**：重构 `ListNumbers` 插件，移除每次击键时的整卡 `doc.toJSON()` 全量拷贝；单段落/标题/代码块内部编辑直接走 `DecorationSet.map` 增量映射，块结构变化时仅扫描非文本容器节点（跳过全部段落文本与长代码块），并加固 `DiagramCodeBlock` 的 `sameMarkup + content.eq` 无变更短路判断。
- **自适应防抖提交与全链路消除重复 `JSON.stringify`**：`BodyEditor` 按文档尺寸在 `90ms ~ 450ms` 间自适应调节后台提交防抖（显式保存、退出与切换标签仍 0ms 同步提交），使用 ProseMirror `doc.eq` 与提交引用追踪消除 `commit`、`useEffect`、`MarkdownWorkspace` 即时编辑态与 `state.ts` 撤销栈权重计算中的重复整卡 `JSON.stringify`，并将全页大纲提取简化为顶层/容器块扫描。
- **交互式 `html-widget` 视口懒挂载休眠与离屏渲染跳过**：`attachWidget` 引入双阈值 `IntersectionObserver`（距视口 `900px` 预挂载、超出 `2200px` 自动休眠卸载 `iframe` 并释放沙盒缓存，PNG 导出与幻灯片演示自动全量激活）与 LRU 真实高度记忆缓存；`HtmlWidgetBlock` 折叠源码区改为展开时按需渲染 DOM，并为阅读态长卡片与分屏预览第 12 块起启用 `content-visibility: auto` 离屏布局重绘跳过。

112 项前端单元测试（23 个测试套件）与 31 项 Rust 后端单元测试通过；macOS 构建通过 `codesign --strict` 签名校验、`hdiutil verify` 镜像校验与编译路径脱敏检查。

## v0.1.29 · 解除单卡片块数与字数上限及超长卡片实时输入优化

2026-12-29，公开发布（macOS Apple Silicon 原生安装包 + 跨平台源码）。

- **彻底取消单卡片块数与字数限制**：移除前端 `validateBody`、编辑器 `commit` 与后端 SQLite `validate_body` 中的「500 个块 / 200,000 字符」与「600,000 字节」硬性拆分上限，并将结构递归深度保护放宽至 64 层、表格行列合并范围放宽至 1000，满足单张深度论文精读卡片同时内嵌多套大型交互式 HTML 组件、多张对比大表与完整公式推导的需求。
- **超长卡片实时击键零分配校验与大容量互通**：将 `Columns` 插件每次文档事务的整树 `transaction.doc.toJSON()` 校验改为直接遍历 ProseMirror 容器节点的零分配结构检查（跳过段落与长代码块内部文本序列化），消除百万字符级大卡片的击键分配开销；同步将交互组件沙盒单块上限提升至 50 MiB、原生文本剪贴板上限提升至 64 MiB、`.qmap` 项目 JSON 文件导入上限提升至 100 MiB，并优化超大卡片撤销栈保底策略。

110 项前端单元测试（23 个测试套件）与 31 项 Rust 后端单元测试通过；macOS 构建通过 `codesign --strict` 签名校验、`hdiutil verify` 镜像校验与编译路径脱敏检查。

## v0.1.28 · 全场景无损原图剪贴板复制与粘贴

2026-12-29，公开发布（macOS Apple Silicon 原生安装包 + 跨平台源码）。

- **全场景原图复制到系统剪贴板**：修复在卡片编辑器中单击选中图片（ProseMirror `NodeSelection`）后右键「复制」置灰以及按 `⌘C` / `Ctrl+C` 仅复制占位文字的问题。新增 Rust 原生图片剪贴板通道（macOS 写入 `NSPasteboard` `«class PNGf»` 无损 PNG 数据，`.png` 原文件零重编码直传、`.jpg` / `.webp` 自动无损解码封装；Windows 写入 32 位 `CF_DIB` 位图），覆盖卡片编辑态、卡片只读浏览态、Markdown 全页编辑（即时编辑与分屏预览）、导图画布独立图片节点以及全屏图片预览灯箱的右键「复制图片」与 `⌘C` / `Ctrl+C` 快捷键。
- **右键菜单与画布剪贴板图片直粘**：当系统剪贴板中为截图或刚复制的图片位图时，在卡片编辑态、卡片浏览态右键点击「粘贴」或按 `⌘V` 即可直接读取系统剪贴板图片并按 SHA-256 去重插入卡片正文或导图节点。

110 项前端单元测试（23 个测试套件）与 30 项 Rust 后端单元测试通过；macOS 构建通过 `codesign --strict` 签名校验、`hdiutil verify` 镜像校验与编译路径脱敏检查。

## v0.1.27 · 右键彩虹原位评论、表格扁平化微缩与双栏防抖公式悬浮框

2026-12-29，公开发布（macOS Apple Silicon 原生安装包 + 跨平台源码）。

- **正文右键专项菜单与 7 色原位冒泡评论**：移除顶栏工具条冗余按钮与框选干扰悬浮条，在导图卡片浏览态、编辑态与全页 Markdown 统一提供「复制 / 粘贴 / 评论」右键菜单（直连 macOS / Windows 原生系统剪贴板，消除 WebKit 二次粘贴确认弹窗，支持浏览态右键直接入卡智能粘贴）。新建评论从红橙黄绿青蓝紫 7 色随机选取虚线下划线标记；平时左键单击带虚线词句即可在正上方（近顶自动下翻）弹出冒泡框查看、改色、修改或删除（删除评论保留原文，支持撤销）；全页源码与粘贴双向支持 `[原文]{>>颜色: 评论<<}` 无损语法。
- **表格扁平化与论文式等比微缩一屏展示**：在表格左上角顶点外侧提供 `⇄ 扁平化` 一键切换胶囊（不遮挡表头且宽表无需右滑寻找，浏览态与编辑态均可直接切换，源码映射为 `:::table flat`）。开启后每栏强制单行展开不自动折行，完整保留用户手动分出的单栏多行，并对超宽表格按论文 `\resizebox` 方式自动等比微缩至一屏看全（保底 62% 字号）；同时将普通默认表格升级为 `table-layout: auto` 按内容自适应列宽与垂直居中。
- **双栏防抖数学公式悬浮框与中文输入法自适应纠错**：点击行内或独立公式改为弹出左右双栏悬浮冒泡框（不再内嵌撑大表格单元格）；左侧输入框按公式行数自适应增高展开，右侧实时预览在语法未闭合或指令有误时锁定上一帧正确画面不动并提示原因；内置中文输入法 `、frac｛a｝｛b｝` → `\frac{a}{b}` 等 1:1 光标不跳位自适应纠错（保留 `\text{...}` 内正常中文顿号），并消除 KaTeX 公式块底部的亚像素灰色滚动条。
- **Gemini 网页复制粘贴兼容、代码块零卡顿与交互组件稳固性**：解除行内代码 `code` 与加粗/斜体/链接/高亮/评论的互斥（修复复制粘贴 Gemini `` **`加粗代码`** `` 抛出的 `RangeError: Invalid collection of marks for node text: bold,code`），保护混合粘贴中的 `\underbrace` 下标与 `\!` 负间距；将代码块升级为按节点 `WeakMap` 增量高亮缓存与输入法安全刷新，同卡含多套 3 万字 HTML 组件时打字零卡顿；修复内联 `<svg>` 组件上下微晃，新增主动视频理解时间线交互示例（`docs/examples/proactive-video-cases-widget.md`）；确立每次更新同步推送文档与 GitHub Release 的版本归档恢复机制。

109 项前端单元测试（23 个测试套件）与 29 项 Rust 后端单元测试通过；macOS 构建通过 `codesign --strict` 签名校验、`hdiutil verify` 镜像校验与编译路径脱敏检查。

## v0.1.26 · Gemini 级交互式 HTML 组件、原图全宽画质与视觉位置自动布局

2026-12-23，公开发布（macOS Apple Silicon 原生安装包 + 跨平台源码）。

- **Gemini 级内嵌交互式 HTML 组件**：新增 `html-widget` / `widget` / `interactive` / `gemini` 交互代码块与编辑器工具栏 `✦` 按钮，基于独立无权限 `qwidget://` 沙盒协议隔离运行（`connect-src 'none'`，主窗口保持严格 `script-src 'self'` CSP），单卡片容量扩容至 500 块 / 200,000 字符。支持在「即时编辑」直接粘贴完整 `<!DOCTYPE html>` / `<html>` 自动识别封装（内置 Gemini 主题 CSS 变量兼容层）、内部高度自动贴合、编辑态长 HTML 源码一键折叠/展开、全屏交互视图、普通 `html` 代码块一键 `▶ 交互预览` 及 16:9 幻灯片整块交互演示；内置两套交互式论文图表复刻示例（`docs/examples/gemini-interactive-widgets.md`）。
- **图片 100% 原图画质与全宽同比例展示**：编辑态、分屏预览、卡片阅读态与图片节点统一直接加载 `assets/` 无损原图（新导入图片不再转存冗余压缩缩略图）；移除 `.editor-asset img` 的 `max-height: 250px` 与图片节点 `500px` 高度压缩及两侧灰色留白，按容器 100% 宽度同比例自适应高度。
- **正文图片与视频单双击分离**：Markdown 编辑态与画布阅读态中的图片和视频统一改为“单击选中高亮（支持直接按 `Delete` / `Backspace` 删除及撤销）、双击放大原图或展开播放视频（播放中支持一键收起）”。
- **按人眼可视位置自动整理布局与消除 macOS 拖动拖尾**：自由拖动及点击顶部「布局」时，自动按可见节点的真实视觉上下高度重排同级分支顺序并识别根节点左右跨侧拖放；移除触发 macOS `WKWebView` 局部重绘漏算的 `filter: drop-shadow` 与外扩 `outline-offset`，改为多层 `box-shadow` 并为拖拽节点启用独立 GPU 合成层，彻底消除节点拖动残影。

93 项前端单元测试与 28 项 Rust 后端单元测试通过；macOS 构建通过 `codesign --strict` 签名校验、`hdiutil verify` 镜像校验与编译路径脱敏检查。

## v0.1.25 · PDF 论文阅读、Typora 级即时 Markdown 与资源自动清理

2026-12-22，公开发布（macOS Apple Silicon 原生安装包 + 跨平台源码）。

- **PDF 论文节点与顶部阅读标签页**：新增 `pdf` 节点类型与本地 PDF 资料库存储（单文件上限 100 MiB，单文档/项目媒体上限提升至 500 MiB，支持 `.qmap` 完整打包导入导出）。自动提取 PDF 首页高清缩略图与总页数在导图画布展示；双击节点在主导航栏打开 `· PDF` 阅读标签页，支持连续滚动虚拟化渲染、缩放与适应页宽、目录书签与页码双栏导航、文字层选中复制、`Cmd/Ctrl + F` 全文搜索高亮跳转及切换导图后的阅读进度记忆。
- **卡片式图片/PDF 顶栏与单双击分离**：图片节点与 PDF 节点统一升级为带可编辑标题栏、右上角快捷打开/放大按钮与折叠开关的卡片式面板；画布媒体节点改为“单击选中（支持移动、连线或删除）、双击放大图片或打开 PDF 阅读标签页”。
- **Typora 级即时 Markdown 书写增强**（完整保留原有 Pele Mermaid 实时图表、双栏与幻灯片演示）：
  - 新增 `[] ` / `[ ] ` / `- [ ] ` / `- [x] ` 待办任务列表（`taskList` / `taskItem`），支持 `Tab / Shift+Tab` 多级子任务缩进，且在导图卡片阅读态与分屏预览中可直接单击复选框切换完成状态并自动保存。
  - 新增 `> [!NOTE]` / `TIP` / `IMPORTANT` / `WARNING` / `CAUTION` 五色提示块（`callout`，兼容 Obsidian 常用别名与自定义标题），编辑态点击徽章可循环切换类型。
  - 新增 `==高亮==`、`<u>下划线</u>`、`~下标~`、`^上标^` 行内格式；新增 `$$` 回车开公式块、```` ```lang ```` 回车开代码块/Mermaid 实时图表、`|a|b|` 回车建表、`---` 回车分隔线及 `Cmd/Ctrl + 1~6` 标题快捷键；补齐表格删行/删列/单元格对齐按钮与阅读态代码块语言标签及一键复制按钮。
  - 全页 Markdown「源码 / 分屏」序列化器与外部粘贴解析器完整支持上述所有扩展语法，双向无损同步不回退 JSON 保留块。
- **节点删除二次确认与磁盘无引用资源自动回收**：所有节点删除前弹出二次确认，自动扫描子树与卡片内嵌媒体统计预计释放空间；确认删除节点或首页删除整张导图后，按全库引用计数自动清理不再被任何节点引用的 `assets/` 与 `thumbs/` 磁盘文件并安全修剪失效撤销快照；「设置」面板新增本地媒体空间统计与一键清理未引用资源入口。

81 项前端单元测试与 27 项 Rust 后端单元测试通过；macOS 构建通过 `codesign --strict` 签名校验、`hdiutil verify` 镜像校验与编译路径脱敏检查。

## v0.1.24 · 单卡片 Markdown 演示

2026-10-28，公开发布，使用已验证的同一应用源码构建。

- 当前 MD 卡片的全页编辑新增“演示”，支持目录、键盘翻页、全屏和退出后继续编辑。
- 根据标题层级及实际渲染高度分页，续页继承标题与所属章节路径，不生成或改写原文。
- 段落、列表、普通代码和简单表格可拆页；双栏、Mermaid 和其它完整内容优先保留，超长内容可滚动或展开查看。
- 演示使用已提交正文的快照，保留行内样式、公式、媒体引用和原卡片数据。

71 项单元测试、40 项相关界面回归和 20 项独立桌面检查通过；独立验证前端的 84 个文件与正式构建逐项 SHA256 一致。本版未重新执行完整历史界面回归；超长完整内容可能需要滚动或展开，暂不提供逐页人工合并和 PPTX 导出。

发布材料隐私修订：撤下演示截图、体验项目及原始构建源码附件，公开测试示例改用通用名称，辅助脚本移除固定的本机用户路径。历史提交与标签使用项目身份及 GitHub 隐私邮箱；安装程序以通用编译路径重新构建。

macOS 构建补充（2026-12-21）：新增 macOS（Apple Silicon `arm64`，macOS 11.0+）原生 `.app` 与 `.dmg` 打包支持，补齐多分辨率 Retina `icon.icns` 图标与 Ad-hoc 资源束签名；适配 macOS 资料库路径分隔符、`Option+A` 正文/代码块选择快捷键、Finder `.qmap` 文件关联启动与 Dock 窗口恢复。通过 73 项前端单元测试、24 项 macOS Rust 后端测试、签名与镜像校验及实机 `WKWebView` 启动验证，安装包同样使用编译路径脱敏映射构建。

## v0.1.23 · Markdown 全页编辑与紧凑布局

2026-10-28，公开发布，包含 0.1.21、0.1.22 本地预览阶段的功能与调整。

- 当前 MD 卡片支持在独立标签页全页编辑，提供即时编辑、源码、分屏和可收起的大纲，正文自动同步回原卡片。
- 双栏、比例、公式、代码、Mermaid、本地图片与视频继续保留；复杂结构以扩展语法及内容保留块表示。
- 编辑视图、大纲开关和返回操作合并到主导航栏，去掉重复标题行。

- 删除 Markdown 全页编辑底部的操作提示和“当前卡片 / 正文自动同步”状态栏。
- 即时编辑、源码和分屏的正文区域延伸到窗口底部，减少阅读干扰。
- 保存状态继续通过顶部主导航栏显示，编辑与自动保存逻辑保持原有行为。

64 项单元、8 项全页编辑检查与 16 项独立桌面检查通过。完整 95 项浏览器回归初测 92 项通过、3 项未通过，其中 2 项复测通过；剩余顶部拖线用例在 0.1.22 归档源码与本版均出现相同断言超时。完整回归并非全部通过，详见本版验证记录。

## v0.1.22 · 精简 Markdown 编辑导航

2026-10-28，本地预览，未单独发布；功能已合入 0.1.23 公开版。

- 将即时编辑、源码、分屏、大纲开关和返回导图合并到顶部主导航栏。
- 删除重复显示卡片名称的整行，正文格式工具栏直接接在主导航栏下方，增加正文可用高度。
- 编辑页隐藏不适用的“Markdown 编辑”和“布局”按钮，返回导图后恢复原工具。
- 窄窗口下精简导航控件显示，避免主导航栏重叠或另占一行。

## v0.1.21 · Markdown 全页编辑

2026-10-28，本地预览，未单独发布；功能已合入 0.1.23 公开版。

- MD 内容卡片新增全页编辑入口，选中卡片也可从顶部“Markdown 编辑”打开。
- 当前卡片在独立标签页中编辑，提供本文大纲、即时编辑、源码与分屏视图；取消常驻的右侧卡片同步预览。
- 编辑使用原卡片正文和自动保存机制，返回导图时更新对应卡片；支持撤销、重做及保存重载。
- 保留双栏、比例、公式、代码、Mermaid、图片、视频与复杂表格。源码通过双栏扩展和内容保留块避免丢失专有结构。
- 未完成或无效的扩展源码保留在当前页，补全后继续同步。
- 阅读态按实际标题级别渲染，正文大纲支持定位标题。

## v0.1.20 · 图表拖动修复

2026-10-26。

- 修复图表全窗口预览在初始或适应比例下无法直接拖动的问题。
- 图形与空白区域均可按住左键平移；缩放后仍按鼠标实际距离移动。
- 取消平移范围限制，超长图放大后可拖到最底部并返回顶部。
- 新增缩小、放大、缩放比例与适应窗口控件；松手停止移动，Esc 返回。
- 按实际节点位置验收默认拖动、缩放后拖动和 81 节点长图的两端可达性。

58 项单元、87 项完整界面测试及 21 项独立桌面检查通过；验证与正式构建前端 SHA256 一致。


## v0.1.19 · Mermaid 图表

2026-10-25。

- 原有代码块新增 Mermaid 图表选项，支持标准围栏粘贴与逐字输入。
- Pele 1.6.0 本地渲染；编辑中显示源码和实时预览，阅读中显示 SVG。
- 图表可全窗口查看，支持滚轮缩放、拖动平移和 Esc 返回。
- 保存重开、撤销重做和项目导入导出保留图表源码。
- PNG 导出保留图表与配色，隐藏图表操作按钮。
- 提供流程图、饼图、时序图、思维导图和甘特图的可导入示例。
- 正文支持 Alt+A：按鼠标位置选择当前代码块或整篇正文，阅读与编辑均可使用。

本版构建验证：58 项单元测试、23 项相关界面检查、13 项桌面检查。详细范围见 `docs/release/0.1.19-verification.json`。

公开发布前再次通过 58 项单元测试与完整的 83 项浏览器界面测试，无失败、跳过或重试通过的用例。

## v0.1.18 · 首次公开发布

轻图是一款面向 Windows x64 的本地桌面思维导图工具，把结构化导图与富媒体内容卡片放到同一张画布上。

- 文字、内容卡片、图片和视频四类节点，自动布局与自由布局。
- 富文本与 Markdown 粘贴、LaTeX 公式、语法高亮代码块和表格。
- 正文多级列表支持 Tab 缩进、Shift+Tab 提升与层级编号。
- 原图全窗口预览，按鼠标位置滚轮缩放、左键拖动查看。
- 多父节点连接、更换父节点、正文与后代独立折叠。
- 首页文件夹、搜索、多导图标签、自动保存与撤销重做。
- `.qmap` 项目导入导出与 PNG 导出。

首次公开发布沿用已封版的 0.1.18 源码与安装包，版本号保持不变。

详细验证范围与限制见 `docs/release/0.1.18-verification.json`。
