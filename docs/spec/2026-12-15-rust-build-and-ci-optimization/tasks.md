# Rust 构建性能与 CI 流水线优化任务清单（`docs/spec/2026-12-15-rust-build-and-ci-optimization/tasks.md`）

[设计](design.md) r2 的可执行任务卡清单。数据基线见 [research.md](research.md)，代码基准 `eb0496f`。r2 把 r1 的 T2/T3/T4/T5/T7/T8/T9 拆为原子子卡，编号 T1–T11 保留为分组。

## 执行约定

- **可堆叠原子 PR**：每张任务卡对应一个独立可编译、独立过测、可独立回滚的 PR；遵循 `docs/development/workflow.md#git-commits`（显式路径暂存、一提交一件事、无 fix-up 提交）。
- **数据前后对照**：合入前记录关键指标前后实测值（`du -sh backend/target`、单步 CI 耗时、重复包数），回填 PR 描述。设计文档中标为“估算”的收益须在对应卡验收时回填实测。
- **架构护栏**：不破坏 `AGENTS.md` §10 worktree 独立 `target/`；不回写 mtime 或 Cargo 指纹；不破坏 `nyanpasu-cli` 不依赖 `tokio/full` 的约束；`target-release-build.yaml` 保持 Fat LTO 且不用共享远端缓存。
- **文档同步（每卡必做）**：每张卡在“涉及文件”中列出其触及的 `docs/development/*.md`（`rust.md`/`workflow.md`/`testing.md`/`backend-packages.md`）、`scripts/README.md`、`scripts/src/architecture-ledger/backend-boundaries_test.ts` 的更新，并在 PR 描述写明触及的指南规则（`workflow.md` 要求计划点名所触规则）。**文档站评估**（`libnyanpasu.github.io`）：仅 T7a（`image` 格式）可能涉及用户可见行为，其余卡在 PR 描述写“无用户可见变化”。
- **Actions 供应链**：凡新增或升级 action 的卡，须更新 `.github/workflows/actions.lock`（`gh actions-lock`）；T9/T10 另须更新 `.plumber.yaml` 的 `trustedGithubActions`。

## 依赖拓扑

下图区分**逻辑依赖**（`→`）与**同文件合并顺序**（`⇢`，同改 `ci.yml` 等文件，仅决定合并先后，不代表技术依赖）。

```text
第一波（无相互依赖，可并行）
  T1  Stable 迁移（⛔ 受 Q-0 裁定阻塞；其余卡不依赖它）
  T2a Windows rust-lld        T2b Profile / ci-release     T2c RA targetDir + 清理脚本
  T3a ci.yml 路径过滤/lint 屏障/credits/pull_request_target/CLI dev profile
  T4a 缓存预算 + 磁盘清理     T8a 桌面 crate-type = ['rlib']
  T5a tokio/test-util 修复    T7c 依赖对齐/补丁    T7a image    T7b deelevate

同文件顺序（⇢）：T3a ⇢ T3b ⇢ T4a ⇢ T4b（均改 ci.yml）

逻辑依赖
  T2b → T3b ci.yml build 改 ci-release
  T3a → T4b（build_frontend 依赖新的 changes 输出）
  T8a ──▶ （实测后）决定 Q-2 Nightly thin LTO
  T6 nextest：与 T2c 无关；T5b hakari spike：建议在 T5a 之后
  T8b widget-ipc 拆分：独立
  T9a/T9b/T9c 发布流水线：T1 非必需；T9a 依赖 T4a 的磁盘清理步骤已定稿
  T7d kill_tree：上游子模块 PR，独立

Phase 3
  T10 R2 sccache：先决 = 信任模型 + Q-3 裁定（不需要 T9）
  T11 自托管 Runner：与 T10 并行；先决 = Q-3 与 fork 隔离
```

## Phase 1：零成本止血（目标：后端全量 CI 90m → < 45m，本地 `target/` 减负幅度以 T2b/T8a 实测为准）

### T1：迁至 Rust Stable `1.100.1`（受 Q-0 阻塞）

