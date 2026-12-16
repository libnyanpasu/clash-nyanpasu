# Rust 构建性能、磁盘占用与 CI 流水线基线调研（`docs/spec/2026-12-15-rust-build-and-ci-optimization/research.md`）

r2 · 2026-12-15 · 代码基准 `origin/main` `eb0496f` · 承接 `docs/report/2026-11-09-rust-build-performance.md`

本文档汇总 2026-12-15 对 `libnyanpasu/clash-nyanpasu` 的全量实测证据，为 [design.md](design.md) 与 [tasks.md](tasks.md) 的每一项优化决策提供量化依据。r2 经 Claude Opus 5.5 与 Gemini 4 Neon 交叉审阅更正了若干事实与统计口径（详见各处标注）；**带日期标注的数据为快照，非 `eb0496f` 重测值**。

## 1. 承接 2026-11-09 历史基线

`docs/report/2026-11-09-rust-build-performance.md` 已完成第一阶段本地增量止血（开启 `[profile.dev]`/`[profile.test]` 的 `debug = 'line-tables-only'` 与内容指纹），当时测得单次改代码重链接从 `13m32s` 降至 `14.64s`，但明确遗留了四类未解根因：

| 历史遗留项（2026-11-09 实测）                                                                                       | 当前状态（`eb0496f`）                                                                                                                     | 影响                                                            |
| :------------------------------------------------------------------------------------------------------------------ | :---------------------------------------------------------------------------------------------------------------------------------------- | :-------------------------------------------------------------- |
| `backend/tauri/Cargo.toml` 声明 `crate-type = ['staticlib', 'cdylib', 'rlib']`                                      | 未拆分；单次桌面构建额外生成 `3.88 GiB` `.a` + `1.25 GiB` `.so`（合计 **5.13 GiB**，2026-11-09 观测值，未在 `eb0496f` 重测）              | 每次桌面本地构建与测试都额外链接、落盘移动端专用产物            |
| `backend/target` 历史哈希无限堆积（当时已达 **67 GiB**，其中 `debug/build/clash-nyanpasu` 占 31 GiB / 37 个旧目录） | 无清理机制，且 `rust-toolchain.toml` 持续滚动 nightly 导致反复整库失效（`67 GiB`、`31 GiB / 37 个旧目录` 均为 2026-11-09 观测值，未重测） | 活跃开发者本地 `target/` 常态 18–45 GiB，多 worktree 下 60+ GiB |
| 为 Btrfs/ReFS worktree 复用引入了 nightly 独占的 `checksum-freshness`                                               | 全仓被迫绑定 `nightly-2026-12-14`（因下一版 nightly 触发 `rust#165263` 崩溃）                                                             | 失去 6 周 beta 缓冲，每次升级全量清空本地与 CI 缓存             |
| 未覆盖 CI 流水线、多版本依赖膨胀与 feature 碎片化                                                                   | CI `push` 均耗 80.1m（42% 取消），Nightly 均耗 118.1m                                                                                     | PR 与合并队列严重阻塞                                           |

## 2. Nightly 工具链全仓审计数据

扫描范围：`backend/` 与 `tools/` 下全部 **1,035 个 `.rs` 文件**、**40 个 `Cargo.toml`**（`git ls-files 'backend/*Cargo.toml' 'tools/*Cargo.toml'`）、`backend/Cargo.lock`（1,398 包）、`.cargo/config.toml`、`backend/.cargo/config.toml`、`backend/rustfmt.toml`、`package.json`、`scripts/` 与 `.github/workflows/`。

