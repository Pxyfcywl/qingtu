# 轻图 (Qingtu) 架构速查、维护与发版规范

本文档供日常迭代与开启新对话时快速恢复项目全局上下文，确保所有功能演进、性能防线与版本归档规范一致执行。

---

## 一、强制维护与发版规范

1. **有更新必同步文档与 GitHub 发版**
   - 每当完成并确认一项或一组相关功能更新 / 体验修复后，必须同步更新相关文档（`README.md`、`CHANGELOG.md`、`docs/` 下对应指南及 `docs/release/<version>-install.md`）并递增版本号（`package.json`、`package-lock.json`、`src-tauri/Cargo.toml`、`src-tauri/Cargo.lock`、`src-tauri/tauri.conf.json`）。
   - 提交代码、打对应 `v<version>` 标签并推送到 GitHub `main`，同时通过 GitHub Releases 发布最新安装包（`qingtu-<version>-macos-arm64.dmg`、`INSTALL.md` 与 `SHA256SUMS.txt`），以便任何时刻都能从 GitHub 历史版本直接降级回退或恢复。

2. **本机单应用与精简产物约束**
   - 本机始终**只保留唯一一个**正式安装的 `/Applications/轻图.app` 以及 `src-tauri/target/release/bundle/dmg/` 下**最新一期**的 `.dmg` 安装包。
   - 每次执行 `npm run build:mac` 并使用 `ditto` 覆盖 `/Applications/轻图.app` 后，立即注销并清理临时构建目录 `src-tauri/target/release/bundle/macos`、旧版 `.dmg` 与 `src-tauri/target/debug`，并保留 `src-tauri/target/.metadata_never_index`，防止 macOS Spotlight / 启动台出现重复应用图标。

3. **隐私脱敏与测试门禁**
   - 构建与测试统一先执行 `source scripts/toolchain.sh`（自动挂载便携工具链与 `--remap-path-prefix` 编译路径脱敏映射），确保发布二进制、Git 提交、标签与文档中 **0 条本机个人用户目录路径残留**。
   - Git 提交与标签统一使用项目公开隐私身份 `Qingtu <118432467+Pxyfcywl@users.noreply.github.com>`。
   - 发版前必须通过全量前端单元测试（`npm test`）、TypeScript 类型检查（`npx tsc --noEmit`）、Rust 后端单元测试（`cargo test --manifest-path src-tauri/Cargo.toml --lib`）、`codesign --verify --deep --strict /Applications/轻图.app` 与 `hdiutil verify` 镜像校验。

---

## 二、核心架构与功能模块索引（截至 v0.1.53）

### 1. 导图画布、多父图结构与资源空间管理
- **节点类型**（`src/domain/types.ts`、`src/components/MindNode.tsx`）：`text`（文字）、`card`（富媒体 Markdown 卡片，无单卡块数或字数上限）、`image`（无损原图节点）、`pdf`（PDF 论文节点，双击在顶栏打开 `PdfWorkspace.tsx` 独立阅读标签页）、`video`（本地 H.264 MP4 节点）。
- **单双击分离交互**（`src/components/Media.tsx`、`src/components/Editor.tsx`、`src/components/VideoExtension.ts`）：画布节点与正文内嵌的图片、视频、PDF 统一为**单击选中**（支持移动、连线、`⌘C` 复制原图或 `Delete` 删除）、**双击展开**（放大原图灯箱 / 打开 PDF 阅读页 / 播放视频）。
- **人眼可视位置自动布局**（`src/domain/layout.ts`、`src/components/Canvas.tsx`）：自由拖动后点击「布局」，按节点当前真实屏幕上下/左右位置重排同级分支与跨根节点左右侧归属；画布采用多层 `box-shadow` 与独立 GPU 合成层避免 macOS `WKWebView` 拖动拖尾。
- **二次确认与引用计数清理**（`src/actions.ts`、`src-tauri/src/documents.rs`）：删除节点前统计子树与卡片内嵌媒体空间，确认后按全库引用计数自动清理无引用的 `assets/` 与 `thumbs/` 磁盘文件（共享媒体安全保留）。
- **「蜂窝探照灯迷雾」知识网络工作区与 Anki 级「今日回顾」间隔记忆卡片**（`v0.1.37 ~ v0.1.53`，`src/domain/network.ts`、`src/domain/srs.ts`、`src/components/KnowledgeNetwork.tsx`、`src/components/AnkiReviewWorkspace.tsx`、`src/styles-network.css`、`src/styles-srs.css`、`docs/knowledge-network.md`）：首页「创建新的思维导图」右侧并列「创建新的知识网络」入口（`docKind: 'network'`），且首页右上角常驻 **「今日回顾」** 间隔记忆入口卡片（基于开源 FSRS-4.5 遗忘曲线 + 同日学习步长状态机，**与知识网络人工 `✕ / ○ / ✓` 标记完全独立互不篡改**；每日未入卡新题限额 `10` 道并**严格优先抽取最近新加入的问题**，答题页先展示 `Q`、点击 `显示答案` 渲染富文本/公式 `A` 并提供 `1 完全忘记 / 2 记住一半 / 3 能说出来 / 4 轻轻松松` 四档评分，其中前两档强制留在当日重练队列直到过关，后两档进入跨天动态间隔复习）；知识网络顶栏精简去除冗余「Markdown 编辑 / 网络演示」按钮，画布以「我做的核心事项」为起点在**交错蜂窝固定世界坐标**上向外延展问题节点（多子节点优先分配无视线遮挡的交错槽位）并支持球网状关联边（跨卡非相邻连线自动生成三次贝塞尔避障弧线绕过中间卡片）、绿/橙/红/紫四色分类与人工 `✕ / ○ / ✓` 标记；采用**视野探照灯跳数迷雾**（中心纯 `✓`、`1/2` 层 `100%` 清晰、`3` 层 `42%`、`4` 层 `16%`、`5+` 层隐藏 `0%`，仅上一节点连线变红），支持拖动视野自动聚焦中心、单击点亮（`📌 点亮`）、双击居中，以及点击**「连线」进入全图可见连断模式（无顶部提示横幅、无冗余文字胶囊，直接以高对比金色发光亮星 `★` 与暗淡灰星区分是否与中心连线）**。

