# 设置 › 服务与启动 › 系统服务：状态卡与服务模式开关设计（`docs/spec/2026-12-05-system-service-ux/design.md`）

r1 · 2026-12-05 · 代码基准 origin/main `2994d4fd9`（实现前已核对至 `c6d69d41c`，期间仅合入 `#6728` `scroll-area.tsx` / `typescript.md`，本 spec 涉及文件无漂移）· UX 定稿：doc#52 v1 方案 A（topic#133，a632079 msg#4946；spec 批准与 D-7 ~ D-10 裁定：msg#4957）

本设计把 UX 方案 A 落到代码：系统服务区块改为一张状态卡（状态徽章、版本与运行位置、一个主操作、一个“更多操作”菜单）加卡下的服务模式开关；未安装时打开开关会确认后安装并开启；失败与回退原因写在卡内。后端只补一个 `update_service` 命令（其余为扩展提议）。执行清单见 [tasks.md](tasks.md)。

## 1. 现状、已定裁定与目标

### 1.1 代码现状（`2994d4fd9`）

| 事实                                                                                                                                                     | 证据                                                                                                                                |
| -------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| 开关只拦“打开”：未安装或不兼容且当前为关时禁用；已开启的不拦，所以会出现“模式开 + 未安装”                                                                | `frontend/nyanpasu/src/pages/(main)/main/settings/system/service/_modules/system-service-switch.tsx:24-36`                          |
| 回退原因只在开关旁图标的悬停提示里；同一组件也用在悬浮窗快捷开关上                                                                                       | `frontend/nyanpasu/src/components/settings/service-fallback-warning.tsx:15-47, 49-81`；`components/widgets/widget-shortcut.tsx:582` |
| 状态区是三行写死英文的字段，状态用 `startCase` 显示枚举；“Server Version” 只在守护进程运行时有值                                                         | `…/service/_modules/system-service-ctrl.tsx:39-63, 486-500`                                                                         |
| 按钮：安装 / 启动·停止 / 服务提示都是实心（`flat`），卸载与启动并列；查询未返回时 `status` 为空被当作已安装                                              | `system-service-ctrl.tsx:306-336, 450-479, 378-448, 481-523`                                                                        |
| “服务提示”= 手动在管理员终端执行的命令对话框；“服务详情”= 排障字段与原始 JSON 对话框                                                                     | `system-service-ctrl.tsx:378-448`；`:136-273`                                                                                       |
| 开关、随系统启动、后台启动失败时弹写死英文的 `Activation … failed!`                                                                                      | `system-service-switch.tsx:47-59`；`auto-launch-switch.tsx:15`；`slient-launch-switch.tsx:16`                                       |
| 开启服务模式时后端先 `prepare_service` → `EnsureReady`：未安装则安装，已停止则启动，再过版本门；失败则不提交设置                                         | `backend/nyanpasu-core/src/client/mod.rs:1557-1578`；`backend/nyanpasu-core/src/actor_v2/service_actor.rs:499-548`                  |
| 安装、启动、停止、重启、卸载都要提权：Windows `runas`（UAC），Linux `pkexec --disable-internal-agent`（无认证代理时 127），macOS `sudo` 对话框           | `backend/nyanpasu-os/src/service.rs:85-163`；`backend/tauri/src/ipc/system/service.rs:8-46`                                         |
| 卸载在内核由服务运行时被拒（`ServiceHostsCore`）                                                                                                         | `backend/nyanpasu-core/src/client/core_lifecycle/workflow.rs:203-207`                                                               |
| 升级命令已存在（`ServiceActorMessage::Update`），只在应用启动时对不兼容的守护进程自动跑一次；没有 RPC                                                    | `service_actor.rs:575-593, 659-672, 1084-1090`；`backend/nyanpasu-os/src/service.rs:184-197`                                        |
| 状态摘要 `ServiceStatusSummary`（非敏感）已含所需字段：`version`、`status`、`phase`、`compat`（含 `server_version`、`required_min`）、`restart_attempts` | `frontend/rpc/src/tauri-bindings.ts:1511-1520`；`backend/nyanpasu-rpc/src/commands/system/service.rs:26-30`                         |
| 顶层 `version` 是执行 `status` 的那个 `nyanpasu-service` 可执行文件的版本，即应用附带的版本（未安装也有值）                                              | `nyanpasu-runtime` `crates/nyanpasu-service-runtime/src/cmds/status.rs:44-46`（主检出子模块 `c682264`；本检出子模块未展开，见 §8）  |
| 服务状态事件会刷新 `statusService` 与 `getServiceStatusSummary` 查询，进行中的阶段（installing 等）能实时显示                                            | `frontend/query/src/provider/mutation-provider.tsx:116-119`                                                                         |
| 安装成功后前端调用 `restartSidecar`（= `reconcile_core`），让已开启的服务模式把内核迁到服务                                                              | `system-service-ctrl.tsx:309-313`；`backend/nyanpasu-rpc/src/commands/system/core.rs:119-125`                                       |

### 1.2 已定裁定（D-1 ~ D-6，2026-12-05，a632079 msg#4946；D-7 ~ D-10，2026-12-05，a632079 msg#4957）

