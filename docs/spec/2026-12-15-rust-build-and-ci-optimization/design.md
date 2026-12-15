# Rust 构建性能、磁盘占用与 CI 流水线优化设计（`docs/spec/2026-12-15-rust-build-and-ci-optimization/design.md`）

r2 · 2026-12-15 · 代码基准 `origin/main` `eb0496f` · 数据证据见 [research.md](research.md) · 任务清单见 [tasks.md](tasks.md) · 承接 `docs/report/2026-11-09-rust-build-performance.md`

r2 相对 r1 经 Claude Opus 5.5 与 Gemini 4 Neon 两轮交叉审阅（逐条对照仓库核对）后修订：删除 worktree mtime 回写、`cargo-hakari` 降级为 spike、撤销不可行的 TLS provider 统一与 `--profile ci-release` 用于 Nightly 的方案、补齐 Phase 3 信任模型与各卡文档同步，并把原 T2/T3/T4/T5/T7/T8/T9 拆为原子子卡。

本设计针对 `clash-nyanpasu` 38-crate 工作区长期存在的四大痛点——**Nightly 锁定导致的工具链抖动与缓存失效、`target/` 磁盘暴涨（18–60+ GB）、本地编译/测试反馈慢、CI 动辄 80–120 分钟且 42% 的 `push` 被取消**——给出一套分三阶段（Phase 1 零成本止血、Phase 2 架构与依赖瘦身、Phase 3 基础设施加速）的工程方案。凡未在本仓库实测的收益数字，均标注为“估算”，并由对应任务卡的验收步骤回填实测值。

## 1. 目标、非目标与成功判据

### 1.1 目标

1. **评估并（经 Q-0 裁定后）脱离 Rust Nightly**：迁至 **Rust Stable `1.100.1`**。代价是失去 Nightly 独占的 `checksum-freshness` 内容指纹，seeded worktree 首次校验需重编本地 crate（见 §3.2、Q-0）。
2. **压降本地 `target/` 体积与增量耗时**：Profile 精调、桌面 `crate-type` 收敛（T8a）、`cargo-hakari`（经 spike 证实后）与重型依赖清理；体积目标 **-50%~-70%** 与测试提速 **2×–3×** 为**估算**，以各卡实测为准。
3. **缓解 CI 排队与缓存淘汰**：全量 `ci.yml` 墙钟目标 Phase 1 **< 45m**（macOS `ci-release` 约 39–42m）、Phase 2 以 T8a/T5/T6 实测后回填（估算 25–30m）；前端/文档-only `push` **< 10m**；`push` 取消率目标 **< 5%**，**前提**是 T3a 同时修复 `push` 的 `cancel-in-progress`（见 §6.1.2）。
4. **预留终极性能扩展点**：在 §6.2 信任模型成立的前提下，接入 **Cloudflare R2 + `sccache`** 与 8–16 核第三方/自托管 Runner。

### 1.2 非目标

- 不引入 `rustc_codegen_cranelift`（与 `gxhash` `+aes` SIMD 及 GTK3/Tauri 过程宏兼容性差，收益仅 5%–12%）。
- 不替换为 Bazel 或 Nix 构建系统。
- 不降低**正式发版（`target-release-build.yaml`）**二进制的运行性能与体积（保持 `lto = true` + `codegen-units = 1`，且不使用共享远端编译缓存）。
- 不改变 `AGENTS.md` §10 的 worktree 隔离原则，**也不回写或回溯（backdate）源文件 mtime、不改写 Cargo 指纹**（`docs/development/workflow.md` 明确禁止）。
- 不统一全仓 `rustls` crypto provider（`tauri-plugin-updater` 写死 `ring`，见 §5.2）。
- 不新增 AppImage（aarch64）等用户可见产物（须另立决策与文档站同步）。

### 1.3 成功判据（可量化验收）

1. 若 Q-0 选 Stable：`rust-toolchain.toml` 锁定 `1.100.1`，`pnpm run lint:rustfmt`、`pnpm run lint:clippy`、`pnpm run test:backend` 全绿；旧 nightly 的 `1.102 → 1.100.1` 回退预检（`cargo +1.100.1 check/clippy` 三端）无新增错误/警告。
2. 新建 seeded worktree 后首次 `cargo check`：**不重编任何第三方依赖**；本地 crate 重编耗时记录在 PR 中（2026-11-09 实测约 84.76s，作为参照而非目标）。
3. `backend/Cargo.lock` 重复实例数（实例数 − 唯一包名数，脚本化计算，当前 **194**）降至 **< 120**；`rav1e`/`syn 1.0`/`termwiz` 消失；另报告每个 target triple 的 `cargo tree -d -e normal,build`。`reqwest 0.12` 随 `include_url_macro` 升级消失（`ring` 因 `tauri-plugin-updater` 仍保留）。
4. 桌面 `cargo build`/`test` 不再生成 5.13 GiB 的 `.a`/`.so`（T8a）。
5. `ci.yml` 前端-only `push` **< 10m**；后端全量 `ci.yml` **< 45m**（Phase 1）；`pull_request_target` 零 `startup_failure`（或有记录的根因与处置）。
6. GitHub Actions 缓存总占用连续 7 天 `gh api repos/:owner/:repo/actions/cache/usage` **< 9.0e9** 字节，且 `ci.yml` 的 key 未被淘汰（预算表见 §6.2）。