- **「DSpark 架构图」从左往右纯数学原理图画布**（`v0.1.46 ~ v0.1.51`，`src/domain/dspark-graph.ts`、`src/domain/dspark-cases.ts`、`src/components/DsparkWorkspace.tsx`、`src/components/dspark/*`、`src/styles-dspark.css`、`docs/dspark-architecture.md`）：首页顶部并列第 3 张独立工作区入口卡片（挂载顶栏持久标签）；采用无左侧栏、无顶部工具栏的全画幅**严格单向从左往右（Left-to-Right）纯数学原理图**（推理 `23` 列、训练 `16` 列，强制所有正向依赖 `f.col > sv.col` **零折返连线**；左下角保留 `推理/训练`、`Qwen3-14B/8B` 与 `阅读比例/全局总览` 迷你胶囊），顶端横向排列按列拉伸的**彩色机制椭圆条**，下方由**柔和圆角变量框**（仅展示变量名、KaTeX 多色维度、框内虚线改名 `┄▸` 与 `↪ 下轮` 交接标）、**尖角上下分格纯初等数学公式框**（横线上方仅写唯一初等数学表达式并以右侧箭头代表赋值，横线下方列出局部中间量定义、独享权重维度与具体常数值如 $c_{\mathrm{mask}}=151669$，严格保证每个符号与左侧连入变量卡同名或在下方显式定义，零黑盒 Python 函数名）及 **`×5 / ×7` 循环外框**组成；配备**按最短曼哈顿距离与跨度嵌套排序的上下独立水平总线**、**DSATUR 冲突图着色的多色变量连线与同色总线胶囊**（多输入公式与同巷道连线两两颜色严格互斥，单击追踪高亮时保留各变量专属彩色并淡化无关连线）及**双击居中可关闭说明弹窗**（支持遮罩/`×`/`Esc` 关闭与上下游标签直接跳转，展示变量物理含义、各维轴拆解表与 `DeepSpec` 源码定位）。

