# 轻图 · 模型架构实验版 0.1.53

这个分支保留了完整的 Windows 桌面应用，包括思维导图、Markdown 卡片、目录树和模型架构工作区。实验版独立编号，GitHub Releases 中的安装包对应正式版。

## 试用模型架构

从首页进入「模型架构」，选择一个内置模型，或打开可编辑的残差块。

- **浏览计算图**　可选 minimind、DeepSeek、GLM、Kimi、Qwen、π 和 OpenVLA 七个家族，共 44 个模型。展开重复层，沿连线查看张量来源、形状、去向和逐元素公式。
- **构造架构**　在编辑模式下新建 Transformer 残差块、MoE 残差块、SwiGLU 或空白架构。拖入组件，连接输入输出端口，再切换到预览。架构可以导出为 JSON。
- **推演前向过程**　修改示例参数，观察矩阵维度、缓存或动作生成过程的变化。界面使用配置和符号公式展示计算关系，不加载真实权重。

[编辑器操作说明](docs/model-architecture.md) · [实验版更新记录](CHANGELOG.md) · [内置模型目录](src/architecture/models/catalog.ts)

## 从源码运行

准备 Node.js 22.12 或更高的兼容版本、npm、Rust stable、Visual Studio C++ Build Tools、Windows SDK 和 WebView2。

~~~powershell
git clone --single-branch --branch experiment/model-architecture https://github.com/Pxyfcywl/qingtu.git qingtu-architecture
cd qingtu-architecture
npm ci
npm run dev
~~~

浏览器预览使用独立的本地数据。要测试桌面保存，先退出其他轻图窗口，再在新的 PowerShell 窗口中进入源码目录运行下列命令。首次启动时选择一个空文件夹作为测试资料库。

~~~powershell
$env:QINGTU_CONFIG_DIR = Join-Path $PWD '.tooling\architecture-config'
npm run tauri -- dev
~~~

实验版沿用轻图的应用标识。自行构建的安装包可能覆盖已有安装，建议先备份资料库。

## 测试与构建

~~~powershell
npm test
npm run build
npm run test:ui -- tests/ui/architecture.spec.ts tests/ui/r1.spec.ts
cargo test --locked --manifest-path src-tauri/Cargo.toml --lib
npm run tauri -- build --bundles nsis
~~~

## 后续合并参考

分支从独立的根提交开始。实验版开发起点为 [v0.1.24 的 882d8f5](https://github.com/Pxyfcywl/qingtu/commit/882d8f5ee439adf0bb15663a5b986849dcb38a00)。可用该版本作为文件对照基线，分别检查实验版和正式版的改动。

架构工作区在 [src/architecture](src/architecture)，桌面存储在 [architecture.rs](src-tauri/src/architecture.rs)。合并时还需检查首页入口、应用状态、Tauri 命令注册和资料库接口。实验版 0.1.49 至 0.1.53 也包含独立的编辑器改动。

[第三方组件许可与声明](public/third-party-notices.txt)
