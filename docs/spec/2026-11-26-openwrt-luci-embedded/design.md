# OpenWrt 26 支持与 LuCI 内嵌全屏应用模式（POC/MVP）技术设计方案

**日期：** 2026-11-26  
**状态：** `Approved (v3)`（已完成两轮独立交叉对抗审查：Round 1 Opus 5.5 `46/100` × Neon `54/100` → Round 2 Opus 5.5 `78/100 Approve with Minor Revisions` × Neon `78/100 Approve with Minor Revisions`；全部剩余 P0/P1/P2 已于 v3 闭环）  
**分支与基线：** `feat/openwrt-luci-embedded`（基于 `t3/openwrt-design-roadmap @ 93aa6ddc9` 独立拉出）  
**关联文档：**

- 前序基础方案：[docs/spec/2026-11-25-openwrt-adaptation/design.md](../2026-11-25-openwrt-adaptation/design.md)
- 路线图与产品定义：[docs/design/openwrt-roadmap.md](../../design/openwrt-roadmap.md)、[docs/design/openwrt-mvp.md](../../design/openwrt-mvp.md)
- 开发与架构规范：[docs/development/architecture.md](../../development/architecture.md)、[rpc.md](../../development/rpc.md)、[frontend-platform.md](../../development/frontend-platform.md)、[frontend-packages.md](../../development/frontend-packages.md)、[backend-packages.md](../../development/backend-packages.md)

---

## 1. 背景、痛点与 MVP 边界

### 1.1 现状痛点（基于 `t3/openwrt-design-roadmap @ 93aa6ddc9` 实码核实）

1. **独立 WebUI 模式权限过低且首次使用门槛高**：
   - 独立 WebUI（`https://<router>:7899`）直接暴露在 LAN TCP 端口，受 `OPENWRT_HTTP_ALLOWLIST`（`backend/nyanpasu-openwrt/src/http_policy.rs`）与 `Role::Operator` 双重约束，屏蔽了全部 `system:write`（`patch_clash_system_config`、`restart_sidecar`、`change_clash_core`、`stop_core`、`patch_system_settings`、`patch_runtime_access`、`retry_configuration_runtime`）、完整 `system:read` 诊断、4 个敏感配置读（`get_app_config`/`get_clash_config`/`get_clash_info`/`clash_api_get_configs`）以及 `clear_core_logs`，且必须先下载并手动信任自签名根 CA。
2. **在 LuCI 中手写表单成本过高**：
   - 为弥补独立 WebUI 权限不足而在 LuCI 堆砌重复管理表单会形成双前端维护负担。
3. **OpenWrt 26（`snapshots` / 下一代 `apk` 发行线）尚未纳入**：
   - `scripts/src/openwrt/matrix.ts` 当前仅支持 `'24.10' | '25.12'`，且 SDK URL 与 `.github/workflows/deps-build-openwrt.yaml:136-170` 重复硬编码在 `24.10.1` / `25.12.0`。

### 1.2 本方案目标（POC/MVP）

1. **提供 LuCI 内嵌全屏应用模式（Embedded Mode）**：
   - 将 Nyanpasu React 前端静态包（预压缩 `.gz`）与 LuCI 深度集成，复用同一份 `nyanpasu-webui` 资产包（零 Flash 双份冗余）。
   - 在 LuCI Overview 页提供醒目按钮 **「Open Clash Nyanpasu」**：点击后在当前 LuCI 页面内打开一个**同源全屏 Overlay Dialog（内嵌同源 `<iframe>`）**运行完整 Nyanpasu React 前端，右上角提供**桌面风格的 Window Control 关闭按钮**（点击即关闭弹窗并释放 iframe 内存，预留未来最小化/缩放扩展位）。
   - 在 `@nyanpasu/rpc` 中封装 **`LuciRpcTransport`**（iframe 在自有 JS Realm 内直接 `fetch('/ubus')`），由 **LuCI 承接认证、会话与 `acl.d` 权限边界**；后端由不启动 Tokio 运行时的同步 `/usr/libexec/rpcd/nyanpasu` 经原位降权（UID/GID `650`）与 `nyanpasu-rpc-wire` 直连 `/tmp/nyanpasu/run/rpc.sock`，向内嵌前端安全放权绝大多数应用能力（含 `system:*`、`settings:*`、核心管理、敏感配置读、`clear_core_logs`、完整 `profile`/`proxy`/`traffic`）。
   - **默认关闭独立 LAN `:7899` 端口**（零额外开放端口、零 CA 手动安装门槛），独立 LAN HTTPS WebUI 保留为可选按需开启功能。
2. **完整支持 OpenWrt 26（与 24.10 `opkg`、25.12 `apk` 并行，作为独立 PR 1 交付）**：
   - 建立单一事实源的发行版/SDK 清单，支持 `24.10`（`opkg`）、`25.12`（`apk`）与 `26`（`snapshots` / 未来 `26.xx` 正式版 `apk`），修正 `aarch64` 零 AES 检查与 `apk upgrade` 升级脚本回归。

### 1.3 明确范围裁剪（POC/MVP 与后续 Phase B 边界）

为保证 MVP 简洁、无死锁、无安全回退，明确边界如下：

- **MVP 保留在 LuCI 原生页面的极简宿主控制**（避免冷启动死锁与回归）：
  - **Overview 页**：Daemon 运行态、`uci enabled` 启停开关（修复当前 `nyanpasu.config` 默认 `enabled='0'` 导致 `service_start` 空转问题）、Start/Stop/Restart/Autostart、Core/Geodata/WebUI 资产就绪状态、紧急 `net_cleanup` 按钮、以及 **「Open Clash Nyanpasu」全屏弹窗入口**；当 `:7899` 关闭时折叠旧版 3 步 LAN HTTPS 卡片。
  - **极简 Host Bootstrap 折叠区（或保留精简 System 宿主项）**：`core_bin`、`geodata_dir`、`traffic_db`、`scripts_enabled`、`announced_host`、`allow_insecure_http_embed`（均为 `nyanpasu-server` 无权改写的 root/UCI 引导参数）。
  - **MVP 阶段保留 `access.js`（远程访问/Token）与 `network.js`（`nyanpasu-netd` 透明代理）**：
    - `remote:*` 命令在 MVP **不纳入 `OPENWRT_LUCI_RPC_COMMANDS`**，继续由 `rpcd.rs` 现有已校验的专用包装方法与 `access.js` 承接，并同步在服务端落地 `OpenWrtRemoteAccessPolicy` 形成纵深防御；待后续补齐 `Settings → Remote Access` 的桌面按钮门控后再迁入内嵌前端。
    - `network.js` 保留至 React 前端支持 `nyanpasu-netd` OpenWrt 专属参数（`dns_mode`、`block_dot_853`、MAC/IP/端口 ACL）后再收敛。
