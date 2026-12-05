# 设置 › 系统服务任务清单（`docs/spec/2026-12-05-system-service-ux/tasks.md`）

[设计](design.md) r1 的执行清单。UX 定稿：doc#52 方案 A；裁定 D-1 ~ D-6（2026-12-05，a632079 msg#4946）与 D-7 ~ D-10（原 Q-1 ~ Q-4，2026-12-05，a632079 msg#4957）均已确认。代码基准 `2994d4fd9` 已核对至 `c6d69d41c`（无漂移）。

## 执行约定

- **可堆叠 PR**：一张卡一个可独立构建、独立通过测试的 PR；前端 UI 与后端 RPC 分开。按 `docs/development/workflow.md#git-commits`：显式路径暂存、一提交一件事、不做 fix-up 提交。
- **架构护栏**：不新增全局状态；不给 client / actor / 纯服务加 Tauri 依赖；B1 的命令留在 GUI crate 的 `ipc` 适配器，业务路径在 `nyanpasu-core`；生成文件（资源表、能力清单、权限基线、三份绑定、data-slots）用脚本重新生成，不手改。
- **前端验收（`channel/frontend`）**：F2、F3、F4 交付时附 design §9 截图清单中对应行，含变更前后。
- **i18n**：新键六种语言同步，放在相关键旁边；Paraglide 产物不手改（`docs/development/i18n.md`）。
- **不碰真实服务**：测试一律用 mock 查询 / 假服务进程控制，不安装、卸载或启停真实服务。
- **工作树**：动工前按 `docs/development/workflow.md#worktrees-and-resource-reuse` 评估。

## 依赖拓扑

```text
后端层                         前端层
B1 update_service 命令 ─┐      F1 useServiceView 状态模型（无界面变化）
                        │       └─▶ F2 状态卡 + 菜单 + 对话框（替换字段网格）
                        │             └─▶ F3 服务模式开关：确认后安装 / 说明行 / 错误进卡片
                        └──────────────▶ F4 “更新服务”主操作（需 B1 + F2）
F3 ─▶ F5 同页英文 toast 本地化（可选，Q-4）
全部 ─▶ V1 回归、截图与实机验收
```

B1 与 F1 可并行；F2 合入前若 B1 未合，`incompatible` 状态暂不显示主操作（只显示说明与菜单），F4 补上。

---

### B1：后端 `update_service` 命令

- **目标**：把已有的服务升级能力（`ServiceActorMessage::Update`）暴露为桌面命令，内核由服务运行时拒绝。
- **依赖**：无。
- **文件**：
  - `backend/tauri/src/ipc/system/service.rs`（`update_service`）
  - `backend/tauri/src/specta_export.rs`（mutation 注册，`install_service` 旁）
  - `backend/nyanpasu-core/src/client/mod.rs`（`NyanpasuClient::update_service`）
  - `backend/nyanpasu-core/src/client/reconciler/{mod.rs,workflow.rs,plan.rs}`（`Command::UpdateService`、触发名）
  - `backend/nyanpasu-core/src/client/core_lifecycle/{mod.rs,workflow.rs}`（`ServiceOperation::Update` + 守卫）
  - `backend/nyanpasu-core/src/actor_v2/facade.rs`（`update_service`）
  - `backend/nyanpasu-runtime-values/src/runtime_error.rs`（`UpdateService` 变体）
  - 生成：资源表、能力清单、权限基线 `nyanpasu-rpc/tests/fixtures/permission-baseline.txt`、`frontend/rpc/src/{rpc,tauri}-bindings.ts`、`frontend/query/src/query-bindings.ts`
  - 测试：`backend/nyanpasu-core/src/client/reconciler/tests/service_recovery.rs`（或同目录新文件）