| 编号 | 裁定                                                                                                                                                     |
| ---- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| D-1  | 方案 A：状态卡（徽章 + 版本/运行位置 + 一个主操作 + “更多操作”菜单）在上，服务模式开关在下                                                               |
| D-2  | 未安装（或已停止）时打开开关：先确认对话框，确认后调用 `set_service_mode(true)`，由后端安装/启动并开启，一次流程                                         |
| D-3  | “需要更新”的主操作是“更新服务”，由新命令 `update_service` 提供（不再要求卸载后重装）                                                                     |
| D-4  | “手动操作命令”（原“服务提示”）放进菜单；操作失败时在卡内错误提示里以链接上浮                                                                             |
| D-5  | “模式开 + 未安装/未运行”保留用户设置，卡内提示 + 主操作修复，不自动关闭                                                                                  |
| D-6  | 服务名 `nyanpasu-service` 只在服务详情里显示                                                                                                             |
| D-7  | （原 Q-1）内核正由服务运行时，“停止服务”直接执行，不弹确认框（可逆，停止后内核回到本地运行，卡内显示回退提示）                                           |
| D-8  | （原 Q-2）本轮操作失败统一显示 `failed_<operation>` + 原始错误详情；“已取消管理员授权”的专门错误分类（X-2）另排                                          |
| D-9  | （原 Q-3）核对 `RuntimeReconciler::execute` 后确认后端在服务操作后同轮 `converge` 自动 `AdoptService` 迁回内核（B1 补测验证），前端删去 `restartSidecar` |
| D-10 | （原 Q-4）同页“随系统启动”“在后台启动”的英文 toast 本地化（X-5）纳入本栈最后一个小 PR（F5）                                                              |

### 1.3 目标、非目标与成功判据

目标：

- 任何状态下，用户一眼看到服务处于哪种状态、内核是否由服务运行、下一步该点什么；每个状态最多一个主操作。
- 截图里的矛盾状态（模式开 + 未安装）有文字解释和一键修复。
- 所有文案本地化，不再出现 `Service Name:`、`Not Installed`、`Activation … failed!`。
- 状态判定只有一处（`useServiceView`），页面、开关与悬浮窗共用。

非目标：守护进程本身的行为（自动重启策略、版本门）；同页“启动设置”“系统工具”的改版（只修本区块用到的英文报错，见 §7）；新增平台能力（Linux 认证代理检测等）；把失败原因持久化到后端（扩展 X-3）。

成功判据：

1. 截图状态（`enable_service_mode=true`，`phase=not_installed`，`host=local`）显示：徽章“未安装”、卡内警告“服务模式已开启，但服务未安装，内核暂时在本地运行”、主按钮“安装服务”；开关为开且可关；页面无英文。
2. 未安装、模式关时打开开关弹确认框；确认后只调用一次 `set_service_mode(true)`；取消则不调用。
3. 运行中且内核由服务运行时，菜单里“卸载服务”禁用并说明“需先关闭服务模式”。
4. 不兼容的旧服务显示“需要更新”与“更新服务”，点后调用 `update_service`，成功后状态回到运行中。
5. 任何操作失败后，卡内出现错误提示（本地化标题 + 详情）与“改用手动命令”链接；不再弹英文 toast。
6. 360px 宽度下卡片不横向溢出（`scrollWidth <= clientWidth`），徽章与主按钮可见。
7. 前端任务附浅色 / 深色、桌面 / 360px 的变更前后截图（`channel/frontend`）。

## 2. 架构与依赖方向

```text
设置 › 服务与启动（frontend/nyanpasu）
  └─ service/index.tsx  SystemService 区块：<ServiceOperationProvider>
        ├─ SystemServiceCard（新，替换 system-service-ctrl.tsx）
        │     ├─ ServiceStatusBadge · ServiceFacts · ServiceNotice（Alert）
        │     ├─ ServicePrimaryAction（一个按钮）
        │     └─ ServiceActionsMenu（DropdownMenu）
        │           ├─ ServiceDetailDialog（由 ServiceDetailButton 抽出，仍读 statusService）
        │           ├─ ServiceManualCommandDialog（由 ServicePromptButton 抽出）
        │           └─ ServiceUninstallDialog（新，确认）
        └─ SystemServiceSwitch（改）+ ServiceModeEnableDialog（新，确认）
  └─ components/widgets/widget-shortcut.tsx → ServiceFallbackWarning（改为读 useServiceView）

@nyanpasu/query
  └─ useServiceView()（新，hooks/use-service-view.ts）= deriveServiceView(设置, 内核摘要, 服务摘要)
        ├─ useSetting('enable_service_mode')（已有）
        ├─ useCoreStatus() → getCoreStatusSummary（已有）
        └─ useServiceStatus() → getServiceStatusSummary（已有）
  └─ useSystemService()（改：mutationFn 增加 'restart' | 'update'）
        └─ installService · startService · stopService · restartService（已有）· updateService（新，B1）· uninstallService

后端（B1，只新增一个命令）
  tauri ipc::system::service::update_service（capabilities(elevation)，Desktop）
    └─ NyanpasuClient::update_service → reconciler Command::UpdateService
          → core_lifecycle ServiceOperation::Update（守卫：内核不在服务上）
          → facade.update_service → ServiceActor Update（已有）→ OsServiceProcessControl::update（已有）
```