| 审计类别                        | 扫描范围                    |              Nightly 强依赖数 | 明细与稳定化状态（2026-12-15，Rust Stable `1.100.1`）                                                                                                                                                                                                              |
| :------------------------------ | :-------------------------- | ----------------------------: | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `#![feature(...)]` / `cfg_attr` | 1,035 `.rs` 文件            |                         **0** | 零编译器不稳定特性                                                                                                                                                                                                                                                 |
| 不稳定 `-Z` 命令行参数          | 配置、脚本、CI              |                         **0** | 无 `-Z` 传递                                                                                                                                                                                                                                                       |
| 不稳定 Cargo 配置项             | `.cargo/config.toml` L54–58 |                      **1 对** | `[build] fingerprint = 'content'` + `[unstable] checksum-freshness = true`（`cargo#14136` 未稳定）                                                                                                                                                                 |
| 不稳定 `rustfmt` 选项           | `backend/rustfmt.toml` L14  | **1 项（在 nightly 上生效）** | `imports_granularity = 'Crate'`（`rustfmt#4991` 未稳定）。r1 称“未设 `unstable_features` 故为 no-op”**不成立**：在当前 nightly 上实测会把 `use std::fmt; use std::io;` 合并为 `use std::{fmt, io};`；Stable 上仅警告并忽略。因暂不切回 Stable（Q-0），该项保持不变 |
| 需 Nightly 编译的依赖           | 40 `Cargo.toml` / 1,398 包  |                         **0** | `edition = '2024'`（1.85 稳定）、`debug = 'line-tables-only'`（1.71 稳定）；`slint` 的 `unstable-fontique-012` 与 `tauri` 的 `nightly` 均为普通 Cargo feature                                                                                                      |

_注_：`backend/nyanpasu-runtime` 与 `backend/enable-loopback` 为独立子模块（`backend/Cargo.toml:51` 已排除在主 workspace 外，但 L73–82/L131 引用了 `nyanpasu-runtime` 下 6 个 path crate）；实施迁移前需在初始化子模块后做一次 `rg '#!\[feature'` 预检。注意：子模块内的 `nyanpasu-service-runtime` 含 `#![feature]`，位于主 workspace 依赖图之外；上表“0”仅指父仓库 `cargo metadata` 依赖图内的 `.rs`。

### 当前 Nightly 配置的 9 处散落引用

1. `rust-toolchain.toml:4` — `channel = 'nightly-2026-12-14'`
2. `.cargo/config.toml:54-58` — `fingerprint = 'content'` + `checksum-freshness = true`
3. `backend/rustfmt.toml:14` — `imports_granularity = 'Crate'`
4. `.github/workflows/ci.yml:108-110` — 手动 `rustup toolchain install nightly`（随后被 `rust-toolchain.toml` 覆盖，造成双份下载）
5. `.github/workflows/deps-build-linux.yaml:69-70` — 同上双份下载
6. `.github/workflows/deps-build-macos.yaml:74-75` — 同上双份下载
7. `.github/workflows/deps-build-windows-nsis.yaml:110-111` — 同上双份下载
8. `scripts/src/testing/test-backend-musl.ts:64-66` — 硬编码 `--toolchain nightly` 绕过 `rust-toolchain.toml`
9. `CONTRIBUTING.md:48` — 文档要求 Nightly

另外，`scripts/src/artifacts/build-cache.ts:39-52` 生成的远程缓存键为 `nyanpasu-${os}-${arch}-${Cargo.lock sha256}`，**未包含 `rustc` 版本或 `rust-toolchain.toml` 哈希**，工具链升级后会恢复对新工具链无用的产物（磁盘膨胀，并非“投毒”：不同 rustc 的元数据哈希不同）。当前没有 workflow 调用 `pnpm run build-cache`（仅 `package.json:86` 与 `scripts/README.md:44` 提及），故此项为可选、低优先级。

## 3. Workspace 拓扑与依赖膨胀数据

### 3.1 Workspace 规模与高扇入瓶颈

- **Member crates**：**38**（`backend/` 下 1,030 个 `.rs` 文件共 369,447 行；全仓含 `tools/` 为 1,035 个 `.rs`），另含 12 个子模块/vendor path crate；直接路径依赖 `nyanpasu-runtime` 的 crate 为 9 个。
- **链接目标**：4 个生产二进制（`clash-nyanpasu`、`nyanpasu-cli`、`nyanpasu-server`、`nyanpasu-statistic-widget`）+ 1 个仅测试用的 `fake-core` + 38 个单元测试 harness + **19 个顶层集成测试二进制**（`backend/*/tests/*.rs`，含子模块共 82 个测试 `.rs` 文件）= **62 个可执行链接目标**。
- **重编爆炸半径 Top 7（按生产传递扇入 TrFin 排序）**：