- **MVP 明确延后至 Phase B 的两项状态流能力**：
  - **应用/服务有状态日志会话（`open_log_session` / `query_logs` / `close_log_session`）**：因 `LocalServer`（`backend/nyanpasu-rpc/src/local/server.rs:749-767`）在连接断开时立即关闭该连接打开的日志会话，短生命周期 exec 插件会导致 `use-file-logs.ts` 反复触发 `session_expired` 重试。MVP 阶段从 `OPENWRT_LUCI_RPC_COMMANDS` 明确排除这 3 条命令，并在 `nyanpasu-rpcd` 中对 `rpc_describe` 返回做后置过滤（将不在白名单内的命令置为 `allowed: false`），同时在 `use-file-logs.ts` 显式映射传输级 `kind === 'unsupported'` 停止重试并在 `logs/index.tsx:430-432` 按 `canCall('open_log_session')` 门控 `<FileLogs>`；保留无状态的 `query_core_logs` / `get_core_log` / `clear_core_logs` / `list_log_files` 正常工作。Phase B 升级为常驻 `ubus` 桥接进程后即可恢复长连接会话。
  - **实时连接详情流（Connections / Topology 页面 `connection-details`）**：因 `ClashConnectionDetails`（`backend/nyanpasu-core/src/clash/ws.rs:52-58,958-966`）为按需推送且单帧可达数百 KB~数 MB，MVP 阶段在 `bridge === 'luci'` 下不开启连接详情轮询（`createConnectionDetailsTransport` 返回明确不可用状态，保留仪表盘 `get_clash_ws_snapshot` 摘要图表）；Phase B 按需补充。
- **强制 HTTPS LuCI（客户端 + 服务端双侧门禁）**：
  - 经 `LocalSocket` 返回的数据包含未脱敏订阅链接、Profile YAML 与 `get_app_config`，且 `crypto.randomUUID()` / `navigator.clipboard` 依赖浏览器安全上下文（Secure Context）。因此 **MVP 默认要求通过 HTTPS 访问 LuCI 才允许打开全屏内嵌应用**（`overview.js` 按钮与 `nyanpasu_app.uc` 文档端点**双侧强校验**，明文 HTTP 直接返回 `403` / 置灰提示；仅当 UCI 显式配置 `option allow_insecure_http_embed '1'` 时允许本地开发/容器实验开放，且同步补齐 `randomUuid()` 与剪贴板非安全上下文降级以防崩溃）。

---

## 2. 总体架构、数据流与安全模型

```text
┌────────────────────────────────────────────────────────────────────────────────┐
│                      管理员浏览器（默认双侧强校验 HTTPS LuCI）                    │
│  ┌──────────────────────────────────────────────────────────────────────────┐  │
│  │ LuCI 原生宿主页（/cgi-bin/luci/admin/services/nyanpasu/overview）          │  │
│  │  • Daemon / UCI enabled / Start-Stop-Restart / Autostart / net_cleanup   │  │
│  │  • [ Open Clash Nyanpasu ] 按钮（仅 write ACL + HTTPS + Daemon Running）  │  │
│  │  ┌────────────────────────────────────────────────────────────────────┐  │  │
│  │  │ 全屏 Overlay Dialog（fixed inset-0 z-[99999]，8s 未 mounted 显关闭） │  │  │
│  │  │  ┌──────────────────────────────────────────────────────────────┐  │  │  │
│  │  │  │ 同源 <iframe>                                                 │  │  │  │
│  │  │  │  • 文档(1次): GET /cgi-bin/luci/admin/services/nyanpasu/app  │  │  │  │
│  │  │  │    ?host=luci&nonce=<hex>（write ACL + HTTPS + 严格 CSP；     │  │  │  │
│  │  │  │    剥离 <base href="/"> 并将 ./ 资产重写至 /cgi-bin/nyanpasu-ui/）│  │  │
│  │  │  │  • 静态块: GET /cgi-bin/nyanpasu-ui/assets/*.js (直出 .gz +   │  │  │  │
│  │  │  │    immutable 缓存，零 dispatcher.uc / 零 ubus 竞争)           │  │  │  │
│  │  │  │  • 宿主通信: 仅 postMessage ({hello, init, mounted, close,   │  │  │  │
│  │  │  │    sessionExpired}，带 nonce + source + origin 校验)         │  │  │  │
│  │  │  │  • RPC: iframe 自身 Realm 内 fetch('/ubus') + sid 参数        │  │  │  │
│  │  │  │  • 窗口控制: EmbedHostAdapter -> WindowControl 桌面风关闭按钮  │  │  │  │
│  │  │  └──────────────────────────┬───────────────────────────────────┘  │  │  │
│  │  └─────────────────────────────┼──────────────────────────────────────┘  │  │
│  └────────────────────────────────┼─────────────────────────────────────────┘  │
└───────────────────────────────────┼────────────────────────────────────────────┘
                                    │ 1. 文档(1次): /cgi-bin/luci/admin/services/nyanpasu/app
                                    │ 2. 静态(.gz): /cgi-bin/nyanpasu-ui/* (零 ubus CGI)
                                    │ 3. RPC: POST /ubus (uhttpd-mod-ubus 非阻塞 uloop)
                                    ▼
┌────────────────────────────────────────────────────────────────────────────────┐
│                      OpenWrt uhttpd + rpcd（安全与 ACL 边界）                   │
│  /usr/share/rpcd/acl.d/luci-app-nyanpasu.json                                  │
│   • read ACL:  service_status / core_status / remote_status / tls_info /       │
│                net_diagnostics / list_local_networks（绝不含 rpc_call）         │
│   • write ACL: service_* / net_cleanup / 现有 remote 校验包装方法 /             │
│                rpc_call / rpc_chunk_{begin,append,commit} / rpc_response_read  │
│                   │                                                            │
│                   ▼                                                            │
│  /usr/libexec/rpcd/nyanpasu（静态无 AES musl，零 Tokio 运行时，阻塞 UnixStream） │
│   • 剥离 uhttpd 注入的 ubus_rpc_session（仅算 sha256 绑定分片归属，绝不转发）    │
│   • 严格校验 method ∈ OPENWRT_LUCI_RPC_COMMANDS；并对 rpc_describe 结果后置过滤  │
│   • 先原位降权 setgroups(0)+setgid(650)+setuid(650)，再碰任何 tmpfs 文件或连接  │
│   • 透明处理大请求分片（>36 KiB UTF-8 base64）与大响应分片（>512 KiB tmpfs）    │
│   • 同步编码 nyanpasu-rpc-wire::Frame (Hello→Accept→Request→Response), 25s超时 │
└───────────────────┬────────────────────────────────────────────────────────────┘
                    │ Unix Domain Socket (/tmp/nyanpasu/run/rpc.sock)
                    │ SO_PEERCRED 同 UID (650) -> Principal::LocalSocket (Owner)
                    ▼
┌────────────────────────────────────────────────────────────────────────────────┐
│              nyanpasu-server (uid=650, gid=650, 零 Linux capabilities)         │
│  UnifiedRpc (RpcTarget::Local) -> Authority::offers / admit                    │
│   • HostTransportPolicy 保持不变（仅约束 HTTP，不破坏 CLI 与 rpcd 既有包装器）   │
│   • 服务端注入 foundation 层 OpenWrtRemoteAccessPolicy（覆盖 config 与 grant）  │
│   • 保留宿主机安全不变量：RefuseElevation / PathClass tmpfs / 禁 External /     │
│     默认禁脚本 / LocalSocket 常开 / 冷启动默认 http.enabled = false             │
└────────────────────────────────────────────────────────────────────────────────┘
```

