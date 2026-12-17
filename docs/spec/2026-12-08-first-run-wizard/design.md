# 首次启动 wizard：使用须知窗口设计（`docs/spec/2026-12-08-first-run-wizard/design.md`）

r1 · 2026-12-08 · 代码基准 origin/main `8c89ac784`（UX 报告 doc#68 基于 `dbb216744`，已逐条复核，见 §1.1）· UX：doc#68 方案 B（topic#144）；方向裁定：keiko msg#6003（a632079 msg#5991 授权），lead 转述与范围 msg#6005

第一期在应用首次启动（以及须知改版后）由后端打开一个独立的「首次设置」窗口，只有「使用须知」一步：用户勾选同意后进入主窗口，不同意或关闭窗口即退出应用。须知是否待确认由核心层判定、存于 `application.yaml`，所有「打开主窗口」的入口经同一个入口闸门。第二期的组件按需下载只设计接口与扩展点（§9），任务卡单列在 [tasks.md](tasks.md) 的扩展表里。

## 1. 现状、已定裁定与目标

### 1.1 代码现状（`8c89ac784`，doc#68 结论复核）

`dbb216744..8c89ac784` 与本设计相关的变动只有主窗口默认尺寸（800×636 → 1152×700）；doc#68 其余结论仍成立。

| 事实                                                                                                                                                                 | 证据                                                                                                                                                                                            |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 配置里没有任何首次启动 / 已同意字段；前端没有欢迎页或须知路由                                                                                                        | `backend/nyanpasu-config/src/application/mod.rs:173-388`；`frontend/nyanpasu/src/route-tree.gen.ts`                                                                                             |
| 内核在任何窗口出现之前启动（`startup_reconcile` 阻塞执行），随后才按静默启动决定是否开主窗口                                                                         | `backend/tauri/src/utils/resolve.rs:18-22`、`:52-61`                                                                                                                                            |
| 窗口由 `WindowManager` 统一管理：隐藏构建，前端 `reportWindowReady` 后显示（10 s 兜底）；用户关窗走 `close` → 按 `close_override` 销毁或隐藏，并回调 `on_dismissed`  | `backend/tauri/src/window/manager.rs:40-80`、`:369-395`；`window/mod.rs:357-420`                                                                                                                |
| 现有窗口种类：`MainWindow`（`/main`，1152×700，最小 400×600，记忆几何）、`EditorWindow`、`CandidateConfigWindow`（`/candidate-config`，`Destroy`）、`TrayMenuWindow` | `backend/tauri/src/window/kinds.rs:79-115`、`:200-300`、`:310-360`                                                                                                                              |
| 前端按窗口分 router group：`(main)`、`(editor)`、`(inspector)`、`(tray-menu)`；独立窗口用 `DefaultHeader` / `MacOSHeader` 自绘标题栏                                 | `frontend/nyanpasu/src/pages/(inspector)/candidate-config/route.tsx:1-31`                                                                                                                       |
| 打开主窗口的入口共 7 处：启动、深链接 / 二次启动、全局热键、托盘（2 处）、托盘 webview 菜单的 `create_main_window`、macOS Reopen                                     | `utils/resolve.rs:52-61`；`desktop/deep_link.rs:67-74`、`desktop/instance.rs:111`；`adapters/hotkey.rs:195-203`；`core/tray/mod.rs:623`、`:673`；`ipc/system/window.rs:34-39`；`lib.rs:600-606` |
| 深链接先进 `PendingDeepLinks` 队列，只由主窗口（label `main`）的 `DeepLinkImport` 取走                                                                               | `desktop/deep_link.rs:40-63`；`frontend/nyanpasu/src/pages/__root.tsx:337-342`                                                                                                                  |
| macOS 只在主窗口显示时显示 Dock 图标，主窗口消失时隐藏                                                                                                               | `window/manager.rs:452-456`；`window/kinds.rs:110-114`                                                                                                                                          |
| 已有优雅退出命令 `quit_application`（`capabilities(lifecycle)`），经 `utils/exit.rs` 关停所有所有者后退出                                                            | `ipc/system/window.rs:55-60`；`utils/exit.rs:160-181`                                                                                                                                           |
| 专用设置的写法：核心方法构造只含一个字段的 patch 再走 `patch_app_config`（如 `set_release_channel`）；桌面专用命令放 `tauri/src/ipc/settings/`，`expose = []`        | `nyanpasu-core/src/client/mod.rs:1239-1246`；`backend/tauri/src/ipc/settings/app.rs:17-35`                                                                                                      |
| `application.yaml` 加字段只需逐字段 `#[serde(default)]`，但必须在偏好 patch / 系统设置 patch / 只读视图 / 同步范围 / 运行影响表里逐一归类                            | `application/preferences.rs:1-14`、`:42-207`；`system_settings.rs:49-150`；`settings_view.rs:29-87`；`sync/scope.rs:33-89`；`nyanpasu-core/src/state/mutation/impact.rs:327-669`                |
| 时间类型统一用 `jiff::Timestamp`；语言用 `I18nLanguage`（en / ja / ko / ru / zh-cn / zh-tw）                                                                         | `nyanpasu-config/Cargo.toml:49`；`application/i18n.rs:14-27`                                                                                                                                    |
| 安装器（NSIS / WiX）只显示 GPL 许可页；便携版、macOS、Linux 用户看不到任何须知                                                                                       | `backend/tauri/templates/installer.nsi:198-203`；`tauri.conf.json:100`                                                                                                                          |