## 2. 分阶段架构总览

```text
Phase 1（零成本止血 · P0）
  ├─ T1  Rust Stable 1.100.1 迁移（受 Q-0 裁定约束；不含 mtime 回写）
  ├─ T2a Windows 链接器 rust-lld（含 manifest 嵌入验证）
  ├─ T2b Profile 精调（dev 依赖 debug=0、build-override、ci-release）
  ├─ T2c rust-analyzer targetDir 隔离 + clean:target-stale 脚本
  ├─ T3a ci.yml 关键路径（push 路径过滤 + 取消策略、lint 屏障、credits 范围、pull_request_target 根因、CLI dev profile）
  ├─ T3b ci.yml build 改用 ci-release
  ├─ T4a 缓存预算（≤ 9 GB 实测预算表）+ 磁盘清理
  ├─ T4b pnpm 缓存 + build_frontend 复用
  └─ T8a 桌面 crate-type = ['rlib']（提前至 Phase 1）

Phase 2（架构与依赖瘦身 · P1）
  ├─ T5a tokio/test-util 泄漏修复
  ├─ T5b cargo-hakari spike（受 lint:backend-boundaries 约束）
  ├─ T6  cargo-nextest（保留 doctest）+ 合并高频集成测试二进制
  ├─ T7a image 特性裁剪   T7b deelevate → TokenElevation   T7c 依赖对齐/补丁
  ├─ T7d kill_tree（上游 nyanpasu-runtime 卡）
  ├─ T8b nyanpasu-widget-ipc 拆分（DAG 解耦）
  └─ T9a/T9b/T9c 发布流水线（原生 ARM64 / 并行 NSIS / Telegram 并发）

Phase 3（基础设施 · P2/P3，按需启用）
  ├─ T10 Cloudflare R2 + sccache（先决：信任模型）
  └─ T11 8–16 核 Runner（fork PR 不得上自托管）
```

## 3. 工具链与 Worktree 复用

### 3.1 工具链锁定与配置清理（受 Q-0 裁定约束）

- **`rust-toolchain.toml`**：

  ```toml
  [toolchain]
  channel = '1.100.1'
  profile = 'minimal'
  components = ['clippy', 'rustfmt']
  ```

- **预检（先于切换）**：当前为 `nightly-2026-12-14`（≈1.102 nightly）。切到 `1.100.1` 属于**版本回退**：先在 PR 分支跑 `cargo +1.100.1 check --all-targets --all-features`、`cargo +1.100.1 clippy` 三端，确认无因新 lint/新 API 导致的回归；并在 §7 跟踪 `rust#165263`（nightly 升级阻塞项）在 Stable 1.102 的前向风险。
- **`#![feature]` 扫描**：范围为父仓库 `cargo metadata` 依赖图内全部 `.rs`。`nyanpasu-service-runtime`（子模块内、位于主 workspace 依赖图之外）含 `#![feature]`，不得纳入“零 `#![feature]`”断言，应单独说明。
- **`backend/Cargo.toml`**：`rust-version = '1.100'` 仅在每个 member 采用 `rust-version.workspace = true` 时才有意义；否则不要添加（避免只写 `[workspace.package]` 却不被继承）。
- **`.cargo/config.toml`**：删除 `[build] fingerprint = 'content'` 与 `[unstable] checksum-freshness = true`；保留全部 6 个 triple 的 `+aes` 标志。
- **`backend/rustfmt.toml`**：`imports_granularity = 'Crate'` 在当前 nightly 上**生效**（实测会把 `use std::fmt; use std::io;` 合并为 `use std::{fmt, io};`），不是 no-op。Stable 会对它仅给警告并忽略。T1 须二选一并记录于 PR：(i) 删除该行并同步更新 `docs/development/rust.md`（L34、L58 关于 import 合并的约定），在迁移 PR 内一次性重排现有 import；或 (ii) 保留 nightly rustfmt（`cargo +nightly fmt`）作为唯一格式化入口。本设计推荐 (i)。
- **CI 与脚本统一**：
  - 删除 `ci.yml:108-110` 与三个 `deps-build-*.yaml` 中的手动 `rustup install nightly`/`rustup default nightly`，改为 `rustup toolchain install --no-self-update`（无参，按 `rust-toolchain.toml` 安装工具链及组件；rustup ≥ 1.28 的 `rustup show` 不再自动安装），随后 `rustup target add …`。
  - `scripts/src/testing/test-backend-musl.ts:64-66` 去除 `--toolchain nightly`，并验证 `rust:alpine` 容器内 `rust-toolchain.toml` 是否生效；同步 `test-backend-musl_test.ts`。
  - `scripts/src/artifacts/build-cache.ts`（**可选、独立 PR**）：当前手动缓存工具的键未含工具链，升级后恢复的是**无用产物（磁盘膨胀）**而非“投毒”。如做，须同时修改 `getCacheKey` 与 `getFallbackPrefix`，将 `rust-toolchain.toml` 哈希纳入。
  - `CONTRIBUTING.md:48` 改为 `Stable (pinned in rust-toolchain.toml)`。
  - 同步更新 `docs/development/rust.md:50,67`（“selects nightly”“A nightly toolchain does not permit…”）与 `docs/development/workflow.md:231,235-262`（content fingerprint / seeded-target 重编解释）。