| Crate                      | 直接扇入 |                            传递扇入 |        LOC | 说明                                                                                                                                                                                                                                                   |
| :------------------------- | -------: | ----------------------------------: | ---------: | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `nyanpasu-local-channel`   |        1 | **23（仅在 workspace 特性统一后）** |      3,428 | 仅被 `nyanpasu-widget-protocol` 以**可选**依赖引入（`ipc`/`ipc-host`）；`nyanpasu-config` 不启用，`cargo tree -p nyanpasu-config -e normal` 中为 0。扇入 23 来自 `backend/tauri` 启用 `ipc-host` 后的特性统一，对应 `cargo tree --workspace -i` 的观察 |
| `nyanpasu-widget-protocol` |        3 |                              **22** |        347 | 拥有 widget 变体/消息与可选 `ipc` 通道（`docs/development/backend-packages.md`），`nyanpasu-config` 重新导出其变体                                                                                                                                     |
| `nyanpasu-macro`           |        3 |                              **21** |        533 | 过程宏，宿主编译                                                                                                                                                                                                                                       |
| `nyanpasu-helper`          |        1 |                              **21** |         63 | 仅被 `nyanpasu-config` 依赖                                                                                                                                                                                                                            |
| `nyanpasu-config`          |   **16** |                              **20** | **27,288** | **第一大重编瓶颈**（含 `specta` + `serde` + `yaml_serde`），改动触发 >50% 工作区重编                                                                                                                                                                   |
| `nyanpasu-paths`           |       10 |                              **16** |      3,447 | 路径基础库                                                                                                                                                                                                                                             |
| `nyanpasu-contracts`       |   **15** |                              **15** |      4,645 | 跨端契约与错误类型                                                                                                                                                                                                                                     |

### 3.2 `backend/Cargo.lock` 重复依赖与重型包审计

- **总包实例**：**1,398**（1,337 crates.io / 11 git / 50 path）
- **唯一包名**：**1,204**
- **多版本重复包名**：**140 个**（产生 **194 个**额外重复编译实例：1 个 7 版本、2 个 5 版本、10 个 4 版本、23 个 3 版本、104 个 2 版本）