### 1.2 已定裁定

| 编号 | 裁定                                                                                                               | 来源                     |
| ---- | ------------------------------------------------------------------------------------------------------------------ | ------------------------ |
| D-1  | 采用 doc#68 方案 B（独立的全屏首次设置界面，而非仪表盘上的对话框）                                                 | keiko msg#6003           |
| D-2  | 首次设置做成**独立窗口**：后端新增实现 `AppWindow` 的窗口种类，前端新增 router group；不是主窗口里的 `/setup` 路由 | keiko msg#6003；msg#6005 |
| D-3  | 须知未接受时由后端打开该窗口，静默启动也要打开；接受后按正常流程进入主窗口                                         | msg#6005                 |
| D-4  | 第一期只做须知一步；二期组件按需下载只设计接口与扩展点，任务卡列入扩展                                             | msg#6005                 |

a632079 于 2026-12-08（msg#6025）批准 §11 所有推荐，回写为 D-5 ~ D-18；文内 Q-n 引用保留以对应原始问题。

### 1.3 目标、非目标与成功判据

**目标**

- 须知待确认时，任何打开应用界面的途径都只会看到首次设置窗口；接受前主窗口不出现。
- 接受被持久化（含须知版本），须知实质改版后所有用户（含升级用户）重看一次。
- 不同意、关闭窗口都退出应用（Q-11）。
- 窗口与路由结构为二期的组件步骤留好位置，不必改容器。

**非目标**

- 不拦内核启动（Q-5）；不改托盘菜单除「打开主界面」以外的项（Q-12）。
- 不做组件下载、不改安装包内容（二期，§9）。
- `nyanpasu-server` 无界面路径的须知（Q-6，扩展 X-8）。

**成功判据**

1. 全新配置目录启动：内核照常启动；首次设置窗口出现、主窗口不出现；托盘「打开」、全局热键、二次启动、深链接、macOS Dock 点击都只聚焦首次设置窗口。
2. 开启静默启动且须知待确认：首次设置窗口照样出现。
3. 勾选并点「同意并继续」：`application.yaml` 写入 `first_run.notice`（版本、时间、语言、应用版本）；首次设置窗口关闭，主窗口打开；排队中的深链接在主窗口里被处理。
4. 点「不同意并退出」或关闭窗口（含 Alt+F4 / ⌘W）：应用经优雅退出路径结束，配置里没有 `first_run.notice`；下次启动再次出现。
5. 已同意的用户启动：行为与今天完全一致（含静默启动）。
6. 把 `USAGE_NOTICE_REVISION` 加 1：已同意用户下次启动只看到须知一步。
7. 浏览器远程访问且须知待确认：认证后的根路由显示首次设置说明，不能在浏览器里同意。
8. 设置 → 关于 能查看只读须知和同意时间。
9. 窗口宽 400 px 时无横向滚动、按钮不截断；六种语言都有文案。

## 2. 架构与依赖方向

```text
前端（frontend/nyanpasu）
  pages/(first-run)/first-run/route.tsx      窗口布局：标题栏 + 品牌 + 语言切换 + <Outlet/>
  pages/(first-run)/first-run/index.tsx      须知步骤（勾选、同意、不同意）
  components/usage-notice/*                  共用须知正文与 FirstRunGate
  pages/__root.tsx                           浏览器：认证后用 FirstRunGate 包裹根 <Outlet/>
  pages/(main)/route.tsx                     桌面主布局兜底：放行后挂载深链接监听
  pages/(main)/main/settings/about/_modules  「使用须知」行 + 只读对话框
        │  @nyanpasu/query：useFirstRunStatus / useUsageNoticeRequired / useAcceptUsageNotice
        ▼
RPC
  nyanpasu-rpc commands/settings/first_run.rs   get_first_run_status（query，共享，http+local）
  nyanpasu-rpc commands/meta                   get_usage_notice_required（query，所有已认证调用方）
  tauri ipc/settings/first_run.rs               accept_usage_notice（mutation，桌面专用 expose = []）
  tauri ipc/system/window.rs                    create_main_window（已有，提交后请求开窗）
                                               quit_application（已有，用于「不同意」）
        │
        ▼
nyanpasu-core
  client/first_run.rs     FirstRunStatus 推导（纯函数）+ NyanpasuClient::{first_run_status, accept_usage_notice}
        │
        ▼
nyanpasu-config
  application/first_run.rs   FirstRunState / NoticeAcceptance / NoticeRevision（持久化类型）

GUI 外壳（backend/tauri，适配层）
  window/kinds.rs          FirstRunWindow（AppWindow）
  desktop/first_run.rs     open_app_entry 路由入口；open_app_entry_and_wait 等待交接显示结果
  7 处入口调用点           改为 open_app_entry
```