### 2.1 安全模型与已知风险的显式契约

1. **同源 `<iframe>` 的 XSS 威胁模型与缓解（明确边界，不做虚假隔离声明）**：
   - 同源 `<iframe>` 提供 **CSS / DOM / 路由 / 内存生命周期隔离**，**不是**抵御同源 XSS 的安全沙箱：一旦内嵌 SPA 发生 XSS，攻击者与 LuCI 处于同一 Origin，等价于获得当前已登录管理员的 LuCI 会话权限。
   - **强制缓解措施**：
     1. 由认证后的 LuCI `write` ACL 文档端点下发严格 CSP：`default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; worker-src 'self' blob:; connect-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'self'`。
     2. 移除 `frontend/nyanpasu/index.html:13-33` 中的内联 `window.matchMedia` polyfill `<script>`（现代目标 `edge>=109, safari>=15` 均原生支持 `MediaQueryList.addEventListener`），并在 PR 4 构建测试中断言最终产出的 `index.html`（含 `@vitejs/plugin-legacy` 产物）**零内联 `<script>` 标签**，杜绝 `'unsafe-inline'` 与 `'unsafe-eval'`。
     3. 实施前逐一审计既有 `dangerouslySetInnerHTML` 落点（`frontend/nyanpasu/src/pages/(main)/main/logs/_modules/log-json.tsx:37`、`settings/_modules/changelog-markdown.tsx:43`、`system-service-ctrl.tsx:147,417`），确保远端订阅/日志/SNI 数据经严格转义或净化。
2. **封闭白名单与服务端纵深防御（不破坏 `nyanpasu-cli` 与 `access.js`）**：
   - **保持 `HostTransportPolicy` 现有语义不变**（`HttpAllowlist` 仅约束 `RpcTarget::Http`，对 `RpcTarget::Local` 返回 `true`），以免切断 `nyanpasu-cli` 及 `rpcd.rs:536-668` 现有已校验的 `remote:*` 包装器（`access.js` 依赖它们）。
   - **单一规范常量名 `OPENWRT_LUCI_RPC_COMMANDS`**（定义于 `backend/nyanpasu-openwrt/src/luci_policy.rs`，由单测根据 `RESOURCES` 派生钉死）：
     - 精确集合 = 全部 `RpcTarget::Local` 命令 **减去** `remote.*`（12 条）**减去** 3 条有状态日志会话命令（`open_log_session`、`query_logs`、`close_log_session`）**减去** `status_service`（OpenWrt 运行于 `ServiceHostManagement::Absent`，排除它可避免 `settings-navigate.tsx:110` 渲染无效的桌面 systemd 服务页，同时保留 `get_service_status_summary`）。
     - 单测明文断言 **`OPENWRT_LUCI_RPC_COMMANDS` 必须包含 `rpc_describe`**，且禁止包含任何 `remote.*` / `open_log_session` / `query_logs` / `close_log_session` / `status_service`。
   - **`rpc_describe` 后置过滤**：`nyanpasu-rpcd` 的 `rpc_call` 拦截所有不在 `OPENWRT_LUCI_RPC_COMMANDS` 中的方法返回 `unsupported`；同时当 `method == "rpc_describe"` 时，将返回 JSON `commands[]` 中所有不在 `OPENWRT_LUCI_RPC_COMMANDS` 的条目标记为 `allowed: false`，保证前端 `useCapabilities().canCall(...)` 与后端 `rpcd` 准入 **100% 严格一致**！
   - **服务端 `OpenWrtRemoteAccessPolicy`（foundation 层值类型）**：在 `nyanpasu-config` / `nyanpasu-contracts` 定义值类型策略（扩展既有 `nyanpasu_contracts::auth::RemoteAuthPolicy` 并配对 `RemoteAccessConfigPolicy`，**绝不让 `nyanpasu-openwrt` 依赖 `nyanpasu-core`**），由 `nyanpasu-server` 同时注入 `self.inner.remote_access`（`set_remote_access` 拒绝 `HttpListen::Any`、`HttpTls::None`、`HttpAuthentication::Optional`、`local_socket.enabled == false`）与 `self.inner.remote_auth`（拒绝 `Role::Admin` 及自定义 Grant），无论调用来自 CLI、`rpcd` 还是未来内嵌 UI 均统一生效。
   - **冷启动默认关闭 `:7899`**：`HostProfile::OpenWrt` 下 `bootstrap.rs` 默认种子 `remote_access.http.enabled = false`（仍自动探测并预填 `lan_allow` 供用户在 LuCI Access 页一键启用），同步更新 `bootstrap.rs` 单测；无 LuCI 场景亦可通过 `nyanpasu-cli` 一键开启。
3. **纯 `postMessage` 握手 + 本 Realm `fetch('/ubus')`（零跨 Realm 引用）**：
   - 彻底废弃 `window.parent.__NYANPASU_LUCI_HOST__`。
   - 弹窗打开时生成一次性随机 `nonce`（128-bit hex）拼入 iframe URL（`/cgi-bin/luci/admin/services/nyanpasu/app?host=luci&nonce=<hex>`）：
     1. **握手阶段（React 挂载/发起 `rpc_describe` 前）**：iframe 向 `window.parent` 发送 `{ type: 'nyanpasu:hello', version: 1, nonce }`；父窗口严格校验 `event.source === iframe.contentWindow && event.origin === window.location.origin && event.data.nonce === activeNonce` 后回发 `{ type: 'nyanpasu:init', version: 1, nonce, sid: L.env.sessionid }`。
     2. **挂载确认阶段**：React 根组件渲染完成后发送 `{ type: 'nyanpasu:mounted', version: 1, nonce }`，取消父窗口的 **8 秒逃生关闭按钮**计时器（超时仅在遮罩右上角浮现 LuCI 原生逃生关闭按钮，**绝不自动关窗**）。
     3. **运行时控制**：`{ type: 'nyanpasu:close', version: 1, nonce }`（关闭弹窗）与 `{ type: 'nyanpasu:sessionExpired', version: 1, nonce }`（关闭弹窗并跳转 LuCI 登录）。
   - iframe 在自身 JS Realm 内直接 `fetch('/ubus', ...)`（JSON-RPC 参数携带 `sid`，天然免疫 CSRF，且避免跨 Realm `instanceof Error` / TanStack `isPlainObject` 失效、父 Realm 内存泄漏及隐藏登录弹窗问题）。