### 3.2 `checksum-freshness` 的取舍（Q-0）

2026-11-09 报告证明，启用 `checksum-freshness` 的唯一目的是避免新 worktree 检出重置源文件 mtime 导致全量本地 crate 重编（实测 84.76s）。Stable 只有 mtime 新鲜度，因此：

- r1 提出的“把主 worktree 的 mtime 复制到新 worktree”**已撤销**：它等于回溯源文件时间戳，违反 `docs/development/workflow.md` 的“不得为复用而改写 Cargo 指纹/回溯源文件”；且 seed 可能来自另一个 worktree，而 mtime 取自主 worktree，二者内容不同则 Cargo 会把新文件判为 fresh，造成**静默陈旧构建**。同时 `scripts/src/worktree/prepare.ts` **并不克隆 `backend/target/`**（`workflow.md` 明确 `prepare:worktree` 不克隆 Cargo target），r1 的前提不成立。
- 因此 Stable 路线接受：seeded worktree 首次校验**重编约 40 个本地 crate，但完整复用第三方依赖**；应用 `build.rs` 因 `rerun-if-changed` 本就始终重跑。需同步更新 `workflow.md` 的“Reuse Cargo target through CoW”与“Why a seeded target still rebuilds”两节。
- 备选路线：保持 pinned nightly，直至 `rust-lang/cargo#14136` 稳定；代价是继续承担 nightly 升级抖动与全量缓存失效。
- **该决策由维护者裁定（Q-0），T1 在裁定前不动工。** 其余各卡不依赖 T1 的结论（`ci-release`、路径过滤、缓存预算等在任一工具链下均成立）。

## 4. `target/` 磁盘、链接器与 Profile 设计

### 4.1 链接器

为避免覆盖 `gxhash` 必需的 `+aes`，**禁止用 `RUSTFLAGS` 环境变量配置链接器**。

- **Windows**：在 `.cargo/config.toml` 为 x64/arm64 设置 `linker = "rust-lld"` 与 `-C linker-flavor=lld-link`（均为稳定选项；`rust-lld` 随工具链分发，Stable 1.100.1 下无需在 `PATH`）。**不得使用不稳定的 `-C linker-features`**。风险：`backend/tauri/build.rs:128-150` 会发出 `/MANIFEST:EMBED` 与 `/MANIFESTINPUT:`，lld-link 合并清单需要 libxml2 或 `mt.exe`。T2a 验收**必须**在 Windows x64 与 arm64 CI 上实跑 `cargo build` 与 `cargo test --no-run`，并以 `mt.exe -inputresource:<exe>;#1 -out:x.xml` 确认清单含 Common-Controls v6；失败则回退 MSVC `link.exe`。
- **Linux**：`x86_64-unknown-linux-gnu` 在当前工具链上已默认使用自带 `rust-lld`（2026-11-09 报告“Explicit lld selection”条目），因此 `mold` 的收益是 **mold vs lld**，远小于 mold vs GNU ld；2026-11-09 实测应用单次编辑+测试重链接仅 14.64s。结论（Q-1）：**不写入仓库 `.cargo/config.toml`**；本地仅在文档中给出 `~/.cargo/config.toml` 的可选配方；CI 仅在实测有收益后，通过 `CARGO_TARGET_X86_64_UNKNOWN_LINUX_GNU_LINKER` 与 `--config` 注入，**不用 `RUSTFLAGS`**，且不得使用 Ubuntu 22.04 apt 自带的 `mold 1.0.3`。验收：`cargo config get target.x86_64-unknown-linux-gnu.rustflags` 仍含 `+aes`；`readelf -p .comment <bin> | grep -i mold` 证明实际使用 mold。
- macOS 维持默认。