- **目标**：消除 nightly 抖动；接受“无内容指纹”的代价（seeded worktree 首次校验重编本地 crate，依赖复用）。
- **依赖**：**Q-0 裁定为“迁 Stable”**；Q-5（`imports_granularity`）裁定。若 Q-0 选“留 nightly”，本卡缩减为：移除各 workflow 里多余的 `rustup install nightly`、`CONTRIBUTING.md` 不动、`build-cache.ts` 键修复（可选）。
- **涉及文件**：
  - `rust-toolchain.toml`（`channel = '1.100.1'`、`profile = 'minimal'`、`components = ['clippy', 'rustfmt']`）
  - `.cargo/config.toml`（删除 `fingerprint = 'content'` 与 `checksum-freshness = true`）
  - `backend/rustfmt.toml`（按 Q-5 删除 `imports_granularity`，并在本 PR 内一次性重排现有 import）
  - `backend/Cargo.toml` 与各 member（仅当采用 `rust-version.workspace = true` 时；否则不添加 `rust-version`）
  - `scripts/src/testing/test-backend-musl.ts`、`test-backend-musl_test.ts`（去除 `--toolchain nightly`，验证 `rust:alpine` 读取 `rust-toolchain.toml`）
  - `.github/workflows/{ci.yml,deps-build-linux.yaml,deps-build-macos.yaml,deps-build-windows-nsis.yaml}`（移除手动 `rustup install nightly`；改为无参 `rustup toolchain install --no-self-update` 再 `rustup target add`）；`.github/workflows/actions.lock` 如涉及 action 变动
  - `CONTRIBUTING.md`（L48）；文档同步：`docs/development/rust.md:34,50,58,67`、`docs/development/workflow.md:231,235-262`（content fingerprint 与 seeded-target 重编说明）
  - `scripts/src/artifacts/build-cache.ts`（**可选，建议另拆 PR**；若做，须同时改 `getCacheKey` 与 `getFallbackPrefix`）
- **验收**：
  1. 预检：`cargo +1.100.1 check --all-targets --all-features` 与 `cargo +1.100.1 clippy` 在三端无新增错误/警告；`#![feature]` 扫描限定于父仓库 `cargo metadata` 依赖图（子模块内 `nyanpasu-service-runtime` 除外并说明）。
  2. `rustc --version` 为 `1.100.1`；`pnpm run lint:rustfmt`、`pnpm run lint:clippy`、`pnpm run test:backend` 全绿（Cargo workspace 位于 `backend/`，不得直接在仓库根跑 `cargo test --workspace`）。
  3. seeded worktree 首次 `cargo check`：不重编任何第三方依赖，本地 crate 重编时间记录于 PR；`workflow.md` 相应章节已更新。

### T2a：Windows `rust-lld`

- **目标**：Windows 零安装链接器提速（Linux `mold` 不入库，见 Q-1）。
- **依赖**：无。
- **涉及文件**：`.cargo/config.toml`（Windows x64/arm64 `linker = "rust-lld"` + `-C linker-flavor=lld-link`，保留 `+aes,+sse2`/`+aes,+neon`）；`docs/development/workflow.md`（如涉及构建说明）。
- **验收**：
  1. Windows x64 与 arm64 CI 上 `cargo build` 与 `cargo test --no-run` 通过，`gxhash` 的 `+aes` 未被覆盖（`cargo config get` 核对最终 rustflags）。
  2. 用 `mt.exe -inputresource:<exe>;#1 -out:x.xml` 确认可执行文件清单含 Common-Controls v6（验证 `/MANIFEST:EMBED` + `/MANIFESTINPUT` 在 `rust-lld` 下生效）；失败则本卡回退 `link.exe` 并关闭。
  3. 记录 14.64s 场景（单次应用编辑 + 测试重链接）前后对比。

### T2b：Profile 精调与 `[profile.ci-release]`

- **目标**：缩小 `target/debug` 磁盘占用，提供 `ci.yml` 验证用 thin-LTO profile。
- **依赖**：无。
- **涉及文件**：`backend/Cargo.toml`（`[profile.dev.package."*"] debug = 0`、`[profile.dev.build-override] opt-level = 3`、`[profile.ci-release]`；**不加** `[profile.test.package."*"]`）；`docs/development/rust.md`（profile 约定如有）。
- **验收**：
  1. 记录 `backend/target/debug` 与 `clash-nyanpasu` 测试二进制体积变化（**仅按磁盘节省声明**，不宣称提速）。
  2. `cargo build --manifest-path ./backend/Cargo.toml --profile ci-release` 通过，并记录相对 `--release` 的耗时缩减（预期 -35%~40%）。