4. **审计归因与空闲会话超时**：
   - 所有经 `nyanpasu-rpcd` 发往 `LocalSocket` 的请求在 `nyanpasu-server` 审计日志中归因为 `local_socket:650`，LuCI `write` ACL 等价于宿主机应用管理员；`nyanpasu-rpcd` 仅用 `sha256(ubus_rpc_session)[..16]` 绑定分片文件，绝不向日志或下游输出明文 `sid`。
   - 标签页不可见（`document.hidden === true`）时强制暂停全部轮询，让 LuCI 原生空闲会话超时在后台标签页正常生效。

---

## 3. 后端详细设计（`nyanpasu-rpc` + `nyanpasu-openwrt` + `nyanpasu-server`）

### 3.1 `RpcTarget::Local` 显式命令清单（精确核对 `generated.rs`）

基于 `backend/nyanpasu-rpc-protocol/src/permission/generated.rs` 全量精确核算：

- 现有 `RpcTarget::Http`：**124 条命令**；现有 `RpcTarget::Local`：**56 条命令**（`permission/mod.rs:384-451`）。
- `Http` 有而 `Local` 无：**83 条命令** + **8 条事件** + **2 条路由**。

1. **新增暴露至 `RpcTarget::Local` 的 68 条传输中立命令**（`56 + 68 = 124`，`68 + 15 = 83` 精确闭环）：
   - **`proxy`（10 条）**：`clash_api_flush_dns_cache`、`clash_api_flush_fake_ip_cache`、`clash_api_query_dns`、`clear_proxy_fixed`、`get_proxy_group_icons`（`sensitive`）、`mutate_proxies`、`clash_api_get_providers_proxies`、`clash_api_healthcheck_proxy_provider`、`clash_api_get_providers_rules`、`clash_api_get_rules`。
   - **`profile`（27 条）**：`save_profile_file`、`create_profile_folder`、`create_proxy_group_folder`、`set_profile_layout`、`set_proxy_group_layout`、`clash_api_update_providers_rules`、`update_proxy_provider`、`get_postprocessing_output`（`sensitive`）、`get_runtime_config`（`sensitive`）、`get_runtime_exists`、`get_runtime_yaml`（`sensitive`）、`inspect_applied_runtime`（`sensitive`）、`inspect_runtime`（`sensitive`）、`inspect_runtime_node`（`sensitive`）、`enhance_profiles`、`patch_profile_metadata`、`patch_remote_profile_options`、`reorder_profile`、`reorder_profiles_by_list`、`replace_profile_definition`、`set_global_transforms`、`set_profile_valid_fields`、`get_profile_sync_logs`（`sensitive`）、`get_profile_sync_runs`（`sensitive`）、`get_profile_sync_runs_summary`、`get_profile_sync_status`（`sensitive`）、`get_profile_sync_status_summary`。
   - **`settings`（10 条）**：`get_app_config`（`sensitive`）、`clash_api_get_configs`（`sensitive`）、`clash_api_get_settings`、`get_clash_config`（`sensitive`）、`get_clash_info`（`sensitive`）、`patch_clash_config`、`patch_runtime_overrides`、`probe_direct_egress`、`clear_storage`、`get_all_storage_items`（`sensitive`）。
   - **`logs`（5 条）**：`query_logs_summary`、`get_core_log`（`sensitive`）、`get_core_log_status`（`sensitive`）、`get_core_log_status_summary`、`query_core_logs_summary`。
   - **`system`（9 条）**：`get_config_features`、`get_ip_lookup_providers`、`is_appimage`、`is_portable`、`patch_runtime_access`、`get_service_status_summary`、`status_service`（`sensitive`，仅供 `Local`/CLI，不纳入 `OPENWRT_LUCI_RPC_COMMANDS`）、`retry_configuration_effect`、`retry_configuration_runtime`。
   - **`traffic`（7 条）**：`clear_clash_ws_history`、`get_clash_ws_snapshot`、`query_traffic_closed_connections`、`set_clash_ws_recording`、`query_traffic_report`、`query_traffic_usage`、`query_traffic_usage_by_keys`。
2. **明确保持不暴露至 `RpcTarget::Local` 的 15 条 HTTP-only 命令**：
   - `get_core_dir`、`inspect_updater`、`inspect_updater_summary`、`fetch_latest_core_versions`、`get_core_agent_skills`、`get_core_agent_skills_summary`、`set_tray_icon_from_bytes`、`set_widget_icon_from_bytes`、`is_tray_icon_set`、`is_widget_icon_set`、`get_system_accent_color`、`get_hotkeys`、`get_hotkey_functions`、`get_service_install_prompt`、`report_frontend_events`。
3. **同步更新基线与测试**：
   - 逐条标注 `expose = [http, local]`；运行 `export_rpc_resource_table`、`export_capability_inventory`、`pnpm run generate:bindings`；更新 `permission/mod.rs`（`local.len() == 124`）、`permission_baseline/mapping.rs`、`permission-mapping.txt`、`permission-mapping-report.txt`、`permission-baseline.txt` 与 `permission-baseline-not-windows.txt`。

### 3.2 同步 `nyanpasu-rpcd` 与对称大包分片协议

1. **无 Tokio 运行时的同步 `UnixStream` 直连**：
   - `backend/nyanpasu-openwrt/Cargo.toml` 依赖 `nyanpasu-rpc-wire = { path = '../nyanpasu-rpc-wire', default-features = false }`（**不启用 `local-client`**；`nyanpasu-rpcd` 进程内**绝不构建 Tokio 运行时**，避免每调用 epoll 启动开销，并设 stripped 二进制体积基线门禁）。
   - 复用 `nyanpasu_rpc_wire::frame::{encode, decode, Frame}`，在 `nyanpasu-openwrt/src/rpcd_client.rs` 通过阻塞 `std::os::unix::net::UnixStream` 完成真实线协议交互 **`Hello` → `Accept` → `Request` → `Response`**（`backend/nyanpasu-rpc-wire/src/frame.rs:114-140`），设置 `read_timeout = 25s`、`write_timeout = 10s`（严格小于典型 30s 超时）。
   - **降权铁律**：一切涉及应用 RPC 或暂存文件的分支，**必须先执行 `dropper.drop_to(650, 650)` 并校验 `geteuid() == 650 && getegid() == 650`**，之后才触碰 `/tmp/nyanpasu/run/` 或连接 `rpc.sock`。
