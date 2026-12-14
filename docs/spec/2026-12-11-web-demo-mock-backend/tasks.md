# Web 演示客户端与 Mock 后端任务清单（`docs/spec/2026-12-11-web-demo-mock-backend/tasks.md`）

[设计](design.md) r1 的执行清单。裁定 D-1 ~ D-7 已确认（2026-12-11）。

## 执行约定

- 分支 `feat/web-demo-mock-backend`，从 origin/main `1623f826e` 切出；worktree 位于 `../clash-nyanpasu-web-demo`。
- 一张卡一个可独立构建、独立通过测试的提交；显式路径暂存；不做 fix-up 提交。
- 生成文件（绑定、data-slots、Paraglide 产物）用脚本重新生成，不手改。
- 每张卡完成时跑：`pnpm typecheck`、`pnpm lint:oxlint`、`pnpm lint:prettier`、`pnpm lint:frontend-boundaries`，以及相关的 `vitest`。

## 依赖拓扑

```text
T1 mock 包骨架 + 形状测试 ─▶ T2 应用组合（runtime / transport / demo 构建）─▶ T4 默认场景数据补全
                                         │                                     │
                                         └─▶ T3 desktop+none 检查 ──────────────┤
                                                                               ▼
                                         T5 window.nyanpasu + postMessage 桥 ─▶ T7 Studio
                                         T6 连接明细（可选）
T7 ─▶ T8 Pages 部署 workflow ─▶ T9 文档与回归
```

---

### T1：`@nyanpasu/mock` 包骨架

- `frontend/mock/{package.json,tsconfig.json,src/index.ts}`，与其他共享包同构（private、`exports`、`typecheck: tsc --noEmit`、`sideEffects: false`）；根 `tsconfig.json` 加 reference。
- `createMockBackend({ seed?, scenario? })` → `{ transport, api, world }`：
  - command transport：snake → camel，`Object.values(params)` 还原位置参数，没有 handler 时抛 unsupported 并记 missing。
  - event transport：内存分发 + `listenResync`；记录每个事件的监听者数量，供定时流按需启停。
  - icons：data URI。
- `MockHandlers` 类型（design §3.2）。
- 测试 `frontend/mock/tests/`：
  - 形状测试（每个客户端方法的命令名映射和参数顺序）。
  - unsupported 和 missing 行为。
  - 写操作发出事件；最后一个监听者离开后定时流停止（用 fake timers）。
- 边界：`scripts/src/frontend/policy.ts` 加 `@nyanpasu/mock` 的禁止依赖，并补测试。
- 验证：`pnpm --filter @nyanpasu/mock typecheck`；`vitest run frontend/mock`；`node --test scripts/src/frontend/*_test.ts`。

### T2：应用组合与 demo 构建

- `src/services/runtime.ts`（design §4.1 的表）；替换约 10 处直接 `detectRuntime()`；`main.tsx` 路由上下文用它；demo 模式用 hash history。
- `src/demo/backend.ts`：创建 mock backend；`services/rpc.ts` 按 `VITE_NYANPASU_BACKEND` 选择 transport。
- 起始 handler：只放启动必需的命令，具体集合通过运行 `web:dev:demo` 时 `missing()` 的输出确定。
- `vite.config.ts` demo 模式（`base`、`outDir`、多入口占位 `studio.html`）；`.env.demo` 设置 `VITE_NYANPASU_BACKEND=mock`；根脚本 `web:dev:demo` 和 `web:build:demo`。
- 产物检查脚本 `scripts/src/frontend/check-no-mock.ts`：在 `web:build` 产物里搜标记字符串 `__nyanpasu_mock__`，找到就失败；接到 `pnpm run lint:no-mock-in-dist`，或作为 build 后的一步（按 `scripts.md` 放置）。
- 验证：`web:build:demo` 用静态服务器在子路径下打开，dashboard 能渲染；`web:build` 通过检查脚本。

### T3：desktop + none 组合检查

- 逐个过一遍约 56 处 `surface === 'desktop'` 类判断和 9 处 `bridge` 判断。直接调用原生能力的，改为检查 `bridge` 或走适配器。
- 用 `?platform=windows|macos|linux|browser` 打开 demo，各页无未处理错误；窗口按钮点击后不抛错。
- 验证：相关 browser 测试加 `{ surface: 'desktop', bridge: 'none' }` 用例。

### T4：默认场景数据

- `default`、`empty`、`error` 三个场景（design §3.4）。手写骨架，随机生成器使用种子。
- 把 `mock-connections.ts` 和 `mock-traffic.ts` 搬进 mock 包，更新应用里的调用方，不留转发。
- 覆盖 design §1.3 判据 1 的页面；proxies 切换和 settings 修改要能真实往返。
- 验证：判据 1、2；`missing()` 在这些页面上为空，或只剩明确不支持的原生命令。

### T5：`window.nyanpasu` 与 postMessage 桥

- `MockApi`（design §6），放在 mock 包；`theme.*` 写 storage 和 settings 并发事件。
- `@nyanpasu/mock/protocol`：消息类型，无依赖。
- 应用 `src/demo/install.ts`：安装 `window.nyanpasu`；在 `embed=studio` 时启动桥（origin allowlist、只分发 `MockApi` 的方法）。
- 测试：桥拒绝非 allowlist 的 origin 和未知 path；`theme.setCss` 后 `custom-css-items` 更新并发出事件。
- 验证：判据 5。

### T6（可选）：连接明细

- `RpcTransport.connectionDetails?`；`createConnectionDetailsTransport` 优先使用它；mock 提供按定时器推送的实现。
- 验证：demo 的 connections 页有数据跳动；现有 connection-details 测试通过。

### T7：Studio

- `frontend/nyanpasu/studio.html` + `src/studio/`（design §5）。Studio 文案进 Paraglide，六种语言。
- 复用 `registerCssDataSlotCompletion`、`useMonacoTheme`、`compileCustomCss`。如有必要把它们从 editor 模块挪到共享位置，并更新调用方。
- 验证：判据 3、4；手动截图（各平台、移动视图、明暗）。

### T8：GitHub Pages 部署

- `.github/workflows/deploy-web-demo.yml`（显示名 `Deploy Web Demo`）。
- 在 PR 描述里写明：需要维护者在仓库 Settings → Pages 选择 GitHub Actions；部署后地址为 `https://nyanpasu.org/clash-nyanpasu/`。

### T9：文档与回归

- 更新 `docs/development/frontend-packages.md`（新包）、`frontend-platform.md`（desktop + none）、`scripts.md`（新脚本）、README 开发一节（demo 命令）。
- 全量：`pnpm lint`、`pnpm typecheck`、`pnpm test:frontend`。