### T2c：`rust-analyzer` 隔离与 `clean:target-stale`

- **目标**：消除 IDE 与 CLI 锁争抢；提供陈旧 target 清理入口。
- **依赖**：无。
- **涉及文件**：`.vscode/settings.json`（`"rust-analyzer.cargo.targetDir": true`；PR 说明会新增 `target/rust-analyzer` 树、增加磁盘占用）；`scripts/src/artifacts/clean-target.ts`（新）、`package.json`（`clean:target-stale` 调用该脚本）、`scripts/README.md`（任务表新增一行，写明 `cargo-sweep` 安装方式）、`docs/development/scripts.md` 如需。
- **验收**：脚本在未安装 `cargo-sweep` 时给出明确提示；README 登记完整。

### T3a：`ci.yml` 关键路径（路径过滤、取消策略、lint 屏障、credits、`pull_request_target`）

- **目标**：消除 `push` 绕过路径过滤、`lint` 阻塞下游 14–17m 与 `pull_request_target` 100% 失败。
- **依赖**：无（`ci-release` 在 T3b）。
- **涉及文件**：
  - `.github/workflows/ci.yml`：`changes` job 取到 `github.event.before`（`fetch-depth: 0` 或显式 fetch）；`BASE` 对 `push` 用 `before`；`concurrency.cancel-in-progress: ${{ github.event_name != 'push' }}`（或 `push` 时 group 附 `github.sha`）；`build`/`test_unit` 的 `needs` 去掉 `lint`；`prepare:check --cli-profile dev`（`:304`）；`Lint open source credits` 改为按依赖输入门控；定位并修复 `pull_request_target` `startup_failure`
  - `scripts/src/ci/changed-parts.ts` 与 `changed-parts_test.ts`：全零 SHA、不可达 commit、diff 失败时回退全量（当前会抛错）；新增依赖输入规则（`Cargo.lock`、`pnpm-lock.yaml`、`package.json`、manifests、`credits/**`）
  - 文档同步：`docs/development/workflow.md`（“Pushes check every part”、`pull_request_target` 取消 job 描述、`ci.yml` 表）
- **验收**：
  1. `changed-parts_test.ts` 覆盖：PR、普通 push、首次分支 push、force-push、diff 失败回退。
  2. 纯前端 `push` 的 `ci.yml` 跳过全部 Rust 构建与测试，总耗时 `< 10m`。
  3. `push` 取消率以 `gh api` 统计连续一周 `< 5%`（取消策略已按 push 豁免）。
  4. `pull_request_target`：根因已定位并记录；关闭 PR 不再产生 `startup_failure`，或仅在确认无法在该事件运行后才移除并同步 `workflow.md`。
  5. 纯前端 PR 仍运行 npm 许可证检查（`pnpmLicenses()`）。

### T3b：`ci.yml` `build` 改用 `ci-release`

- **依赖**：T2b；与 T3a 同文件，合并顺序在其后。
- **涉及文件**：`.github/workflows/ci.yml`（`build` 用 `--profile ci-release`）、`docs/development/workflow.md`（“every OS: release `cargo build`”表项）。
- **验收**：`Build Tauri (macos-latest)` 耗时较 65m 缩短，目标 **约 39–42m**，整条 `ci.yml` **< 45m**；实测后回填。

### T4a：缓存预算与磁盘清理

- **目标**：把 `ci.yml` 与 `deps-build-*` 的缓存收敛到可证明的预算，而不是“口号式 < 9 GB”。
- **依赖**：T3a、T3b（同文件顺序）。
- **涉及文件**：`.github/workflows/ci.yml`、`.github/workflows/{deps-build-linux.yaml,deps-build-macos.yaml,deps-build-windows-nsis.yaml}`（保存策略、`save-if`、`shared-key`；Linux 磁盘清理去掉 `docker image prune`）；`.github/workflows/actions.lock`。**不要**写入 `cache-on-failure`/`CARGO_INCREMENTAL`（已是默认/已由 rust-cache 导出）。
- **验收**：
  1. PR 描述附**实测预算表**：每个 workflow × OS 的缓存大小、保存策略、保留份数。
  2. 连续 7 天 `gh api repos/:owner/:repo/actions/cache/usage` `< 9.0e9`，且 `ci.yml` 的 key 无淘汰。
  3. `Build Tauri` 的缓存恢复为真实命中（非空 miss）；`lint`/`test_unit` 不互相饿死。
  4. 磁盘清理步骤耗时 `< 35s`。