2. **不透明 UTF-8 JSON 字符串封装（彻底规避 `blobmsg` 膨胀与 `json-c` 深度限制）**：
   - `read` ACL 保留原有全部 6 个只读方法（`service_status`、`core_status`、`remote_status`、`tls_info`、`net_diagnostics`、`list_local_networks`）。
   - `write` ACL 新增 5 个方法（均为标量顶层字段）：
     - `rpc_call`: `{ "method": "string", "params_json": "string" }`
     - `rpc_chunk_begin`: `{ "method": "string", "total_bytes": 0 }`
     - `rpc_chunk_append`: `{ "upload_id": "string", "seq": 0, "data_b64": "string" }`
     - `rpc_chunk_commit`: `{ "upload_id": "string" }`
     - `rpc_response_read`: `{ "response_id": "string", "offset": 0, "length": 0 }`
   - 剥离 `uhttpd-mod-ubus` 注入的 `ubus_rpc_session` 计算 `session_tag = sha256(sid)[..16]` 校验分片归属，绝不转发或写入日志。
3. **对称 UTF-8 字节级 + Base64 双向分片（64 KiB POST & 1 MiB 响应双闭环）**：
   - **请求侧**：前端计算 `utf8 = new TextEncoder().encode(JSON.stringify(params))`：
     - `utf8.byteLength <= 36 * 1024` 且外层 `/ubus` JSON body `< 52 KiB` → 直接单次 `rpc_call(method, paramsJson)`（单测显式验证最坏 `\"`/控制字符转义下 52 KiB 外层体在 `libubox` 重新序列化后仍安全低于 `MAX_STDIN_BYTES = 64 KiB`）。
     - 否则走分片：`rpc_chunk_begin(method, utf8.byteLength)` → 每片 `<= 32 KiB` 原始字节转 Base64（`<= 43 KiB` ASCII，无代理对截断、无转义膨胀）依次 `rpc_chunk_append(upload_id, seq, data_b64)` → `rpc_chunk_commit(upload_id)`。
   - **响应侧**：`nyanpasu-rpcd` 收到完整 `result_json`（≤ 4 MiB）：
     - `result_json.len() <= 512 * 1024` → 直接返回 `{ "ok": true, "result_json": "..." }`。
     - `> 512 * 1024` → 落盘 `/tmp/nyanpasu/run/luci-blobs/<id>` 返回 `{ "ok": true, "response_id": "<id>", "total_bytes": N }`；前端按 `384 KiB` 字节步长循环 `rpc_response_read(response_id, offset, length)`（返 `data_b64` + `eof`）重组后解码。
   - **tmpfs 安全与清理（统一 60s TTL）**：`/tmp/nyanpasu/run/luci-blobs/`（`0700 nyanpasu:nyanpasu`），`O_NOFOLLOW | O_CREAT | O_EXCL` + `0600`、128-bit CSPRNG ID、`session_tag` 绑定、`flock` 防并发写竞争、单文件 ≤ 4 MiB、最大并发 8 文件、全局总字节 ≤ 16 MiB、**统一 TTL = 60s**（上传与响应共用同一清理策略，读完/提交/出错立即 `unlink`）。
4. **超时与长耗时命令契约**：
   - 明确记录可能超过 25s 的命令（`update_profile` 远端大订阅拉取、`change_clash_core`、`clash_api_healthcheck_proxy_provider`、`clash_api_get_group_delay`）：当触发 25s 客户端超时或 `UBUS_STATUS_TIMEOUT (7)` 时，前端映射为 `RpcFailure`（`kind: 'timeout'` / outcome unknown）并触发 `listenResync()`，**绝不静默重试 mutation**。

---

## 4. LuCI 静态 `.gz` 资产托管与全屏弹窗设计

### 4.1 单一前端包兼容 Desktop Tauri / 独立 WebUI / LuCI 内嵌（无 `<base>` SVG 破坏！）

1. **Vite 构建（`frontend/nyanpasu/vite.config.ts`）**：
   - 保持 `base: './'` + 构建期 `transformIndexHtml` 注入 `<base href="/" />`（确保 Tauri `/editor`、`/tray-menu` 与独立 `nyanpasu-server` 深层路由刷新 100% 根路径解析，同时 PR 4 在 WebKitGTK/WKWebView 验证图表 SVG 渐变零异常）。
   - `precompressGzipPlugin` 在 `NYANPASU_WEBUI_GZIP=only` 模式下 **豁免 `index.html` 不删除原文件**（`index.html` ~1.2 KiB，`nyanpasu-server` `DirectoryAssets` 仍优先直出 `.gz`，零回归；总包体积仍 ~5.3 MiB）。
   - 移除 `frontend/nyanpasu/index.html:13-33` 的内联 `matchMedia` polyfill `<script>`，并在构建验证中断言最终 `index.html` 零内联 `<script>`。