依赖规则（引用开发指南）：

- 判定「须知是否待确认」是核心层用例，放 `nyanpasu-core`，不碰 Tauri 类型（`docs/development/architecture.md:242-251`）。开窗、关窗、退出是外壳行为，留在 `backend/tauri/src/desktop/` 与 `window/`，核心层不新增窗口端口（`backend-packages.md:112-122`、`:137-147`）。
- 命令是薄适配：解析参数、调 `NyanpasuClient`、映射错误；`accept_usage_notice` 之后的开主窗口 / 关首次设置窗口属于 GUI 外壳函数，由前端在提交成功后调用现有的 `create_main_window` 闸门（D-20）（`rpc.md:6-13`）。
- 同意是与普通偏好不同的权限类别，走专用命令；`patch_app_config` 拒绝 `first_run`（`rpc.md:43`、`:78-87`）。同意只能在桌面端做：`expose = []`，不注入 `AppHandle` 到可经 HTTP 调用的命令（`rpc.md:319-331`、`:528`）。
- 不新增全局状态；须知版本是编译期常量，不是可变全局（`architecture.md:328-342`）。

## 3. 持久化状态（nyanpasu-config）

```rust
// backend/nyanpasu-config/src/application/first_run.rs
//! First-run progress of this installation: the usage notice the user accepted.

/// Revision of the usage notice text. Raised only for a substantive change.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize, Type)]
#[serde(transparent)]
pub struct NoticeRevision(pub u32);

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
pub struct NoticeAcceptance {
    pub revision: NoticeRevision,
    pub accepted_at: jiff::Timestamp,
    /// The language the notice was shown in.
    pub language: I18nLanguage,
    /// The app version that recorded the acceptance.
    pub app_version: semver::Version,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, Type)]
pub struct FirstRunState {
    /// `None`: never accepted on this installation.
    #[serde(default)]
    pub notice: Option<NoticeAcceptance>,
    // phase 2 adds `settled_steps` here (§9).
}

// NyanpasuAppConfig (application/mod.rs)
/// First-run progress. Written only by `accept_usage_notice`.
#[serde(default)]
pub first_run: FirstRunState,
```

归类（编译器与测试会强制逐项处理）：

| 位置                                                 | 处理                                                               |
| ---------------------------------------------------- | ------------------------------------------------------------------ |
| `ApplicationPreferencesPatch`（`preferences.rs`）    | `reject_present!`：普通偏好不能写                                  |
| `SystemSettingsPatch`（`system_settings.rs`）        | `reject_present!`，加入 `REFUSED` 测试列表                         |
| `ApplicationSettings` 只读视图（`settings_view.rs`） | 不展示；前端通过 `get_first_run_status` 读                         |
| `APPLICATION_SCOPES`（`sync/scope.rs`）              | `Device`：同意属于这一份安装，不随配置同步漂移                     |
| 运行影响表 `AppCase`（`state/mutation/impact.rs`）   | 无运行影响                                                         |
| 迁移                                                 | 不需要：缺字段读成默认值 = 未同意，老用户升级后看到须知一次（Q-4） |

不存 `localStorage` / kv（后端要据此决定开哪个窗口）。便携版的同意随便携目录走（Q-10）；多个系统用户各自同意（配置目录按用户分开）。

## 4. 核心层（nyanpasu-core）

```rust
// backend/nyanpasu-core/src/client/first_run.rs
/// Raise together with the notice text in every locale (§7).
pub const USAGE_NOTICE_REVISION: NoticeRevision = NoticeRevision(1);

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Type)]
pub struct FirstRunStatus {
    pub notice: NoticeStatus,
    // phase 2 adds `pending_steps: Vec<SetupStep>` (§9).
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Type)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum NoticeStatus {
    Accepted { revision: NoticeRevision, accepted_at: jiff::Timestamp },
    Required { revision: NoticeRevision, previous: Option<NoticeRevision> },
}

impl FirstRunStatus {
    /// Pure: derives the status from the committed state and the current revision.
    pub fn derive(state: &FirstRunState, current: NoticeRevision) -> Self;
    pub fn notice_required(&self) -> bool;
}

#[derive(Debug, Snafu)]
pub enum AcceptNoticeError {
    /// The window showed an older text than the one now required.
    #[snafu(display("notice revision {shown:?} is not the current {current:?}"))]
    StaleRevision { shown: NoticeRevision, current: NoticeRevision },
    #[snafu(transparent)]
    Commit { source: crate::Error },
}

impl NyanpasuClient {
    pub fn first_run_status(&self) -> FirstRunStatus;  // reads the committed snapshot
    pub async fn accept_usage_notice(
        &self,
        shown: NoticeRevision,
        language: I18nLanguage,
    ) -> Result<MutationOutcome<()>, AcceptNoticeError>;
}
```

规则：

