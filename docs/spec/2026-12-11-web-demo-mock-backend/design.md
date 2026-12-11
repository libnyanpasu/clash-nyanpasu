# Web 演示客户端与 Mock 后端设计（`docs/spec/2026-12-11-web-demo-mock-backend/design.md`）

r1 · 2026-12-11 · 代码基准 origin/main `1623f826e`

把现有前端额外打包成一个纯静态的 Web 应用：后端换成运行在页面内存里的 mock，不需要 Tauri 进程或 HTTP 服务器。本期的终点是挂在 nyanpasu.org 上的「主题 Studio」：左边 Monaco 编辑自定义 CSS，右边 iframe 里跑的模拟客户端实时套用；同时在模拟客户端里暴露 `window.nyanpasu`，方便 Chrome DevTools 和 agent 直接驱动。执行清单见 [tasks.md](tasks.md)。

## 1. 现状、已定裁定与目标

### 1.1 代码现状

| 事实                                                                                                                                                                                 | 证据                                                                                                                                                                                                                               |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 前端所有后端调用都经过 `RpcTransport = { commands, events, icons }`，`createRpcClient(transport)` 接受注入                                                                           | `frontend/rpc/src/transport.ts:16-50`；`frontend/rpc/src/rpc-bindings.ts:10-13`                                                                                                                                                    |
| 应用只在一个组合根创建 client，其余 30 个文件导入它                                                                                                                                  | `frontend/nyanpasu/src/services/rpc.ts:15-27`                                                                                                                                                                                      |
| 业务代码没有直接 `fetch` / `invoke`；只有 `@nyanpasu/platform` 和 `use-app-dirs.ts`（`new Channel`）导入 `@tauri-apps`                                                               | 全仓 grep，`frontend/query/src/ipc/use-app-dirs.ts:3,26`                                                                                                                                                                           |
| 测试已有一份无状态 fake transport：按 snake_case 命令名查 handler，事件在内存里分发                                                                                                  | `frontend/query/tests/rpc-test-utils.tsx:17-108`                                                                                                                                                                                   |
| 生成的客户端方法统一调用 `__RPC_INVOKE<R>('snake_name', { a, b } \| undefined, options)`，参数对象用简写属性，键的顺序就是位置参数的顺序                                             | `frontend/rpc/src/rpc-bindings.ts`（233 个命令）；生成器 `backend/tauri/src/specta_export.rs:427-520`                                                                                                                              |
| 主题 = 自定义 CSS：LESS + `data-slot` 选择器，状态存在 kv storage 的 `custom-css-items`；`CustomCssProvider` 编译后按顺序注入 `<style>`；kv 写入会发出 `storage-value-changed-event` | `frontend/nyanpasu/src/hooks/use-custom-css.ts:18`；`components/providers/custom-css-provider.tsx`；`frontend/query/src/provider/kv-storage-provider.tsx`                                                                          |
| 已有的 CSS 编辑器页（Monaco、`data-slot` 补全、Monaco 主题）以独立 Tauri 窗口打开                                                                                                    | `frontend/nyanpasu/src/pages/(editor)/editor/css/index.tsx`；`utils/monaco-css.ts`                                                                                                                                                 |
| 调色板（种子色、变体、对比度、明暗）来自 application settings，由 `ExperimentalThemeProvider` 生成 CSS 变量                                                                          | `frontend/nyanpasu/src/components/providers/theme-provider.tsx`                                                                                                                                                                    |
| 运行时快照有 `surface`（desktop / browser / unknown）、`clientOs`、`bridge`（tauri / none）。应用在 `main.tsx` 生成一次并放进路由上下文，但还有约 10 处直接调用 `detectRuntime()`    | `frontend/platform/src/index.ts:78-92`；`nyanpasu/src/main.tsx:50`；`pages/__root.tsx:55,71,152`；`utils/{clipboard,file-picker,notification}.ts`；`pages/(main)/_modules/help-links.ts:8`；`settings/_modules/open-external.ts:9` |
| connections 页的明细流不走 `RpcTransport`：`createConnectionDetailsTransport(runtime, rpc)` 自己选 Tauri Channel 或 SSE                                                              | `frontend/rpc/src/connection-details-transport.ts:27`；`frontend/query/src/provider/clash-connection-details-provider.tsx:154`                                                                                                     |
| 已有 UI 级假数据生成器（开发调试用）                                                                                                                                                 | `nyanpasu/src/pages/(main)/main/connections/list/_modules/mock-connections.ts`；`pages/(main)/main/topology/_modules/mock-traffic.ts`                                                                                              |
| 同源的「纯 WebUI 连本地后端」已经可用：`nyanpasu-server --http --assets <dist>`                                                                                                      | `backend/nyanpasu-server/src/main.rs:40-43`                                                                                                                                                                                        |
| nyanpasu.org 是组织 Pages 站点 `libnyanpasu/libnyanpasu.github.io`（CNAME `nyanpasu.org`，用 workflow 构建）；同组织其他仓库开启 Pages 后会出现在 `nyanpasu.org/<repo>/`             | `gh api repos/libnyanpasu/libnyanpasu.github.io/pages`                                                                                                                                                                             |