| 重复/膨胀源                   | 数量 / 版本                                                                                                                                        | 直接引入方                                                                                                                                                                       | 实际编译与磁盘代价                                                                                                                                                     |
| :---------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :--------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `windows-sys` + 8 个 arch 包  | **7** 版本（`0.45`–`0.101`）                                                                                                                       | `jni 0.21`、`winreg 0.52/0.55`、`arboard`、`global-hotkey`、`muda` 等                                                                                                            | 7 套 Win32 FFI 绑定重复编译                                                                                                                                            |
| `hashbrown` / `itertools`     | 各 **5** 版本                                                                                                                                      | `indexmap 1.9`、`dashmap`、`bindgen 0.69`、`rav1e`、`boa_engine`                                                                                                                 | 高泛型集合重复单态化                                                                                                                                                   |
| `syn`                         | **3** 版本（`1.0` / `2.0` / `3.0`）                                                                                                                | `1.0` ← `num-derive 0.3` ← `termwiz 0.15` ← **`deelevate 0.2`**                                                                                                                  | 三代完整 Rust 解析器并行编译                                                                                                                                           |
| **`deelevate 0.2.0`**         | 牵连 **~18** 个旧重复包                                                                                                                            | `backend/tauri` (Windows)，仅用于 `win_uwp.rs` 的“是否已提权”检查                                                                                                                | 仅为一个提权状态检查拉入 `termwiz 0.15`、`syn 1.0`、`base64 0.13`、`sha2 0.9`、`nom 5.1`、`rand 0.8`、`dirs 4.0`、`phf 0.11`                                           |
| **`include_url_macro 0.1.0`** | 牵连 **~8** 个重复包                                                                                                                               | `backend/boa_utils`（自有 fork）                                                                                                                                                 | 全仓唯一拉入 `reqwest 0.12` 的来源，同时拉入双 `brotli 8+9`、双 `sha2 0.10+0.11`、`wasm-streams 0.4`                                                                   |
| **`kill_tree 0.2.4`**         | 牵连 **~10** 个重复包                                                                                                                              | `nyanpasu-utils`（子模块 `nyanpasu-runtime/crates/nyanpasu-utils`，须走上游 PR）                                                                                                 | 拉入 `bindgen 0.69`（含 `clang-sys`、`cexpr`）、`windows 0.52`、`nix 0.27`                                                                                             |
| **`image 0.25.5` 默认特性**   | **13** 个编解码包                                                                                                                                  | `backend/tauri/Cargo.toml:208`（锁文件解析为 `0.25.10`）                                                                                                                         | 默认拉入 **`rav1e 0.8.1`（完整 AV1 视频编码器）+ `ravif` + `exr` + `tiff`；托盘图标选择器仍允许 `bmp`（`tray-icon-config.tsx:80`），`arboard` 在 macOS 仍会拉入 `tiff` |
| **双 TLS 加密栈**             | **16** 个密码学包                                                                                                                                  | 桌面 `ring` 来自 `tauri-plugin-updater`（写死 `rustls/ring`）与 `include_url_macro` 带入的 `reqwest 0.12`；`tauri` 自身的 `ring` 仅在移动目标上；`reqwest 0.13` 默认 `aws-lc-rs` | 同时跑 CMake+NASM 编 `aws-lc-sys 0.45` 与 C/ASM 编 `ring 0.17`；因 updater 写死，**不能**靠统一 provider 消除（design §5.2）                                           |
| **`yaml_serde 0.10.7`**       | **2** 份（crates.io + git）                                                                                                                        | `nyanpasu-core-manager` vs 12 个 workspace crate                                                                                                                                 | 缺少 `[patch.crates-io]`                                                                                                                                               |
| **Feature 碎片化**            | 统计口径不同结果不同：`tokio` 12–13 种、`windows-sys` 10 种、`specta` 6–10 种、`uuid` 5–7 种（按“依赖声明”或“特性元组”计数）；T5b 须以脚本固化口径 | 跨 38 crate 及 `backend/tauri/Cargo.toml:92`（生产依赖泄漏 `tokio/test-util`）                                                                                                   | 不同子命令（`tauri dev`/`test`/`clippy`/`cli`）生成 3–4 套无法复用的 `.rlib` 哈希                                                                                      |

## 4. GitHub Actions 真实历史遥测数据

数据来源：2026-12-15 通过 GitHub REST API 拉取 `libnyanpasu/clash-nyanpasu` 最近 100 次 workflow run 及 10 次完整 job/step 时间线（**快照**，查询命令见附录 A）。

### 4.1 工作流宏观指标

| Workflow                         | 样本 | 结果分布                                                                                                  | 成功墙钟耗时                                   | 单次总算力                     | 最大单一瓶颈                                            |
| :------------------------------- | :--- | :-------------------------------------------------------------------------------------------------------- | :--------------------------------------------- | :----------------------------- | :------------------------------------------------------ |
| `ci.yml` (`pull_request`)        | 41   | 24 pass / 16 fail / 1 cancel                                                                              | p50 **42.2m** / max **90.5m**                  | 8–17m（FE） / **245m**（全量） | `Build Tauri (macos-latest)`：**65.2m**                 |
| `ci.yml` (`push` main)           | 19   | 9 pass / 2 fail / **8 cancel (42%)**                                                                      | p50 **79.4m** / avg **80.1m** / max **105.1m** | **210–234 job-min**            | `push` 绕过路径过滤，前端升级也全量编译三端             |
| `ci.yml` (`pull_request_target`) | 25   | **25 `startup_failure` (100%)**（2026-11-17 前成功，自 2026-12-03T02:13Z 起失败，期间 `.github/` 无提交） | 0.0m                                           | 0m                             | 关闭 PR 自动取消触发器完全失效；根因待查                |
| `target-dev-build.yaml`          | 10   | 8 pass / 2 fail                                                                                           | p50 **119.7m** / max **129.5m**                | **319–391 job-min**            | Win arm64（**72–77m**）+ Telegram（**32–36m**）         |
| `target-release-build.yaml`      | 9    | 6 pass / 2 fail / 1 startup_fail                                                                          | p50 **98.0m** / max **203.4m**                 | **276–280 job-min**            | Win x64（**57–60m**）+ Telegram（**28–38m**）+ 队列尖峰 |