### 4.2 `backend/Cargo.toml` Profile 体系

| Profile                        | 关键参数                                                     | 用途与说明                                                                                                                                                     |
| :----------------------------- | :----------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `[profile.dev]`                | `debug = 'line-tables-only'`（已有）                         | 保留工作区堆栈行号                                                                                                                                             |
| `[profile.dev.package."*"]`    | `debug = 0`                                                  | 去除外部依赖 DWARF，**仅为节省磁盘**（2026-11-09 报告的“rejected options”表测得对编译速度无明显收益，不得宣称加速）                                            |
| `[profile.dev.build-override]` | `opt-level = 3`                                              | 优化过程宏与 `build.rs` 执行                                                                                                                                   |
| `[profile.test.package."*"]`   | **不添加**                                                   | `test` 继承 `dev` 的 package override，重复声明冗余                                                                                                            |
| `[profile.ci-release]`         | `inherits = 'release'`, `lto = 'thin'`, `codegen-units = 16` | **仅 `ci.yml` 的 `build` 验证使用**；预期降耗 **35%–40%**，macOS 约 **65m → 39–42m**（r1“15–20m”与 35–40% 自相矛盾，已更正；更高目标待 T2b 与 T8a 合并后实测） |
| `[profile.release]`            | 保持 `lto = true`, `codegen-units = 1`, `opt-level = 's'`    | 正式发版                                                                                                                                                       |

- **Nightly（`target-dev-build.yaml`）不使用 `--profile ci-release`**：仓库多处硬编码 `.../release` 路径（`deps-build-windows-nsis.yaml:95`、`scripts/src/.../portable.ts:60-63`、`deps-build-linux.yaml:150-154`、`BUILD_PROFILE`/`Fix GTK Icon Names`），且自定义 profile 会改变 Windows PDB 的行号表行为。若 Q-2 最终采用 thin LTO，改为在 `--release` 上设置 `CARGO_PROFILE_RELEASE_LTO=thin`、`CARGO_PROFILE_RELEASE_CODEGEN_UNITS=16` 环境变量（已验证对继承 `release` 的行为一致、`debug` 设置仍生效）。
- `split-debuginfo = "unpacked"`（Linux）会产生 `.dwo` 并增加打包复杂度，不写入全局 `[profile.dev]`，仅作文档建议。
- `.vscode/settings.json` 的 `"rust-analyzer.cargo.targetDir": true` 会新增 `target/rust-analyzer` 一棵独立目录，**增加**磁盘占用；这是以磁盘换取 IDE/CLI 互不争锁的取舍，需在文档中明示。

### 4.3 桌面 `crate-type` 收敛（T8a，提前至 Phase 1）

`backend/tauri/Cargo.toml` 当前为 `crate-type = ['staticlib', 'cdylib', 'rlib']`，桌面构建额外生成 `3.88 GiB` `.a` + `1.25 GiB` `.so`（2026-11-09 观察值，未在 `eb0496f` 重测）。

- 将 `[lib]` 收敛为 `['rlib']`；**明确取代** `docs/report/2026-11-09-rust-build-performance.md` 第 200–203 行“需先有移动端打包设计，不应直接删除 crate type”的后续建议——理由：仓库当前没有 `backend/tauri/gen/`，没有现存移动端工程可被破坏，`docs/development/backend-packages.md` 已规划后续独立的 mobile shell。
- r1 的“10 行薄壳 crate”承诺**撤销**：`#[cfg_attr(mobile, tauri::mobile_entry_point)]`（`backend/tauri/src/lib.rs:213`）生成的入口符号必须从 cdylib 中导出，壳 crate 是否可行、Tauri mobile CLI 是否接受 `tauri.conf.json` 之外的 lib，须在移动端立项时验证，不在本 spec 内承诺。

### 4.4 `target/` 生命周期清理

`clean:target-stale` 按 `docs/development/scripts.md` 实现为 `scripts/src/artifacts/clean-target.ts`，并在 `scripts/README.md` 任务表登记；`cargo-sweep` 是外部工具，须在脚本与 README 中写明安装方式与缺失时的报错。同时跟踪 `tauri-apps/tauri#15831`，修复后删除 `deps-build-windows-nsis.yaml` 中的 `__CARGO_TEMPORARY_BUILD_DIR_NEW_LAYOUT_OPT_OUT=1`。

## 5. 依赖树瘦身、`cargo-hakari` 与 DAG 解耦

### 5.1 `cargo-hakari`（降级为 spike，T5b）

r1 的“仅排除 `nyanpasu-cli`”不可行：