1. `derive`：`state.notice` 为 `Some(a)` 且 `a.revision >= current` → `Accepted`；否则 `Required { previous: state.notice.map(|a| a.revision) }`。
2. `accept_usage_notice`：`shown != USAGE_NOTICE_REVISION` → `StaleRevision`，不写入；否则构造同意记录（`accepted_at = jiff::Timestamp::now()`、`app_version` 取自 `bundle_metadata`），交由应用配置所有者持久化并发布设置变更。重复接受同一版本是幂等覆盖（时间更新），不报错。
3. `patch_app_config_for` 遇到 `patch.first_run.is_some()` 而调用方不是 `accept_usage_notice` 时拒绝（与 `remote_access` 的 `UseDedicatedCommand` 同形，`client/mod.rs:1502-1507`）。
4. 同步写回将读取的配置版本交给应用配置所有者，版本冲突时重新读取并合并。
5. 不拦 `startup_reconcile`（Q-5）。

## 5. RPC

D-19：`meta` 新增 `get_usage_notice_required`，只返回 `bool`；仅桌面宿主需要闸门，因此独立 server 返回 `false`。F2 使用此查询（所有已解析调用方均有 `meta:read`），详情查询仍为 `settings:read`。

```rust
// backend/nyanpasu-rpc/src/commands/settings/first_run.rs（共享；继承 settings 的 expose = [http, local]）
/// Read-only notice details for first-run setup and About.
#[nyanpasu_rpc::rpc(query)]
#[specta::specta]
pub fn get_first_run_status(client: RpcState<'_, NyanpasuClient>) -> FirstRunStatus {
    client.first_run_status()
}
```

```rust
// backend/tauri/src/ipc/settings/first_run.rs（桌面专用）
/// Records the acceptance; window operations stay in create_main_window.
#[nyanpasu_rpc::rpc(privacy, expose = [])]
#[tauri::command]
#[specta::specta]
pub async fn accept_usage_notice(
    client: State<'_, NyanpasuClient>,
    revision: NoticeRevision,
    language: I18nLanguage,
) -> Result<RpcUnitMutationOutcome> {
    Ok(client.accept_usage_notice(revision, language).await?.into())
}
```

- 两项查询（须知详情与闸门布尔值）和一项变更（接受须知）在 `specta_export.rs` 分别登记为 query / mutation；按 `rpc.md:728-734` 重新生成 `frontend/rpc/src/{tauri,rpc}-bindings.ts`、`frontend/query/src/query-bindings.ts`，按 `rpc.md:345-371` 重新生成资源表、能力清单与权限基线。
- 「不同意」复用已有 `quit_application`，不新增命令。
- `AcceptNoticeError::StaleRevision` 映射为结构化错误（`rust.md:249`），前端据此刷新状态重新显示（见 §6.3）。

## 6. 窗口生命周期（GUI 外壳）

### 6.1 `FirstRunWindow`

```rust
// backend/tauri/src/window/kinds.rs
#[derive(Clone)]
pub struct FirstRunWindow;

impl AppWindow for FirstRunWindow {
    fn label(&self) -> &str { crate::consts::FIRST_RUN_WINDOW_LABEL } // "first-run"
    fn title(&self) -> &str { crate::consts::APP_NAME }
    fn url(&self) -> &str { "/first-run" }
    fn config(&self) -> WindowConfig {
        WindowConfig::new()
            .singleton(true)
            .default_size(640.0, 620.0)
            .min_size(400.0, 560.0)
            .center(true)
    }
    // geometry_key: None — 不记忆几何（Q-14）
    fn close_override(&self, _: &WindowCloseSettings) -> WindowCloseOverride {
        WindowCloseOverride::Destroy
    }
    fn on_dismissed(&self, window: &WebviewWindow) {
        crate::desktop::first_run::on_first_run_dismissed(window.app_handle());
    }
}
```

- 任务栏可见、可调整大小、居中、不置顶；macOS 上 Dock 图标的显示条件从「主窗口」扩为「主窗口或首次设置窗口」（`window/manager.rs:452-456`）。
- 标题栏沿用独立窗口的 `DefaultHeader` / `MacOSHeader`。
- `backend/tauri/capabilities/main.json:5` 的 `windows` 列表（今天为 `main`、`editor-*`、`candidate-config-*`、`tray-menu`）加入 `first-run`，否则新窗口无法调用 IPC。

### 6.2 入口闸门

```rust
// backend/tauri/src/desktop/first_run.rs
//! Which window an "open the app" request shows, and leaving the first-run window.

/// What an entry request opens. Pure, unit-tested.
pub(crate) enum EntryWindow { FirstRun, Main, Nothing }

pub(crate) fn entry_window(status: &FirstRunStatus, trigger: EntryTrigger, silent_start: bool) -> EntryWindow;

/// Opens the window an entry shows: the first-run window while the notice is required,
/// the main window otherwise.
pub fn open_app_entry(app: &AppHandle, trigger: EntryTrigger) -> anyhow::Result<()>;

/// The RPC waits for native presentation before dismissing the setup window.
pub async fn open_app_entry_and_wait(app: &AppHandle, trigger: EntryTrigger) -> anyhow::Result<()>;

/// The first-run window went away: quit unless the notice was accepted.
pub fn on_first_run_dismissed(app: &AppHandle);
```