### T4b：pnpm 缓存与前端单次构建复用

- **依赖**：T3a（`changes` 输出）。
- **涉及文件**：`.github/workflows/ci.yml` 及 `deps-build-*.yaml`、`target-*.yaml` 中使用 `cache: 'pnpm'` 的 job：新增 `build_frontend` job（**步骤级** `if:`，不得 job 级跳过），上传 `backend/tauri/tmp/dist` **与** `frontend/nyanpasu/src/paraglide`（或让 `lint` 自行 regenerate）；`pnpm/action-setup` 置于 `actions/setup-node` 之前；`node-version-file: package.json`；`pnpm install --frozen-lockfile`；`.github/workflows/actions.lock`。**不含** `daily.yml`（见下）。
- **验收**：
  1. `lint`/`build`/`test_unit` 的 required check 名称与 matrix 不变，且前端-only/后端-only 场景均不被跳过。
  2. 前端 `pnpm -r build` 不再重复 9 次；PR 描述写明新增 job 对关键路径的**净影响**（含正负）。
  3. `pnpm install` 冷装耗时下降可由缓存命中验证。
- **拆出**：`daily.yml` 的 `::set-output` → `$GITHUB_OUTPUT` 与本 spec 无关，另起独立 PR。

### T8a：桌面 `crate-type = ['rlib']`

- **目标**：消除桌面构建额外产出的 `3.88 + 1.25 GiB` 产物。
- **依赖**：无（Q-4：提前至 Phase 1）。
- **涉及文件**：`backend/tauri/Cargo.toml`（`[lib]` 改为 `['rlib']`）；文档同步：`docs/development/backend-packages.md`（记录移动端 shell 后续设计）、在 PR 描述中**明确声明取代** `docs/report/2026-11-09-rust-build-performance.md:200-203` 的后续建议。**不创建**移动端壳 crate（其可行性待移动端立项时验证）。
- **验收**：
  1. 桌面 `cargo build`/`cargo test` 后 `target/debug/` 不再出现 `libclash_nyanpasu_lib.a`/`.so`。
  2. `pnpm run lint:backend-boundaries` 与 `pnpm run lint:architecture-ledger` 全绿。
  3. 重测单次构建磁盘节省并回填（2026-11-09 数值为 5.13 GiB，未在 `eb0496f` 重测）。

## Phase 2：架构与依赖瘦身（目标：CI 实测后回填；估算 25–30m）

### T5a：修复 `tokio/test-util` 泄漏

- **依赖**：无。
- **涉及文件**：`backend/tauri/Cargo.toml`（L92：`test-util` 移至 `[dev-dependencies]`）。
- **验收**：`cargo tree -p clash-nyanpasu -e normal,build` 不含 `tokio feature "test-util"`；`pnpm run test:backend` 全绿。

### T5b：`cargo-hakari` spike（受 `lint:backend-boundaries` 约束）

- **目标**：验证 `workspace-hack` 是否可行；失败则回退到 `[workspace.dependencies]` 特性对齐。
- **依赖**：T5a（建议）。
- **涉及文件**：`backend/.config/hakari.toml`（**注意在 `backend/` 下**，`final-excludes` 覆盖 CLI 全闭包与 `allowedWorkspace` 涉及的 crate）；`backend/workspace-hack/`；各 member `Cargo.toml`；`scripts/src/architecture-ledger/backend-boundaries.ts` 与 `backend-boundaries_test.ts`（`allowedWorkspace` 对 `workspace-hack` 的处理）；`docs/development/backend-packages.md`；`.github/workflows/ci.yml`（`cargo hakari verify`）。
- **验收**：
  1. `pnpm run lint:backend-boundaries` 通过；`cargo tree -p nyanpasu-cli -e features | rg 'tokio feature "full"'` 无匹配。
  2. 以 `cargo clippy ... -v` 记录 `check → test --no-run → clippy` 序列的第三方重编数，对比基线，**收益 < 15% 或门禁失败即放弃**，改为 `[workspace.dependencies]` 对齐并关闭本卡。
  3. 特性碎片计数的统计口径写入 PR（见 research §3.2）。