- `nyanpasu-cli` 的生产闭包含 8 个 workspace crate（`nyanpasu-config/-contracts/-paths/-rpc-wire/-single-instance/-helper/-macro/-widget-protocol`）。`cargo hakari manage-deps` 会给所有未被最终排除的 member 加 `workspace-hack`，将统一后的第三方特性（含 `tokio/full`，`backend/Cargo.toml:113`）带入 CLI，违反 CLI 不得启用 `tokio/full` 的约束。
- 统一特性集同样会触发 `scripts/src/architecture-ledger/backend-boundaries.ts` 的 `allowedWorkspace` 规则（约 `:195,216,223`：`workspace-hack` 不在允许列表内）、`GUI`/`reqwest`/`tokio/full` 的禁入规则（如 `nyanpasu-server`、`nyanpasu-rpc` 禁止 GUI 传递依赖）。
- 把整个 CLI 闭包排除，又会让 `nyanpasu-config`（扇入 16）、`contracts`（15）、`paths`（10）失去 hakari，削掉绝大部分预期收益。

因此 T5b 为 **spike**：在分支上 `cargo hakari init`（配置文件位于 `backend/.config/hakari.toml`，而非仓库根），用 `final-excludes` 覆盖 CLI 全闭包与 `allowedWorkspace` 涉及的 crate，运行 `pnpm run lint:backend-boundaries`、`cargo tree -p nyanpasu-cli -e features | rg 'tokio feature "full"'`，并测量 `check → test --no-run → clippy` 的重编量。**若门禁失败或收益 < 15%**，放弃 `workspace-hack`，改为在 `[workspace.dependencies]` 内显式对齐 `tokio`/`uuid`/`specta` 特性。`tokio/test-util` 泄漏修复独立成 T5a（与 hakari 无关）。

### 5.2 依赖“重复炸弹”清理

1. **`image`（`backend/tauri/Cargo.toml:208`）**：`default-features = false`，特性保留 `['png', 'jpeg', 'bmp', 'ico']`——托盘图标选择器（`frontend/nyanpasu/src/pages/(main)/main/settings/nyanpasu/_modules/tray-icon-config.tsx:80`）仍允许 `bmp`，后端通过 `image::open`（`core/tray/icon.rs:95`、`core/widget_logo.rs:51`）解码。新增单测：选择器允许的每个扩展名都能被解码；前端过滤器与 `features` 须保持同步；`arboard` 在 macOS 仍会拉入 `image/tiff`；审计 `set_icon_from_bytes` 等其他调用点。若将来收窄格式，需同步文档站（`integrations/desktop-efficiency`）。
2. **`include_url_macro`（自有 fork）**：升级 `reqwest 0.13`/`brotli 9`/`sha2 0.11`，全仓只剩一份 `reqwest`。注意：桌面 `ring` 仍来自 `tauri-plugin-updater`（写死 `rustls/ring`），升级只会移除 `reqwest 0.12` 那一路。
3. **`deelevate 0.2.0`**：它仅用于 `win_uwp.rs` 的“是否已提权”检查，并不涉及开机自启或服务提权。用 `windows-sys` 的 `GetTokenInformation(TokenElevation)`（约 15 行）替换，随之消除 `termwiz 0.15`、`syn 1.0` 等 ~18 个旧包。风险行改为“UWP loopback 豁免流程”，需 Windows 实机走查。
4. **补丁与对齐**：为 `yaml_serde` 添加 `[patch.crates-io]`；`zip-extensions 0.14` 在仓库内**无使用**，直接删除依赖行；对齐 `nyanpasu-os`（`zbus 5` vs `6`）、`nyanpasu-rpc`（`tokio-tungstenite 0.29` vs `0.30`）、`clash-nyanpasu`（`notify 8` vs `9`）。`kill_tree 0.2.4` 位于子模块 `nyanpasu-runtime/crates/nyanpasu-utils`，须走上游子模块 PR 与 gitlink 升级，单独成 T7d，不在主 PR 内。
5. **统一 `rustls` crypto provider：本 spec 不做**。`tauri-plugin-updater` 与 `tauri`（移动目标）写死 `rustls/ring`，`reqwest 0.13` 默认已用 `aws-lc-rs`，且 `aws-lc-sys` 需要 CMake（Windows 另需 NASM），构建成本高于 `ring`。桌面双 TLS 栈在上游改变前保持不动；如要处理，需另立“updater 改用 `native-tls`”决策。

重复度量定义：`backend/Cargo.lock` 中（实例数 − 唯一包名数），脚本化计算；另报告每个 triple 的 `cargo tree -d -e normal,build`（Windows-only 重复在 Linux 上不产生编译）。

### 5.3 DAG 解耦与测试合并