### 2. Typora 级 Markdown 编辑、扩展语法与源码双向同步
- **编辑器内核与无干扰输入**（`src/components/Editor.tsx`、`src/components/TyporaExtensions.ts`、`src/domain/input-hygiene.ts`、`src-tauri/src/lib.rs`）：基于 Tiptap 3 / ProseMirror，行内代码 `RichCodeMark` 解除与加粗/斜体/链接/高亮/评论的互斥（完整兼容 Gemini 网页复合格式粘贴）；全应用输入面与 macOS `WKWebView` 应用域（`disable_macos_webview_autocorrect`）三层关闭系统英文自动拼写更正与智能标点替换（拦截非 IME `insertReplacementText`，杜绝 `dspark` → `Spark` 乱改技术术语，仅公式弹窗保留 LaTeX 中文输入法语法纠错）。
- **扩展语法双向映射**（`src/domain/markdown-document.ts`、`src/domain/markdown-paste.ts`、`src/components/FormattedPaste.ts`）：
  - `- [ ]` / `[] ` 待办任务列表（画布浏览态与分屏预览均可直接单击打钩保存）与 `1. / 1.1 / 1.1.1` **紧凑自适应多级有序列表**（`v0.1.40`，`src/domain/list-numbers.ts` `orderedListMeta` / `--li-pad`，首层贴边对齐正文、子级每层仅紧凑递进 `1.05em` 并按同级最大位数自动对齐文字）；
  - `[原文]{>>yellow: 评论<<}` **7 色彩虹极简无图标栏 Markdown 原位文字评论**（`v0.1.51`，`src/domain/comment.ts`、`src/domain/comment-markdown.ts`、`src/components/CommentExtension.ts`、`src/components/CommentMarkdownEditor.tsx`、`src/components/CommentPopover.tsx`）：统一通过右键菜单「复制 / 粘贴 / 评论」触发，左键单击虚线文字在正上方弹出无繁琐顶栏图标的极简冒泡框，原生内置按需懒加载的 Typora 级 Markdown 编辑器与 `<RichContent>` 渲染（支持加粗、行内代码、`$...$` / `$$...$$` 数学公式与网页拖选公式右键粘贴、可交互待办列表、智能代码块与表格，以及局部 `⌘Z / ⇧⌘Z` 撤销重做与幻灯片提词栏 Markdown 渲染）；
  - `:::table flat` **左上角尖角扁平化微缩表格**（`src/components/flat-table.ts`、`src/components/RichContent.tsx`）：每栏强制单行展开（保留本人手动多行），超宽表格按论文 `\resizebox` 方式自动等比微缩至一屏看全（保底 `62%`）；
  - `$...$` / `$$...$$` **双栏防抖数学公式悬浮框与网页拖选公式逆向还原**（`src/domain/latex-preview.ts`、`src/domain/katex-html-to-latex.ts`、`src/components/MathExtension.ts`、`src/components/MathPopover.tsx`、`src/components/math-node-view.ts`）：支持直接从 Gemini / ChatGPT / DeepSeek 网页端手动拖选无 `<annotation>` 的 `.katex-html` 视觉 DOM 或纯 `<math>` MathML（通过 `⌘V` 或 `read_clipboard_html` 右键粘贴）逆向重建标准 LaTeX 公式；点击公式弹出左右双栏气泡（不撑大原表格单元格），右侧实时预览在语法未闭合时锁定上一帧正确画面，内置 `、frac｛a｝｛b｝` → `\frac{a}{b}` 等中文输入法 1:1 光标安全纠错（保留 `\text{...}` 内正常顿号）；
  - **飞书 / 语雀级智能代码块**（`v0.1.43`，`src/domain/code-format.ts`、`src/components/DiagramCodeBlock.ts`、`src/components/CodeBlock.tsx`、`src/components/FormattedPaste.ts`、`src/domain/markdown-paste.ts`）：常驻顶栏集成语言选择（首屏常用语言 + 按需懒加载）、JSON / JSONL / Python `dict` **「美化格式 / 压缩单行」** 一键切换、默认开启的 **「自动换行 / 横向滚动」** 切换、**两段式 `⌘A` 块内全选**（第 1 次选代码块、第 2 次选全文）与 **块内纯文本复制**（块内复制粘贴到正文段落/列表作为普通文字，外部网页代码块粘贴自动归并分离语言头与代码正文，二者零冲突）；
  - ```` ```html-widget ````（及 `widget` / `interactive` / `gemini`）**沙盒交互式 HTML 组件**（`src/domain/html-widget.ts`、`src/components/widget-runtime.ts`、`src/components/HtmlWidgetBlock.tsx`）：通过独立无权限 `qwidget://` 自定义协议（`connect-src 'none'`）隔离运行，支持直接粘贴完整 HTML 自动封装、高度自适应与全屏交互；
  - ```` ```mermaid ```` 本地 Pele 1.6.0 实时矢量图表（`src/components/DiagramBlock.tsx`）与 `:::columns 3:2` 双栏布局。

### 3. 全页 Markdown 固定「标题一」联动与结构化融合大纲（`v0.1.31 ~ v0.1.40`）
- **顶部固定内置「标题一」双向同步**（`v0.1.40`，`src/components/MarkdownWorkspace.tsx`、`src/components/Editor.tsx`）：全页编辑（即时编辑 / 源码 / 分屏预览）在正文首行上方固定内置多行自适应 `30px`「标题一」（`MarkdownPageTitle`），直接编辑标题一实时同步 `node.title`、顶部标签名与根节点文档标题，完整接入统一撤销/重做栈并支持 `Enter` / `↓` / `↑` 在标题一与正文间无感流转。
- **大纲模型与视图**（`src/domain/outline.ts`、`src/components/MarkdownOutline.tsx`、`src/components/MarkdownWorkspace.tsx`）：
  - **富文本标题提取**：完整保留并渲染标题内的行内数学公式（`$p(x)$`）与行内代码标签，按祖先栈归一化视觉深度（即使以 `H2` 起步或跳级也自动对齐层级）。
  - **知识库树形折叠 + `#` 论文编号 + Scroll-Spy**：支持父章节 `▾/▸` 折叠与一键收起子级、顶部 `#` 一键切换 `1 / 1.1 / 1.2.1` 论文式自动编号（不改写 Markdown 原文）、随滚动与光标实时高亮当前章节及阅读进度百分比、拖拽右边缘自由调节大纲宽度（`188px ~ 440px`，记忆于本地偏好）。
  - **Notion 式极简悬浮刻度条**：收起左侧大纲栏把全屏宽度让给正文和大表时，左侧边缘保留精巧的悬浮进度刻度条，悬停即浮出完整交互目录面板。