### 1.2 已定裁定（2026-12-11）

| 编号 | 裁定                                                                                                                                       |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| D-1  | Studio 先做在本仓库 demo 构建里的单独入口（方案 A）；以后可能挪到官网仓库（方案 B），所以 Studio 和模拟客户端之间只靠 postMessage 协议通信 |
| D-2  | 模拟的平台由用户在 Studio 里选：Windows / macOS / Linux 桌面、浏览器 WebUI、移动视图                                                       |
| D-3  | 允许改动绑定生成。实现时发现不需要，见 §3.2                                                                                                |
| D-4  | demo 部署到 nyanpasu.org，用 GitHub Pages                                                                                                  |
| D-5  | WebUI 连接真实后端（例如 app.nyanpasu.org）单独做，本期不管                                                                                |
| D-6  | 本期不定义主题分享格式                                                                                                                     |
| D-7  | mock 数据用手写加随机，做个样子即可                                                                                                        |

### 1.3 目标、非目标与成功判据

目标：

- `pnpm web:build:demo` 产出纯静态目录。主要页面在 mock 后端上正常渲染，有可交互的状态：切换代理、改设置、traffic 跳动。
- Studio：Monaco 编辑 → 300 ms 防抖后 iframe 里的客户端套用；可切换平台、尺寸、明暗、种子色、页面路由、内置预设。
- `window.nyanpasu` 让 DevTools 和 agent 能读写 mock 状态、覆盖命令、发事件、切场景、改主题和导航。
- 生产（桌面 / WebUI）构建不包含任何 mock 代码。

非目标：覆盖全部 233 个命令；跨域 WebUI 连真实后端；录制回放；主题分享格式；移动端外壳（「移动视图」只是窄视口加 browser surface）。

成功判据：

1. `pnpm web:build:demo` 后，用任意静态服务器在子路径 `/clash-nyanpasu/` 下打开，dashboard、proxies、profiles、connections（可为空态）、rules、logs、settings 各页渲染时控制台没有未处理的错误。
2. 在 proxies 页切换节点后，mock 状态更新，UI 跟着刷新（与真实后端一样走事件和 query 失效）。
3. 在 Studio 里输入 `[data-slot=app-navbar] { background: red }`，300 ms 内 iframe 里的导航栏变红；写出语法错误时编辑器显示标记，预览保持上一次成功的样式。
4. 切换平台为 macOS 时 iframe 重新加载，显示 macOS 窗口外观，已编辑的 CSS 仍然生效；切到移动视图时 iframe 变为 390×844 并显示移动布局。
5. 在 DevTools 里执行 `await nyanpasu.mock.call('get_proxies')` 返回数据；`nyanpasu.mock.override('get_proxies', () => { throw ... })` 之后页面显示错误态；`nyanpasu.mock.missing()` 列出被调用但还没实现的命令。
6. `pnpm web:build` 的产物里搜不到 mock 包独有的标记字符串（见 T2 的检查脚本）。
7. `pnpm lint`、`pnpm typecheck`、`pnpm test:frontend`、`lint:frontend-boundaries` 全部通过。

## 2. 总体结构