2. **双端点分工（精确文档节点 + 零 `ubus` `.gz` CGI）**：
   - **端点 A — 受 `write` ACL + HTTPS 保护的精确文档节点**：
     - `menu.d` 注册精确节点 **`"admin/services/nyanpasu/app"`**（无 `title`、无需通配符 `*`，因 `MemoryHistory` 仅请求这一文档 URL），动作采用纯 ucode **`"type": "function"`**：
       ```json
       "admin/services/nyanpasu/app": {
         "action": {
           "type": "function",
           "module": "luci.nyanpasu_app",
           "function": "serve_document"
         },
         "depends": {
           "acl": ["luci-app-nyanpasu"]
         }
       }
       ```
     - `/usr/share/ucode/luci/nyanpasu_app.uc` 的 `serve_document()`：
       1. **显式 `write` ACL 校验**：校验 `!ctx.node.readonly` 且通过 `ubus.call('session', 'access', { scope: 'ubus', object: 'nyanpasu', function: 'rpc_call' })`，否则返回 `403 Forbidden`。
       2. **服务端 HTTPS 门禁**：校验 `getenv('HTTPS') == 'on'`（或显式 UCI `nyanpasu.main.allow_insecure_http_embed == '1'`），否则返回 `403 Forbidden`。
       3. 读取未压缩 `/usr/share/nyanpasu/webui/index.html`：**剥离 `<base href="/" />`**（避免破坏 `geography-view.tsx` 等 SVG `url(#...)` 文档内 IRI 引用！），并将文档中 `src="./` 与 `href="./` 重写为 `src="/cgi-bin/nyanpasu-ui/` 与 `href="/cgi-bin/nyanpasu-ui/`（因为 Vite 以 `base: './'` 构建，入口脚本位于 `/cgi-bin/nyanpasu-ui/assets/index-*.js` 后，所有动态 chunk、CSS `url(...)` 与 `new URL(..., import.meta.url)` Worker 均自动相对 `/cgi-bin/nyanpasu-ui/assets/` 正确解析，无需 `<base>` 标签！）。
       4. 输出 `Content-Type: text/html; charset=utf-8`、`Cache-Control: no-store`、`X-Content-Type-Options: nosniff`、`X-Frame-Options: SAMEORIGIN` 与 §2.1 严格 `Content-Security-Policy`。
   - **端点 B — 零 `ubus` 的极简静态 `.gz` CGI（`/www/cgi-bin/nyanpasu-ui`）**：
     - 绕开 `dispatcher.uc` 与 `ubus session.get`（规避 `uhttpd-mod-ucode` 并发共享 ubus FD 挂起漏洞）；需如实注明该 CGI 与 `/cgi-bin/luci` 共用 `uhttpd` `max_requests = 3` 池，**首次冷加载**（20–40 个分片）以并发 3 队列串行加载（PR 5 实测首载耗时），命中 `immutable` 缓存后**二次打开弹窗零 CGI 静态请求**。
     - 安全约束：读取 `PATH_INFO`（仅允许 `[A-Za-z0-9._/-]`，拒绝 `..`、空字节与 `index.html`）；校验 `realpath` 严格以带尾斜杠的 `/usr/share/nyanpasu/webui/` 为前缀；`.js`/`.mjs` 强制 `Content-Type: text/javascript; charset=utf-8`（防止 `nosniff` 拦截 Module Worker）；直出 `.gz` + `Content-Encoding: gzip` + `Vary: Accept-Encoding` + `ETag`/`304` + `Cache-Control: public, max-age=31536000, immutable`；客户端不支持 gzip 且无原文件时返回 `406`。
3. **包依赖**：`luci-app-nyanpasu` 声明 `LUCI_DEPENDS:=+nyanpasu +luci-base +nyanpasu-webui`，安装一步到位且共享 `/usr/share/nyanpasu/webui/`。

---

## 5. 前端平台抽象、Window Control 与 `LuciRpcTransport` 设计

### 5.1 `@nyanpasu/platform`：独立 `EmbedHostAdapter`（保全 `WindowAdapter` 语义）

1. **`Bridge` 扩展与文档同步**：
   - `export type Bridge = 'tauri' | 'luci' | 'none'`；`Surface` 保持 `'desktop' | 'browser' | 'unknown'` 不变；同 PR 更新 `docs/development/frontend-platform.md:11`。
   - `detectRuntime()` 在 `try { ... } catch` 保护下检查 `window.parent !== window` 且 URL 查询参数 `host=luci` 返回 `bridge: 'luci'`；若 `host=luci` 但 `window.parent === window`（被直接地址栏打开），自动 `location.replace('/cgi-bin/luci/admin/services/nyanpasu/overview')`。
2. **保持 `createWindowAdapter()` 在 LuCI 返回 `null`，新增 `createEmbedHostAdapter()`**：
   - 保证 `ExperimentalThemeProvider`（`theme-provider.tsx:129,231,239`）继续通过 `matchMedia` 实时跟随系统深浅色，且 `use-window-maximized.ts`、`window-debug.tsx`、编辑器关闭逻辑零破坏。
   - `EmbedHostAdapter` 接口（纯 `postMessage` 协议 + `nonce`/`origin`/`source` 校验，附跨边界版本化契约测试）：
     ```ts
     export type EmbedHostCapabilities = Readonly<{
       close: boolean
       minimize: boolean
       maximize: boolean
       alwaysOnTop: boolean
     }>

     export interface EmbedHostAdapter {
       readonly capabilities: EmbedHostCapabilities
       waitForSession: () => Promise<{ sid: string }>
       notifyMounted: () => void
       close: () => void
       notifySessionExpired: () => void
     }
     ```

### 5.2 桌面风格 `WindowControl` 与弹窗内编辑器闭环

1. **`frontend/nyanpasu/src/components/window/window-control.tsx`**：
   - `createWindowAdapter(runtime.bridge)` 非空 → 原桌面 4 按钮逻辑 100% 不变。
   - `createEmbedHostAdapter(runtime.bridge)` 非空 → 渲染同款 Material You 桌面风浮动关闭按钮（`data-slot="window-control"`，占位 `w-9`，支持可选 `onClose` 覆盖）：点击先执行 `beforeClose?.()`，通过后调用 `onClose ?? embedHost.close()`！
2. **编辑器路由闭环（避免与 `main.tsx` 循环导入）**：
   - `frontend/nyanpasu/src/utils/open-editor.ts`：不从 `main.tsx` 导入 `router`（会与 `routeTree` 形成循环依赖），改为在根路由注册轻量导航回调或提供 `useOpenEditor()` Hook：
     - `bridge === 'luci'` 打开编辑器 → 弹窗内部导航至 `/editor/profile?uid=...` 或 `/editor/css?uid=...`。
     - 编辑器保存关闭 / 取消 / 编辑页 `<Header>` 右上角关闭按钮 → 传入 `onClose` 执行 `router.history.back()`（无历史时回退 `/main/profiles`），**绝不关闭整个 LuCI 弹窗**！

### 5.3 `@nyanpasu/rpc` `LuciRpcTransport`（本 Realm `fetch('/ubus')` + 并发节流 + `listenResync`）

1. **命令传输（`frontend/rpc/src/luci-transport.ts`）**：
   - 通过 `embedHost.waitForSession()` 获取 `sid` 后，在 iframe 本 Realm 执行 `fetch('/ubus', ...)`。
   - **并发限流与重复轮询合并**：内置轻量并发槽（最多 **3 个**并发 `/ubus` 请求，且同方法后台轮询自动去重合并），避免首屏或后台刷新冲垮低端路由器 CPU 与 `uhttpd`。
   - **准确突变识别**：从生成的 `frontend/rpc/src/rpc-bindings.ts` 元数据直接派生 `MUTATION_METHODS: ReadonlySet<string>`（`effect === 'mutation'`），仅当真实 mutation 成功返回后触发 150ms 防抖的 `triggerResync()`。
   - **UTF-8 字节级 + Base64 双向分片**：请求 `>36 KiB` 走 `rpc_chunk_{begin,append,commit}`；响应返回 `response_id` 时走 `rpc_response_read` 重组。
   - **错误与状态映射**：JSON-RPC `-32002` 或 ubus `result[0] === 6` → `onUnauthorized` + `embedHost.notifySessionExpired()`；ubus `result[0] === 7` 或 25s 超时 → `RpcFailure(method, { kind: 'timeout', ... })` + `triggerResync()`（不重试）；`rpc_error_json` 原样还原 `RpcFailure`。