| 触发（`EntryTrigger`）                                                    | 须知待确认                 | 已同意                           |
| ------------------------------------------------------------------------- | -------------------------- | -------------------------------- |
| `Startup`，静默启动关                                                     | 开首次设置窗口             | 开主窗口（今天的行为）           |
| `Startup`，静默启动开                                                     | **开首次设置窗口**（D-3）  | 不开窗（今天的行为）             |
| `User`：托盘「打开」、全局热键、托盘 webview 菜单、macOS Reopen、二次启动 | 聚焦首次设置窗口           | 开 / 聚焦主窗口（热键仍为切换）  |
| `DeepLink`                                                                | 链接入队；聚焦首次设置窗口 | 链接入队；开主窗口（今天的行为） |

7 处调用点（§1.1）全部改调 `open_app_entry`；热键的「已开则关」逻辑只作用于主窗口，首次设置窗口打开时热键只聚焦它。`create_main_window` 命令名不变，内部改走闸门（托盘 webview 菜单无需改动）。

### 6.3 状态机

```text
            ┌──────────────── 启动：须知已同意 ────────────────┐
            │                                                   ▼
[启动] ─ startup_reconcile（内核照常启动）─┬─ 须知待确认 ─▶ [首次设置窗口]          [主窗口 / 托盘]（今天的流程）
                                          │                   │  同意：提交 → 开主窗口 → 关本窗口
                                          │                   ├────────────────────────────────▶ [主窗口]
                                          │                   │  不同意：quit_application
                                          │                   ├────────────────────────────────▶ [优雅退出]
                                          │                   │  关闭窗口（X / Alt+F4 / ⌘W）：on_dismissed 见仍待确认
                                          │                   └────────────────────────────────▶ [优雅退出]
                                          └─ 打开窗口失败：记日志，托盘留着；之后任何入口重试打开首次设置窗口
```

顺序约束：`accept_usage_notice` 只提交接受记录（`settings:write`，无 shell capability）。前端提交成功后调用现有 `create_main_window`（`system:write`，Window capability）入口闸门，闸门在已确认时等待主窗口显示成功后关闭首次设置窗口；`on_first_run_dismissed` 读取提交后的快照，所以接受后的关窗不会触发退出。版本过期（`StaleRevision`，例如须知在窗口打开期间被另一个进程更新）时前端重新拉取状态并重新显示须知，不关窗。

接受后即使开启静默启动也打开主窗口（用户正在操作，Q-13）。D-20（msg#6077 修订）：提交成功与开窗是两次独立 RPC；后者失败时保留首次设置窗口，前端显示提交成功但打开主窗口失败并仅重试 `create_main_window`，不重写接受记录；关窗不退出应用。

## 7. 前端

### 7.1 路由与组件