```text
studio.html（Studio 入口）                        index.html（demo 模式的客户端）
┌──────────────────────────────┐   postMessage   ┌──────────────────────────────────┐
│ Monaco（复用 data-slot 补全） │ ──────────────▶ │ 原样的 App / Router / Query       │
│ 平台、尺寸、明暗、种子色、路由 │ ◀── ready/状态 ─ │ CustomCssProvider、ThemeProvider │
└──────────────────────────────┘                 │        │ RpcTransport             │
                                                 │ @nyanpasu/mock                    │
                                                 │  MockWorld（内存状态）            │
                                                 │  handlers（按命令名）             │
                                                 │  事件总线 + 定时流                │
                                                 │ window.nyanpasu（DevTools API）   │
                                                 └──────────────────────────────────┘
```

## 3. `@nyanpasu/mock` 包

### 3.1 职责与依赖

新包 `frontend/mock`，名字 `@nyanpasu/mock`。

| 项       | 规定                                                                                                                                                                    |
| -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 依赖     | `@nyanpasu/rpc`（类型、`RpcTransport`、`RpcFailure`）；`es-toolkit`。不依赖 React、`@nyanpasu/query`、应用                                                              |
| 不做     | 不在导入时产生副作用（`"sideEffects": false`），不碰 `window`；`window.nyanpasu` 由应用的 demo 入口显式安装                                                             |
| 公开 API | `createMockBackend(options) → { transport, api }`；`MockApi`（DevTools 用的接口）；`MockBridge` 协议类型（`./protocol` 子路径，不依赖 rpc，以后官网仓库可以只拷这一份） |
| 边界检查 | `scripts/src/frontend/policy.ts` 新增规则：`@nyanpasu/mock` 不能依赖 `@nyanpasu/nyanpasu`、`@nyanpasu/query`、`@tauri-apps/*`；`frontend-packages.md` 表格加一行        |

### 3.2 handler 的类型（不改生成器）

生成的客户端已经包含完成映射所需的全部信息：

- 命令名：snake_case → camelCase 是确定的（`get_ipsb_asn` → `getIpsbAsn`）。
- 参数：生成代码总是写 `{ a, b }`，键的顺序就是位置参数的顺序，所以 `Object.values(params ?? {})` 就能还原位置参数。

因此 handler 直接按客户端方法名键入，类型从 `RpcClient` 推导：

```ts
type Commands = Omit<RpcClient, 'events' | 'icons' | 'listenResync' | 'dispose'>
type DropOptions<A extends unknown[]> = A extends [...infer P, InvokeOptions?]
  ? P
  : A
export type MockHandlers = {
  [K in keyof Commands]?: (
    ctx: MockContext,
    ...args: DropOptions<Parameters<Commands[K]>>
  ) =>
    Awaited<ReturnType<Commands[K]>> | Promise<Awaited<ReturnType<Commands[K]>>>
}
```

上面两条规律由一个测试锁住，而不是写进生成器：用记录用的 transport 逐个调用 `createRpcClient` 的每个方法，给第 i 个参数传哨兵值 `arg_i`。断言 (a) `camel(method)` 等于该方法的键；(b) `Object.values(params)` 依次等于这些哨兵值。生成器输出的形状一旦变了，这个测试就会失败。这样就不必为了一张类型表去重建 tauri crate；D-3 的授权保留不用。

没有 handler 的命令会 reject 一个 `RpcFailure`：`{ kind: 'unsupported', message: 'not available in the web demo' }`，并记进 `missing` 集合，同一命令只 `console.warn` 一次。

### 3.3 MockWorld（状态）与事件

`MockWorld` 是一个普通对象，由 `createMockBackend` 拥有，没有模块级状态：

