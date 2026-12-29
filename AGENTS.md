# 轻图 (Qingtu) 维护与发版规范

为保证项目随时具备清晰的版本回溯、降级与灾难恢复能力，并保持本地开发环境干净整洁，所有功能开发与问题修复遵循以下约定：

1. **有更新必同步文档与 GitHub 发版**
   - 每当完成并确认一项或一组相关功能更新 / 体验修复后，必须同步更新相关文档（`README.md`、`CHANGELOG.md`、`docs/` 下对应指南及 `docs/release/<version>-install.md`）并递增版本号（`package.json`、`package-lock.json`、`src-tauri/Cargo.toml`、`src-tauri/Cargo.lock`、`src-tauri/tauri.conf.json`）。
   - 提交代码、打对应 `v<version>` 标签并推送到 GitHub `main`，同时通过 GitHub Releases 发布最新安装包（`qingtu-<version>-macos-arm64.dmg`、`INSTALL.md` 与 `SHA256SUMS.txt`），以便任何时刻都能从 GitHub 历史版本直接回退或恢复。

2. **本机单应用与精简产物约束**
   - 本机始终**只保留唯一一个**正式安装的 `/Applications/轻图.app` 以及 `src-tauri/target/release/bundle/dmg/` 下**最新一期**的 `.dmg` 安装包。
   - 每次执行 `npm run build:mac` 并拷贝到 `/Applications/轻图.app` 后，立即注销并清理临时构建目录 `src-tauri/target/release/bundle/macos/轻图.app`、旧版 `.dmg` 与 `src-tauri/target/debug`，并保留 `src-tauri/target/.metadata_never_index`，防止 macOS Spotlight / 启动台出现重复应用图标。

3. **隐私脱敏与测试门禁**
   - 构建与测试统一通过 `source scripts/toolchain.sh` 启用 `--remap-path-prefix` 路径脱敏，确保发布二进制、Git 提交、标签与文档中 **0 条本机个人目录路径残留**。
   - Git 提交与标签统一使用项目公开隐私身份 `Qingtu <118432467+Pxyfcywl@users.noreply.github.com>`。
   - 发版前必须通过全量前端单元测试（`npm test`）、TypeScript 类型检查（`npx tsc --noEmit`）、Rust 后端单元测试（`cargo test`）及 macOS `codesign --verify --deep --strict` 校验。