### T6：`cargo-nextest` 与集成测试二进制合并

- **依赖**：无。
- **涉及文件**：`.github/workflows/ci.yml`（`taiki-e/install-action` 安装 nextest；`cargo nextest run --all-features` **之后**追加 `cargo test --doc --workspace --all-features`）；`package.json`（`test:backend` 切换，或保留 `cargo test` 并新增 `test:backend:nextest`；记录本地 `cargo-nextest` 安装方式）；`backend/nyanpasu-geodata/tests/`（合并为 `tests/main.rs`，**但 `build_heap.rs` 因 `#[global_allocator]` 保持独立二进制**）；`backend/nyanpasu-cli/tests/`（3 个文件合并）；`docs/development/testing.md:40`、`docs/development/rust.md:88`；`.github/workflows/actions.lock`。
- **验收**：
  1. 三端 `Test backend` 耗时较基线（11.5–23.2m）下降 `>= 40%`（估算，实测回填）。
  2. 用例总数含 doctest 与迁移前一致，8 个 `compile_fail` doctest 仍执行。

### T7a：`image` 特性裁剪

- **依赖**：无。
- **涉及文件**：`backend/tauri/Cargo.toml`（`image = { version = '0.25.5', default-features = false, features = ['png', 'jpeg', 'bmp', 'ico'] }`）；解码单测覆盖 `tray-icon-config.tsx:80` 允许的每种扩展名；审计 `core/tray/icon.rs:95`、`core/widget_logo.rs:51`、`set_icon_from_bytes`；PR 写文档站评估（格式收窄才需同步）。
- **验收**：`cargo tree -d` 不含 `rav1e`/`ravif`/`exr`（macOS 的 `tiff` 因 `arboard` 保留并说明）；解码单测全绿。

### T7b：`deelevate` → `GetTokenInformation(TokenElevation)`

- **依赖**：无。
- **涉及文件**：`backend/tauri/src/.../win_uwp.rs`（约 15 行）、`backend/tauri/Cargo.toml`（移除 `deelevate`）。
- **验收**：`termwiz 0.15`/`syn 1.0` 消失；Windows 实机走查 UWP loopback 豁免流程（不是开机自启）。

### T7c：依赖对齐与补丁

- **依赖**：无。
- **涉及文件**：`backend/tauri/Cargo.toml`（**删除**未使用的 `zip-extensions`、对齐 `notify`）；`backend/Cargo.toml`（`yaml_serde` 的 `[patch.crates-io]`）；`backend/nyanpasu-os/Cargo.toml`、`backend/nyanpasu-rpc/Cargo.toml`（`zbus` / `tokio-tungstenite`）；`backend/boa_utils/Cargo.toml`（`include_url_macro` 升级至 `reqwest 0.13`/`brotli 9`/`sha2 0.11`，须说明 fork 的发布/依赖方式）；`backend/Cargo.lock`。
- **验收**：重复实例数（脚本化定义见 design §5.2）从 194 降至 `< 120`（T7a–c 合计）；`reqwest 0.12`、双份 `yaml_serde` 消失。**不含** TLS provider 统一。

### T7d：`kill_tree`（上游卡）

- **目标**：甩掉 `bindgen 0.69` + `clang-sys`。
- **涉及**：`nyanpasu-runtime` 子模块 `crates/nyanpasu-utils` 的上游 PR，随后主仓库 gitlink 升级。独立于主 PR 序列，可选。

### T8b：`nyanpasu-widget-ipc` 拆分

- **目标**：使 `nyanpasu-widget-protocol` 不再依赖 `nyanpasu-local-channel`，消除特性统一下的 23-crate 重编面。
- **依赖**：无。
- **涉及文件**：`backend/nyanpasu-widget-protocol/`（移出 `ipc`/`ipc-host`）、`backend/nyanpasu-widget-ipc/`（新）、`nyanpasu-widget`/`clash-nyanpasu` 的依赖声明；`docs/development/backend-packages.md`（新增 crate 与所有权）；`scripts/src/architecture-ledger/backend-boundaries.ts` 与 `_test.ts`；`scripts/src/testing/test-backend-musl.ts` 如涉及 crate 列表。`nyanpasu-config` 继续依赖并 re-export `nyanpasu-widget-protocol` 类型，**所有权不变**。
- **验收**：
  1. `cargo tree --workspace -e normal -i nyanpasu-local-channel --prefix none | sort -u` 仅含 `nyanpasu-widget-ipc`、`nyanpasu-widget`、`clash-nyanpasu`。
  2. `pnpm run lint:backend-boundaries` 与 `pnpm run lint:architecture-ledger` 全绿。

