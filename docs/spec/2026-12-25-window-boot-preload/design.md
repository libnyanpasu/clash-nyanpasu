# 窗口启动数据注入

**日期：** 2026-12-25
**状态：** r3，范围已由用户确认并实现。两份交叉评审（均为“修改后通过”）的处置见附录 B。
**基线：** `feat/theme-backend-generation` @ `27a3d6a06`（PR #7119）。本 spec 扩展它的主题注入。

## 1. 目标与非目标

目标：桌面窗口第一次加载时，首屏需要、且后端建窗口时已在内存里的数据随窗口一起到达，不再逐个异步读取。

验收目标：

- 桌面窗口从挂载到出现首屏内容，不再等待 `rpc_describe`、`get_app_settings`、`get_usage_notice_required`、窗口最大化状态。
- 窗口显示出来时已有内容，不再先显示空白主体。
- 语言缓存过期时，新窗口直接用正确语言，不再整页重载。
- 注入缺失或失败时，仍走现在的异步路径，不影响启动。

非目标：

- WebUI 和 LuCI（没有注入入口）。
- 需要问内核、系统、磁盘或 actor 的数据（§3.3）。
- 缩短 webview 进程启动和脚本加载时间。

## 2. 现状：实测与事实

在隔离环境（独立 HOME、断网、虚拟 KWin）里用 debug 构建启动真实窗口，时间取自后端 RPC 审计日志。绝对值受 debug 构建和机器负载影响，只看结构。

| 主窗口，从建窗口起（ms）                     | 第 1 次 | 第 2 次 |
| -------------------------------------------- | ------- | ------- |
| 请求 `rpc_describe`                          | 3719    | 2926    |
| 请求 `get_app_settings`                      | 4013    | 3393    |
| 上报 ready，**窗口显示**                     | 4116    | 3643    |
| 请求 `get_usage_notice_required`             | 4181    | 3670    |
| 主布局挂载（请求 `get_core_status_summary`） | 4771    | 4478    |
| 仪表盘布局 KV 读取                           | 4860    | 4800    |

- 后端处理每个请求多在 1 ms 以内，`rpc_describe` 约 6 ms。代价来自**串行**：每一步都要等一次往返、一次提交和下一批组件挂载。
- 窗口显示后有约 650–830 ms 没有主布局。原因是 `WindowReadyReporter` 在 `<Outlet>` 外面，不等 `useWindowMaximized` 的 `useSuspenseQuery` 和 `FirstRunGate`。
- 语言缓存是 `en`、设置是 `ja` 时，窗口在 3004 ms 显示，随后整页重载，5340 ms 又从 `rpc_describe` 开始。
- `initialization_script` 注入主题在真实窗口里有效（WebKitGTK，仅此平台验证过）。

时机相关的事实：

- `open_app_entry(Startup)` 在 `resolve_setup` 里，早于 `setup_unified_rpc`（`lib.rs`）。所以**第一个窗口创建时还没有 RPC 注册表**，算不出 `rpc_describe`。`resolve_setup` 本身不 `manage` 任何状态，注册表并不需要等它。
- `reconcilePrincipalMarker` 在首次启动或权限集合变化时清空 query cache 和主题、语言、KV 缓存。它现在在 `rpc_describe` 返回后才执行。
- `MutationProvider` 在事件监听注册完成后会重读 `keptKeys`（含 `getAppSettings`），所以监听前的变更会被补上。
- 脚本在每个新文档都会重跑：刷新、`location.replace`，以及导航到别的源。WebView2 上子 frame 也会执行（wry 忽略 `for_main_frame_only`）。
- 应用没有 `on_navigation` 限制。
- paraglide 第一次调用消息函数时就定下语言并写回缓存。`profiles/_modules/consts.ts` 的 `PROFILE_TYPE_NAMES` 在模块顶层调用消息，又被路由表静态引用，所以现在语言在 `main.tsx` 的任何代码之前就已定下。

## 3. 范围

### 3.1 纳入规则

一项数据要同时满足以下条件才进 `WindowBoot`：

1. 某个窗口的首屏在等它，或会先显示错误的默认值。
2. 建窗口时能从内存同步取得。`create` 会从 Tokio 任务和主线程调用，不能 `block_on`。
3. 类型就是对应 RPC 的返回类型，且通过 §6 的内容标准。
4. 是进程内常量，或有现成机制在页面挂载后纠正它。

### 3.2 注入项