- **DAG 解耦（T8b）**：`nyanpasu-widget-protocol` 已将 `nyanpasu-local-channel` 做成可选依赖，仅在 `ipc`/`ipc-host` 特性下引入，`nyanpasu-config` 并未启用（`cargo tree -p nyanpasu-config -e normal | grep -c local-channel` 为 0）。“23 个 crate 重编”**仅出现在 workspace 特性统一后**（`backend/tauri` 启用 `ipc-host`）。r1 把 DTO 迁入 `nyanpasu-config` 的方案会反转 `backend-packages.md` 记录的所有权（widget-protocol 拥有变体/消息与可选 `ipc` 通道，config 重新导出）。改为：把 `ipc`/`ipc-host` 通道拆为独立 crate `nyanpasu-widget-ipc`（依赖 widget-protocol + local-channel），widget-protocol 不再依赖 `nyanpasu-local-channel`；config 继续依赖并 re-export widget-protocol 的类型（所有权不变）。验收用 `cargo tree --workspace -e normal -i nyanpasu-local-channel --prefix none | sort -u` 仅含 `nyanpasu-widget-ipc`、`nyanpasu-widget`、`clash-nyanpasu`；同步 `docs/development/backend-packages.md` 与 `backend-boundaries_test.ts`。
- **`cargo-nextest`（T6）**：nextest 不执行 doctest，仓库有 8 个 `compile_fail` doctest 守卫；CI 须在 `cargo nextest run` 之后追加 `cargo test --doc --workspace --all-features`。合并集成测试二进制时，`nyanpasu-geodata/tests/build_heap.rs` 因 `#[global_allocator]` 须保持独立二进制，不得并入 `tests/main.rs`（否则分配器泄漏到其他测试）。须记录本地 `cargo-nextest` 安装方式（或保持 `test:backend` 仍用 `cargo test`，另增 `test:backend:nextest`），并同步 `testing.md:40` 与 `rust.md:88`。

## 6. CI/CD 流水线重构设计

### 6.1 `ci.yml` 关键路径改造

1. **构建 Profile（T3b）**：`build` 的 `cargo build --release` 改为 `cargo build --profile ci-release`；同时 `ci.yml:304` 的 `prepare:check` 加 `--cli-profile dev`，避免在 `Build Tauri` 中用 Fat LTO 构建 `nyanpasu-cli`。
2. **`push` 路径过滤与取消策略（T3a）**：`BASE` 对 `push` 取 `github.event.before`；`changes` job 须能取到该提交（`fetch-depth: 0` 或显式 `git fetch --depth=1 origin $BEFORE`，现为 `fetch-depth: 2`）；`scripts/src/ci/changed-parts.ts` 对全零 SHA、不可达 commit（force-push）回退全量，**且 diff 失败当前会直接抛错，须改为全量回退**并补单测。**同时** `concurrency.cancel-in-progress` 改为 `${{ github.event_name != 'push' }}`（或 `push` 时 group 附 `github.sha`），否则 `main` 的每次推送仍会取消上一次，42% 取消率不会真正消除，且违反 `workflow.md` “main 红了先修”所需的“每个 main 提交有完整结论”。同步 `workflow.md` 中“Pushes check every part”条目。“取消率 < 5%”目标以此为前提。
3. **`lint` 屏障（T3a）**：`build`/`test_unit` 的 `needs` 去掉 `lint`。代价说明：并发组**不会**取消同一 run 内的兄弟 job；lint 失败时 build/test 仍会跑完（多耗算力，墙钟缩短）。关键路径缩短估算约 14–17m（Windows lint 最长）。
4. **`pull_request_target`（T3a）**：该 job（“Cancel Closed Pull Request CI”）是 `workflow.md` 记录的有意功能，2026-11-17 前正常，自 2026-12-03T02:13Z 起 `startup_failure`（且该时段 `.github/` 无提交）。**先定位根因**（对比成功/失败 run 的 workflow-file 错误详情、仓库/组织 Actions 策略、`actions.lock`/Plumber 变化），修复后恢复；仅在确认无法在该事件下运行时才移除，并同步 `workflow.md`。
5. **前端复用与 pnpm 缓存（T4b）**：新增 `build_frontend` job 一次性构建，上传 `backend/tauri/tmp/dist` **和** gitignored 的 `frontend/nyanpasu/src/paraglide`（或使 `lint` 自行 regenerate）；`pnpm/action-setup` 必须先于 `actions/setup-node`（`cache: 'pnpm'` 需要 pnpm 已存在）；Node 版本用 `node-version-file: package.json`（`engines.node` 为单一事实来源）；`build_frontend` 只能用**步骤级** `if:`，不得 job 级跳过，否则依赖它的 required checks 会被跳过而卡死 ruleset。须在 PR 中说明新增 job 对关键路径的净影响（正负）。CI 的 `pnpm install --no-frozen-lockfile` 改为 `--frozen-lockfile`。
6. **`lint:credits` 范围（T3a）**：该检查同时覆盖 `cargo-about` 与 npm 许可证（`pnpmLicenses()`）。**不得**只在 backend 变更时运行；改为按依赖输入（`Cargo.lock`、`pnpm-lock.yaml`、`package.json`、各 manifest、`credits/**`）在 `changed-parts.ts` 中新增规则并补测试，或维持现状。

