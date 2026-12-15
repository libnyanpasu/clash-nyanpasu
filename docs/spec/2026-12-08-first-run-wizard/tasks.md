# 首次启动 wizard 任务清单（`docs/spec/2026-12-08-first-run-wizard/tasks.md`）

[设计](design.md) r1 的执行清单。UX：doc#68 方案 B；裁定 D-1 ~ D-4（keiko msg#6003，lead msg#6005）。Q-1 ~ Q-15 已按 design §11 的推荐裁定（a632079 msg#6025，2026-12-08，D-5 ~ D-18）。代码基准 `8c89ac784`。

## 执行约定

- **可堆叠 PR**：一张卡一个可独立构建、独立通过测试的 PR；后端与前端分开。B4 + F1 合并成一个 PR（lead msg#6029），避免独立窗口在其路由尚未实现时被入口闸门打开。按 `docs/development/workflow.md#git-commits`：显式路径暂存、一提交一件事、不做 fix-up 提交。
- **架构护栏**：不新增全局状态；核心层（config / core / rpc）不引入 Tauri 类型；开窗、关窗、退出只在 `backend/tauri/src/{desktop,window}/`；生成文件（三份绑定、资源表、能力清单、权限基线、route tree、data-slots）用脚本生成，不手改。
- **前端验收（channel/frontend）**：F1、F2、F3 交付时附 design §8 截图清单中对应行；组件不写嵌套三元。
- **i18n**：新键六种语言同步放在相关键旁；zh-cn、en 与 zh-tw 使用 msg#6349 确认的 review 原文（design §7.2）；ja、ko、ru 与其语义一致并由维护者校对。
- **不碰真实数据**：测试与走查一律用临时配置 / 数据目录（`CLASH_NYANPASU_CONFIG_DIR` / `CLASH_NYANPASU_DATA_DIR`）。
- **工作树**：动工前按 `docs/development/workflow.md#worktrees-and-resource-reuse` 评估并征求选择。

## 依赖拓扑

```text
B1 持久化类型 ─▶ B2 核心状态与接受 ─▶ B3 RPC ─┬─▶ B4 首次设置窗口 + 入口闸门 ─┐
                                              ├─▶ F1 首次设置窗口界面（需 B3；实机联调需 B4）
                                              ├─▶ F2 浏览器 / 兜底 FirstRunGate
                                              └─▶ F3 设置 → 关于「使用须知」
B4 + F1 + F2 + F3 ─▶ V1 回归、截图与实机走查
```

B4 与 F1 可并行开发；F1 在 B4 合入前用 mock 查询完成浏览器测试与截图。

---

### B1：`first_run` 持久化字段

- **目标**：`application.yaml` 能保存须知接受记录，旧文件照常读取，普通 / 系统设置命令都不能写它。
- **依赖**：无。
- **文件**：
  - `backend/nyanpasu-config/src/application/first_run.rs`（新：`NoticeRevision`、`NoticeAcceptance`、`FirstRunState`）
  - `backend/nyanpasu-config/src/application/mod.rs`（字段 `first_run`、`mod first_run`、导出）
  - `backend/nyanpasu-config/src/application/preferences.rs`、`system_settings.rs`（`reject_present!` 与 `REFUSED` 列表）
  - `backend/nyanpasu-config/src/application/settings_view.rs`（解构里显式忽略）
  - `backend/nyanpasu-config/src/sync/scope.rs`（`first_run` → `Device`）
  - `backend/nyanpasu-core/src/state/mutation/impact.rs`（`AppCase` 归为无运行影响）
- **要点**：design §3；`accepted_at: jiff::Timestamp`、`language: I18nLanguage`、`app_version: semver::Version`；不写迁移步骤。
- **验收**：
  1. 测试：没有 `first_run` 的 `application.yaml` 读出 `FirstRunState::default()`；含完整记录的文件往返不变。
  2. 测试：`ApplicationPreferencesPatch` 与 `SystemSettingsPatch` 收到 `first_run` 时拒绝；同步范围覆盖测试通过。
  3. `cargo test -p nyanpasu-config`、`cargo test -p nyanpasu-core`（impact 覆盖测试）、`pnpm run lint:clippy`、`pnpm run lint:rustfmt` 通过。