| 项                                | 来源                                     | 类别 | 谁在等                                       | 谁来纠正                                 |
| --------------------------------- | ---------------------------------------- | ---- | -------------------------------------------- | ---------------------------------------- |
| `describe`: `RpcDescribeResponse` | `UnifiedRpc::describe(Desktop, label)`   | 常量 | 所有窗口：`AuthBootstrapGate`                | 不需要                                   |
| `is_appimage`: `bool`             | `IS_APPIMAGE`                            | 常量 | 集成设置页                                   | 不需要                                   |
| `settings`: `ApplicationSettings` | `ApplicationSettings::from(&app_config)` | 状态 | 所有窗口：ready 上报、语言、浅深色、托盘开关 | `MutationProvider` 监听注册后重读        |
| `first_run`: `FirstRunStatus`     | `FirstRunStatus::derive(&app_config, …)` | 状态 | 首次引导页                                   | 查询挂载后重读                           |
| `usage_notice_required`: `bool`   | `first_run.notice_required()`            | 状态 | 主窗口的 `FirstRunGate`                      | `true` 挂载即重读并轮询；`false` 见 §5.4 |
| `palette`: `Option<Theme>`        | 现有主题注入                             | 状态 | 所有窗口                                     | `useThemes`                              |

语言和浅深色模式直接取自 `settings`，不单独设字段；现有的 `BootTheme.mode` 随之删除。这也修掉现有主题注入的一个缺陷：强调色未知时，连用户保存的浅深色模式一起丢掉。

`is_appimage` 不满足第 1 条。它是**明确的例外**：用户点名要这类常量，代价只有一个布尔值。

所有状态项从**同一份** `app_config_snapshot()` 算出，不会互相矛盾。

### 3.3 不注入

| 项                                                                     | 原因                                                                                                |
| ---------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| KV（系统字体、自定义 CSS、仪表盘布局）                                 | 要读 redb，且可能等在写入的 fsync 后；播种为“已读”会丢掉监听注册前的变更，还会触发旧 CSS 迁移写回   |
| `get_clash_config`、`get_profiles`、`get_app_config`、`get_clash_info` | 含 secret、订阅地址或敏感字段                                                                       |
| 编辑器内容（配置文件、CSS、DNS）                                       | 编辑器把第一份内容当准，旧内容会被保存回去                                                          |
| 代理、模式、连接、流量                                                 | 要问内核或 actor                                                                                    |
| 系统代理状态、强调色                                                   | 要问系统；强调色只以“已知值”参与配色计算                                                            |
| 配置列表、内核与服务状态摘要、`get_clash_settings`                     | 能同步取得，但首屏不等它们：配置列表只用于通知文案；其余在主布局挂载后才用，且仪表盘卡片还要先等 KV |
| 便携版标志、内核目录、服务安装命令                                     | 没有调用方，或只在一个对话框里用                                                                    |
| 版本号、`isNightly`                                                    | 打包时已写进前端                                                                                    |

托盘菜单（webview 版）是唯一的取舍：TUN 和代理模式的按钮在数据到达前显示默认值。现在也是这样，但窗口会比以前早显示，跳变可能更容易看到。补救要么注入 `ClashSettings` 并改 `useTunMode` 的读取来源，要么推迟显示，两者都不划算，所以本次只测量并记录。

## 4. 后端设计

### 4.1 类型

`backend/tauri/src/window/boot.rs`：

```rust
pub(crate) struct WindowBoot {
    /// 进程内不变：每次加载都有效，包括刷新。
    pub constants: BootConstants,
    /// 建窗口时的值：只有第一次加载能用，之后只当占位。
    pub state: BootState,
}
pub(crate) struct BootConstants { pub describe: RpcDescribeResponse, pub is_appimage: bool }
pub(crate) struct BootState {
    pub settings: ApplicationSettings,
    pub first_run: FirstRunStatus,
    pub usage_notice_required: bool,
    pub palette: Option<Theme>,
}
```

两种读法由类型分开。以后加数据时，放进哪个结构就决定了刷新后能否使用。

`DesktopRpc` 新增同步方法 `describe(&self, window: &str) -> RpcDescribeResponse`。现在 `rpc_describe` 命令（`RpcCallMeta::describe_context`）和 `UnifiedRpc::describe` 各自构造一遍响应，改为共用一个构造函数。

载荷约 50 KB，几乎全是 267 条命令表。先不缓存；若 release 构建里构造超过 2 ms 再缓存命令表。

### 4.2 启动顺序