- **要点**：按 design §8.1；`capabilities(elevation)`、`optional_capabilities(presentation)`、`expose = []`，与 `install_service` 同形；成功后 `recovery.rearm()`。
- **验收**：
  1. 测试：内核在本地 → `update` 被调用一次且随后重新探测；内核在服务上 → 返回 `ServiceHostsCore`，`update` 未被调用。
  2. 绑定中出现 `updateService`（mutation）；权限基线与绑定新鲜度测试通过。
  3. `cargo test -p nyanpasu-core`、`pnpm run lint:clippy`、`pnpm run lint:rustfmt`、`pnpm run lint:architecture-ledger`、`pnpm run lint:backend-boundaries` 通过。

### F1：`useServiceView` 状态模型

- **目标**：一处纯函数判定服务视图（design §3），页面开关与悬浮窗回退图标都改用它；界面无变化。
- **依赖**：无。
- **文件**：
  - `frontend/query/src/hooks/use-service-view.ts`（新：`deriveServiceView`、`useServiceView`、类型）
  - `frontend/query/src/hooks/index.ts`（导出）
  - `frontend/query/tests/service-view.test.ts`（新）
  - `frontend/nyanpasu/src/components/settings/service-fallback-warning.tsx`（`useServiceFallbackReason` 改读 `useServiceView`）
  - `frontend/nyanpasu/src/pages/(main)/main/settings/system/service/_modules/system-service-switch.tsx`（禁用判定改读 `useServiceView`，行为不变）
  - `frontend/nyanpasu/messages/*.json`（`service_mode_fallback_*` 的设置路径改为“设置 → 服务与启动”，六种语言）
  - `frontend/nyanpasu/tests/service-fallback-warning.browser.test.tsx`（改）
- **要点**：判定顺序按 design §3.2；`coreHost` 未知时 `fallback=false`；只读非敏感摘要。
- **验收**：
  1. `service-view.test.ts` 表驱动覆盖每个 `phase` × 模式开/关 × `coreHost` 三值，以及 `compat` 不兼容优先、`canUninstall`、版本字段。
  2. 回退图标测试仍通过（随 `coreHost` 出现/消失）。
  3. `pnpm test:frontend`、`pnpm typecheck`、`pnpm lint` 通过。

### F2：状态卡、菜单与对话框

- **目标**：用状态卡替换 `Service Name / Server Version / Service Status` 字段网格和三按钮（design §4）；区块顺序改为“状态卡 → 开关”。
- **依赖**：F1。
- **文件**：
  - `…/settings/system/service/index.tsx`（顺序；`ServiceOperationProvider` 包住区块）
  - `…/service/_modules/system-service-card.tsx`（新，替换 `system-service-ctrl.tsx`，后者删除）
  - `…/service/_modules/service-operation-context.tsx`（新，design §4.4）
  - `…/service/_modules/service-actions-menu.tsx`（新）
  - `…/service/_modules/service-detail-dialog.tsx`（由 `ServiceDetailButton` 抽出，内容不变）
  - `…/service/_modules/service-manual-command-dialog.tsx`（由 `ServicePromptButton` 抽出）
  - `…/service/_modules/service-uninstall-dialog.tsx`（新）
  - `frontend/query/src/ipc/use-system-service.ts`（`ServiceType` 增加 `'restart'`）
  - `frontend/nyanpasu/messages/*.json`（design §6 的 `C` 前缀键；删除被替代的旧键）
  - `frontend/nyanpasu/tests/system-service-card.browser.test.tsx`（新）、`tests/service-detail-dialog.browser.test.tsx`（改：从菜单打开）
  - 生成：`data-slots.gen.ts`（如有）
- **要点**：
  1. 徽章 `Badge`、提示 `Alert`（`tonal` + `warning` / `error`）、菜单 `DropdownMenu`、对话框 `Modal`，不手写颜色（`design-language.md`）；`data-slot` 按 design §4.5。
  2. 主操作与调用按 design §4.2；按 D-9 不再调用 `restartSidecar`（后端 `RuntimeReconciler::execute` 已在同轮 `converge` 自动迁回内核，B1 补测验证）。
  3. 菜单写操作项用 `useCapabilities().hasPermission('system:write')` 显式禁用；非桌面隐藏写操作与手动命令。
  4. 失败进入卡内错误提示，不调用 `message(…)`；“改用手动命令”打开手动命令对话框。
  5. B1 未合入时 `incompatible` 无主操作。