### B2：核心层状态推导与接受

- **目标**：核心层给出「须知是否待确认」，并能以当前版本提交接受。
- **依赖**：B1。
- **文件**：
  - `backend/nyanpasu-core/src/client/first_run.rs`（新：`USAGE_NOTICE_REVISION`、`FirstRunStatus`、`NoticeStatus`、`AcceptNoticeError`、`derive`）
  - `backend/nyanpasu-core/src/client/mod.rs`（`first_run_status`、`accept_usage_notice`；`patch_app_config_for` 拒绝 `first_run`）
  - 测试：`first_run.rs` 内单元测试 + `client` 测试（经 `test_support` 构造的 client）
- **要点**：design §4；接受走应用配置所有者的持久化与通知路径，跳过未修改的跨域运行校验；同步替换在所有者内检查期望版本；`app_version` 取自 `bundle_metadata`；常量文档注释写明改版规则（design §7.2）。
- **验收**：
  1. `derive`：从未同意 → `Required { previous: None }`；同版本 → `Accepted`；旧版本 → `Required { previous: Some(old) }`；记录版本高于当前 → `Accepted`。
  2. `accept_usage_notice(USAGE_NOTICE_REVISION, ZhCn)` 后快照含四个字段且 `first_run_status()` 为 `Accepted`；传旧版本返回 `StaleRevision` 且配置不变。
  3. `patch_app_config` 带 `first_run` 返回专用命令错误。
  4. `cargo test -p nyanpasu-core`、`pnpm run lint:architecture-ledger`、`pnpm run lint:backend-boundaries` 通过。

### B3：RPC 命令

- **目标**：前端能读状态（桌面与浏览器）并在桌面端提交接受。
- **依赖**：B2。
- **文件**：
  - `backend/nyanpasu-rpc/src/commands/settings/first_run.rs`（新：`get_first_run_status`，`#[rpc(query)]`）与 `settings/mod.rs`
  - `backend/nyanpasu-rpc/src/commands/meta/`（D-19：`get_usage_notice_required`，`#[rpc(query)]`）；同步更新 `docs/development/rpc.md` 的 meta 资源说明
  - `backend/tauri/src/ipc/settings/first_run.rs`（新：`accept_usage_notice`，`#[rpc(privacy, expose = [])]`）与 `ipc/settings/mod.rs`
  - `backend/tauri/src/specta_export.rs`（query / mutation 登记）
  - `frontend/query/src/ipc/use-first-run.ts`（新：`useFirstRunStatus`、`useAcceptUsageNotice`、`useUsageNoticeRequired`）与导出
  - 生成：`frontend/rpc/src/{rpc,tauri}-bindings.ts`、`frontend/query/src/query-bindings.ts`、资源表、能力清单、`nyanpasu-rpc/tests/fixtures/permission-baseline.txt`
- **要点**：design §5。`accept_usage_notice` 仅提交接受记录、不需要 Window capability；前端在 B4 + F1 通过现有 `create_main_window` 切窗（D-20，msg#6077），保证本卡可独立合入；错误映射保留 `StaleRevision` 的结构。
- **验收**：
  1. 绑定中出现 `getFirstRunStatus`（query）与 `acceptUsageNotice`（mutation）；权限基线与绑定新鲜度测试通过。
  2. `get_first_run_status` 经 http 与 local 两种传输可读；`accept_usage_notice` 不在 HTTP 资源表中；`get_usage_notice_required` 可由没有 `settings:read` 的调用方读取，覆盖桌面 / 独立 server 两种宿主（D-19）。
  3. `cargo test -p nyanpasu-rpc`、`pnpm typecheck`、`pnpm test:backend` 通过。

### B4：首次设置窗口与入口闸门