拆开 `setup_unified_rpc`：

1. **注册表**的构造、路由安装和 `DesktopRpc` 移进 `setup::setup`，放在 client 之后、`WindowManager::new` 之前。这一步只有内存操作。
2. **远程访问监听** `reconcile_remote_access()` 留在 `lib.rs`，在 `resolve_setup`（含打开第一个窗口）之后执行。它要读证书、枚举网卡、绑端口，不应推迟第一个窗口。

`NyanpasuClient` 和 `DesktopRpc` 显式传给 `WindowManager::new`，取代 `create` 里的 `try_state` 查找。于是“拿不到 client 或注册表”的分支不再存在，托盘或快捷键在启动期间开窗也不会遇到未注册的 `DesktopRpc`（现在会 panic）。

### 4.3 脚本

```text
if (window === window.top && location.origin === "<应用源>")
  window.__NYANPASU_BOOT__ = JSON.parse("<二次编码的 JSON>");
```

**编码是安全要求。** 设置里有自由文本：HTTP `admin` 能写 `system_proxy_bypass`，引号处理不当就等于让它以桌面 owner 身份执行脚本。做法固定为：

1. `serde_json::to_string(boot)` 得到 JSON。
2. 再 `serde_json::to_string` 一次，得到双引号的 JS 字面量。应用源也这样编码，不手工拼引号。
3. 把字面量里的 `<`、U+2028、U+2029 换成 `\uXXXX`。Android 旧 WebView 会把脚本内联进 HTML，`</script>` 必须失效。

用 `JSON.parse` 而不是对象字面量，避免 `__proto__` 键改变原型。

**应用源**由一个纯函数算出：`tauri::is_dev()` 且有 `devUrl` 时取 `devUrl` 的源；否则 Windows 和 Android 是 `http://tauri.localhost`（启用 `use_https_scheme` 则为 https），其他平台是 `tauri://localhost`。不能用 `debug_assertions` 判断 dev，也不能对 `tauri://` 调 `Url::origin()`（返回 `"null"`）。

源算错时注入会静默失效，所以前端在 Tauri 顶层页面里读不到注入值时打印一条 `console.warn`。

### 4.4 强调色读取失败

`PortalAccentColor::read` 把“读取失败或超时”和“桌面没有强调色”都返回 `None`。于是 portal 超时后会算出默认配色，并盖掉缓存里正确的主题。改为区分两者：失败时 `known()` 仍是未知，`palette` 为 `None`，页面继续用缓存。`get_accent_color` 命令的返回值不变。

## 5. 前端设计

### 5.1 读取：`utils/window-boot.ts`

- `constants`：每次加载都返回。
- `state`：沿用 sessionStorage 标记，一个窗口只在第一次加载返回。sessionStorage 不可用时返回 `undefined`，因为无法区分首次加载和刷新，宁可不用。

### 5.2 应用：`services/window-boot.ts` 的 `applyWindowBoot()`

`main.tsx` 在读取任何缓存、创建 router 之前调用一次，顺序固定：

1. 用 `describe` 执行 `reconcilePrincipalMarker` 和 `setFrontendEventReportingEnabled`。身份或权限变化时，清理在这里发生。
2. 播种 query cache：`isAppimage`；若有 `state`，再播种 `getAppSettings`、`getFirstRunStatus`、`getUsageNoticeRequired`，`updatedAt: 0`。key 用 `queries.*().queryKey`。
3. 语言有效时 `setLocale(language, { reload: false })`，写入缓存并设置 `<html lang>`。
4. 写入浅深色模式缓存；有配色时写入主题缓存。

**先核对身份，再写入**，所以后面没有东西会清掉注入值。注入值从此就是普通缓存，各 provider 不需要知道注入的存在：`theme-provider.tsx` 恢复成只读设置和主题缓存，`LanguageProvider` 不改。浅深色 class 也由 `main.tsx` 从缓存读取。

成立条件：

- **第 3 步之前没有消息被求值。** `PROFILE_TYPE_NAMES` 改成函数。懒加载 chunk 里的模块级消息在这之后才执行，不受影响。
- **存储不可写也不能中断启动。** `getCachedLanguage`、`setCachedLanguage` 补上 `try/catch`；主题缓存写入失败时保留内存副本。`applyWindowBoot` 出错时记录并继续挂载。
- **断网时设置仍能纠正。** `updatedAt: 0` 只是标记，配合 `staleTime: Infinity` 不会自动重读，纠正靠 `MutationProvider`。TanStack Query 默认在离线时暂停请求，所以 Tauri 下把 query 默认的 `networkMode` 设为 `'always'`。IPC 本来就不走网络。