| 切片                               | 内容                                           | 主要命令                                                                            |
| ---------------------------------- | ---------------------------------------------- | ----------------------------------------------------------------------------------- |
| `principal`                        | admin、全部权限                                | `rpc_describe`                                                                      |
| `settings`                         | `ApplicationSettings`、clash 设置、运行时覆盖  | `get_settings` 系列、`patch_app_config` 等                                          |
| `storage`                          | kv 项（含 `custom-css-items`）                 | `get_all_storage_items`、`set_storage_item`、`remove_storage_item`、`clear_storage` |
| `profiles`                         | 2–3 个订阅 / 本地 profile、当前选中            | `get_profiles`、`read_profile_file` 等只读命令                                      |
| `proxies`                          | 3–4 个分组、约 30 个节点、随机延迟             | `get_proxies`、`mutate_proxies`、延迟测试                                           |
| `core`                             | 内核状态（运行中）、版本、clash info           | 状态、版本、`get_clash_info`                                                        |
| `traffic` / `logs` / `connections` | 随机生成器（从应用里现有的 mock 生成器搬过来） | `clash-ws-event` 定时推送                                                           |

写操作的流程：修改切片 → 调用 `ctx.emit(eventName, payload)`，payload 形状与真实后端一致（`state-changed-event`、`storage-value-changed-event` 等）→ 现有的 query provider 照常失效、重新获取。定时流（traffic、日志）只在对应事件有监听者时运行，最后一个监听者离开就停。

种子化随机：生成器接受 `seed`，默认固定，使截图和 agent 测试可复现；`scenario.load(name, { seed })` 可改。

### 3.4 场景

| 名称      | 内容                                         |
| --------- | -------------------------------------------- |
| `default` | 上表的完整数据                               |
| `empty`   | 无 profile、内核未运行、无连接，用来看空态   |
| `error`   | 内核启动失败、一个订阅更新失败，用来看错误态 |

场景就是返回初始 `MockWorld` 的函数；切换场景 = 替换 world 并发出 resync（`listenResync` 回调），让所有 query 重新获取。

### 3.5 图标与连接明细

- `icons.url()` 返回内置的 SVG data URI，按 kind 区分（代理组图标、托盘图标）。
- 连接明细：`createConnectionDetailsTransport` 改为先检查 `RpcTransport` 上新的可选字段 `connectionDetails?: ConnectionDetailsTransport<unknown>`，有就用；mock 提供一个按定时器推送随机连接的实现。没有它时 connections 页只显示空态，不影响其他页（T6，可选）。

## 4. 应用侧组合

### 4.1 运行时快照的唯一来源

新增 `frontend/nyanpasu/src/services/runtime.ts`，导出 `getRuntime(): RuntimeInfo`。它每次调用都重新探测，因为测试会逐个用例切换 `isTauri`（`typescript.md`：随运行时变化的值不做成模块级常量）：

- 普通构建：`detectRuntime()`。
- demo 构建（`import.meta.env.VITE_NYANPASU_BACKEND === 'mock'`）：从 URL 参数 `platform` 生成。

| `platform`                    | `surface` | `clientOs` | `bridge` |
| ----------------------------- | --------- | ---------- | -------- |
| `windows` / `macos` / `linux` | `desktop` | 同名       | `none`   |
| `browser`（默认）/ `mobile`   | `browser` | 由 UA 推断 | `none`   |

`mobile` 与 `browser` 的快照相同，区别只在 Studio 把 iframe 设成窄视口；移动布局本来就由断点决定（`frontend-platform.md`：视口不推断 OS）。

`desktop + bridge none` 是新组合。原则不变：`bridge` 决定能否用原生适配器（`createWindowAdapter()` 返回 `null`），`surface` 只决定外观。在 `frontend-platform.md` 补一句：「demo 构建可以显式模拟 desktop surface；此时 bridge 为 none，原生适配器不可用，原生命令由 mock 后端应答或返回 unsupported」。

上面列出的约 10 处直接 `detectRuntime()` 改为导入 `@/services/runtime`。这是组合根的显式依赖，与 `services/rpc.ts` 同一模式，不新增可变全局状态。`main.tsx` 的路由上下文也用它。

需要逐个检查约 56 处 `surface === 'desktop'` 类判断：在 desktop + none 下，凡是直接调用原生能力而没有经过返回 `null` 的适配器的地方，要么改为检查 `bridge`，要么确认它走的是 RPC（由 mock 应答）。检查结果记进 T3 的 PR 描述。

### 4.2 transport 选择

`services/rpc.ts`：