依赖规则：

- 状态判定是纯函数 `deriveServiceView`，放在 `@nyanpasu/query`（不依赖 Paraglide）；文案映射留在应用（`frontend/nyanpasu`），按 `typescript.md#organize-i18n-messages-by-feature`。
- 卡片只读非敏感摘要（`getServiceStatusSummary`、`getCoreStatusSummary`）；敏感的 `statusService` 只在“服务详情”对话框里读，与现有分工一致（`use-service-status.ts:5-9`）。
- B1 不新增 Tauri 依赖到 client / actor：命令在 GUI crate 的 `ipc` 适配器里，业务路径全在 `nyanpasu-core`，与现有 `install_service` 同构。不新增全局状态。
- 不改 `ServiceHostStatus` / `ServiceStatusSummary` 的结构（扩展 X-1~X-3 才动）。

## 3. 状态模型：`useServiceView`

### 3.1 类型

```ts
// frontend/query/src/hooks/use-service-view.ts
import type {
  ExecutionHost,
  ServicePhase,
  ServiceStatusSummary,
} from '@nyanpasu/rpc/types'

export type ServiceViewKind =
  | 'loading' // 查询未返回，或 phase=probing
  | 'not_installed'
  | 'stopped' // daemon_stopped
  | 'ready'
  | 'busy' // installing | starting_daemon | restarting | uninstalling
  | 'incompatible' // phase=incompatible，或 compat=incompatible|unparsable
  | 'exhausted'
  | 'unknown'

export type ServiceBusyPhase = Extract<
  ServicePhase,
  'installing' | 'starting_daemon' | 'restarting' | 'uninstalling'
>

export interface ServiceView {
  kind: ServiceViewKind
  busy: ServiceBusyPhase | null
  /** The saved setting, not whether the service runs the core. */
  modeEnabled: boolean
  /** Where the core runs now; null while unknown. */
  coreHost: ExecutionHost | null
  /** Service mode is on while the core runs locally. */
  fallback: boolean
  /** The nyanpasu-service bundled with the app (`summary.version`). */
  bundledVersion: string | null
  /** The daemon's version when it reported one (`compat.server_version`). */
  serviceVersion: string | null
  /** Minimum service version, only for `incompatible`. */
  requiredVersion: string | null
  restartAttempts: number
  /** Uninstall is refused while the core runs on the service. */
  canUninstall: boolean
}

export function deriveServiceView(input: {
  modeEnabled: boolean | undefined
  coreHost: ExecutionHost | undefined
  service: ServiceStatusSummary | undefined
}): ServiceView

export function useServiceView(): ServiceView
```

### 3.2 判定规则（按顺序）

1. `service` 未返回或 `phase=probing` → `loading`。
2. `phase` 属于 `ServiceBusyPhase` → `busy`（`busy=phase`）。
3. `phase=incompatible`，或 `compat.kind ∈ {incompatible, unparsable}` → `incompatible`。
4. `phase=not_installed` → `not_installed`；`daemon_stopped` → `stopped`；`ready` → `ready`；`exhausted` → `exhausted`；`unknown` → `unknown`。
5. `fallback = modeEnabled && coreHost === 'local'`（`coreHost` 未知时为 false，避免闪烁）。
6. `canUninstall = coreHost !== 'service' && kind ∉ {loading, busy, unknown, not_installed}`。
7. `bundledVersion = service.version || null`；`serviceVersion = compat.server_version ?? null`；`requiredVersion = compat.required_min ?? null`。

`useServiceFallbackReason`（`service-fallback-warning.tsx:15-47`）改为基于 `useServiceView` 的映射（悬浮窗仍用），判定不再各写一份。

## 4. 状态卡

### 4.1 每个状态的显示

徽章使用 `@nyanpasu/ui/badge`；警告与错误使用 `@nyanpasu/ui/alert`（`tonal` + `warning` / `error`）。下表 “说明” 是卡片标题下的一行；“提示” 是卡内 Alert，只在列出时出现。