### T9a：Linux aarch64 迁至原生 `ubuntu-22.04-arm`

- **依赖**：T4a 的磁盘清理已定稿（建议）。
- **涉及文件**：`.github/workflows/deps-build-linux.yaml`（runner 改为 `ubuntu-22.04-arm`，移除 `cross`/`cargo-binstall`，bundle 保持 `rpm,deb`）；`backend/.cargo/config.toml`（删除）；`scripts/src/prepare/{cli,cli_test}.ts`（去除 `isCross && linux` 的 `cross` 路径）；`.github/workflows/actions.lock`；`.plumber.yaml`（如新增 action）。**不新增 AppImage。**
- **验收**：产出可用 ARM64 安装包；`objdump -T`/`readelf --version-info` 最高 `GLIBC_*` ≤ 2.35，`ldd` 无缺失库，耗时 `< 25m`。

### T9b：并行 Windows NSIS 打包

- **依赖**：无。
- **涉及文件**：`.github/workflows/deps-build-windows-nsis.yaml`（`standard` 与 `fixed-webview` 拆为并行 job）；`docs/development/workflow.md`（workflow 表与说明）。
- **验收**：Windows Nightly 构建耗时较 72–77m 下降（目标 `< 55m`，实测回填）。

### T9c：Telegram 发布内部并发

- **依赖**：无。
- **涉及文件**：`scripts/src/artifacts/{publish-telegram,telegram-publication}.ts`（内部并发；保持 `FLOOD_WAIT` 防护与 `storage-publication-telegram` 锁语义）。**不改** SourceForge 校验（已 4 路并发并流式 SHA-256）。
- **验收**：`Publish Files to Telegram` 耗时较 28–38m 缩短（实测回填），无 `FLOOD_WAIT` 回归。

## Phase 3：基础设施加速（按 Q-3 裁定择机启用）

### T10：Cloudflare R2 + `sccache` 远端编译缓存

- **目标**：突破 GitHub 10 GB 缓存上限。
- **依赖**：Q-3 裁定 + design §6.2 信任模型落地（不依赖 T9）。
- **涉及文件**：`.github/workflows/{ci.yml,deps-build-linux.yaml,deps-build-macos.yaml,deps-build-windows-nsis.yaml}`（**不含** `target-release-build.yaml` 的共享缓存）；`mozilla-actions/sccache-action` 注入；`.github/workflows/actions.lock`；`.plumber.yaml`。写凭据仅 `main` push/Nightly；PR 只读；fork PR 无凭据且不失败；若去掉 `rust-cache`，显式 `CARGO_INCREMENTAL=0`。
- **验收**：
  1. fork PR 在无凭据下 `sccache` 自动退化、job 通过；release 构建不触碰共享缓存。
  2. `sccache --show-stats` 跨 PR 热构建命中率 `> 75%`。
  3. 校验 R2 14 天生命周期规则 JSON 与桶大小；月度成本含 Class A/B 操作费的估算附 PR。

### T11：8–16 核第三方 / 自托管 Runner 接入

- **依赖**：Q-3 裁定与 fork 隔离；与 T10 并行。
- **涉及文件**：`.github/workflows/{ci.yml,deps-build-linux.yaml,deps-build-macos.yaml,deps-build-windows-nsis.yaml}`（`runs-on` 通过 repo variable 切换，保留一键回退 GitHub-hosted）。**自托管 Runner 不得执行 fork PR**（`github.event.pull_request.head.repo.fork != true`，或仅限 `push`/`target-*-build`）。决策依据含 macOS 并发排队数据（单次 run 观察到约 10m 排队）。
- **验收**：全量后端 `ci.yml` 墙钟 `< 15m`、Nightly `< 30m`；切换 repo variable 可无痛回退；fork PR 在自托管 runner 上零执行。