```ts
export const demoBackend =
  import.meta.env.VITE_NYANPASU_BACKEND === 'mock' ? createDemoBackend() : null

export const rpc = createRpcClient(
  demoBackend?.transport ??
    createDefaultRpcTransport(getRuntime(), { onUnauthorized }),
)
```

`createDemoBackend()`（`@nyanpasu/mock`）装好示例数据和 handler；`demoBackend` 同时供 demo 入口安装 `window.nyanpasu`。Vite 会把 `import.meta.env.*` 替换成常量；配合 `@nyanpasu/mock` 的 `sideEffects: false`，生产构建会删掉这条分支和整个包。`pnpm run lint:mock-free-dist` 在 CI 里验证这一点（在 `backend/tauri/tmp/dist` 里搜标记字符串 `__nyanpasu_mock__`）。

### 4.3 路由与构建

- demo 模式用 hash history（`createHashHistory()`）：GitHub Pages 没有 rewrite，hash 路由让深链接和 iframe 内导航都不需要 404 回退；`base: './'` 让产物能放在任意子路径下。
- `vite.config.ts` 中 `mode === 'demo'` 时：`base: './'`；`build.outDir: 'dist-demo'`（已被 `.gitignore` 的 `dist*` 覆盖，需确认）；`rolldownOptions.input` 包含 `index.html` 与 `studio.html`。
- 根 `package.json` 新增 `web:dev:demo`（`vite --mode demo`）和 `web:build:demo`（`vite build --mode demo`），按 `scripts.md` 走 `pnpm run`。
- 登录页、`reportWindowReady` 等桌面 / WebUI 专属流程在 demo 下自然不触发：`rpc_describe` 直接返回已认证的 admin。

### 4.4 部署（GitHub Pages）

在本仓库新增 workflow `Deploy Web Demo`（显示名按 `workflow.md#github-workflows`）：push 到 `main` 且 `frontend/**` 有变化时，以及手动触发时运行。构建 `web:build:demo`，用 `actions/upload-pages-artifact` + `actions/deploy-pages` 发布。

本仓库在 Settings → Pages 开启「GitHub Actions」来源后，站点就是 `https://nyanpasu.org/clash-nyanpasu/`：模拟客户端是 `index.html`，Studio 是 `studio.html`。开启 Pages 属于仓库设置，由维护者手动操作；workflow 先合入，Pages 未开启时部署步骤失败但不影响其他 CI。

## 5. Studio（`studio.html`）

### 5.1 位置与组成

代码放在 `frontend/nyanpasu/src/studio/`（应用自有的非路由入口），用 `@nyanpasu/ui` 组件搭界面：

| 区域       | 内容                                                                                                                                                                                    |
| ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 左栏       | Monaco（`@monaco-editor/react`），复用 `registerCssDataSlotCompletion`、`useMonacoTheme`、`compileCustomCss`。显示编译错误标记                                                          |
| 顶部工具栏 | 平台（Windows / macOS / Linux / WebUI / 移动）、尺寸预设（桌面 1200×800、紧凑 960×640、移动 390×844、自适应）、明暗、种子色和变体、页面路由选择、预设开关、重置、复制 CSS、下载 `.less` |
| 右侧       | `<iframe src="./index.html?platform=…&embed=studio#/main/dashboard">`，按尺寸预设缩放到可用空间                                                                                         |

Studio 自己是一个独立的小 React 应用，不经过应用路由，也不创建 RPC client；它只认识 `@nyanpasu/mock/protocol`。

### 5.2 协议（`MockBridge`）

```ts
// Studio → 客户端
{ type: 'nyanpasu:call', id, path: 'theme.setCss' | 'theme.setPalette' | 'theme.setMode'
    | 'router.navigate' | 'scenario.load' | 'mock.state', args: unknown[] }
// 客户端 → Studio
{ type: 'nyanpasu:ready', version } | { type: 'nyanpasu:result', id, ok, value | error }
```

- 客户端只在 `embed=studio` 时监听 message；只接受 allowlist 里的 origin（默认同源；部署时可以加 `https://nyanpasu.org`，为方案 B 准备）。
- `path` 只能指向 `MockApi` 的方法，不允许任意属性访问。
- Studio 是 CSS 的事实来源：iframe 每次 `ready`（包括切换平台重新加载后），Studio 都重放当前 CSS、调色板和明暗。