- **跨标签精确阅读与编辑位置会话记忆**（`v0.1.35`，`src/domain/workspace-session.ts`、`src/components/PdfWorkspace.tsx`、`src/components/MarkdownWorkspace.tsx`、`src/components/Editor.tsx`）：有界 LRU 会话状态库完整记忆并无闪烁还原各标签的精确位置——PDF 阅读器按「页码 + 页内相对偏移」在首帧绘制前同步定位（并内置 PDF 尺寸/目录元数据缓存消除百页重扫与挂载覆盖竞态，即使收起侧栏或改变窗口宽度切回仍精确回到原页原段）；Markdown 全页工作区跨标签与跨模式完整保持即时编辑/源码/分屏视图模式、大纲收起状态、精确像素滚动条与光标选区（`focus({ preventScroll: true })` 杜绝跳回文首）；画布内嵌卡片与幻灯片演示页码同步支持会话记忆。

### 4. 现代卡片式幻灯片、二维智能母版与导图串联路演（`v0.1.34`）
- **二维空间智能排版与有界缓存引擎**（`src/domain/presentation.ts`、`src/components/PresentationBodyView.tsx`、`src/components/presentation-measure.tsx`）：
  - **7 种内容感知母版自动匹配**：首屏主标题+导语自动合成**大封面（`cover`）**；同节内 `2~6` 个同级 `H3/H4` 小节或 `- **关键词**：说明` 要点列表自动横向排成 **双列/三列/田字格 Bento 卡片矩阵（`bento`）**；“说明文字 + 单图/Mermaid/代码/中等表格”自动排为 **左右黄金双栏（`split`）**；单视觉主块自动 **`r-stretch` 居中撑满全高（`focus`）**；少字结论/引用自动 **放大居中（`statement`）**；外加章节过渡页（`divider`）与导图路线图页（`roadmap`）。
  - **三档字号弹性防碎页与秒开有界缓存**：普通自然段完整保留不腰斩；章节轻微超高时自动在 `normal (26px) → medium (22.5px) → compact (19.5px)` 三档密度间自适应收进单页（吸收孤立短尾，消灭琐碎“续页”）；测量器对无异步资源页面走零帧同步直读（提速 20x+），内置 **6 条上限 + 5 分钟 TTL 的有界 LRU 排版缓存** 与空闲画幅预热，4 套主题与交互按钮切换 **0ms 零重排**。
  - **单卡片 / 当前分支 / 整张导图一键串联**：导图画布顶栏「导图演示 / 演示分支」自动按树结构（多父连接去重）生成可点击跳转的总纲路线图页、聚合连续纯文字叶子为列表并串联卡片与媒体节点。
- **4 套主题、双画幅与现场演讲交互工具箱**（`src/components/MarkdownPresentation.tsx`、`src/styles-presentation.css`）：
  - **Gamma 级卡片质感与画幅切换**：内置 **现代青岚（`qingtu`）**、**学术论文（`academic`）**、**深邃暗夜（`dark`）**、**暖调讲义（`editorial`）** 4 套零延迟 CSS 主题（快捷键 `T`）及 `16:9` / `16:10` 画幅切换；标题完整渲染行内数学公式与代码标签。
  - **Quarto / Slidev 级现场演讲辅助与原生系统窗口全屏**（`v0.1.36`，`src/domain/presentation-fullscreen.ts`、`src-tauri/src/lib.rs`、`src/bridge.ts`）：支持**逐条聚焦揭示**（`F`，支持 Bento 卡片、列表、公式与实验表数据行逐项点亮）、**高帧率红色激光笔**（`L`）、**双击局部高清放大检视**（`75% ~ 250%`）、**九宫格鸟瞰总览**（`O` / `G`）及 **`[原文]{>>批注<<}` 演讲者私密提词栏**（`N`）与计时器；桌面端全屏统一走 Tauri 原生主窗口全屏（`NSWindow.toggleFullScreen:` + 动画窗口期防闪烁同步、自动收起/还原左侧演示目录、`Esc` 逐级退出），彻底杜绝 `WKWebView` 调用 DOM `requestFullscreen()` 触发 `Click to Exit Full Screen` 灰屏占位。