| `kind` / 条件                       | 徽章（variant · 图标 · 文案键）                     | 说明（文案键 `…_summary_*`）                  | 提示（Alert）                               | 主操作                     | 菜单                                            |
| ----------------------------------- | --------------------------------------------------- | --------------------------------------------- | ------------------------------------------- | -------------------------- | ----------------------------------------------- |
| `loading`                           | 骨架                                                | 骨架                                          | —                                           | —                          | 隐藏                                            |
| `not_installed`，模式关             | `neutral` · cancel · `status_not_installed`         | `summary_not_installed`                       | —                                           | 安装服务                   | 详情、手动命令                                  |
| `not_installed`，模式开（截图）     | `tertiary` · cancel · `status_not_installed`        | `summary_not_installed`                       | warning · `fallback_not_installed`          | 安装服务                   | 详情、手动命令                                  |
| `stopped`，模式关                   | `neutral` · pause · `status_stopped`                | `summary_stopped`                             | —                                           | 启动服务                   | 详情、手动命令、卸载                            |
| `stopped`，模式开                   | `tertiary` · pause · `status_stopped`               | `summary_stopped`                             | warning · `fallback_stopped`                | 启动服务                   | 详情、手动命令、卸载                            |
| `ready`，模式关                     | `primary` · check · `status_running`                | `summary_ready_idle`                          | —                                           | —                          | 详情、手动命令、重启、停止、卸载                |
| `ready`，模式开，`coreHost=service` | `primary` · check · `status_running`                | `summary_ready_hosting`                       | —                                           | —                          | 详情、手动命令、重启、停止、卸载（禁用 + 原因） |
| `ready`，模式开，`coreHost=local`   | `tertiary` · check · `status_running`               | `summary_ready_idle`                          | warning · `fallback_unavailable`            | 重启服务                   | 详情、手动命令、停止、卸载                      |
| `incompatible`                      | `error` · upgrade · `status_needs_update`           | `summary_incompatible` / `summary_unparsable` | 模式开时 warning · `fallback_incompatible`  | 更新服务                   | 详情、手动命令、卸载                            |
| `busy`                              | `neutral` · 加载点 · `status_installing` 等四个之一 | `summary_busy`                                | —                                           | 同一操作的按钮，加载中禁用 | 禁用                                            |
| `exhausted`                         | `error` · error · `status_exhausted`                | `summary_exhausted({count})`                  | 模式开时 warning · `fallback_stopped`       | 重新启动                   | 详情、手动命令、卸载                            |
| `unknown`                           | `error` · help · `status_unknown`                   | `summary_unknown`                             | —                                           | —                          | 详情、手动命令                                  |
| 上一次操作失败（会话内，见 §4.4）   | 不变                                                | 不变                                          | error · `failed_<op>` + 详情 + 手动命令链接 | 重试同一操作               | 不变                                            |
| 非桌面（浏览器 / HTTP）             | 照常                                                | `summary_desktop_only`                        | 照常                                        | 隐藏                       | 只有详情                                        |
| 无 `system:write`                   | 照常                                                | 照常                                          | 照常                                        | 禁用（`ReadOnlyScope`）    | 写操作项禁用（按 `useCapabilities` 显式判断）   |

“信息 chips”（`ServiceFacts`）：

- `serviceVersion` 有值 → “服务版本 v{serviceVersion}”；否则 `bundledVersion` 有值 → “应用附带版本 v{bundledVersion}”。
- `coreHost` 有值 → “内核运行于 本地 / 服务”。

### 4.2 主操作与调用

| 主操作   | 调用                                           | 之后                                                                                      |
| -------- | ---------------------------------------------- | ----------------------------------------------------------------------------------------- |
| 安装服务 | `installService`                               | 后端 `RuntimeReconciler::execute` 同轮 `converge` 自动迁回内核，不再调用 `restartSidecar` |
| 启动服务 | `startService`                                 | 同上                                                                                      |
| 重新启动 | `startService`（成功的显式启动解除 exhausted） | 同上                                                                                      |
| 重启服务 | `restartService`（已有命令，前端首次使用）     | 同上                                                                                      |
| 更新服务 | `updateService`（B1）                          | 同上                                                                                      |

`useSystemService` 的 `ServiceType` 扩为 `'install' | 'uninstall' | 'start' | 'stop' | 'restart' | 'update'`。核对 `backend/nyanpasu-core/src/client/reconciler/{workflow.rs,startup.rs,plan.rs}` 后确认，`InstallService` / `StartService` / `RestartService` / `UpdateService` 均在同轮调用 `converge`，服务就绪且 `enable_service_mode=true` 时自动执行 `OwnerPlan::AdoptService` 将内核迁回服务（见 D-9，B1 补 reconciler 测试验证），因此不再额外调用 `restartSidecar`。

### 4.3 “更多操作”菜单

`DropdownMenu` + `Button variant="basic"` 图标按钮（`aria-label` = `more_actions`）。固定顺序，不适用的项隐藏：

1. 服务详情 → `ServiceDetailDialog`
2. 手动操作命令 → `ServiceManualCommandDialog`（非桌面隐藏）
3. 分隔线
4. 重启服务（`ready`，且不是主操作时）
5. 停止服务（`ready`）
6. 卸载服务（已安装状态；`canUninstall=false` 时禁用，副标题“需先关闭服务模式”或“操作进行中”）→ `ServiceUninstallDialog` 确认

菜单项左对齐，不放尾部文字（`typescript.md` “Menu items align their content to the start”）；禁用原因作为第二行小字放在标签下方。打开对话框的菜单项用本组件内的局部 `open` 状态（`onSelect` 后打开），不上提到页面。

### 4.4 操作状态与错误（`ServiceOperationProvider`）

区块内的特性级 context（`_modules/service-operation-context.tsx`），只在 `SystemService` 区块内提供：

```ts
type ServiceOperation =
  | 'install'
  | 'start'
  | 'restart'
  | 'stop'
  | 'update'
  | 'uninstall'
  | 'enable_mode'

interface ServiceOperationState {
  pending: ServiceOperation | null
  failure: { operation: ServiceOperation; error: unknown } | null
  run: (operation: ServiceOperation) => Promise<void>
  dismissFailure: () => void
}
```