### 5.3 实时生效路径

编辑 → 300 ms 防抖 → Studio 先自己 `compileCustomCss` 一次：有错误就标红，不发送。成功则发送 `theme.setCss(source)` → 客户端 `MockApi` 把一个固定 id 的 `CustomCssItem`（名称「Studio」，启用）写进 mock storage 的 `custom-css-items`，并发出 `storage-value-changed-event` → 真实的 `CustomCssProvider` 重新编译并注入。

这条路径与用户在桌面客户端里编辑 CSS 完全同源，Studio 里看到的就是客户端里的效果。预设开关同理，写 `presets` 字段。调色板和明暗走 `patch_app_config` 的 mock handler（`theme_color`、`theme_variant`、`theme_mode` 等）。

## 6. `window.nyanpasu`（DevTools / agent API）

只在 demo 构建里由 `src/demo/install.ts` 安装；`MockApi` 也是 postMessage 桥的唯一分发目标。

```ts
nyanpasu.mock.state()                 // 当前 MockWorld 的深拷贝
nyanpasu.mock.patch(fn)               // fn(world) 修改后发出 resync
nyanpasu.mock.call(method, params?)   // 走与 UI 相同的 transport
nyanpasu.mock.emit(event, payload)
nyanpasu.mock.override(method, fn)    // 返回撤销函数；fn 抛出 RpcFailure 形状的对象则模拟业务错误
nyanpasu.mock.missing()               // 被调用但未实现的命令
nyanpasu.mock.log(enable)             // 打印每次调用和事件
nyanpasu.scenario.load(name, { seed })
nyanpasu.theme.setCss(source) / setPalette({ color, variant, contrastLevel }) / setMode(mode)
nyanpasu.router.navigate(to)
```

`router.navigate` 需要拿到路由实例：demo 入口在创建路由后把它传给 `installDevtools({ backend, router })`，不经过全局。

## 7. 规则对照（计划阶段点名）

| 规则                                                                                        | 本设计的处理                                                     |
| ------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| `typescript.md` 复用常量与环境判断：不重复 Tauri / 浏览器判断                               | 统一到 `services/runtime.ts`；mock 不做任何平台探测              |
| `frontend-packages.md` 依赖方向、`src/index.ts` 导出、`noEmit` 类型检查、不依赖兄弟包 `src` | 新包遵守；边界脚本加规则                                         |
| `frontend-platform.md` 快照与适配器                                                         | 补充 desktop + none 的说明（§4.1）                               |
| `typescript.md` data-slot 是样式契约                                                        | Studio 的补全复用生成的 slot 清单；Studio 自身组件也加 data-slot |
| `typescript.md` i18n                                                                        | Studio 文案进 Paraglide（六种语言），放在新的 `studio_*` 键组    |
| `testing.md` 不用全局夹具                                                                   | mock 每次 `createMockBackend` 都是新实例；测试直接构造           |
| `AGENTS.md` §2 不做过度设计                                                                 | 不覆盖全部命令；不改生成器；场景只有三个                         |
| `workflow.md#git-commits`                                                                   | 一张卡一个提交（或一个 PR），显式路径暂存                        |

## 8. 风险

| 风险                                  | 缓解                                                     |
| ------------------------------------- | -------------------------------------------------------- |
| 后端返回类型变化后 mock 数据过时      | handler 由 `RpcClient` 推导类型，`pnpm typecheck` 会报错 |
| 生成器输出形状变化导致参数还原出错    | §3.2 的形状测试                                          |
| desktop + none 组合触发直接的原生调用 | §4.1 的逐处检查；适配器本来就返回 `null`                 |
| 生产包误带 mock                       | 静态分支 + `sideEffects: false` + 产物检查脚本           |
| Monaco 和 iframe 让 Studio 加载变重   | Monaco 懒加载；只有 Studio 入口加载它                    |
| Pages 未开启                          | workflow 失败只影响自身；需要维护者在仓库设置里开启      |