- **验收**：
  1. browser 测试覆盖 design §4.1 每一行（徽章文案、提示、主按钮、菜单项与禁用原因）、主操作调用的命令、失败提示与链接、页面无 `Service Name`/`Not Installed` 等英文、1280 与 360 宽度无横向溢出。
  2. 截图：design §9 的 S0、S1–S8、S10、S11（S9 属 F3）。
  3. `pnpm test:frontend`、`pnpm typecheck`、`pnpm lint` 通过。

### F3：服务模式开关

- **目标**：开关按 design §5 工作：未安装 / 已停止 / 自动重启已暂停时确认后 `set_service_mode(true)`；禁用原因写在说明行；失败进卡片；去掉开关旁的回退图标与英文 toast。
- **依赖**：F2（共用 `ServiceOperationProvider`）。
- **文件**：
  - `…/service/_modules/system-service-switch.tsx`（改）
  - `…/service/_modules/service-mode-enable-dialog.tsx`（新）
  - `frontend/nyanpasu/messages/*.json`（`S` 前缀新键；删除 `S`disabled_tooltip、`S`incompatible_tooltip）
  - `frontend/nyanpasu/tests/system-service-switch.browser.test.tsx`（新）
- **要点**：只有当前为关、且 `kind ∈ {not_installed, stopped, exhausted}` 时走确认框；当前为开时总可关；`busy` 时加载禁用。
- **验收**：
  1. browser 测试覆盖 design §5.1 每一行；确认 → 只调用一次 `setServiceMode(true)`；取消 → 不调用；失败 → 开关回到关、卡内出现 `failed_enable_mode` 提示；开关行不渲染 `service-fallback-warning`。
  2. 截图：S9（浅色、深色）、S1 复拍（开关行无图标）。
  3. `pnpm test:frontend`、`pnpm typecheck`、`pnpm lint` 通过。

### F4：“更新服务”主操作

- **目标**：`incompatible` 状态主操作为“更新服务”，调用 `updateService`（按 D-9 不再调用 `restartSidecar`）。
- **依赖**：B1、F2。
- **文件**：`frontend/query/src/ipc/use-system-service.ts`（`'update'`）、`…/service/_modules/system-service-card.tsx`、`tests/system-service-card.browser.test.tsx`。
- **验收**：
  1. browser 测试：`incompatible` 显示“更新服务”，点击调用 `updateService`；失败显示 `failed_update` 提示。
  2. 截图：S5 复拍（带主按钮）。
  3. `pnpm test:frontend`、`pnpm typecheck`、`pnpm lint` 通过。

### F5（D-10）：同页英文 toast 本地化

- **目标**：`auto-launch-switch.tsx`、`slient-launch-switch.tsx` 的 `Activation … failed!` 改用本地化文案。
- **依赖**：F3。
- **文件**：上述两个文件、`frontend/nyanpasu/messages/*.json`。
- **验收**：失败路径 browser 测试显示本地化文案；`pnpm lint` 通过。

### V1：回归与实机验收

- **依赖**：F2、F3、F4（F5 若做）。
- **内容**：在一台可撤销的测试机上（不是开发者主机）按 design §5.3 走一遍“未安装 → 打开开关 → 授权 → 运行中”；再取消一次授权确认错误提示；Windows 必做，macOS / Linux 有条件时做；全量 `pnpm test`。
- **验收**：步骤截图与结论附到 topic#133。

## 扩展（不在本轮）

| 编号 | 内容                                                                    | 前置         |
| ---- | ----------------------------------------------------------------------- | ------------ |
| X-1  | `probe_service`：“重新检测”主操作（`unknown` 状态）                     | 无           |
| X-2  | 授权被取消的错误分类，穿过 `CoreError` 到 RPC 错误；卡内专门文案（Q-2） | 无           |
| X-3  | 服务状态保留最近一次失败，跨页面可见                                    | 无           |
| X-4  | 守护进程停止时读取已安装版本                                            | 服务运行时库 |