- 卡片主操作、菜单项和开关都经 `run` 执行；同一时间只允许一个操作（沿用 `useLockFn`）。
- 失败时写入 `failure`，卡内显示 `Alert tone="error"`：标题 `failed_<operation>`，描述 `formatError(error)`，末尾“改用手动命令”链接（打开 `ServiceManualCommandDialog`）；主按钮变为“重试”。下一次成功、或状态 `kind` 变化时清除。
- 不再调用 `message(…)` 弹英文 toast。
- 失败原因仅在本次会话保留；离开页面即消失（持久化见扩展 X-3）。“已取消授权”的专门文案依赖扩展 X-2，r1 统一显示 `failed_<operation>` + 原始详情。

### 4.5 布局

- 卡片使用现有 `SettingsCard`（`settings/_modules/settings-card`），作为 `ItemGroup` 的第一个子项，开关 `Item` 为第二个。即区块顺序由“开关 → 字段卡”改为“状态卡 → 开关”。
- 头部：`ItemLeading variant="tonal"` 形状的 40px 圆形图标（颜色随徽章：`primary-container` / `tertiary-container` / `error-container` / `surface-container-highest`）、标题“系统服务”与说明、右侧徽章；`flex-wrap` 时徽章保持在标题行。
- 底部：左侧主按钮（`Button variant="flat"`），右侧菜单按钮；无主操作时只有菜单按钮。
- 360px：chips 换行，主按钮不缩写，卡片不横向溢出。
- `data-slot`：`system-service-card`、`system-service-card-header`、`system-service-status-badge`、`system-service-facts`、`system-service-notice`、`system-service-primary-action`、`system-service-actions-menu`。

## 5. 服务模式开关

### 5.1 行为表

| `kind`                 | 当前为关                                              | 当前为开     | 说明行（替代悬停提示）                                |
| ---------------------- | ----------------------------------------------------- | ------------ | ----------------------------------------------------- |
| `loading`              | 禁用                                                  | 禁用         | 原说明                                                |
| `not_installed`        | 可用 → 确认框（安装并开启）→ `set_service_mode(true)` | 可关         | 原说明                                                |
| `stopped`、`exhausted` | 可用 → 确认框（启动并开启）→ `set_service_mode(true)` | 可关         | 原说明                                                |
| `ready`                | 可用，直接开启                                        | 可关         | 原说明                                                |
| `busy`                 | 禁用（加载）                                          | 禁用（加载） | 原说明                                                |
| `incompatible`         | 禁用                                                  | 可关         | `service_mode_requires_update`                        |
| `unknown`              | 禁用                                                  | 可关         | `service_mode_unknown`                                |
| 非桌面                 | 禁用                                                  | 禁用         | `service_mode_desktop_only_tooltip`（已有，改作说明） |

- 开关不再带 `ServiceFallbackWarning` 图标；回退原因只在卡内（§4.1）。
- `set_service_mode(true)` 失败时设置不提交（`client/mod.rs:1561-1572`），开关保持关，错误进入 §4.4 的 `failure`（`operation='enable_mode'`）。
- 关闭不需要确认。

### 5.2 确认对话框（`ServiceModeEnableDialog`）

`Modal` 组合（`typescript.md#compose-modals-and-preserve-their-lifecycle`）。标题 `service_mode_enable_dialog_title`；正文按状态：未安装 `…_install_body`、已停止 / 重启用尽 `…_start_body`；按钮“取消” + “安装并开启” / “启动并开启”。确认后对话框关闭，开关显示加载，卡片徽章随事件进入 `busy`。

### 5.3 一次完整流程（截图状态之外的典型：未安装、模式关）

1. 用户打开开关 → 确认框。
2. 确认 → `setServiceMode(true)`；开关加载。
3. 后端 `EnsureReady`：发布 `installing` → 系统授权窗口 → 安装 → `starting_daemon` → 启动 → 版本门 → `ready`；卡片徽章依次显示“正在安装”“正在启动”“运行中”。
4. 设置提交，内核迁到服务；卡片说明变为“内核由服务运行”。
5. 任一步失败（取消授权、Linux 无认证代理、命令退出非零）：设置不提交，开关回到关，卡内错误提示 + “改用手动命令”。

## 6. 文案键（全部本地化）

前缀 `C = settings_system_proxy_system_service_ctrl_`（沿用现有命名空间），`S = settings_system_proxy_service_mode_`。六种语言（`en`、`ja`、`ko`、`ru`、`zh-cn`、`zh-tw`）同步，按 `i18n.md` 放在相关键旁边。下表给出 `zh-cn` / `en`，其余语言在实现时翻译并按 `i18n.md#10-translation-review-checklist` 自查。