- **目标**：须知待确认时，所有打开界面的途径只显示首次设置窗口；接受后进入主窗口；不同意或关窗即退出。
- **依赖**：B3。
- **文件**：
  - `backend/tauri/src/window/kinds.rs`（`FirstRunWindow`）
  - `backend/tauri/src/consts.rs`（`FIRST_RUN_WINDOW_LABEL = "first-run"`）
  - `backend/tauri/src/desktop/first_run.rs`（新：`EntryTrigger`、`EntryWindow`、`entry_window`、`open_app_entry`、`open_app_entry_and_wait`、`on_first_run_dismissed`）与 `desktop/mod.rs`
  - 调用点改为 `open_app_entry`：`utils/resolve.rs:52-61`、`desktop/deep_link.rs:67-74`（`show_main_window`）、`adapters/hotkey.rs:195-203`、`core/tray/mod.rs:623`、`:673`、`ipc/system/window.rs:34-39`、`lib.rs:600-606`
  - `backend/tauri/src/window/manager.rs:452-456`（macOS Dock 条件加上首次设置窗口）
  - `backend/tauri/capabilities/main.json:5`（`windows` 列表加入 `first-run`，否则新窗口无 IPC 权限）
- **要点**：design §6；顺序：提交 → 请求开主窗口 → 确认显示成功 → 关首次设置窗口；`on_first_run_dismissed` 读提交后的快照，仍待确认才走 `quit_application` 的退出路径；静默启动只在已同意时生效。D-20（msg#6077）：前端在接受提交成功后调用现有 `create_main_window` 闸门；开窗失败时保留首次设置窗口，已提交的接受记录不回滚，前端单独提示开窗失败并仅重试闸门；窗口此后关闭不退出应用。
- **验收**：
  1. 单元测试：`entry_window` 覆盖 design §6.2 决策表全部行。
  2. 实机走查（临时配置目录，Windows 必做，macOS / Linux 有条件则做）：design §1.3 成功判据 1-6 逐条通过，记录结果。
  3. 测试 D-20：主窗口打开失败时已提交记录不变、窗口保留、可重试；关窗不退出。
  4. 已同意的配置目录启动：静默启动开 / 关两种情况与改动前一致。
  5. `pnpm test:backend`、`pnpm run lint:clippy`、`pnpm run lint:architecture-ledger` 通过。

### F1：首次设置窗口界面（须知步骤）

- **目标**：`/first-run` 显示须知，勾选后可同意，可不同意并退出，400 px 宽可用，六种语言有文案。
- **依赖**：B3（类型与 hooks）；实机联调需 B4。
- **文件**：
  - `frontend/nyanpasu/src/pages/(first-run)/first-run/route.tsx`（新：窗口布局）
  - `frontend/nyanpasu/src/pages/(first-run)/first-run/index.tsx`（新：须知步骤）
  - `frontend/nyanpasu/src/pages/(first-run)/first-run/_modules/*`（勾选与操作栏等页面私有模块）
  - `frontend/nyanpasu/src/components/usage-notice/usage-notice-content.tsx`（新：共用正文）
  - `frontend/nyanpasu/messages/{en,ja,ko,ru,zh-cn,zh-tw}.json`（design §7.2 中 `first_run_notice_*`）
  - 测试：`frontend/nyanpasu/tests/first-run-notice.browser.test.tsx`（新）
  - 生成：`frontend/nyanpasu/src/route-tree.gen.ts`、`frontend/nyanpasu/src/generated/data-slots.gen.ts`
- **要点**：design §7.1；语言切换用 `useLanguage()` 并验证桌面离线读写；接受时传当前语言与 `status.notice.revision`；`StaleRevision` 时重新拉取并取消勾选；不挂 `DeepLinkImport`。
- **验收**：
  1. 浏览器测试：未勾选时「同意并继续」禁用；勾选后调用 `acceptUsageNotice` 一次且参数正确；失败显示错误且按钮恢复；「不同意并退出」调用 `quitApplication`。
  2. 截图 S1-S5（design §8）。
  3. `pnpm test:frontend`、`pnpm typecheck`、`pnpm lint`、`pnpm run lint:frontend-boundaries`、`pnpm web:build` 通过。

### F2：`FirstRunGate`（浏览器与兜底）