### 4.2 代表性 Run 逐步骤实测

- **`ci.yml` 全量运行（`49445708927` push 前端依赖升级 `#6894`，总墙钟 `90.6m` / 算力 `234.4m`；`49444204106` PR 后端改动，总墙钟 `86.3m` / 算力 `245.1m`）**：
  - `Build Backend`（`cargo build --release` 含 Fat LTO + `codegen-units = 1`）：macOS **60.1–65.3m**、Windows **21.9–25.4m**、Linux **19.2–22.7m**。
  - `Test backend`（`cargo test --all-features`）：Windows **17.7–23.2m**、macOS **12.9–20.5m**、Linux **11.5–14.7m**。
  - `Lint` 硬阻塞（`needs: [changes, lint]`）：Windows lint 最长 **14.0–17.4m**，期间下游 6 个 job 全部空等。
  - 冗余步骤：`pnpm -r build` 重复执行 9 次（共 5–7 job-min）；`prepare:check` 重复执行最多 9 次（每次 1.6–4.0m）；无 `cache: 'pnpm'`（每次冷装 12–46s）；`cargo-about` 在纯前端 PR 上仍烧 **149s**。
- **`target-dev-build.yaml` Nightly `#1062`（`49431444518`，`Windows aarch64` = `76.7m`）**：
  - `Prepare sidecars`（`nyanpasu-cli` Fat LTO）：**9.2m（552s）**
  - `Compile application once`（Fat LTO + `codegen-units = 1`）：**42.6m（2,556s）**
  - `Bundle standard NSIS`：**5.8m（345s）** + `Bundle fixed WebView NSIS`（串行 LZMA）：**10.1m（608s）**
  - `Cache Rust dependencies` 恢复耗时仅 **1–3s（macOS/Linux aarch64）** 与 **6–15s（Win/Linux x64）**——表明缓存触发了 GitHub **10 GB** 上限淘汰，而 `Post Cache` 仍耗时 **3.4m（204s）** 白白重传。“15 份缓存 22–45 GB”是当时的外推估算；2026-12-15 实测 `cache/usage` 为 10.69 GB，`actions/caches` 列出 10 条共 12.02 GB（全在 `refs/heads/main`），其中 `ci.yml` 9 份缓存各 0.91–1.41 GB，合计约 10.7 GB。
  - `Linux aarch64`（`ubuntu-22.04` + Docker `cross`）：**30.1–37.3m**，且无法命中宿主 `rust-cache`。
  - `Publish Files to Telegram` 耗时 **32.2–38.3m**、`Verify SourceForge Mirror` **7.2–19.8m**。**更正**：Telegram 与 GitHub Release 发布**已经并行**（`publish_telegram` 仅依赖 `publish_storage`；`workflow.md` 亦记录二者为独立 job），Telegram 发布受 `FLOOD_WAIT` 限制而有意串行；SourceForge 校验已 4 路并发并流式 SHA-256。二者只拉长 workflow 总墙钟，不阻塞 Release 可用性。
  - **macOS 并发排队**：run `49445708927` 中 `Unit Test (macos-latest)` 于 02:47:36 开始，同组其他 job 为 02:37:10，排队约 **10m**（macOS 并发上限），应计入墙钟目标与 Q-3/T11 的决策。

## 5. 2025–2026 行业实测基准对照