| 键                               | zh-cn                                                    | en                                                                                                           |
| -------------------------------- | -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `C`title                         | 系统服务                                                 | System service                                                                                               |
| `C`status_checking               | 检测中                                                   | Checking                                                                                                     |
| `C`status_not_installed          | 未安装                                                   | Not installed                                                                                                |
| `C`status_stopped                | 已停止                                                   | Stopped                                                                                                      |
| `C`status_running                | 运行中                                                   | Running                                                                                                      |
| `C`status_needs_update           | 需要更新                                                 | Update required                                                                                              |
| `C`status_installing             | 正在安装                                                 | Installing                                                                                                   |
| `C`status_starting               | 正在启动                                                 | Starting                                                                                                     |
| `C`status_restarting             | 正在重启                                                 | Restarting                                                                                                   |
| `C`status_uninstalling           | 正在卸载                                                 | Uninstalling                                                                                                 |
| `C`status_exhausted              | 已暂停自动重启                                           | Auto-restart paused                                                                                          |
| `C`status_unknown                | 状态未知                                                 | Status unknown                                                                                               |
| `C`summary_not_installed         | 安装后即可开启服务模式。                                 | Install it to use service mode.                                                                              |
| `C`summary_stopped               | 服务未运行，开启服务模式时会自动启动。                   | Not running. Turning on service mode starts it.                                                              |
| `C`summary_ready_idle            | 已就绪，开启服务模式后由它运行内核。                     | Ready. Turn on service mode to run the core with it.                                                         |
| `C`summary_ready_hosting         | 内核由服务运行。                                         | The service runs the core.                                                                                   |
| `C`summary_incompatible          | 已安装 v{version}，需要 v{required} 或更高。             | v{version} is installed; v{required} or later is required.                                                   |
| `C`summary_unparsable            | 已安装的服务上报了无法识别的版本。                       | The installed service reported a version that cannot be read.                                                |
| `C`summary_busy                  | 请在系统弹出的授权窗口中确认。                           | Confirm in the system authorization prompt.                                                                  |
| `C`summary_exhausted             | 服务连续 {count} 次异常退出，已暂停自动重启。            | The service exited unexpectedly {count} times; auto-restart paused.                                          |
| `C`summary_unknown               | 暂时无法确认服务状态，正在自动重试。                     | The service status cannot be read right now; retrying.                                                       |
| `C`summary_desktop_only          | 只能在桌面应用中管理服务。                               | The service can only be managed in the desktop app.                                                          |
| `C`fallback_not_installed        | 服务模式已开启，但服务未安装，内核暂时在本地运行。       | Service mode is on, but the service is not installed, so the core runs locally.                              |
| `C`fallback_stopped              | 服务模式已开启，但服务未运行，内核暂时在本地运行。       | Service mode is on, but the service is not running, so the core runs locally.                                |
| `C`fallback_incompatible         | 服务模式已开启，但服务需要更新，内核暂时在本地运行。     | Service mode is on, but the service needs an update, so the core runs locally.                               |
| `C`fallback_unavailable          | 服务模式已开启，但服务未能运行内核，内核暂时在本地运行。 | Service mode is on, but the service could not run the core, so it runs locally.                              |
| `C`fact_service_version          | 服务版本 {version}                                       | Service {version}                                                                                            |
| `C`fact_bundled_version          | 应用附带版本 {version}                                   | Bundled {version}                                                                                            |
| `C`fact_core_host_local          | 内核运行于本地                                           | Core runs locally                                                                                            |
| `C`fact_core_host_service        | 内核运行于服务                                           | Core runs in the service                                                                                     |
| `C`action_install                | 安装服务                                                 | Install service                                                                                              |
| `C`action_start                  | 启动服务                                                 | Start service                                                                                                |
| `C`action_restart                | 重启服务                                                 | Restart service                                                                                              |
| `C`action_restart_exhausted      | 重新启动                                                 | Start again                                                                                                  |
| `C`action_update                 | 更新服务                                                 | Update service                                                                                               |
| `C`action_stop                   | 停止服务                                                 | Stop service                                                                                                 |
| `C`action_uninstall              | 卸载服务                                                 | Uninstall service                                                                                            |
| `C`action_retry                  | 重试                                                     | Retry                                                                                                        |
| `C`more_actions                  | 更多操作                                                 | More actions                                                                                                 |
| `C`manual_command                | 手动操作命令                                             | Manual commands                                                                                              |
| `C`manual_command_link           | 改用手动命令                                             | Use manual commands                                                                                          |
| `C`uninstall_blocked_hosting     | 需先关闭服务模式                                         | Turn off service mode first                                                                                  |
| `C`uninstall_blocked_busy        | 操作进行中                                               | An operation is in progress                                                                                  |
| `C`uninstall_dialog_title        | 卸载系统服务？                                           | Uninstall the system service?                                                                                |
| `C`uninstall_dialog_body         | 卸载后服务模式将不可用，需要管理员授权。                 | Service mode will be unavailable. Administrator authorization is required.                                   |
| `C`failed_install                | 安装未完成                                               | Installation did not finish                                                                                  |
| `C`failed_start                  | 启动未完成                                               | The service did not start                                                                                    |
| `C`failed_restart                | 重启未完成                                               | The service did not restart                                                                                  |
| `C`failed_stop                   | 停止未完成                                               | The service did not stop                                                                                     |
| `C`failed_update                 | 更新未完成                                               | The update did not finish                                                                                    |
| `C`failed_uninstall              | 卸载未完成                                               | Uninstallation did not finish                                                                                |
| `C`failed_enable_mode            | 未能开启服务模式                                         | Service mode could not be turned on                                                                          |
| `S`requires_update               | 需先更新服务                                             | Update the service first                                                                                     |
| `S`unknown                       | 无法确认服务状态                                         | The service status is unknown                                                                                |
| `S`enable_dialog_title           | 开启服务模式                                             | Turn on service mode                                                                                         |
| `S`enable_dialog_install_body    | 需要先安装并启动系统服务，接下来系统会请求管理员授权。   | The system service will be installed and started first. The system will ask for administrator authorization. |
| `S`enable_dialog_start_body      | 需要先启动系统服务，接下来系统会请求管理员授权。         | The system service will be started first. The system will ask for administrator authorization.               |
| `S`enable_dialog_confirm_install | 安装并开启                                               | Install and turn on                                                                                          |
| `S`enable_dialog_confirm_start   | 启动并开启                                               | Start and turn on                                                                                            |