| 文件                                                             | 内容                                                                                                                                                                                                                                              |
| ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pages/(first-run)/first-run/route.tsx`                          | 窗口布局：`DefaultHeader` / `MacOSHeader` 标题栏，品牌行（图标 + Clash Nyanpasu）+ 语言切换（`useLanguage()`，与设置页 `language-selector.tsx` 同一数据源），`<Outlet/>`；`data-slot="first-run-window"`                                          |
| `pages/(first-run)/first-run/index.tsx`                          | 须知步骤：标题、引导句、`UsageNoticeContent`、勾选框、「不同意并退出」/「同意并继续」；底部提示「关闭此窗口将退出 Clash Nyanpasu」                                                                                                                |
| `components/usage-notice/usage-notice-content.tsx`               | 三条须知正文（有序列表），首次设置与设置页只读对话框共用                                                                                                                                                                                          |
| `pages/__root.tsx`（浏览器）与 `pages/(main)/route.tsx`（桌面）  | `components/usage-notice/first-run-gate.tsx`：浏览器根 `<Outlet/>` 与桌面主布局均等待宿主返回 `false` 后放行。浏览器：「请先在桌面端完成首次设置」；桌面（兜底，正常不会出现）：按钮「继续首次设置」调 `createMainWindow`（经闸门开首次设置窗口） |
| `pages/(main)/main/settings/about/_modules/usage-notice-row.tsx` | 「使用须知」行：已于 {date} 同意（版本 {revision}），「查看」打开只读对话框（无勾选，仅「关闭」）                                                                                                                                                 |
| `frontend/query/src/ipc/use-first-run.ts`                        | `useFirstRunStatus()`、`useAcceptUsageNotice()`（仿 `use-release-channel.ts`）；接受成功后使状态查询失效                                                                                                                                          |

布局（单列、响应式，doc#68 B1 / B5 样张）：内容区最大宽 520 px 居中；操作栏固定在底部；宽 < 600 px（`useIsMobile`）时品牌行与内容贴边、按钮可换行。须知正文不做滚动门槛（Q-2），内容超高时正文区滚动、操作栏不动。

交互：

- 未勾选时「同意并继续」禁用；点击后按钮进入加载态（`useLockFn`），成功后窗口由后端关闭，前端不自行关窗。
- 失败：卡片内显示本地化错误（`first_run_notice_accept_failed`），原始错误仅记录日志，不关窗；`StaleRevision` → 重新拉取状态并取消勾选。
- 「不同意并退出」直接调 `quitApplication`，不再二次确认（按钮文字已说明后果）。
- 仅放行后的桌面主界面挂载 `DeepLinkImport`。
- 组件遵守：不写嵌套三元（channel/frontend）；只用 `@nyanpasu/ui`（`Checkbox`、`Button`、`EmptyState`、`Dialog`）；`data-slot` 用 kebab-case 语义名（`typescript.md:95-114`）。

`data-slot` 清单：`first-run-window`、`first-run-brand`、`first-run-language`、`usage-notice-step`、`usage-notice-content`、`usage-notice-agree`、`usage-notice-actions`、`first-run-gate`、`usage-notice-row`、`usage-notice-dialog`。

### 7.2 消息键

前缀 `first_run_`（窗口与须知）与 `settings_about_usage_notice_`（设置页）；六种语言放在相关键旁（`i18n.md:123-127`）。中英文采用 PR review 定稿（msg#6349）。其他语言与之保持语义一致，发布前由维护者校对。

| 键                                     | zh-cn                                                                               | en                                                                                                                                              |
| -------------------------------------- | ----------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `first_run_notice_title`               | 使用须知                                                                            | Usage notice                                                                                                                                    |
| `first_run_notice_lead`                | 在使用 Clash Nyanpasu 之前，请确认您已了解：                                        | Before using Clash Nyanpasu, please acknowledge that:                                                                                           |
| `first_run_notice_point_open_source`   | Clash Nyanpasu 仅为开源的网络代理客户端，不提供、不分发也不推荐任何订阅或在线服务。 | Clash Nyanpasu is an open-source network proxy client only. It does not provide, distribute, or recommend any subscriptions or online services. |
| `first_run_notice_point_compliance`    | 使用时，请遵守所有适用的法律规定。                                                  | You must comply with all applicable laws and regulations when using this software.                                                              |
| `first_run_notice_point_liability`     | 本软件按「原样」提供，因使用本软件产生的一切后果与责任均由您自行承担。              | This software is provided “AS IS”, and you assume all risks and responsibilities arising from its use.                                          |
| `first_run_notice_agree`               | 我已阅读并同意以上内容                                                              | I have read and agree to these terms                                                                                                            |
| `first_run_notice_accept`              | 同意并继续                                                                          | Agree and continue                                                                                                                              |
| `first_run_notice_decline`             | 不同意并退出                                                                        | Disagree and quit                                                                                                                               |
| `first_run_notice_close_hint`          | 关闭此窗口将退出 Clash Nyanpasu                                                     | Closing this window quits Clash Nyanpasu                                                                                                        |
| `first_run_notice_accept_failed`       | 保存失败，请重试。                                                                  | Couldn’t save your choice. Try again.                                                                                                           |
| `first_run_gate_browser`               | 请先在桌面端完成首次设置                                                            | Finish the first-run setup in the desktop app first                                                                                             |
| `first_run_gate_desktop_action`        | 继续首次设置                                                                        | Continue setup                                                                                                                                  |
| `settings_about_usage_notice_title`    | 使用须知                                                                            | Usage notice                                                                                                                                    |
| `settings_about_usage_notice_accepted` | 已于 {date} 同意（版本 {revision}）                                                 | Accepted on {date} (revision {revision})                                                                                                        |
| `settings_about_usage_notice_view`     | 查看                                                                                | View                                                                                                                                            |
| `settings_about_usage_notice_close`    | 关闭                                                                                | Close                                                                                                                                           |

**须知改版规则**：三条正文的任一实质修改，必须在同一提交里改全部六种语言并把 `USAGE_NOTICE_REVISION` 加 1；改错字、补译文不加。该规则写进 `first_run.rs` 常量的文档注释与 `docs/development/i18n.md` 的相关段落。

## 8. 测试

| 层       | 文件                                                                                                                                      | 覆盖                                                                                                                                       |
| -------- | ----------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| config   | `nyanpasu-config/src/application/first_run.rs`（单元）+ `mod.rs` 现有 `*_defaults_when_missing`                                           | 缺字段读为 `None`；序列化往返；偏好 / 系统 patch 拒绝 `first_run`；同步范围表含 `first_run`（Device）                                      |
| core     | `nyanpasu-core/src/client/first_run.rs`（纯函数）+ client 测试（`test_support`）                                                          | `derive` 四种情形（从未 / 同版本 / 旧版本 / 新于当前）；接受写入四个字段；`StaleRevision` 不写入；`patch_app_config` 带 `first_run` 被拒   |
| rpc      | 权限基线、绑定新鲜度测试；`get_first_run_status` 在 http / local 两种传输下可读；`accept_usage_notice` 不在 HTTP 资源表                   | `rpc.md:536`                                                                                                                               |
| GUI 外壳 | `backend/tauri/src/desktop/first_run.rs`（单元）                                                                                          | `entry_window` 决策表 §6.2 全部行                                                                                                          |
| 前端     | `first-run-notice.browser.test.tsx`、`first-run-gate.browser.test.tsx`、`usage-notice-row.browser.test.tsx`（`frontend/nyanpasu/tests/`） | 须知页和入口闸门用实际查询客户端与模拟宿主传输，覆盖离线语言读写、提交与根路由闸门；关于弹窗用模拟详情查询 hook 验证只读正文与同意记录显示 |

截图（交付时附，channel/frontend）：

| 编号 | 画面                                                    |
| ---- | ------------------------------------------------------- |
| S1   | 首次设置窗口，640×620，浅色，未勾选                     |
| S2   | 同上，深色，已勾选                                      |
| S3   | 首次设置窗口 400 px 宽，浅色                            |
| S4   | 保存失败的错误态                                        |
| S5   | 英文界面（或另一非中文语言）下的须知                    |
| S6   | 浏览器远程访问时的 `FirstRunGate`                       |
| S7   | 设置 → 关于 的「使用须知」行与只读对话框（浅 / 深各一） |

另做一次实机走查（成功判据 1-6）：全新配置目录、开静默启动、托盘 / 热键 / 二次启动 / 深链接、版本加 1。测试一律用临时配置目录，不碰真实用户数据。

## 9. 二期扩展点（只设计接口，不在本轮实现）

| 扩展点   | 一期留下的位置                              | 二期内容                                                                                                                                                                                           |
| -------- | ------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 持久化   | `FirstRunState` 结构体                      | 加 `settled_steps: BTreeSet<SetupStepId>`（`#[serde(default)]`）记录已完成 / 已跳过的步骤                                                                                                          |
| 状态     | `FirstRunStatus` 结构体                     | 加 `pending_steps: Vec<SetupStep>`；`SetupStep::Components { missing: Vec<ComponentId> }` 在当前内核不在数据目录 / 安装目录（`nyanpasu-paths/src/lib.rs:275-297`）且未 settled 时出现              |
| 闸门     | `notice_required()`                         | 改为 `has_pending_steps()`：须知或组件任一待办都开首次设置窗口；组件步骤可跳过（取决于 Q-1）                                                                                                       |
| 前端路由 | `(first-run)/first-run/` 布局 + `index.tsx` | 加子路由 `components/`、`download/`、`done/`；布局在宽 ≥ 720 px 时显示左侧步骤栏、窄时为顶部进度条（doc#68 B2-B7）；步骤栏组件进 `@nyanpasu/ui`（标签经 props 传入，`frontend-packages.md:23-28`） |
| 窗口     | `FirstRunWindow::config()`                  | 有组件步骤待办时默认 880×640                                                                                                                                                                       |
| 组件目录 | —                                           | `ComponentId`（`Core(ClashCore)` / `GeoData(GeoFile)` / `Wintun`，变体列表用 strum 派生）；manifest 为每个可下载组件记录下载大小与 sha256（Q-7）                                                   |
| 安装任务 | 复用 `nyanpasu-updater` 下载 / 解压能力     | `ComponentInstallActor`：队列、单项失败不影响其余、重试、换下载源；进度经 `tokio::sync::watch` + 去抖推送（channel/rust-backend 记忆）                                                             |
| RPC      | —                                           | `get_component_catalog`（query）、`install_components(ids) -> InstallTaskId`、`retry_component(id)`、`cancel_component_install`；进度事件 `component-install-progress`（`resource!(event …)`）     |
| 落点     | —                                           | 下载进数据目录；内核更新器改为更新当前生效副本所在目录（Q-8）                                                                                                                                      |
| 设置页   | 「核心管理」页                              | 扩为「组件管理」：内核 / 规则数据库 / wintun 的安装状态、下载与重试                                                                                                                                |
| 按需提示 | —                                           | 切到未安装内核、首次开启 TUN 时弹「需要下载 X（约 N MB）」，与 wizard 共用安装任务                                                                                                                 |