| 技术项                                 | 公开实测基准                                                                                                                                           | 对 `clash-nyanpasu` 的适用性结论                                                                                                |
| :------------------------------------- | :----------------------------------------------------------------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------ |
| **`mold` 3.0（Linux）**                | 2026-08 基准：中位比 `lld` 快 **4.9×**（Godot 1.77s→0.46s），比未实现增量链接的 `wild` 快 **1.9×**                                                     | **不入库**：Linux 已默认使用 `rust-lld`，本仓库 2026-11-09 实测应用重链接仅 14.64s；本地文档化，CI 实测有收益后再注入（Q-1）    |
| **`rust-lld` / `lld-link`（Windows）** | 相比 MSVC `link.exe` 快 **1.67×–2×**（Cargo 2.5s→1.5s）                                                                                                | **采用，须先验证**：`/MANIFEST:EMBED`+`/MANIFESTINPUT` 的清单合并在 x64/arm64 CI 实测（T2a）                                    |
| **`thin` LTO + `codegen-units = 16`**  | 比 `fat` LTO + `codegen-units = 1` 减少 **35%–40%** 编译链接时间                                                                                       | **采用于 `ci.yml` 的 `ci-release`**；Nightly 暂缓（Q-2），正式版保留 Fat LTO                                                    |
| **`cargo-hakari`**                     | 大型多 crate 工作区累计提速最高 **1.7×**，消除多套 feature 重复产物                                                                                    | **仅作 spike**（T5b）：仅排除 `nyanpasu-cli` 不可行，须过 `lint:backend-boundaries`，否则回退到 `[workspace.dependencies]` 对齐 |
| **`cargo-nextest` + 测试合并**         | 执行提速 **1.37×–3.38×**（`tokio` 2.09×、`reqwest` 2.48×、`crucible` 3.38×）；合并测试 bin 砍最多 **50%** 链接时间                                     | **采用，附条件**：须保留 `cargo test --doc`（8 个 `compile_fail` doctest），`build_heap.rs` 保持独立二进制                      |
| **`Swatinem/rust-cache` vs `sccache`** | 2026-08 `maplibre/martin#3156`：GHA 后端 `sccache` 温构建反而慢于 `rust-cache`（10m09s vs 8m14s）且碎片化 1,379 条目；外部 S3/R2 后端可绕开 10 GB 上限 | **分阶段**：Phase 1 收敛 `rust-cache` 到 10 GB 内；Phase 3 上 **Cloudflare R2 + `sccache`**                                     |
| **`rust-analyzer.cargo.targetDir`**    | 实测消除 `.cargo-lock` 争抢与反复重编（30.18s → 3.80s）                                                                                                | **采用**（写入 `.vscode/settings.json`；代价是新增一棵 `target/rust-analyzer`，增加磁盘占用）                                   |
| **Cargo 1.100 Build Dir Layout v2**    | 按 `build/<pkg>/<hash>/` 隔离中间产物，提升大 `deps/` 性能并避免 Windows `PATH` 污染                                                                   | **跟进启用**（待 `tauri#15831` 修复后移除 Windows opt-out）                                                                     |
| **`rustc_codegen_cranelift`**          | 2026-02 Zed 16 核基准仅快 **5%–12%**，SIMD/C-FFI/unwind 限制多                                                                                         | **不采用**（与 `gxhash` `+aes`、GTK3、Tauri 过程宏冲突）                                                                        |

## 附录 A：遥测快照与查询命令

以下查询于 2026-12-15 执行，用于复现 §4 的数字（结果会随时间漂移，勿当作稳定基线）：

```bash
# Actions 缓存总量与明细
gh api repos/libnyanpasu/clash-nyanpasu/actions/cache/usage
gh api --paginate 'repos/libnyanpasu/clash-nyanpasu/actions/caches?per_page=100'

# 最近 100 次 run 的结果分布（按 workflow / event）
gh api 'repos/libnyanpasu/clash-nyanpasu/actions/runs?per_page=100' \
  --jq '.workflow_runs[] | [.name, .event, .conclusion, .created_at, .updated_at] | @tsv'

# 单次 run 的 job/step 时间线（含 macOS 排队）
gh api repos/libnyanpasu/clash-nyanpasu/actions/runs/49445708927/jobs --paginate
```

补充观测（2026-12-15）：`cache/usage` 为 10,688,318,390 字节；`actions/caches` 列出 10 条共 12.02 GB，均在 `refs/heads/main`。