2. **事件与流传输**：
   - **`LuciEventTransport`**：复用全部既有 Provider 的 `listenResync()` 契约——突变后 150ms 触发、`visibilitychange` 恢复可见触发、页面可见且有 listener 时每 **12s** 低频保底触发；仅当 `clash-ws-event` 有活跃 listener 且可见时每 **2000ms** 轮询 `get_clash_ws_snapshot()`，派发 `{ sequence: snapshot.sequence, update: { kind: 'reset', data: snapshot } }`（按 `sequence` 去重）。
   - **`createConnectionDetailsTransport`**：`bridge === 'luci'` 返回安静不可用句柄（零轮询）。
   - **`createIconTransport`（闭环 Neon P1-3）**：将 `RpcIconTransport.url()` 返回类型升级为 `string | undefined`，`bridge === 'luci'` 返回 `undefined`，并在 `LazyImage` / `CacheImage` 中正确处理 `!src`（不渲染 `<img src="">`，不卡死 `animate-pulse`）。

### 5.4 前端既有调用点全量修复清单

| 文件与行号                                                                                                                                                                                         | 现状问题                                                                                                               | 修复方案                                                                                                                                                                  |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `frontend/query/src/ipc/use-file-logs.ts:161-196` & `frontend/nyanpasu/src/pages/(main)/main/logs/index.tsx:430-432`                                                                               | 传输级 `kind === 'unsupported'` 未映射到 `delay = 0`，会 1s→15s 永久重试                                               | `use-file-logs.ts` 显式识别 `RpcFailure` `kind === 'unsupported'` 置 `delay = 0` 并停 `resume()`；`<FileLogs>` 门控于 `canCall('open_log_session')`                       |
| `frontend/nyanpasu/src/pages/(main)/main/settings/_modules/settings-navigate.tsx:111`、`core-manager/index.tsx:22-25`、`core-manager-card.tsx:210`、`frontend/query/src/ipc/use-clash-cores.ts:55` | Core Manager 门控于 `fetch_latest_core_versions`，且无条件调 Desktop-only `get_core_version` / 渲染 `update_core` 按钮 | 改为 `canCall('change_clash_core') \|\| canCall('fetch_latest_core_versions')`；远端版本与更新按钮按 `canCall` 门控；不可调 `get_core_version` 时优雅跳过版本探测而非报错 |
| `frontend/nyanpasu/src/utils/clipboard.ts:6-19`                                                                                                                                                    | 仅放行 `bridge === 'none'`，`bridge === 'luci'` 复制报错                                                               | 判断 `runtime.platform.surface === 'browser'`，无 `navigator.clipboard` 时降级 `<textarea>` + `execCommand('copy')`                                                       |
| `frontend/rpc/src/client-id.ts:15,20`、`use-file-logs.ts:92`、`dashboard/index.tsx:337`、`network-rule-dialog.tsx:176`                                                                             | 非安全上下文直接调 `crypto.randomUUID()` 崩溃                                                                          | 在 `@nyanpasu/utils` 提供 `randomUuid()`（优先 `crypto.randomUUID`，降级 `crypto.getRandomValues` RFC4122 v4）                                                            |
| `frontend/nyanpasu/src/main.tsx:44-48`                                                                                                                                                             | `BrowserHistory` 改写 URL 破坏相对路径                                                                                 | `bridge === 'luci'` 使用 `createMemoryHistory({ initialEntries: ['/main/dashboard'] })`                                                                                   |
| `frontend/nyanpasu/src/services/rpc.ts:20` & `auth-bootstrap-gate.tsx:51-52,101`                                                                                                                   | `onUnauthorized` 跳 `/login`、`reload` 刷 iframe                                                                       | `bridge === 'luci'` 统一委托给 `embedHost.notifySessionExpired()`                                                                                                         |
| `frontend/nyanpasu/src/services/error-reporting/index.ts:25`                                                                                                                                       | 上报 `window.location.pathname` 在 `MemoryHistory` 下失真                                                              | 优先读取路由器当前路径                                                                                                                                                    |
| `frontend/nyanpasu/src/pages/(main)/_modules/help-links.ts:9,23` & `header-help-action.tsx:39`                                                                                                     | `navigate(url)` 劫持 iframe；`reportIssue` 为 Desktop-only；`/bridge/logs/archive` 404                                 | 浏览器/LuCI 改 `openExternal(url)`；`IssuesItem` 按 `canCall('report_issue')` 门控或外链；`bridge === 'luci'` 隐藏 `CollectLogItem`                                       |
| `frontend/nyanpasu/src/pages/(main)/main/settings/debug/_modules/window-debug.tsx:13-48`                                                                                                           | 未门控 Desktop 窗口调试按钮                                                                                            | 仅在 `createWindowAdapter()` 存在或 `canCall` 允许时渲染                                                                                                                  |
| `frontend/nyanpasu/src/components/auth/capabilities.tsx:46,80`                                                                                                                                     | MVP 不暴露 `remote:*` 至 `rpc_call`                                                                                    | 保持 `isDesktop = principal.kind === 'desktop'` 零破坏                                                                                                                    |

---

## 6. OpenWrt 26 完整支持设计（独立 PR 1，与 24.10 / 25.12 并行）

1. **单一事实源发行版与 SDK 矩阵（`scripts/src/openwrt/matrix.ts`）**：
   - 消除 `.github/workflows/deps-build-openwrt.yaml:136-170` 与 `matrix.ts` 的 SDK URL 重复硬编码（CI 仅传 `--release` 与 `--subarch`，由脚本统一解析 URL）。
   - `OpenWrtReleaseLine = '24.10' | '25.12' | '26'`：
     - **`24.10`**（`ipk`）：固定已验证 `24.10.x` release SDK URL。
     - **`25.12`**（`apk`）：固定已验证 `25.12.x` release SDK URL（与 CI 矩阵严格一致）。
     - **`26`**（`apk`，在 26 正式分支冻结前指向 OpenWrt `snapshots`）：解析 `https://downloads.openwrt.org/snapshots/targets/<target>/<subtarget>/sha256sums` 中的无版本号文件名模式 `openwrt-sdk-<target>-<subtarget>_gcc-*_musl.Linux-x86_64.tar.zst` 并做 SHA-256 校验；待 OpenWrt 26 正式版发布后仅改一行清单即可切至固定 URL。