### 6.2 缓存治理

**Phase 1：以实测预算替代“< 9 GB”口号（T4a）**。事实：当前缓存总量 ≈ 10.7–12.3 GB；`ci.yml` 自身 9 份缓存（lint/build/test_unit × 3 OS）各 0.91–1.41 GB，合计约 10.7 GB，仅靠“共享 key”达不到 < 9 GB。r1 方案的缺陷：

- `build` 设 `save-if: false`：缓存键含 job id，且 `ci-release` 的产物与 dev/test 不共享，会使 `Build Tauri` **永远冷启动**，与 T3b 的 macOS 目标冲突。
- `lint` 与 `test_unit` 共用 `shared-key`：缓存 key 不可变，先保存者胜出；clippy（元数据）与 test（代码生成）产物不同，其中一个 job 永远拿不到合适的缓存。
- `cache-on-failure: false` 已是默认；`rust-cache@v2.9.3` 已导出 `CARGO_INCREMENTAL=0`——两者都是空操作，不应写入。

T4a 先产出**实测预算表**（各 workflow × OS 的缓存大小、保存策略、保留数），候选策略：`ci.yml` 仅 `test_unit`（3 OS）与 `build`（`ci-release`，按预算取舍 OS）保存；`lint` 只恢复不保存；Nightly `deps-build-*` 缓存减半或不存（每日一次，本就易被淘汰）。验收：连续 7 天 `cache/usage` 低于 9.0e9 且无 `ci.yml` key 被淘汰。

**Phase 3：Cloudflare R2 + `sccache`（T10）— 先决条件：信任模型**

- `target-release-build.yaml` **不使用**共享 sccache（正式发版产物不得消费 PR 可写缓存）。
- 写凭据（environment 级 secret）仅限 `refs/heads/main` 的 `push` 与 Nightly；`pull_request` 仅只读凭据（独立 bucket 或前缀的只读 token）；**fork PR 无任何凭据**，`SCCACHE_*` 不设置、自动退化为无缓存，**不得失败**。
- 若移除 `rust-cache`，显式设置 `CARGO_INCREMENTAL=0`。
- 新增 action 须过 `.github/workflows/actions.lock`（`gh actions-lock`）与 `.plumber.yaml` 的 `trustedGithubActions`。
- 成本须含 R2 Class A/B 操作费（sccache 产生大量小请求），不能只按 GB·月估算。

### 6.3 发布流水线改造

1. **Linux aarch64 迁至免费原生 `ubuntu-22.04-arm`（T9a）**：`deps-build-linux.yaml` 改 runner，淘汰 `cross` 与 `cargo-binstall`；同步修改 `scripts/src/prepare/{cli,cli_test}.ts`（侧车构建在 `isCross && linux` 时使用 `cross`）；删除 `backend/.cargo/config.toml`。**产物范围保持现状** `-b "rpm,deb"`，**不新增 AppImage**（新增用户可见产物须另立决策并同步更新器清单与文档站）。验收：`objdump -T`/`readelf --version-info` 最高 `GLIBC_*` ≤ 2.35 且 `ldd` 无缺失库，耗时 < 25m。
2. **并行化 Windows NSIS（T9b）**：产出二进制后把 `standard` 与 `fixed-webview` 两个 NSIS 压缩拆为并行 job，砍掉约 10–12m 串行路径。
3. **Telegram/SourceForge（T9c）**：r1 前提已更正——Telegram 发布与 GitHub Release **已经并行**（`publish_telegram` 仅依赖 `publish_storage`，`target-dev-build.yaml:150-165,205-222`），且二者的串行化是为避免 `FLOOD_WAIT` 的有意设计；SourceForge 校验（`scripts/src/artifacts/verify-sourceforge-mirror.ts`）**已经 4 路并发并流式 SHA-256 校验**，改为 `HEAD` 校验会丢失镜像完整性验证，**移除该提案**。T9c 仅优化 `scripts/src/artifacts/{publish-telegram,telegram-publication}.ts` 的内部并发以缩短 workflow 总墙钟，受 Telegram API 速率与 `storage-publication-telegram` 锁约束。
4. **磁盘空间兜底（T4a）**：`ci.yml` `build`（Ubuntu）与 `deps-build-linux.yaml` 的清理去掉 `docker image prune`，将清理耗时从 109s 压至 ~25s（估算）。

## 7. 风险与回滚策略

