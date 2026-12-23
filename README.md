<div align="center">

# 轻图 Qingtu

**把灵感展开，让知识连接。**

本地桌面思维导图 · 富媒体内容卡片 · Windows x64 / macOS Apple Silicon

[下载 v0.1.26](https://github.com/Pxyfcywl/qingtu/releases/tag/v0.1.26) · [观看宣传片](https://github.com/pxyfcywl/qingtu/releases/download/v0.1.18/qingtu-0.1.18-promo.mp4) · [反馈问题](https://github.com/pxyfcywl/qingtu/issues)

[![轻图 0.1.18 宣传片：把灵感展开，让知识连接](docs/media/promo-preview.gif)](https://github.com/pxyfcywl/qingtu/releases/download/v0.1.18/qingtu-0.1.18-promo.mp4)

上方为 0.1.18 的功能预览，点击观看 43 秒的完整宣传片（含配乐）；新版 Markdown 全页编辑与 Mermaid 图表见下方。

</div>

轻图把思维导图、论文阅读和内容笔记放在同一张画布上。用节点梳理结构，用卡片写下推导、代码和详细笔记，把本地 PDF 论文、图片、公式与视频连接到你的思路里。

**当前版本：v0.1.26 · Gemini 级交互式 HTML 组件、原图全宽画质与视觉位置自动布局（2026-12-23）。** 本地资料保存在你选择的文件夹中，日常使用无需登录账号。

## v0.1.26：Gemini 级内嵌交互式 HTML 组件、无损原图画质与视觉顺序自动布局

本版支持将 Gemini 网页端等生成的交互式图表/模拟器直接无缝内嵌进 Markdown 卡片交互，同时全面升级了论文长图原图画质、媒体单双击防误触删除与画布视觉布局体验：

- **Gemini 级内嵌交互式 HTML 组件（`html-widget` / `widget`）**：通过独立无权限 `qwidget://` 沙盒协议运行 HTML + CSS + SVG + JS 交互式组件（单卡片扩容至 20 万字符，随 `.qmap` 离线打包）。支持输入 ```` ```widget ```` 回车、点击工具栏 `✦` 按钮，或**直接在编辑器空行粘贴完整 `<!DOCTYPE html>` / `<html>` 源码自动封装**（内置 Gemini 主题 CSS 变量兼容层，从 Gemini 复制代码或浏览器 `Copy outerHTML` 粘贴即用）；高度随内部点击自动撑开，编辑态自动折叠长 HTML 源码不挡笔记书写，并支持全屏交互与 16:9 幻灯片整块交互播放。[查看两套复刻交互组件示例](docs/examples/gemini-interactive-widgets.md)。
- **图片 100% 原图画质与全宽同比例展示**：编辑态、分屏预览、卡片阅读态与图片节点统一直接渲染 `assets/` 无损原图（导入不再生成冗余压缩缩略图）；移除图片最大高度限制与两侧灰边，严格撑满正文宽度同比例展示。
- **正文图片 / 视频单双击分离**：卡片编辑器与阅读态内的图片、视频统一改为“单击选中高亮（直接按 `Delete` / `Backspace` 即可删除）、双击放大图片或展开播放视频”。
- **按人眼可视位置自动整理布局 & 消除 macOS 拖动拖尾**：自由拖动节点后点击顶部「布局」，自动按人眼可见的上下位置重排同级分支与子树轨道（支持根节点左右跨侧识别）；重构节点阴影与 GPU 合成层，彻底消除 macOS `WKWebView` 拖动残影。

[v0.1.26 安装与交互组件搬运指南](docs/release/0.1.26-install.md)

## v0.1.25：PDF 论文阅读、Typora 级 Markdown 书写与资源空间管理

本版围绕读论文与深度知识整理，补齐了本地 PDF 内置阅读标签页、卡片式图片/PDF 顶栏、Typora 风格即时 Markdown 语法，以及资料库磁盘资源自动回收：

- **PDF 论文节点与顶部阅读标签页**：支持选择或从访达/资源管理器拖入本地 PDF（单文件最高 100 MiB，按 SHA-256 去重存入资料库，导出 `.qmap` 随项目一起打包）。画布节点自动提取首页高清预览图与页数角标；双击节点即可在顶部导航栏打开独立 `· PDF` 阅读标签页，支持连续滚动、缩放/适应页宽、目录书签与页码双栏跳转、文字直接选中复制、`Cmd/Ctrl + F` 全文关键词搜索高亮，且在导图与多篇论文标签间切换自动保留阅读位置。
- **卡片式图片/PDF 顶栏与单双击分离**：图片与 PDF 节点均升级为带可写字标题栏与折叠开关的面板（双击标题即可备注论文核心结论或图注）；统一采用“单击选中节点（方便移动、连线或删除）、双击放大图片或打开 PDF 阅读”的防误触交互。
- **Typora 级即时 Markdown 书写全家桶**：在完整保留原有 Pele（Obsidian 风格）Mermaid 图表、双栏与幻灯片演示的基础上，新增：
  - **待办任务列表（Todo）**：输入 `[] `、`[ ] `、`[x] `、`- [ ] ` 自动变成同行对齐的复选框，支持 `Tab / Shift+Tab` 多级子任务；在导图画布阅读态无需双击进入编辑，**直接单击复选框即可打钩/取消并自动保存**。
  - **五色提示块（Callouts）**：输入 `> [!NOTE]`（及 `TIP` / `IMPORTANT` / `WARNING` / `CAUTION`，兼容 Obsidian `QUESTION` / `INFO` / `BUG` 等别名，支持自定义标题）自动渲染彩色提示框，点击左上角徽章可一键切换类型。
  - **行内标记与回车块触发**：支持 `==荧光笔高亮==`（`Cmd/Ctrl + Shift + H`）、`<u>下划线</u>`（`Cmd/Ctrl + U`）、`~下标~` / `^上标^`、`~~删除线~~`；支持单独一行输入 `$$` 回车直接展开公式框、```` ```mermaid ```` 或 ```` ```python ```` 回车直接展开实时图表/语法高亮代码块、`| 表头1 | 表头2 |` 回车直接生成表格、`---` 回车生成分隔线，以及 `Cmd/Ctrl + 1~6` 切换标题。
  - **代码块阅读增强与双向源码同步**：阅读态代码块右上角显示语言标签与一键复制按钮（PNG 导出自动隐藏）；上述全部扩展语法在全页「源码 / 分屏」及外部 Markdown 粘贴中均双向无损同步。
- **节点删除二次确认与未引用磁盘资源自动清理**：所有节点删除均弹出二次确认框，自动统计节点及子分支内包含的媒体文件数量与预计释放空间；确认删除节点或删除导图后，按全库引用计数自动从磁盘 `assets/` 与 `thumbs/` 彻底移除不再被引用的文件（跨节点/跨导图共用文件安全保留），并在「设置」面板提供本地媒体占用统计与「清理未引用资源」一键回收按钮。

[v0.1.25 安装与新功能说明](docs/release/0.1.25-install.md)

## v0.1.24：把当前 Markdown 卡片作为幻灯片播放

在 Markdown 全页编辑的顶部点击“演示”，按标题层级与实际内容高度生成 16:9 页面。只播放当前卡片，不使用 AI、不改写原文；退出后继续编辑。

- 长正文延续原章节标题，显示章节路径与“续页”，支持目录跳转、方向键翻页和全屏。
- 保留双栏、Mermaid、公式、本地图片与视频。段落、列表、普通代码和简单表格可拆页，表格续页重复表头。
- 超长完整内容可滚动或展开阅读；独立的 `---` 分隔线可用于手动分页。
- 目录可收起，底部翻页控件自动淡出。首版暂不提供逐页人工合并与 PPTX 导出。

[演示使用指南](docs/markdown-presentation.md)

## v0.1.23：在独立标签页编辑 Markdown 卡片

点击 MD 内容卡片右上角的“全页编辑卡片”，或选中卡片后点击顶部“Markdown 编辑”，即可在独立标签页中编辑当前卡片。修改自动同步回原卡片，保存和撤销沿用导图的操作记录。

- 提供即时编辑、Markdown 源码和源码 / 排版分屏，可收起的本文大纲支持定位标题。
- 保留双栏、比例、公式、代码、Mermaid、本地图片与视频；源码通过扩展语法与内容保留块表达专有结构。
- 编辑视图、大纲开关和“返回导图”合并到主导航栏，正文区不再显示重复标题行、底部操作提示或状态栏。
- 未完成的扩展源码保留在当前页，补全后继续同步；卡片名称在顶部标签显示，保存状态在主导航栏显示。

![Markdown 全页编辑：紧凑导航与双栏正文](docs/media/markdown-workspace.png)

[Markdown 全页编辑使用指南](docs/markdown-workspace.md) · [下载可导入的体验导图](https://github.com/Pxyfcywl/qingtu/releases/download/v0.1.23/qingtu-0.1.23-markdown-example.qmap)

![Markdown 源码与排版分屏](docs/media/markdown-source-split.png)

## Mermaid 图表：让代码变成图表

在内容卡片里写标准 Mermaid 代码，由本地打包的 **Pele 1.6.0** 绘制成 SVG。无需学习另一套图表语法，普通图表渲染不依赖联网服务。

- 沿用原有代码块，语言选择 **Mermaid 图表**；也可直接粘贴完整的 Mermaid 围栏。
- 编辑时同时显示源码与实时预览，完成编辑后直接阅读图表。
- 支持查看源码、全窗口放大、普通滚轮缩放、左键拖动平移和 Esc 返回。
- 保存、重新打开及项目导出保留图表源码；导图 PNG 导出保留配色并隐藏操作按钮。

![Mermaid 源码与实时预览](docs/media/mermaid-editor.png)

[下载可导入的五种图表示例](https://github.com/Pxyfcywl/qingtu/releases/download/v0.1.20/qingtu-0.1.20-mermaid-examples.qmap) · [查看 Markdown 示例](docs/examples/mermaid.md)

## 你可以用轻图做什么

| 功能 | 用法 |
| --- | --- |
| 思维导图 | Tab 添加子节点，Enter 添加同级节点，自由拖动后点击「布局」按当前人眼可视上下/左右位置自动整理 |
| 内容卡片（Typora 级） | 即时渲染 `[] ` 待办（阅读态直点打钩）、`==高亮==`、`> [!NOTE]` 五色提示块、上下标、下划线、公式、一键复制代码块与 `|a|b|` 快捷表格 |
| 交互式 HTML 组件 | 输入 ```` ```widget ```` 回车或直接粘贴 Gemini / Canvas HTML，在独立沙盒中内嵌运行多步模拟器与交互架构图，支持高度自适应与全屏交互 |
| PDF 论文阅读 | 导入或拖入 PDF 生成带可编辑顶栏的首页预览节点；双击在顶部打开 `· PDF` 标签页，支持缩放、目录、复制、`Cmd/Ctrl+F` 搜索与阅读位置记忆 |
| Markdown 全页编辑 | 当前卡片独立标签页，即时编辑、源码、分屏和大纲，所有扩展语法双向无损同步回卡片 |
| Markdown 演示 | 当前卡片按标题和内容高度分页播放，保留图表与交互式组件，支持续页、目录、键盘翻页和全屏 |
| Mermaid 图表 | 输入 ```` ```mermaid ```` 回车或在代码块中选择 Mermaid，由本地 Pele 实时绘制流程图、时序图、饼图、甘特图等 |
| 图片与视频 | 100% 无损原图全宽等比渲染；画布节点与正文内嵌图片/视频统一采用“单击选中（方便删除）、双击放大或播放” |
| 多级列表与待办 | 正文 Tab / Shift+Tab 调整层级，有序列表显示 `1.`、`1.1`、`1.1.1`，待办列表支持多级子任务 |
| 灵活组织 | 正文/媒体与后代分别折叠；更换父节点，或让一个节点连接多个父节点 |
| 资料与空间管理 | 首页文件夹与搜索、节点删除二次确认、无引用磁盘媒体自动清理与设置页一键空间回收 |
| 保存与分享 | 自动保存、撤销重做、含 PDF/图片/视频的 `.qmap` 项目导入导出、PNG 图片导出 |

![轻图的导图、公式、图片与视频节点](docs/media/overview.png)

## 下载与安装

前往 [v0.1.26 发布页](https://github.com/Pxyfcywl/qingtu/releases/tag/v0.1.26) 下载安装包，首次启动时选择资料库存储位置。普通使用无需安装 Node.js、Rust 或 Python。

- **macOS（Apple Silicon / M 系列芯片）**：下载 `qingtu-0.1.26-macos-arm64.dmg`，打开镜像后将 `轻图.app` 拖入 `Applications`（应用程序）即可使用，支持 macOS 11.0 及以上系统与 Finder `.qmap` 文件关联。
- **Windows x64**：v0.1.26 源码完整兼容 Windows x64（可按下方说明直接执行 `npm run tauri -- build` 构建）；如需直接下载现成 Windows 安装包，可前往 [v0.1.24 发布页](https://github.com/Pxyfcywl/qingtu/releases/tag/v0.1.24) 获取 `qingtu-0.1.24-windows-x64-setup.exe`。

更新前保存编辑并备份重要资料；程序目录与资料库分开存放。应用尚未进行商业代码签名（macOS 构建包含本地 Ad-hoc 签名；若首次打开时系统提示无法验证开发者，可在“系统设置 → 隐私与安全性”中点击“仍要打开”）。[详细安装与更新说明](docs/release/0.1.26-install.md)。

## 从第一张导图开始

1. 在首页点击“创建新的思维导图”。
2. 选中节点，按 Tab 新增子节点，按 Enter 新增同级节点。
3. 双击标题或卡片正文编辑，按 Esc 完成正文编辑。
4. 在内容卡片中插入公式、代码、表格、图片或视频；正文里的 Tab 用于列表缩进。
5. 用顶部“布局”整理画布，通过“导出”保存 `.qmap` 项目或 PNG 图片。

需要更大的正文空间时，使用卡片右上角“全页编辑卡片”。全页编辑中 `Ctrl+/`（macOS 为 `Cmd+/`）切换即时编辑与源码，Esc 返回导图；“分屏”用于同时查看源码与排版。

正文中按 **Alt+A**（macOS 为 **Option+A**）可根据鼠标位置选择内容：鼠标停在代码块内时选择该代码块，停在其余正文时选择整篇正文；阅读与编辑均可使用。

![内容卡片中的代码与表格](docs/media/code-table.png)

## 在卡片中插入 Mermaid 图表

双击正文，点击“代码块”，把光标放进代码块后，在工具栏“代码语言”里选择 **Mermaid 图表**。输入下面的源码即可预览：

```mermaid
flowchart TD
  A[提出想法] --> B[整理导图]
  B --> C[实现功能]
  C --> D{效果满意吗？}
  D -->|满意| E[完成交付]
  D -->|调整| C
```

也可直接粘贴包含三个英文反引号的完整 Markdown 围栏。支持的图表范围见 [Pele 官方示例](https://pele.run/examples)。Pele 使用自己的布局与配色方式，与 Mermaid.js 的外观和高级配置不完全相同；当前应用不启用图中外部链接与外部图片。

![五种 Mermaid 图表在导图卡片中显示](docs/media/mermaid-overview.png)

## 从源码运行

技术栈：Tauri 2、Rust、SQLite、React、TypeScript、React Flow、Tiptap 3、PDF.js、KaTeX、Pele、Vite。

准备 Node.js 22 LTS（或满足 Vite 7 要求的版本）、npm 与 Rust stable：

- **Windows**：Visual Studio C++ Build Tools、Windows SDK 和 WebView2。
- **macOS**：Xcode Command Line Tools（`xcode-select --install`）。

依赖版本由 `package-lock.json` 与 `src-tauri/Cargo.lock` 固定。

```bash
npm ci
npm run tauri -- dev
```

前端开发预览：`npm run dev`。浏览器预览使用独立的开发数据，桌面保存、项目文件和 PNG 导出需在桌面版使用。

```bash
npm test
npm run test:ui
cargo test --manifest-path src-tauri/Cargo.toml --lib
npm run tauri -- build        # 当前系统默认打包
npm run build:mac             # macOS 打包 .app 与 .dmg
```

`scripts/toolchain.ps1`、`scripts/toolchain.sh` 和 `tauri.tools.conf.json` 用于便携工具链环境；其他电脑使用自己安装的标准工具链即可。

## 发布与验证

v0.1.25 通过 **81 项前端单元测试（17 个测试文件）与 27 项 Rust 后端单元测试**，覆盖 PDF 素材哈希入库与封面页数提取、`.qmap` 含 PDF 项目导入导出、节点删除二次确认与跨导图共享素材保留/独占文件物理清理、Typora 级待办/提示块/行内标记的 Markdown 双向无损序列化与粘贴，以及 macOS 路径分隔符和快捷键兼容。macOS 产物通过 `codesign --strict` 签名校验、`hdiutil verify` 镜像校验与编译路径脱敏检查（二进制不含任何本机用户路径）。

历史版本验证记录见 [v0.1.24 验证记录](docs/release/0.1.24-verification.json) · [v0.1.24 生产源码指纹](docs/release/0.1.24-source-fingerprint.json) · [更新记录](CHANGELOG.md)。

完整性能、长期内存和干净系统安装验收仍沿用既有未完成状态。宣传片来自 0.1.18 的演示资料，新版截图来自隔离桌面验证。

## 第三方组件

第三方依赖的许可与声明见 [third-party-notices.txt](public/third-party-notices.txt)。本仓库暂未指定项目自身的开源许可证。