类型用绑定里的 `WindowBoot_Serialize`，因为联合类型的 `WindowBoot` 对不上缓存类型。

### 5.3 `AuthBootstrapGate`

新增可选的 `initialSnapshot`。提供时，第一次渲染就是 `ready`，不调用 `describe`，也**不再核对身份**：`localStorage` 不可写时标记存不下来，再核对一次会清掉刚播种的数据。标记由 `principalKey(initialSnapshot)` 算出，跨标签页监听照常工作。不提供时与现在一样；`describe` 失败、重试和 401 的处理都不变。

### 5.4 优先级和过期

| 场景                               | 结果                                                                                 |
| ---------------------------------- | ------------------------------------------------------------------------------------ |
| 第一次加载                         | 注入值覆盖缓存                                                                       |
| 刷新、`location.replace`           | 只用 `constants`；状态走缓存和查询                                                   |
| 窗口隐藏后重新显示                 | 页面还在，不涉及注入                                                                 |
| 窗口销毁后重建                     | 新的浏览上下文，新脚本，等同第一次加载                                               |
| 建窗口后、监听注册前设置被改       | 先显示旧值；监听注册后重读纠正。语言不同时重载一次，重载后不再用注入值，所以不会循环 |
| 注入时权限集合变化                 | 第 1 步清掉旧缓存，第 2–4 步写入新值                                                 |
| `usage_notice_required` 为 `false` | 查询本来就把 `false` 当最终值；后端从同一个已提交配置算出，等于提前读了一次          |

### 5.5 配套修改

这两处不改，注入的效果会打折或变差，所以是必要部分：

- `use-window-maximized.ts` 改用 `useQuery`，`placeholderData: false`。它是首屏路径上的挂起点，窗口更早显示后空白会更明显。代价是以最大化状态恢复的窗口，标题栏可能有一帧按未最大化显示。
- 首次引导页的勾选框和按钮现在在 `status.isFetching` 时禁用，改为 `isPending`。否则后台重读会让已显示的内容闪成禁用。后端已拒绝过期版本的同意。

### 5.6 顺带修复的启动问题

用户确认一起做，都不依赖注入，WebUI 同样受益：

- **浅深色模式**：缓存上次的设置，首帧就用它，不再先跟随系统。
- **自定义 CSS**：缓存上次注入的最终样式（含编译好的预设），首帧前插入；读到保存的状态后整体替换。
- **仪表盘**：配置读完前用本地镜像显示组件，此时仍不可编辑；只有读取失败才显示错误卡片。流量数据的 provider 保持同一棵树，否则配置到达时所有组件会重新挂载。

三份缓存都随身份变化清除。

## 6. 安全边界

- 内容标准：不含凭据、自由格式 URL、浏览或连接目标、本机路径、主机网络接口。资源表的 `sensitive: false` 只是必要条件，例如连接快照和 `remote.*` 的查询也标为非敏感，但不能注入。
- 本次各项已逐字段核对，不含上述内容。设置里有代理绕过列表、局域网白名单和 STUN 主机名，它们是用户自己的配置，`get_app_settings` 本来就返回。`ApplicationSettings` 是现有的无 secret 视图，新增配置字段不分类就无法编译。
- 页面里的脚本本来就能用 owner 身份通过 IPC 读到同样的数据，注入不扩大同源脚本的权限。新增的暴露面只有外部源和子 frame，由 §4.3 的检查挡住。
- 不记录脚本内容，日志只写错误和窗口标签。

## 7. 测试

后端：