| 风险点                                                                               | 缓解与回滚手段                                                                                                 |
| :----------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------- |
| 1.102-nightly → 1.100.1 版本回退引入新错误；`rust#165263` 在 Stable 1.102 的前向风险 | T1 预检三端 `check/clippy`；§7 记录并跟踪该 issue                                                              |
| `nyanpasu-runtime` 子模块含 `#![feature]`（`nyanpasu-service-runtime`）              | 仅作用于主 workspace 依赖图外；T1 扫描范围限定在父仓库 `cargo metadata` 图                                     |
| Windows `rust-lld` 清单合并失败（`/MANIFESTINPUT`）                                  | T2a 在 x64/arm64 CI 实跑 + `mt.exe` 验证；失败则回退 `link.exe`                                                |
| Linux mold 未安装/版本过旧                                                           | 不入库配置；CI 实测后用 `--config` 注入，禁用 22.04 apt `mold 1.0.3`                                           |
| `cargo-hakari` 误将 `tokio/full`/GUI 依赖引入 CLI/server                             | T5b 为 spike，以 `lint:backend-boundaries` 与 CLI 特性断言为门禁，失败则回退到 `[workspace.dependencies]` 对齐 |
| 替换 `deelevate` 后 UWP loopback 豁免流程差异                                        | 单独 PR（T7b），Windows 实机走查，秒级 `git revert`                                                            |
| `image` 窄化丢格式（BMP）                                                            | features 含 `bmp`；解码单测覆盖选择器所有扩展名                                                                |
| `ubuntu-22.04-arm` 上 `webkit2gtk-4.1` 或 glibc 差异                                 | T9a 先在 PR 分支实机产包并校验 glibc ≤ 2.35                                                                    |
| R2 sccache 缓存投毒/fork PR 失败                                                     | §6.2 信任模型；release 不用共享缓存；fork 无凭据时静默退化                                                     |
| 自托管 Runner 执行不受信任代码                                                       | T11：fork PR 一律不得上自托管 runner                                                                           |
| nextest 丢 doctest / `#[global_allocator]` 泄漏                                      | T6：追加 `cargo test --doc`；`build_heap.rs` 保持独立                                                          |

## 8. 待裁定事项（Open Questions）

| 编号    | 问题                                                                                                                                                                                                      | 推荐选项                                                                                                                                                                                                      | 备选                                                                               |
| :------ | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | :--------------------------------------------------------------------------------- |
| **Q-0** | **（新增，阻塞 T1）** 迁至 Stable 后失去内容指纹，seeded worktree 首次校验需重编约 40 个本地 crate（2026-11-09 实测 84.76s，依赖仍复用）；是接受该代价，还是留在 pinned nightly 直至 `cargo#14136` 稳定？ | 由维护者裁定。倾向：**接受代价迁 Stable**（消除每次 nightly 升级的全量缓存失效），并更新 `workflow.md`；不得回写 mtime                                                                                        | 保持 pinned nightly（仍可做 `build-cache` 键与冗余 `rustup install nightly` 清理） |
| **Q-1** | Linux `mold` 是否写入仓库 `.cargo/config.toml`？                                                                                                                                                          | **否**：Linux 已用 `rust-lld`，mold 增益有限；本地仅文档；CI 实测有收益后再以 `--config` 注入                                                                                                                 | 写入仓库并要求 Linux 开发者安装 mold                                               |
| **Q-2** | Nightly（`target-dev-build.yaml`）是否改 thin LTO？                                                                                                                                                       | **暂不**，待 T8a 后复测；若采用，用 `CARGO_PROFILE_RELEASE_LTO=thin` 环境变量而非 `--profile ci-release`，并在每次发版前保留一次 Fat LTO 构建（Nightly 是预发布用户实际运行的产物，不应脱离发版代码生成路径） | 保持与正式版一致的 Fat LTO                                                         |
| **Q-3** | Phase 3 是否启用 R2 `sccache` / 第三方 Runner？                                                                                                                                                           | **先落地 Phase 1+2 再按实测决定**；启用的先决条件是 §6.2 信任模型与 macOS 并发排队数据（单次 run 观察到 macOS 作业排队约 10m）                                                                                | 同步直接上 R2 + 赞助 Runner                                                        |
| **Q-4** | `backend/tauri` 收敛 `crate-type` 的时机？                                                                                                                                                                | **立即，作为 Phase 1 的 T8a**（无移动端工程可被破坏；明确取代 2026-11-09 后续建议）                                                                                                                           | 保留 `cdylib`/`staticlib` 直至移动端立项                                           |
| **Q-5** | `imports_granularity = 'Crate'`：删除并更新 `rust.md`，还是保留 nightly rustfmt？                                                                                                                         | **删除该行并一次性重排现有 import，更新 `rust.md`**（仅当 Q-0 选 Stable 时需要）                                                                                                                              | 保持 nightly rustfmt 为唯一格式化入口                                              |