## 10. 不采纳的做法

| 做法                                            | 原因                                                                                                     |
| ----------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| 主窗口里的 `/setup` 路由                        | D-2 已定独立窗口；独立窗口也让主窗口及其订阅在接受前根本不创建                                           |
| 前端自己判断首次启动（kv / localStorage）       | 后端要据此决定开哪个窗口、无视静默启动；kv 后端看不到                                                    |
| 按「是否新装 / 上次版本」判断                   | `migration-state.yaml` 的 `last_succeeded` 在 GUI 启动前已被覆盖；按须知版本判断同时覆盖新装、升级、改版 |
| 同意走 `patch_app_config`                       | 该命令可经 HTTP / 远程访问调用；同意只能本人在桌面端做                                                   |
| 新增 `decline_usage_notice` 命令                | 不同意只是退出，已有 `quit_application`，不写任何状态                                                    |
| 前端在接受后自己开主窗口、关本窗口              | 两次调用之间可能只成功一半；放在同一个命令里由后端按顺序完成                                             |
| 关闭窗口隐藏到托盘                              | 应用会在未同意的状态下一直运行；与「不同意即退出」矛盾（Q-11）                                           |
| 核心层新增「窗口端口」来开首次设置窗口          | 核心只需给出状态；开哪个窗口是外壳决定，`backend-packages.md:137-147` 要求窗口控制在核心是可选能力       |
| 同意前阻止内核启动                              | 新装用户无配置，内核空跑；对升级用户，点同意前断网是实际伤害（Q-5）                                      |
| 滚动到底才能同意                                | 只有三条，400 px 宽一屏可见                                                                              |
| 一期就加 `settled_steps` / `pending_steps` 字段 | 一期用不到；二期加字段是向后兼容的增量                                                                   |