2. **`apk` v3 与 26 加固清单**：
   - `PKGARCH:=all` / `LUCI_PKGARCH:=all` 落入 `noarch` 目录，已确认 `package-sdk.ts:71-85` 递归收集全覆盖。
   - **升级保活修复**：修正 `openwrt/nyanpasu-tproxy/Makefile:58-65`，避免 `apk upgrade` 期间 `prerm` 清除 `firewall.nyanpasu` 后未被 `postinst` 恢复（在 `postinst` 中幂等确保 `firewall.nyanpasu` 注册，并在容器内实测 `apk add` → `apk upgrade` → `apk del`）。
   - **`aarch64` 零 AES 反汇编检查**：在 `scripts/src/openwrt/build-binaries.ts:108-110` 启用 `aarch64-linux-gnu-objdump -d` 校验零 `aese`/`aesd`/`aesmc`/`aesimc` 指令（CI 已预装 `binutils-aarch64-linux-gnu`）。
   - **Snapshot CI 隔离与容器签名**：26 正式版冻结前在 CI 矩阵对 `release == '26'` 启用 `continue-on-error: true` + 汇总告警；容器安装未签名测试 `.apk` 使用 `apk add --allow-untrusted`。

---

## 7. 原子化实施阶段与量化验收门禁（分支 `feat/openwrt-luci-embedded`）

| 阶段                                                                      | 内容                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | 量化验收标准                                                                                                                                                                                                                                                                                                                                                                                                                              |
| ------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **PR 1：OpenWrt 26 支持与构建脚本加固（独立可合入）**                     | `scripts/src/openwrt/{matrix.ts,package-sdk.ts,build-binaries.ts,matrix_test.ts}`、`.github/workflows/deps-build-openwrt.yaml`、`openwrt/nyanpasu-tproxy/Makefile`                                                                                                                                                                                                                                                                                                                                                                                                                                                 | `pnpm run test:scripts`、`pnpm run lint:ts:scripts` 全绿；`aarch64` 零 AES 检查生效；`24.10`/`25.12`/`26 (snapshot)` 矩阵与 `apk upgrade` 保留 `firewall.nyanpasu` 通过                                                                                                                                                                                                                                                                   |
| **PR 2：后端 `Local` 68 命令扩充、Foundation 策略与同步 `nyanpasu-rpcd`** | 显式扩展 68 条传输中立命令至 `expose = [http, local]`；foundation 层 `OpenWrtRemoteAccessPolicy` + 冷启动 `http.enabled = false`；`OPENWRT_LUCI_RPC_COMMANDS` 单一常量 + `rpc_describe` 后置过滤；`nyanpasu-rpcd` 同步阻塞 `UnixStream`（不启 Tokio 运行时，`Hello→Accept→Request→Response`）+ `params_json`/`result_json` + 双向分片（36 KiB 请求 / 512 KiB 响应，uid 650 降权、`O_NOFOLLOW\|O_EXCL`、`flock`、`session_tag`、60s TTL、16 MiB 上限）                                                                                                                                                              | `rpc_resource_table_is_fresh`、`permission-baseline`（含 `-not-windows`）、`mapping.rs`、`local.len() == 124`、`OPENWRT_LUCI_RPC_COMMANDS` 锁定测试（含 `rpc_describe`，排除 `remote.*`/`open_log_session`/`query_logs`/`close_log_session`/`status_service`）、`lint:backend-boundaries`、`lint:architecture-ledger` 与 `nyanpasu-openwrt` 单测（含 150 KiB 中文 YAML 上传、1.5 MiB 大响应、最坏转义 52 KiB stdin 头余量、25s 超时）全绿 |
| **PR 3：前端 `EmbedHostAdapter` + `LuciRpcTransport` + 全量调用点修复**   | `frontend/platform/`（`Bridge = 'tauri' \| 'luci' \| 'none'`、`EmbedHostAdapter` + `hello`/`init`/`mounted`/`close`/`sessionExpired` `postMessage` 契约 + 更新 `docs/development/frontend-platform.md`）；`frontend/rpc/src/luci-transport.ts`（本 Realm `fetch('/ubus')`、3 并发限流、`MUTATION_METHODS`、双向分片、`listenResync` + 2s 可见性 `get_clash_ws_snapshot`、`-32002`/`6`/`7` 映射）；`frontend/rpc/src/icon-transport.ts`（`string \| undefined`）；`frontend/nyanpasu/`（`WindowControl`、弹窗内编辑器路由与 `useOpenEditor`、`MemoryHistory`、§5.4 全量调用点修复、`dangerouslySetInnerHTML` 审计） | `pnpm typecheck`、`pnpm lint:frontend-boundaries`、`pnpm test:frontend` 全绿；新增 Vitest 覆盖：双向分片、并发限流、超时 outcome-unknown、`use-file-logs` `unsupported` 停轮询、`WindowControl` 关弹窗不破暗色模式、Core Manager 切换核心、Editor 关闭回退列表、非安全上下文 `randomUuid`/剪贴板降级、桌面端与独立 WebUI 零回归                                                                                                           |
| **PR 4：构建 `<base>` 适配、LuCI 全屏弹窗与 `.gz` 资产响应器**            | `vite.config.ts`（`base: './'` + `<base href="/" />` + 豁免 `index.html` 删除）；移除 `index.html:13-33` 内联脚本；`openwrt/luci-app-nyanpasu/`（极简 Overview + `uci enabled` + 全屏 Dialog + 8s 逃生按钮 + `postMessage` 宿主、`menu.d` 精确节点 `admin/services/nyanpasu/app` `type: "function"` `write` ACL + HTTPS + 剥离 `<base>` 并重写 `./` + 严格 CSP、零 `ubus` `/www/cgi-bin/nyanpasu-ui` 静态 `.gz` CGI、`acl.d` 同步）                                                                                                                                                                                | 断言构建 `index.html` 零内联 `<script>`；验证桌面 Tauri `/editor`、`/tray-menu`、Topology SVG 渐变与独立 HTTPS WebUI 深层路由刷新零回归；Playwright/Vitest 覆盖 `postMessage` 版本化契约                                                                                                                                                                                                                                                  |
| **PR 5：三代 OpenWrt 容器端到端实测与文档同步**                           | `immortalwrt/rootfs:x86-64-openwrt-24.10`（`opkg`）、`openwrt/rootfs:x86-64-25.12`（`apk`）、`openwrt/rootfs:x86_64-snapshot`（26 `apk`）实测；同步更新 `docs/design/openwrt-*.md`                                                                                                                                                                                                                                                                                                                                                                                                                                 | 实测闭环：HTTPS LuCI 登录 → 打开全屏 Dialog（记录首次冷载与缓存热载耗时）→ 桌面风关闭按钮释放内存 → 执行 `system:write`（切核心/启停核心/改端口与覆写）→ 编辑保存 >120 KiB 中文 YAML Profile → 读取 >1 MiB Proxies/Rules → 只读 ACL 403 拦截 → 明文 HTTP 默认拒开 → 高频操作下 LuCI 其余页面零卡顿                                                                                                                                        |