### 5. 原生无损剪贴板与超长单卡防卡顿管线
- **系统剪贴板直连**（`src-tauri/src/lib.rs`、`src/bridge.ts`）：文字走原生 `pbcopy` / `pbpaste` / Win32 `CF_UNICODETEXT`（无 WebKit 二次粘贴弹窗）；图片走 `copy_image_to_clipboard` 与 `paste_system_clipboard_image`（macOS `NSPasteboard` `«class PNGf»` 无损原图直写 / `.jpg` 无损转封装，Windows `CF_DIB`），覆盖编辑态、浏览态、画布图片节点与全屏预览灯箱的右键「复制图片」、`⌘C` 及右键「粘贴」。
- **超长单卡性能防线与粘贴撤回防卡死管线**（`v0.1.30 ~ v0.1.33`）：
  - `src-tauri/src/lib.rs` & `src/App.tsx` & `src/components/Editor.tsx`：macOS 原生菜单 `Edit → 撤销 / 重做`（`⌘Z` / `⇧⌘Z`）自定义接管路由至统一历史栈，并在编辑器层全面拦截 WebKit `beforeinput`（`historyUndo` / `historyRedo`），彻底杜绝 `WKWebView` 原生 C++ `CompositeEditCommand` 直接篡改 ProseMirror DOM 引发的整篇重解析卡死；
  - `src/components/editor-body-sync.ts` & `src/components/editor-toolbar-state.ts`：双向 `WeakMap<PMNode, RichNode>` 块级增量序列化与最小区间差异替换（撤回外部多块粘贴保持未改块 100% `===` 引用恒等，且每次粘贴独立成帧）；工具栏状态基于选区端点祖先栈与有界采样实现 `O(1)` 提取（消除全选 / 跨屏拖选时的 30+ 次全树遍历）；
  - `src/domain/code-highlight.ts` & `src/components/CodeBlock.tsx` & `src/components/RichContent.tsx`：阅读态与分屏预览代码块支持 LRU 缓存、快速语言识别子集与 `24,000` 字符截断保护；`RichContent` 顶层块级 `React.memo` 隔离 + `RichTable` 稳定 `ResizeObserver` + `CommentPopover.tsx` 浏览态选区 `TreeWalker` 有界扫描；
  - `src/components/ListNumbers.ts` & `src/domain/list-numbers.ts`：零 `doc.toJSON()` 容器遍历（跳过全部段落与长代码块），单文本块打字走 `DecorationSet.map` 快速通道；
  - `src/components/smart-code-highlight.ts`：按代码块 `PMNode` 的 `WeakMap` + 内容 LRU 双层语法高亮缓存，`[diffStart, newRangeTo]` 变更区间局部修补 `DecorationSet` B-Tree + 输入法安全延迟；
  - `src-tauri/src/documents.rs` & `src-tauri/src/store.rs` & `src/state.ts`：SQLite 自动保存仅在 `recent_id` 变更时刷新 `settings.json`（消除每秒双倍磁盘 `fsync`），跳过被覆盖节点的重复反序列化与未改动兄弟卡片的深层正文校验，超大卡片自动保存自适应合并，并提供 `WeakMap` 加速的 `O(1)` `getAssetById` 素材哈希索引；
  - `src/domain/outline.ts` & `src/domain/layout.ts` & `src/components/Canvas.tsx`：源码视图单遍零 `split` 标题偏移预计算 + `O(log H)` 二分光标追踪；画布离屏长卡 `blockHeight` `WeakMap` 零分配记忆化与首屏加载前零强制回流就绪检测；
  - `src/components/widget-runtime.ts` & `src/styles-content.css`：交互组件双阈值 `IntersectionObserver`（`900px` 预唤醒 / `2200px` 休眠卸载 `iframe` + LRU 高度记忆零跳动）与长文档阅读态 `content-visibility: auto` 离屏跳过。