## 11. 已裁定问题（D-5 ~ D-20）

| 编号         | 问题                                                                           | 裁定（D-5 ~ D-18：a632079 msg#6025，2026-12-08）                                                                                                                                                                                                                                                            |
| ------------ | ------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| D-5（Q-1）   | 二期默认安装包保留什么（决定组件步骤能否跳过）                                 | 保留 mihomo + nyanpasu-service + nyanpasu-cli（Win x64 约 90 MB），另出完整离线包                                                                                                                                                                                                                           |
| D-6（Q-2）   | 不同意的行为；同意方式                                                         | 退出；勾选框 + 按钮，不做滚动门槛                                                                                                                                                                                                                                                                           |
| D-7（Q-3）   | 须知措辞与译文由谁定稿                                                         | a632079 或指定人定 zh-cn 与 en；其余语言由对应维护者校对；版本从 1 起，仅实质修改加 1                                                                                                                                                                                                                       |
| D-8（Q-4）   | 升级用户是否看到须知                                                           | 看一次（字段缺省即未同意）                                                                                                                                                                                                                                                                                  |
| D-9（Q-5）   | 同意前是否阻止内核启动                                                         | 不阻止，只拦界面                                                                                                                                                                                                                                                                                            |
| D-10（Q-6）  | 浏览器远程访问与 `nyanpasu-server`                                             | 浏览器不能同意，显示说明页（本期 F2）；`nyanpasu-server` 首次启动打印须知并要求一次性参数 `--accept-usage-notice`（扩展 X-8）                                                                                                                                                                               |
| D-11（Q-7）  | 下载源与校验（二期）                                                           | 复用更新器测速选镜像并允许手动指定；manifest 记录大小与 sha256                                                                                                                                                                                                                                              |
| D-12（Q-8）  | 组件下载目录（二期）                                                           | 进数据目录，更新器改为更新生效副本所在目录                                                                                                                                                                                                                                                                  |
| D-13（Q-10） | 便携版换电脑是否重新同意                                                       | 不重新同意                                                                                                                                                                                                                                                                                                  |
| D-14（Q-11） | 关闭首次设置窗口 = 退出，还是隐藏到托盘                                        | 退出，不弹二次确认（窗口底部已写明）；二期下载进行中关窗另议                                                                                                                                                                                                                                                |
| D-15（Q-12） | 须知待确认期间托盘菜单的其他项（系统代理、模式切换等）                         | 保持可用：只改「打开主界面」类入口；对新装用户这些项无配置可用，对升级用户避免断功能                                                                                                                                                                                                                        |
| D-16（Q-13） | 接受后若开启了静默启动，是否打开主窗口                                         | 打开（用户此刻就在屏幕前）                                                                                                                                                                                                                                                                                  |
| D-17（Q-14） | 首次设置窗口尺寸与几何记忆                                                     | 640×620，最小 400×560，不记忆几何、每次居中                                                                                                                                                                                                                                                                 |
| D-18（Q-15） | 首次设置窗口是否置顶 / 是否在任务栏显示                                        | 不置顶、在任务栏显示（用户切走后能找回来）                                                                                                                                                                                                                                                                  |
| D-19（追加） | 所有已解析身份的浏览器调用方须能判断入口闸门是否待确认，不要求 `settings:read` | `meta` 新增独立只读查询 `get_usage_notice_required -> bool`（`meta:read`，不改 `rpc_describe`）；桌面宿主返回当前须知是否待确认，独立 `nyanpasu-server` 返回 `false`（使用已注入的窗口能力判定）；详情查询仍为 `settings:read`。来源：a632079-lead msg#6031、msg#6034，2026-12-08                           |
| D-20（追加） | 同意已经提交，但主窗口打开失败                                                 | 接受命令只提交（`settings:write`，无 shell capability），提交成功后前端调用现有 `create_main_window`（`system:write`）。开窗失败不回滚、不关首次设置窗口，前端以独立失败状态提示并仅重试入口闸门；关窗不触发未同意退出。未接受时入口闸门仍禁止打开主窗口。来源：a632079-lead msg#6044、msg#6077，2026-12-08 |

（doc#68 的 Q-9「选哪个方案」已由 D-1 裁定。）

## 12. 局限与证据

- 未编译、未运行；窗口与闸门行为按代码阅读推断，需按 §8 实机走查验证。
- 未验证：`WindowManager` 在同一次调用里先 `open(Main)` 再 `close(FirstRun)` 时两窗口的显示顺序是否会闪烁；`useIsMobile` 在 400 px 独立窗口中的断点表现；ru 文案在 400 px 宽下是否一屏放下。
- `create_main_window` 改走闸门后，命令名与行为不再完全一致；保留名字是为了不改托盘 webview 菜单与生成绑定，若评审要求可改名（扩展 X-9）。
- 主要证据见 §1.1，均在 `8c89ac784`。