改动的已有键：

- `C`prompt（“服务提示”）与 `C`manual_prompt：由 `C`manual_command 替代后删除（无其他使用处）。
- `C`install / `C`uninstall / `C`start / `C`stop / `C`failed_*（旧值“安装失败”等）：由上表 `action_*` / `failed_*` 替代后删除。
- `C`incompatible / `C`unparsable：由 `summary_incompatible` / `summary_unparsable` 替代后删除。
- `S`disabled_tooltip、`S`incompatible_tooltip：删除；`S`desktop_only_tooltip 保留（改作说明行）。
- `service_mode_fallback_*`（悬浮窗用）：保留，把“在「设置 → 系统设置 → 系统服务」中”改为“在「设置 → 服务与启动」中”（导航名为 `settings_label_service`）。
- 服务详情对话框里的 `C`detail_*：保留。

## 7. 同区块的报错文案

`system-service-switch.tsx:47-59` 的 `Activation Service Mode failed!` 随 F3 删除（错误进卡片）。同页 `auto-launch-switch.tsx:15`、`slient-launch-switch.tsx:16` 的英文 toast 按 D-10 纳入本栈最后一个 PR（F5）本地化。

## 8. 后端改动

### 8.1 B1：`update_service` 命令（必做）

```rust
// backend/tauri/src/ipc/system/service.rs
#[nyanpasu_rpc::rpc(capabilities(elevation), optional_capabilities(presentation), expose = [])]
#[tauri::command]
#[specta::specta]
pub async fn update_service(client: State<'_, NyanpasuClient>) -> Result {
    client.update_service().await?;
    Ok(())
}
```

```rust
// backend/nyanpasu-core/src/client/mod.rs
pub async fn update_service(&self) -> std::result::Result<(), RuntimeError> {
    self.inner.reconciler.update_service().await
}

// client/core_lifecycle/mod.rs
pub(in crate::client) enum ServiceOperation { Install, Start, Stop, Restart, Update, Uninstall }

// client/core_lifecycle/workflow.rs
ServiceOperation::Update => {
    // Same ownership guard as uninstall: replacing the binary under a daemon
    // that runs the core would stop the core.
    ensure!(self.core.core_status().host != ExecutionHost::Service, ServiceHostsCoreSnafu);
    self.core.update_service().await
        .map_err(runtime_error::core_failure)
        .context(UpdateServiceSnafu)?;
    self.recovery.rearm();
    Ok(Output::Unit)
}
```

- 新增 `Command::UpdateService`（`reconciler/mod.rs`、`workflow.rs`、`plan.rs` 的触发名），`facade.update_service()` 调用已有的 `ServiceActor::update()`；`RuntimeError` 增加 `UpdateService` 变体（与 `UninstallService` 同形）。
- 在 `backend/tauri/src/specta_export.rs` 注册为 mutation（`install_service` 旁）；按 `rpc.md` 重新生成资源表、能力清单、权限基线与三份前端绑定。
- 权限与 `install_service` 相同（`system` 模块，`system:write`），只在桌面。

### 8.2 扩展提议（不在必做任务里）

| 编号 | 提议                                                                                                                                                                                 | 解决                         |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------- |
| X-1  | `probe_service` 命令：立即探测一次（“重新检测”）                                                                                                                                     | `unknown` 状态没有主操作     |
| X-2  | `ServiceCommandError::ElevationDeclined`：Windows `ERROR_CANCELLED`(1223)、pkexec 126、macOS 用户取消，并让分类穿过 `CoreError`（现为字符串，`service_actor.rs:226-232`）到 RPC 错误 | “已取消管理员授权”的专门文案 |
| X-3  | `ServiceHostStatus` 保留最近一次失败（操作、类别），成功后清除                                                                                                                       | 离开页面后仍能看到失败原因   |
| X-4  | 守护进程停止时也能读到已安装的版本                                                                                                                                                   | 已停止时只能显示附带版本     |
| X-5  | 同页“随系统启动”“在后台启动”的英文 toast 本地化，并补说明                                                                                                                            | 同页其他行的同类问题         |