- `describe` 与经注册表派发 `rpc_describe` 的结果一致（同一窗口标签，不需要真实窗口）。
- 穷举解构 `WindowBoot` 的字段（不写 `..`），逐个对应命令，断言非 `sensitive` 且不属于 `remote`。新增字段不登记就编译失败。
- 脚本在真实 JS 引擎（boa）里求值：`'`、`"`、`\`、换行、`</script>`、U+2028/2029、`__proto__` 能原样还原；子 frame 和错误的源不写入。
- 应用源函数的各分支。
- portal 失败时强调色仍为未知；强调色未知时设置仍被注入。

前端（Vitest）：

- 路由表静态引用的 `consts.ts` 在导入时不写语言缓存。整张路由表由真实窗口验证，因为 Vitest 里不做代码分割。
- `state` 只在第一次加载返回，`constants` 每次都返回；sessionStorage 抛错时不使用状态。
- 权限标记不存在时执行 `applyWindowBoot()`：旧缓存被清，注入的设置、语言、配色仍在。`localStorage` 不可写时同样成立，且不抛错。
- gate 有 `initialSnapshot` 时同步渲染 children，且不调用 `describe`；没有时现有用例全部通过。
- 监听注册后重读设置由真实窗口的 RPC 日志验证。
- 浅深色模式和自定义 CSS 的缓存能还原，写入失败时不留旧值；配置读完前仪表盘组件已显示，读完后原地更新。
- 最大化状态未返回时组件不挂起；首次引导页后台重读时按钮不禁用。

真实窗口（隔离环境，前后对比，同一负载下各跑至少 3 次）：

- 主窗口在 ready 之前没有 `rpc_describe`、`get_usage_notice_required` 请求。
- ready 上报时主布局已挂载。
- 设置为 `ja`、语言缓存为 `en`：没有整页重载。
- 首次引导窗口第一帧就有状态，没有加载图标。
- 页面刷新后正常，且读到的是新设置。
- 托盘菜单首次弹出时，记录 TUN 和模式按钮的跳变时长。

Windows 和 macOS 本机无法运行。合并前需要在真机确认：注入生效（源匹配）、最大化或全屏恢复时的标题栏、macOS 后台线程读取强调色。未确认的要在 PR 里标明。

## 8. 实现后实测

与 §2 相同的隔离环境，两个 debug 构建交替各跑 3 次。

| 从建窗口起（ms）                              | 改动前             | 改动后           |
| --------------------------------------------- | ------------------ | ---------------- |
| 窗口显示                                      | 875 / 1179 / 1114  | 852 / 1554 / 881 |
| 主布局挂载                                    | 1038 / 1447 / 1493 | 856 / 1555 / 896 |
| **显示后没有主布局的时间**                    | 163 / 268 / 380    | 4 / 1 / 15       |
| 语言缓存过期时，正确语言的窗口显示（各 1 次） | 3928（重载一次）   | 731（不重载）    |

- 改动后主窗口没有 `rpc_describe` 和 `get_usage_notice_required` 请求；`get_app_settings` 在显示之后由监听注册触发重读。
- 首次引导窗口第一次渲染就有状态，`get_first_run_status` 只作为后台重读发出。
- 未实测：Windows、macOS、webview 托盘菜单的跳变时长、真实窗口内的手动刷新（由单元测试覆盖）。

## 附录 A：其他发现，本次不改

- CSS 编辑器在内容加载完之前按 Ctrl+S 会保存空内容（读代码得出，未复现）。
- 应用没有限制 webview 导航到外部源（`on_navigation`）。
- 开发模式从 unpkg 加载 react-scan，它在主 frame 里运行，能读到注入数据。

## 附录 B：评审处置

评审模型：Antigravity Ultra 的 `gemini-4-neon` 和 `gemini-4-carbon`。

| 发现                                          | 级别 | 处置                         |
| --------------------------------------------- | ---- | ---------------------------- |
| 模块级消息让语言在 `applyWindowBoot` 之前定下 | 阻塞 | 采纳，§5.2                   |
| 存储不可写时重复核对身份会清掉播种数据        | 阻塞 | 采纳，§5.3                   |
| 离线时设置重读被暂停                          | 阻塞 | 采纳，§5.2                   |
| 单引号字面量会破坏脚本，并造成越权执行        | 阻塞 | 采纳，§4.3                   |
| 应用源的推导有多处陷阱                        | 应改 | 采纳，§4.3                   |
| `sensitive` 不是充分的安全标准                | 应改 | 采纳，§6、§7                 |
| 注册表应早于窗口管理器，依赖应显式注入        | 应改 | 采纳，§4.2                   |
| portal 超时会用默认配色盖掉缓存               | 应改 | 采纳，§4.4                   |
| `describe` 两处实现、绑定类型、测试设计       | 应改 | 采纳，§4.1、§5.2、§7         |
| 首次引导页在重读时禁用                        | 应改 | 采纳，§5.5                   |
| 托盘菜单 TUN 和模式跳变                       | 建议 | 记录取舍，不注入，§3.3       |
| 预先缓存命令表                                | 建议 | 暂不采纳，先测量，§4.1       |
| `is_appimage` 不满足纳入规则                  | 建议 | 标为例外，用户决定保留，§3.2 |