- **目标**：须知待确认时，浏览器远程访问看到「请先在桌面端完成首次设置」，桌面主窗口（异常情况下）看到「继续首次设置」。
- **依赖**：B3。
- **文件**：
  - `frontend/nyanpasu/src/pages/__root.tsx`（认证后给浏览器根 Outlet 加闸门）、`frontend/nyanpasu/src/pages/(main)/route.tsx`（桌面兜底）
  - `frontend/nyanpasu/src/components/usage-notice/first-run-gate.tsx`（新）
  - `frontend/nyanpasu/messages/*.json`（`first_run_gate_*`）
  - 测试：`frontend/nyanpasu/tests/first-run-gate.browser.test.tsx`（真实查询客户端和路由树，模拟桌面宿主及独立 server 响应）
- **要点**：design §7.1；D-19：`useUsageNoticeRequired` 查询入口闸门；用 `@nyanpasu/platform` 判断 surface，不自写 `isTauri` 判断；宿主明确放行后渲染内容并停止当前会话的自动重查。
- **验收**：
  1. 浏览器测试：`Required` + browser → 说明页、无按钮；`Required` + desktop → 按钮调用 `createMainWindow`；`Accepted` → 原内容。
  2. 截图 S6。
  3. `pnpm test:frontend`、`pnpm typecheck` 通过。

### F3：设置 → 关于「使用须知」

- **目标**：用户可随时查看须知与自己的同意时间。
- **依赖**：B3、F1（共用正文组件）。
- **文件**：
  - `frontend/nyanpasu/src/pages/(main)/main/settings/about/_modules/usage-notice-row.tsx`（新）
  - `frontend/nyanpasu/src/pages/(main)/main/settings/about/index.tsx`（插入该行）
  - `frontend/nyanpasu/messages/*.json`（`settings_about_usage_notice_*`）
- **要点**：只读对话框无勾选框、只有「关闭」；日期按当前语言格式化，单独标注当前安装包的正文。关于组件测试用模拟查询 hook 提供同意记录。
- **验收**：
  1. 截图 S7（浅 / 深）。
  2. `pnpm test:frontend`、`pnpm typecheck` 通过。

### V1：回归、截图与实机走查

- **目标**：确认一期整体行为符合 design §1.3。
- **依赖**：B4、F1、F2、F3。
- **验收**：
  1. 成功判据 1-9 逐条记录（含平台、步骤、结果）；截图 S1-S7 汇总附在交付消息。
  2. 已同意用户的启动、托盘、热键、深链接行为无变化。
  3. 全量 `pnpm test:backend`、`pnpm test:frontend`、`pnpm typecheck`、`pnpm lint` 通过。

---

## 扩展（不在本轮）

| 编号 | 内容                                                                                                             | 前置          |
| ---- | ---------------------------------------------------------------------------------------------------------------- | ------------- |
| X-1  | `FirstRunState.settled_steps` 与 `FirstRunStatus.pending_steps`；闸门改为 `has_pending_steps()`（design §9）     | B4、Q-1       |
| X-2  | manifest 为每个可下载组件记录下载大小与 sha256；`ComponentId` 目录（strum 派生变体）                             | Q-7           |
| X-3  | `ComponentInstallActor`：复用 `nyanpasu-updater` 下载 / 解压，队列、重试、换源，进度经 `watch` + 去抖            | X-2、Q-8      |
| X-4  | RPC：`get_component_catalog`、`install_components`、`retry_component`、`cancel_component_install` 与进度事件     | X-3           |
| X-5  | 首次设置窗口加 `components/`、`download/`、`done/` 子路由；步骤栏组件进 `@nyanpasu/ui`；有组件待办时窗口 880×640 | X-1、X-4      |
| X-6  | 「核心管理」扩为「组件管理」；切换未安装内核 / 首次开启 TUN 时的按需下载提示                                     | X-4           |
| X-7  | 安装包移除按需组件、另出完整离线包；内核更新器改为更新生效副本所在目录                                           | X-3、Q-1、Q-8 |
| X-8  | `nyanpasu-server` 首次启动打印须知并要求 `--accept-usage-notice`                                                 | B2、Q-6       |
| X-9  | `create_main_window` 改名为 `open_app_window`（若评审要求）                                                      | B4            |