## 9. 测试

前端（vitest 浏览器模式，`vitest-browser-react`；查询层用 `vi.mock('@nyanpasu/query')` 或 `mockIPC`，与 `tests/service-detail-dialog.browser.test.tsx`、`tests/service-fallback-warning.browser.test.tsx` 同法；不用 sleep）：

| 文件                                                                   | 覆盖                                                                                                                                                                                 |
| ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `frontend/query/tests/service-view.test.ts`（新）                      | `deriveServiceView` 表驱动：每个 `phase` × 模式开/关 × `coreHost` local/service/undefined；`compat` 不兼容优先；`canUninstall`；版本字段来源                                         |
| `frontend/nyanpasu/tests/system-service-card.browser.test.tsx`（新）   | §4.1 每一行：徽章文案、提示有无、主按钮文案、菜单项与禁用原因；主操作调用的命令与 `restartSidecar`；失败后错误提示与“改用手动命令”打开对话框；无英文字段；1280 与 360 宽度无横向溢出 |
| `frontend/nyanpasu/tests/system-service-switch.browser.test.tsx`（新） | §5.1 每一行；未安装 + 关 → 确认 → 只调用一次 `setServiceMode(true)`；取消 → 不调用；失败 → 开关回到关、卡内错误；不渲染回退图标                                                      |
| `tests/service-detail-dialog.browser.test.tsx`（改）                   | 从菜单打开详情；内容不变                                                                                                                                                             |
| `tests/service-fallback-warning.browser.test.tsx`（改）                | 悬浮窗图标仍随 `coreHost` 出现/消失，读的是 `useServiceView`                                                                                                                         |

后端（B1）：`nyanpasu-core` reconciler 测试沿用 `client/reconciler/tests/service_recovery.rs` 的假服务进程控制——内核在本地时 `update_service` 调用一次 `update` 并重新探测；内核在服务上时被拒且不调用；`cargo test -p nyanpasu-core`、`pnpm run lint:clippy`、权限基线与绑定新鲜度测试通过。

截图清单（交付时附，`channel/frontend`）：

| 编号 | 状态                              | 浅色桌面 | 深色桌面 | 浅色 360 | 深色 360 |
| ---- | --------------------------------- | -------- | -------- | -------- | -------- |
| S0   | 变更前（现状）                    | ✓        | ✓        |          |          |
| S1   | 未安装 + 模式开（截图状态）       | ✓        | ✓        | ✓        | ✓        |
| S2   | 未安装 + 模式关                   | ✓        |          |          |          |
| S3   | 已停止 + 模式关                   | ✓        |          |          |          |
| S4   | 运行中 + 内核由服务运行，菜单展开 | ✓        | ✓        | ✓        |          |
| S5   | 需要更新                          | ✓        | ✓        |          |          |
| S6   | 正在安装                          | ✓        |          |          |          |
| S7   | 已暂停自动重启                    | ✓        |          |          |          |
| S8   | 操作失败（错误提示）              | ✓        | ✓        | ✓        |          |
| S9   | 开启确认框（安装并开启）          | ✓        | ✓        |          |          |
| S10  | 卸载确认框                        | ✓        |          |          |          |
| S11  | 浏览器访问（只读说明）            | ✓        |          |          |          |

## 10. 不采纳的做法

- 方案 B（开关即入口、维护进对话框）：a632079 选了 A（msg#4946）。
- 在开关旁保留警告图标：信息重复且只能悬停看到。
- 前端各处各自组合三份查询判定状态：现状已出现两份判定（开关与回退警告），统一为 `useServiceView`。
- 用“卸载 + 安装”代替更新：两次授权，且后端已有升级命令。
- 把失败原因写进 toast：离开即失，无法附带手动命令入口。

## 11. 局限与证据

- 只读代码，未运行应用，未安装或卸载服务。各平台失败的具体退出码（pkexec 126/127、macOS 取消）未实测，r1 不依赖它们（统一显示原始详情）。
- `version` = 应用附带版本，依据主检出中 `nyanpasu-runtime` 子模块 `c682264` 的 `status.rs:44-46`；本检出（`2994d4fd9`）固定的子模块提交 `0bf12e5` 未展开，未逐字核对。
- `restartSidecar` 在安装后是否仍必要未验证（Q-3）。
- 本文件未经 prettier 校验以外的 CI。

## 12. 原待确认项（已裁定为 D-7 ~ D-10，2026-12-05，a632079 msg#4957）

原 Q-1 ~ Q-4 均已按推荐裁定并并入 §1.2（D-7 ~ D-10）：

- Q-1 → D-7：选 (a)，内核由服务运行时停止服务直接执行，不弹确认框。
- Q-2 → D-8：选 (b)，本轮统一显示原始错误详情，X-2 另排。
- Q-3 → D-9：核对 `RuntimeReconciler` 确认后端在服务操作后同轮 `converge` 自动迁回内核，F2/F4 删去 `restartSidecar`，并在 B1 补测验证。
- Q-4 → D-10：选 (a)，F5 作为本栈最后一个小 PR 本地化同页英文 toast。
