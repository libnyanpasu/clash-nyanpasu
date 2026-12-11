# OpenWrt / ImmortalWrt 适配技术设计方案

**日期：** 2026-11-25（2026-11-26 锁定 `Approved`）
**状态：** `Approved`（M0 已冻结；完成两轮 Codex `gpt-6.2-sol` × Claude `claude-opus-5-5` 交叉对抗审查，全部 P0/P1 已闭环，Q1–Q6 已由用户拍板，进入 M1 实施）
**基线：** `main @ 4369cd819`（Phase A–D、A2b、E1a–E4b、Remote Access + TLS + CLI、RPC 权限命名空间、Linux 透明代理一期均已合入）
**历史参考：** `origin/feat/openwrt-headless-spike @ 4a4a3a0d3`（仅吸取实测经验，不直接 replay 旧提交）
**关联文档：**

- 最终路线图：[docs/design/openwrt-roadmap.md](../../design/openwrt-roadmap.md)
- 产品定义：[docs/design/openwrt-mvp.md](../../design/openwrt-mvp.md)
- 开发规范：[docs/development/README.md](../../development/README.md)、[architecture.md](../../development/architecture.md)、[backend-packages.md](../../development/backend-packages.md)、[rpc.md](../../development/rpc.md)
- 上游设计基线：[remote-access-and-cli/design.md](../2026-11-12-remote-access-and-cli/design.md)、[rpc-permission-namespace/design.md](../2026-11-16-rpc-permission-namespace/design.md)、[linux-transparent-proxy.md](../../design/linux-transparent-proxy.md)

---

## 1. 背景、基线核实与目标边界

### 1.1 `main @ 4369cd819` 现状核实

截至 `main @ 4369cd819`，此前阻塞 OpenWrt 适配的绝大多数上游架构工作已交付；逐文件核查源码后，余下必须按严格顺序清除的真实工程缺口如下：

| 能力域                 | `main` 现状（已核实源码）                                                                                                                                                                                                                 | OpenWrt 适配的真实缺口                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 共享核心与依赖门禁     | `nyanpasu-core` 与 Tauri 完全解耦；`lint:backend-boundaries`、`lint:architecture-ledger` 已就位                                                                                                                                           | `nyanpasu-server` 仍注入桌面适配器（`SysproxyOsProxy`、`AutoLaunchBackend`、`OsServiceProcessControl`）；`nyanpasu-openwrt` 尚未建立；`backend-boundaries.ts` 的 `FOUNDATION` 集合未含 `nyanpasu-paths`                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Headless Server 与 CLI | `nyanpasu-server` 与 `nyanpasu-cli` 已在 `main`；`test:backend-musl` 跑通 22 个目标（未含 CLI）                                                                                                                                           | `compose.rs:417-418` 中 `http_server`/`local_socket` 为 `None`；`run.rs` 硬编码 `LoopbackListener`；`main.rs:117` 将含凭证 Launch URL 打印到 `stdout`（`procd` 下会泄入 `logread`）；缺少 `ShellCapability::HttpServer`；`nyanpasu-cli call` 仅支持位置参数传 JSON（`cli.rs:527-533`），尚无 `--params-stdin`                                                                                                                                                                                                                                                                                                                                   |
| 路径与存储分层         | `PathResolver`（`nyanpasu-paths/src/lib.rs:58-59`）仅 `config_dir`/`data_dir` 两个根；`layout.rs:179-289` 的 `MANIFEST` 已为全量 28 项路径标注 `PathClass`（当前应用配置为 `application.yaml` rev 4，`nyanpasu-config.yaml` 为 `Legacy`） | `PathClass::Derived`（`runtime/`、`clash.pid`）、`Logs`（`logs/`、`logs/core`、`migration.log`）、`Cache`（`cache/`、`scripts/`）、高频 `State`（`jobs.redb`、`traffic/`）及 Mihomo `working_dir`（`cache.db`）与低频持久项（`application.yaml`、`remote-access/auth-secrets.json`、`storage.db`）混在两个根下，无法靠 CLI 参数保护 Flash                                                                                                                                                                                                                                                                                                       |
| 权限控制与远程访问     | `Resource × Access`、5 级 `Role`、`Authority::admit`、`ResponseVisibility`、LAN HTTPS 自签 CA、WebUI `<AuthBootstrapGate>` 已落地                                                                                                         | 1. `operator` 在 HTTP 可达 112 条命令（39 条写命令）：`External` Profile 绑定可读取宿主文件；`set_profile_valid_fields` 可放行高危 Mihomo 字段；`get_clash_info`/`clash_api_get_configs` 含 Controller Secret；<br>2. `Authority` 在 `registry.rs:154`（`describe_context`）与 `http/routes.rs:532`（SSE）各自构建，需统一接入宿主策略；<br>3. `issue_launch_code()` 硬编码 `Role::Admin`；`get_remote_access_certificate` 仅返回检视元数据（非 CA PEM）；`list_local_networks` 为 Desktop-only；<br>4. `HttpListen::Lan` 仅绑 IPv4 且 `HttpEndpoint::lan` 缓存启动期静态 SAN；<br>5. 前端 `report_frontend_events` 无条件调用致 `operator` 403 |
| 脚本引擎与 Mihomo 出站 | `nyanpasu-scripts` 支持特征裁剪与扩展注入（A2b）；`builtin.rs` 与 `executor/mod.rs:360`（含 `keep_inherited`）负责字段过滤                                                                                                                | 1. `nyanpasu-server/src/script_extensions.rs:45` 使用 `mlua::StdLib::ALL_SAFE`（含 `OS`/`IO`/`PACKAGE`），且 `_G` base 仍留 `loadfile`/`dofile`；Boa `spawn_blocking` 外部 timeout 无法终止死循环且无 heap 硬限；<br>2. 延迟测试（`clash_api.rs:256`）与 `proxy-providers`/`rule-providers` 实际由 **Mihomo 进程发起出站连接**，`nyanpasu-net` 的过滤管不到 Mihomo，且 `builtin.rs` 仅滤顶层、未锁嵌套字段与 `keep_inherited` 回填                                                                                                                                                                                                              |
| 内核生命周期           | `CoreManager` 已有 epoch PID/启动时间回收；`NyanpasuClient::stop_core()` 已在 facade 与 reconciler 存在                                                                                                                                   | 缺少 `stop_core` RPC 命令、持久启停意图、面向宿主绑定的子进程监督线程退出保障，以及独立的核心二进制/geodata 路径覆盖                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| 透明代理（Linux）      | `nyanpasu-config` 与 `nyanpasu-service-runtime`（2169 行 `transparent_proxy.rs`）已实现桌面 Linux 一期                                                                                                                                    | `core/src/client/transparent_proxy.rs:70` 硬编码要求 `ExecutionHost::Service`；3 个查询命令仍在 `tauri/src/ipc/`；尚未适配 OpenWrt `fw4`、conntrack、fwmark 冲突、TUN 与 DNS 劫持                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| CPU ISA 与打包工具链   | 根 `.cargo/config.toml`、`nyanpasu-runtime`（`nyanpasu-logging`）、`nyanpasu-core` dev-dep 及 `tools/log-index-bench` 依赖 `gxhash`（强制 `+aes`）；仓库固定 Rust **nightly**                                                             | 1. **P0**：无硬件 AES 的 ARMv8/x86_64 路由器直接触发 `SIGILL`；<br>2. **P0**：OpenWrt SDK `lang/rust` 为固定稳定版，**`rust-package.mk` 无法编本仓库**；且 OpenWrt ARM64 设备细分 `aarch64_generic`/`aarch64_cortex-a53`/`aarch64_cortex-a72` 包架构                                                                                                                                                                                                                                                                                                                                                                                            |

### 1.2 目标范围与硬性约束

- **目标发行版与架构（三份文档严格统一）**：
  - **OpenWrt ≥ 24.10 / ImmortalWrt ≥ 24.10**（Linux ≥ 5.15，`firewall4` / `nftables`，`opkg` `.ipk`）
  - **OpenWrt ≥ 25.12**（`firewall4` / `nftables`，`apk` `.apk`）
  - 首批目标架构：CI 编译无 AES 的 **`x86_64-unknown-linux-musl`** 与 **`aarch64-unknown-linux-musl`** 二进制，SDK 分别封装为 **`x86_64`** 及主流 ARM64 子架构包（**`aarch64_generic`**、**`aarch64_cortex-a53`**、**`aarch64_cortex-a72`**），避免 `opkg`/`apk` 因包架构不匹配拒装。
  - 目标硬件门槛：软路由与中高端路由器（**≥ 128 MiB Flash / ≥ 256 MiB RAM**，或外置存储/extroot）。
- **硬性架构原则**：
  1. **单一应用核心**：复用 `nyanpasu-core` 与 `nyanpasu-rpc`，不另建 OpenWrt 专属 Facade 或配置引擎。
  2. **双轨控制面、单一准入裁决点**：日常操作走 React WebUI，特权/危险操作走 LuCI（`rpcd` exec 插件 + 逐方法 ACL → 本地 Socket `owner`）。HTTP 准入上限统一收敛在 `Authority::offers()` 的默认拒绝白名单中，同步驱动 `/bridge/rpc`、直接路由、SSE 与 `rpc_describe()`，**绝不搭建平行权限系统**。
  3. **单一配置事实源（Single Source of Truth）**：UCI 仅管 `procd`/路径/宿主机开关；应用配置（`application.yaml`）、远程访问、Profile 与透明代理策略统一归 `nyanpasu-core` 持有，禁止 shell 手写应用 YAML。
  4. **最小权限与故障安全**：MVP 阶段 `nyanpasu-server` 以无特权固定数值 UID 用户 `nyanpasu` 运行（零 Linux capabilities）；核心/服务崩溃时按确定性 SLA 清理与恢复，管理端口永不失联。
  5. **许可证一致**：遵循 `backend/Cargo.toml:56` 的 **`GPL-3.0`**，参考 `OpenWrt-nikki` 与 `OpenClash` 仅限架构与 OpenWrt 机制借鉴，**零源码拷贝**。
- **明确非目标**：
  - 不支持 `iptables` / `firewall3` / OpenWrt 23.05 及更早版本。
  - 不运行 Tauri 二进制，不在 LuCI 中用 `<iframe>` 嵌入 WebUI。
  - M1–M3 不含子路径反代（`/nyanpasu/`）、BYO 外部证书热轮换、`listen: any`、IPv6 link-local、透明代理/TUN/DNS 劫持。
  - 在无真实物理路由器实测记录前，不宣称物理路由器生产认证（仅宣称容器与 QEMU VM 验收边界）。

---

## 2. 成熟项目架构对比与借鉴边界

参考 [OpenWrt-nikki](https://github.com/nikkinikki-org/OpenWrt-nikki)（前置条件 OpenWrt ≥ 24.10、Linux ≥ 5.13、`firewall4`）与 [OpenClash](https://github.com/vernesong/OpenClash)，确立如下取舍：

| 维度                      | OpenWrt-nikki                                         | OpenClash                  | Clash Nyanpasu（本方案）                                                                                                                                                                                                                                                         | 借鉴与取舍                                                                                                                   |
| ------------------------- | ----------------------------------------------------- | -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| **配置与 Profile 所有权** | UCI + ucode mixin 混入 Mihomo YAML                    | UCI + Shell/Ruby 改写 YAML | `nyanpasu-core` 统一持有 Profile、变换链、事务提交与透明代理配置（`application.yaml` / `clash-config.yaml`）                                                                                                                                                                     | 保留 Nyanpasu 统一核心与事务，**绝不**用 UCI 或 shell 拼接应用 YAML                                                          |
| **进程托管（procd）**     | `procd` 托管 Mihomo（`respawn`、limits、triggers）    | init 脚本 + 看门狗         | `procd` 托管 `nyanpasu-server`（`respawn 3600 5 0`、`term_timeout 15`、固定数字 UID `nyanpasu`）；Go Mihomo 不设 `RLIMIT_AS`，改用 `GOMEMLIMIT` + `oom_score_adj`                                                                                                                | 借鉴 nikki 的 `procd` 规范，避免 init 与 core 形成双主脑                                                                     |
| **防火墙与流量劫持**      | 纯 `fw4`/`nftables`、动态绕过、conntrack/offload 适配 | 兼容 fw3/fw4，脚本庞大     | 仅 `fw4`/`nftables`；独立表 `table inet nyanpasu` 由自有 `nft -f` 写入（**绝不进 `/etc/nftables.d/*.nft`**）；M4a 先交 TProxy + Mode B 53 端口劫持，M4b 再交 TUN/Redirect/IPv6/可选 dnsmasq                                                                                      | 汲取 nikki 纯 `fw4` 经验，同时规避 `/etc/nftables.d` 语法错拖垮整个 `fw4` 的风险                                             |
| **LuCI 后端通信**         | ucode rpcd 插件（`luci.nikki`）                       | rpcd + shell 脚本          | **原生 `rpcd` exec 插件 `/usr/libexec/rpcd/nyanpasu`**：OpenWrt 24.10/25.12 均原生以 `uloop_process` + `ubus_defer_request` 异步执行、stdin/stdout 传 JSON、内置超时；内部直接处理固定服务名 `nyanpasu` 的启停（**不授予通配 `rc.init`**），并在调用 CLI 前原位降权为 `nyanpasu` | 彻底规避 24.10 `ucode.c` 仅认 `ubus.deferred`、单线程阻塞、通配 `rc.init` 越权、跨 UID `0600` 临时文件 `EACCES` 四个实战深坑 |
| **分包与 SDK CI**         | 拆分为后端、LuCI、mihomo；输出 `.ipk` + `.apk`        | 单体包，依赖重             | 4 个清晰分包：`nyanpasu`、`nyanpasu-webui`（可选 gzip）、`luci-app-nyanpasu`、`nyanpasu-tproxy`（M4 可选）；CI 预编译无 AES nightly musl 二进制，SDK 按 `x86_64` 与 `aarch64_{generic,cortex-a53,cortex-a72}` 封装 `.ipk`（`usign`）与 `.apk`                                    | 解决 Rust nightly 与 OpenWrt SDK 稳定版冲突及 ARM64 子架构安装兼容性                                                         |

---

## 3. 安全模型与双轨权限分层（WebUI vs LuCI）

### 3.1 总体架构与信任边界

```text
                       ┌────────────────────────────────────────────────────────┐
                       │                 浏览器 / 管理员                         │
                       └───────────┬────────────────────────────┬───────────────┘
                                   │                            │
                   (A) 特权 / 危险操作面                         (B) 日常操作面
                   LuCI (要求 HTTPS 才可签票)             Nyanpasu React WebUI
                   rpcd session + 逐方法 ACL              LAN HTTPS (自签名 CA) + Session Cookie
                                   │                            │
                  ┌────────────────▼────────────────┐           │
                  │ /usr/libexec/rpcd/nyanpasu      │           │
                  │ (rpcd exec 插件：原生异步 uloop  │           │
                  │  + ubus_defer_request + 超时；   │           │
                  │  stdin/stdout JSON，零临时文件)  │           │
                  └────────┬───────────────┬────────┘           │
                           │               │                    │
             固定服务名启停  │        原位降权(setgroups(0)        │
             /etc/init.d/  │        +setgid+setuid→nyanpasu)    │
             nyanpasu      │        execv nyanpasu-cli          │
             (绝不给通配    │        --params-stdin             │
              rc.init ACL) │        --endpoint /tmp/nyanpasu/   │
                           │        run/rpc.sock (同 UID owner) │
                           ▼               ▼                    ▼
                     procd / UCI   ┌──────────────────────────────────────────────┐
                                   │          nyanpasu-server (uid=nyanpasu)      │
                                   │   UnifiedRpc -> Authority::offers / admit    │
                                   │   (统一执行：target + capability +           │
                                   │    OpenWrt HTTP 命令白名单 + permission)     │
                                   └──────────────────────┬───────────────────────┘
                                                          │
                                          nyanpasu-core / Mihomo (M3: 零 cap)
                                          + M4 特权网络执行者 (见 §6.2 / Q4)
```

### 3.2 单一准入模型：`Authority::offers()` 默认拒绝白名单

针对 Round 1/2 审查结果，确立**严格单一准入裁决点**，完全遵守 `docs/spec/2026-11-16-rpc-permission-namespace/design.md` 不变量：

1. **命令级静态白名单放进 `Authority::offers()`**：
   - `HostTransportPolicy` 只做**按资源（命令/事件/路由/流）的静态默认拒绝白名单**，注入到 `UnifiedRpc` 并在 **所有三处调用点**使用同一实例：`registry.rs`（`dispatch` 与 `RpcCallMeta::describe_context`）、`/bridge/rpc` 与直接路由、`http/routes.rs:532`（SSE 投遞）。
   - 保留原有认证与准入顺序（`401` → `unknown_method` → `unsupported` → `403`）、`meta:read` 恒真与 `sensitive` 不参与准入的原始语义；新增一个 OpenWrt baseline fixture 测试，确保未来新增的任何命令默认对 OpenWrt HTTP 拒绝，直到人工评审入表。
   - **全凭证统一上限（Q5 已收敛）**：无论 HTTP 调用方持有 Launch Code 会话、Token 会话还是 Bearer Token，均受同一 `Authority::offers()` 上限约束；**OpenWrt LuCI 仅允许签发 `viewer` 与 `operator` Token（不提供 `admin` Token 签发入口）**，彻底消除与「高危操作限 LuCI」承诺的语义矛盾。
2. **领域级全局不变量（不区分 HTTP/Local，避免 `rpc_describe` 与保存行为分裂）**：
   - **禁用 `External` Profile 源**：OpenWrt 宿主对**所有传输方式**禁用 `External` 本地路径 Profile（LuCI 不需要它），且在 `Profiles` actor 同一快照内递归校验整个 Profile 依赖图（涵盖复合 Profile、Transform 链与 runtime 预览），杜绝既有 `External` 残留。
   - **宿主资源参数硬钳制**：日志容量、保留期、并发数、KV 单条体积等资源参数由 OpenWrt 宿主策略统一钳制或拒绝超限值（保持 `ApplicationPreferencesPatch` 线协议不变，超限/越界字段整笔拒绝返回结构化错误）。
3. **默认 WebUI 会话角色（Q1/Q2 已收敛）**：
   - LuCI `write` ACL 点击「Open WebUI」签发内置 **`Role::Operator`** Launch Code（无定制 Grant，不含 `restart_sidecar` 与 `logs:write`）。
   - LuCI `read` ACL **仅在 LuCI 页面查看摘要状态，不开放 WebUI**（防止 `viewer` 经 `profile:read`/`logs:read` 拿走订阅与凭证）。

### 3.3 OpenWrt HTTP 允许面清单与前端核对结果

基于 `backend/nyanpasu-rpc/tests/fixtures/permission-baseline.txt` 与前端源码全量核对：

| 权限域         | OpenWrt HTTP 白名单（`Authority::offers()` 允许）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | OpenWrt HTTP 显式拒绝（返回 `unsupported`，转交 LuCI / 禁用）                                                                                                                                                                                                                                                                                                                                                                                  | 配套安全护栏与前端适配                                                                                                                                                                                                                             |
| -------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **`meta`**     | `rpc_describe`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | 无                                                                                                                                                                                                                                                                                                                                                                                                                                             | 准确反映 `Authority::offers()` 后的 `allowed`                                                                                                                                                                                                      |
| **`proxy`**    | `get_proxies`、`select_proxy`、`mutate_proxies`、`clear_proxy_fixed`、`set_proxy_mode`、`clash_api_get_rules`、`clash_api_get_providers_proxies`、`clash_api_get_providers_rules`、`clash_api_delete_connections`、`clash_api_flush_dns_cache`、`clash_api_flush_fake_ip_cache`、`clash_api_get_proxy_delay`、`clash_api_get_group_delay`、`clash_api_healthcheck_proxy_provider`、`clash_api_query_dns`、`get_proxy_group_icons`                                                                                                                                                                                                                                                                                            | M4 开启透明代理后，可按需限制批量变更频率                                                                                                                                                                                                                                                                                                                                                                                                      | 延迟测试在调用 Mihomo 前（`clash_api.rs:256`）强制校验最终解析出的测试 URL（含调用参数、group URL、app 默认 URL），仅允许受管/公开 HTTPS 探测目标，拒绝回环/私网/链路本地地址；`clash_api_query_dns` 限频                                          |
| **`profile`**  | `get_profiles`、`get_profiles_listing`、`create_profile`、`delete_profile`、`activate_profile`、`update_profile`、`import_profile`、`replace_profile_definition`、`patch_profile_metadata`、`patch_remote_profile_options`、`read_profile_file`、`save_profile_file`、`enhance_profiles`、`set_global_transforms`、`reorder_profile`、`reorder_profiles_by_list`、`create_profile_folder`、`create_proxy_group_folder`、`set_profile_layout`、`set_proxy_group_layout`、`get_runtime_exists`、`get_runtime_yaml`、`get_runtime_config`、`inspect_runtime`、`inspect_applied_runtime`、`inspect_runtime_node`、`get_postprocessing_output`、`get_profile_sync_*`、`update_proxy_provider`、`clash_api_update_providers_rules` | **`set_profile_valid_fields` 禁止 HTTP**（归宿主锁定）；**全传输禁止 `External` 源**                                                                                                                                                                                                                                                                                                                                                           | 1. 最终运行时产物过 **§3.4 陷阱 3 深度策略校验**（覆盖嵌套字段、`keep_inherited` 与 `proxy-providers`/`rule-providers` 路径及 URL）；<br>2. 订阅拉取过出站私网 IP 阻断 + 每跳重定向复检 + 体积/并发上限；<br>3. 脚本引擎默认关闭（仅 LuCI 可开启） |
| **`settings`** | `get_app_settings`、`get_clash_settings`、`clash_api_get_settings`、`patch_app_config`（仅普通偏好字段，资源类参数受宿主钳制/拒绝）、`patch_clash_config`、`patch_runtime_overrides`、`get_storage_item`、`set_storage_item`、`remove_storage_item`（受 `web:` 前缀与单条 64 KiB / 总数配额约束）                                                                                                                                                                                                                                                                                                                                                                                                                            | **直接禁止 4 个敏感配置读**：`get_clash_info`、`get_clash_config`、`clash_api_get_configs`、`get_app_config`（含 Controller Secret 与完整配置）；**禁止 `clear_storage`、`probe_direct_egress`**                                                                                                                                                                                                                                               | 已核对前端代码：日常页面使用非敏感的 `clash_api_get_settings` 与 `get_app_settings`；仅 `settings/clash/control` 下 3 个控制面板模块与 `latency-test-config.tsx:185` 调用上述敏感读，为其补 `canCall` 门控并引导至 LuCI 即可                       |
| **`traffic`**  | `get_traffic_summary`、`query_traffic_*`、`get_clash_ws_snapshot`、`/bridge/connection-details` SSE、`set_clash_ws_recording`、`clear_clash_ws_history`（限频审计）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | 无（当持久化 TSDB 关闭时历史查询返回清晰关闭态）                                                                                                                                                                                                                                                                                                                                                                                               | 限制 SSE 并发连接与缓冲                                                                                                                                                                                                                            |
| **`logs`**     | `list_log_files`、`open_log_session`、`query_logs`、`query_logs_summary`、`close_log_session`、`query_core_logs`、`query_core_logs_summary`、`/bridge/logs/archive`（流式限速限大小）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | **`clear_core_logs` 禁止 HTTP**（增补 `expose = [local]` 归 LuCI）；**`report_frontend_events` 禁止 HTTP**                                                                                                                                                                                                                                                                                                                                     | 修复 `frontend/nyanpasu/src/services/error-reporting/index.ts:8` 先检查 `canCall('report_frontend_events')`，`operator` 零 403 噪音                                                                                                                |
| **`system`**   | **仅只读摘要与必要查询**：`get_core_status_summary`、`get_configuration_status_summary`、`get_transparent_proxy_status_summary`、`clash_api_get_version`、`get_http_server_status`、`get_config_features`、`fetch_latest_core_versions`、`get_ip_lookup_providers`、`/bridge/icons/*`（出站 SSRF + 流式字节上限，先限流再解码与查 MIME）                                                                                                                                                                                                                                                                                                                                                                                     | **全部 `system:write` 禁止 HTTP**（`patch_clash_system_config`、`patch_runtime_access`、`patch_system_settings`、`change_clash_core`、`restart_sidecar`、`stop_core`、`retry_configuration_runtime`、`retry_configuration_effect` 及全部桌面专属命令）；`get_transparent_proxy_diagnostics`、`get_transparent_proxy_status`、`get_core_status`、`get_configuration_status`、`get_core_dir`、`status_service` 等敏感/完整诊断仅限 Local（LuCI） | 审计前端所有 `hasPermission` → `canCall`（含 `configuration-status-provider.tsx:135` 的重试按钮），只读区提示前往 LuCI                                                                                                                             |
| **`remote`**   | **永远禁止 HTTP**                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | **全部归 LuCI（LocalSocket）**：`set_remote_access`、`reset_remote_access_tls`、`get_remote_access_certificate`、`get_remote_access_authority_pem`（新增，仅返回公开 CA PEM）、`list_local_networks`、`list/create/revoke_remote_access_token`、`list/revoke_remote_browser_session`、`issue_http_launch_code`、`get_local_socket_status`                                                                                                      | 管理用 LocalSocket 在 OpenWrt 上强制常开，拒绝经 `set_remote_access` 关闭                                                                                                                                                                          |

### 3.4 关键安全与工程陷阱的彻底闭环

#### 陷阱 1：JS/Lua 脚本引擎硬沙箱与默认关闭

- **默认关闭**：OpenWrt 宿主默认禁用用户 JS/Lua 脚本（利用 A2b 返回类型化 `StartEngine` 错误），仅在 LuCI `System` 页由管理员显式确认开启。
- **开启前的强制安全门禁（M1-3）**：
  - **Lua**：仅启用 `StdLib::COROUTINE | StdLib::TABLE | StdLib::STRING | StdLib::UTF8 | StdLib::MATH`；显式删除 `_G` 中的 `loadfile`、`dofile`、`collectgarbage`；限制 `load` 为纯文本模式（`mode = "t"`）与沙箱环境；设置 `lua.set_memory_limit(...)` 并通过 instruction hook 统计跨 coroutine 与可捕获错误（`pcall`/`xpcall`）的**累计总指令/时间预算**。
  - **Boa JS**：配置 `RuntimeLimits`（loop/recursion/stack 上限），禁用 `HttpModuleLoader`，锁定 `SimpleModuleLoader` 仅限规范化 `scripts_dir` 内部无 symlink 读取；**针对 Boa 缺乏硬 heap 上限与正则回溯的限制**，在启用脚本的路由器部署上，规定脚本执行置于可强制终止、带内存上限的隔离边界（或单独子进程/配额执行器），并在 M1-3 明确验收“死循环 + 大数组拼接内存炸弹”均可被终止且不拖垮 `nyanpasu-server`！

#### 陷阱 2：Mihomo 最终产物深度校验与出站策略（补齐 Round 2 P0-1）

- 仅在 `nyanpasu-net` 做 SSRF 过滤或仅用 `builtin.rs` 滤顶层字段**不够**，原因：① `executor/mod.rs:360` 的 `keep_inherited` 可回填字段；② `proxy-providers`/`rule-providers` 在 `DEFAULT_FIELDS` 中默认保留且含嵌套 `path`/`url`；③ 延迟测试（`clash_api.rs:256`）与 Provider 拉取实际由 **Mihomo 进程发起出站连接**。
- **v3 闭环措施（M1-3 + M2-1，在 M3 开 LAN 前必须就位）**：
  1. **最终产物边界校验（共享于 candidate 校验与 apply/restart）**：在完整 transform + `keep_inherited` + 合并之后的最终配置对象上执行 OpenWrt 深度策略校验，并钉住验证通过的产物流水号：
     - 强制移除/覆盖高危顶层与嵌套字段：`external-controller*`、`external-ui`、`secret`、`listeners`、`tunnels`、`auto-redir`、`iptables`、`ebpf`、`bind-address`、`authentication`、`skip-auth-prefixes`、`geox-url`、以及 **`profile.store-fake-ip: false`**；M1–M3 额外强制移除 `tun`、`redir-port`、`tproxy-port`、`routing-mark`、`interface-name`、`dns` 非回环监听。
     - **Provider 深度校验**：对所有 `proxy-providers` 与 `rule-providers`，强制拒绝任意逃逸出 Mihomo 受管 `runtime_dir` 的 `path`（禁止绝对路径与 `..`），并校验 `url` 必须为公开 HTTPS 域名（禁止 IP 字面量私网/回环/链路本地地址；私网 Provider 仅允许在 LuCI 配置显式白名单）；如当前无法约束 Mihomo 侧 DNS 重绑定，则文档化并在 MVP 默认禁用 WebUI 创建含不可信 URL 的新 Provider 或由 LuCI 策略总控。
  2. **延迟测试目标校验**：在 `clash_api.rs` 调用 Mihomo 测速前，校验最终生效 URL（无论来自调用参数、Profile group 定义还是 app 默认值），仅放行公开 HTTP(S) 目标且拒绝私网/回环地址。

#### 陷阱 3：同 UID 本地 Socket、固定数字 UID 与重启 tmpfs 恢复

- **固定数值 UID/GID**：在 OpenWrt 包 Makefile 中声明固定数值 **`USERID:=nyanpasu=650:nyanpasu=650`**（避免 `sysupgrade` 重建用户表后数值 UID 漂移导致 `keep.d` 恢复的 `/etc/nyanpasu/` 属主失配）。
- **每次开机安全重建 tmpfs 目录**：`/tmp` 重启即清空。`nyanpasu.init` 的 `start_service()` 在以 root 启动、`procd` 降权运行 `nyanpasu-server` 之前执行幂等初始化：
  1. 校验 `/tmp/nyanpasu` 不是符号链接（防 `/tmp` 抢注符号链接攻击），必要时安全创建并以 `chown -h nyanpasu:nyanpasu`、`chmod 0750` 设为 `0750 nyanpasu:nyanpasu`；
  2. `nyanpasu-server` 自身在启动时以 `nyanpasu` 身份创建 `0700` 子目录 `/tmp/nyanpasu/{run,logs,cache}`（已验证可通过 `nyanpasu-single-instance/src/endpoint/directory_chain.rs` 校验，零符号链接！）；
  3. 同步检查 `/etc/nyanpasu/{config,data}` 属主（对 `sysupgrade` 恢复文件以非跟随符号链接的 `chown -h` 幂等修复）。
- **纯同 UID 连接（A1 零妥协）**：`/usr/libexec/rpcd/nyanpasu` 以 root 接收 `rpcd` stdin JSON → 校验方法白名单 → 降权至 `nyanpasu`（显式清空附加组 `setgroups(0, NULL)` → `setgid(650)` → `setuid(650)`）→ 以固定 `--endpoint /tmp/nyanpasu/run/rpc.sock`、`--config /tmp/nyanpasu/cli.toml`、`NYANPASU_NO_KEYRING=1` 执行 `/usr/bin/nyanpasu-cli call <method> --params-stdin`，将已读入的 JSON 经管道写入 CLI `stdin`！零临时文件、零 `EACCES`、零 `/bin/sh`、100% 保持 `nyanpasu-single-instance` 原有同 UID 校验！

#### 陷阱 4：LAN HTTPS、公开 CA PEM 导出、Launch Code 与无 RTC 时钟

- **绝不向 `stdout` 打印含凭证 URL**：OpenWrt/受管模式下仅打印非敏感就绪行（`ready endpoint=...`），杜绝 `procd` 转发至 `logread` 泄密。
- **公开 CA PEM 导出独立命令**：`get_remote_access_certificate` 仅返回检视元数据（`TlsCertificateDetails`）；新增 `get_remote_access_authority_pem`（`remote.settings`，`remote:read`，`expose = [local]`），仅返回公开根 CA PEM 文本（不含私钥），供 LuCI 提供一键 `.crt` 下载。
- **LuCI 明文 HTTP 拒绝签票**：当管理员通过明文 `http://` 访问 LuCI 时，LuCI 禁止调用 `webui_launch` 签发 Launch Code（避免票券在前一跳明文传输），改为清晰提示「请通过 HTTPS 访问 LuCI，或前往 WebUI `/login` 页粘贴 Access Token 登录」。
- **Launch Code 强绑定与动态 SAN**：`LaunchCodeRecord` 绑定 `(grant, listener_generation, expiry)`（`listener_generation` 由 `HttpServerActor` 每次重建监听时单调递增发布）；消费原子且单次；listener 换端口、重置 CA 或收窄策略时立即作废旧 code 与旧会话并撤销活跃 SSE。`HttpEndpoint::lan` 改读与 `CertificateSlot` 同步的动态 SAN 集合（含 UCI `hostname` 与 `<hostname>.<dhcp_domain>`），避免续期后新域名被 `Host` 校验误拒。
- **无 RTC 时钟与并发预算**：
  - 开机若系统时间早于固件/二进制构建日期，保留本地 Socket（LuCI 始终可管理与诊断），延迟生成自签名证书或在 LuCI 明确展示「等待 NTP 校时」状态；会话空闲与 Launch Code 60s TTL 严格走单调时钟（`Instant`）。
  - TLS accept 循环（`http/tls.rs:188`）增加最大并发握手信号量 + 握手超时，SSE、订阅下载、日志归档、延迟测试与配置重建均设并发上限，确保高压下本地 Socket 管理通道（LuCI 停服）始终畅通。

---

## 4. 系统架构、Crate 边界与上游改动清单

### 4.1 包架构与依赖方向（对齐 `docs/development/backend-packages.md`）

```text
Shells（组合根，仅此层构造 NyanpasuClient）
  ├── backend/tauri            (桌面 GUI Shell)
  └── backend/nyanpasu-server  (通用 Headless + OpenWrt Shell)
        ├── nyanpasu-os        (桌面 / 通用 Linux OS 集成)
        └── nyanpasu-openwrt   (新增 Target Crate：OpenWrt 宿主策略、首启种子、设备标识、
                                UCI/SAN 供给、M4 规则纯函数；仅依赖 Foundation + nyanpasu-paths)

CLI 客户端（零 core / protocol / server 依赖）
  └── backend/nyanpasu-cli     (依赖 nyanpasu-rpc-wire + nyanpasu-single-instance + nyanpasu-paths；
                                新增 `call --params-stdin` 与可关闭的 `keyring` feature)

OpenWrt 打包与 LuCI（仓库根 openwrt/，独立于 Cargo workspace）
  └── openwrt/
        ├── nyanpasu/          (封装预编译 nyanpasu-server + nyanpasu-cli + /usr/libexec/rpcd/nyanpasu
        │                       + procd init + UCI + /lib/upgrade/keep.d/nyanpasu)
        ├── nyanpasu-webui/    (架构无关，仅含预压缩 .gz React WebUI 资产，可选)
        ├── luci-app-nyanpasu/ (架构无关，LuCI JS 视图 + menu.d + acl.d + i18n；零 rpcd-mod-ucode 依赖)
        └── nyanpasu-tproxy/   (M4 可选，透明代理组件 + hotplug.d + fw4 协同 + prerm 清理 + kmod 依赖)
```

**门禁合规硬要求**：

- 更新 `scripts/src/architecture-ledger/backend-boundaries.ts`：显式允许 `nyanpasu-openwrt` 依赖 foundation 集合 + `nyanpasu-paths`，双向禁止 core 家族、其他 implementation crate、`nyanpasu-rpc` 与 GUI；纳入 `STATIC_GATE_PREFIXES`（`policy.ts`）与 `test-backend-musl.ts`（同步纳入 `nyanpasu-cli`）。
- 保留通用 `permission-baseline.txt` 审查流程；有意新增 `expose = [local]` 的命令逐列评审并同步生成 `RESOURCES` 与前端绑定；新增独立的 OpenWrt HTTP allowlist 锁定测试。
- `nyanpasu-rpc-wire` 的 `ServerKind` 保持向后兼容（继续用 `ServerKind::Headless` + 可选宿主元数据，确保旧 CLI 正常解码）。

### 4.2 上游共享层的最小必要改动（U1–U8）

| 编号   | 所在包                                                                                                  | 改动内容                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | 阶段   |
| ------ | ------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| **U1** | `nyanpasu-runtime` (`nyanpasu-logging`)、`nyanpasu-core`、`.cargo/config.toml`、`tools/log-index-bench` | 移除 `gxhash` 硬件 `+aes` 强依赖，改用可移植高性能哈希；取消 musl 目标的 `+aes` 强制 rustflags                                                                                                                                                                                                                                                                                                                                                                                                                                                         | **M1** |
| **U2** | `nyanpasu-paths`、`nyanpasu-core`、`nyanpasu-server`                                                    | 沿用 `layout.rs::MANIFEST` 的 `PathClass` 分类，为 `PathResolver` 增加可选易失根覆盖（`Derived`→`runtime_dir`、`Logs`→`logs_dir`、`Cache`→`cache_dir`，以及可配置的 `jobs.redb`/`traffic/` 与 Mihomo `working_dir` 路由，桌面端默认 100% 回退原路径）；增加显式 `core_bin` 与 `geodata_dir` 覆盖                                                                                                                                                                                                                                                       | **M1** |
| **U3** | `nyanpasu-scripts`、`nyanpasu-server`、`nyanpasu-config`、`nyanpasu-net`、`nyanpasu-core`               | 1. Lua 硬沙箱（最小 `StdLib` + 清洗 `_G` + 内存/跨 coroutine 总指令配额）与 Boa `RuntimeLimits` + 可终止隔离执行边界；OpenWrt 默认禁用脚本与 JS `HttpModuleLoader`；<br>2. 在完整 transform + `keep_inherited` 后的最终产物边界实施 OpenWrt 深度字段与 Provider 路径/URL 校验；<br>3. `nyanpasu-net`（订阅/图标流式字节上限与解析后私网 IP 阻断、每跳重定向复检）及 `clash_api.rs:256` 延迟测试最终 URL 校验；<br>4. 审计并补充非 Mapping YAML 回归测试（F12）                                                                                         | **M1** |
| **U4** | `nyanpasu-runtime` (`nyanpasu-core-manager`)、`nyanpasu-core`、`nyanpasu-rpc`                           | 1. `CoreLifetime::BoundToHost`（在持久监督线程中 spawn 核心 + `PR_SET_PDEATHSIG` + spawn 后父 PID 复核，禁止对核心二进制用 `setcap`，复用现有 epoch PID 回收）；<br>2. 在 `application.yaml` 现有持久化模型中增加核心启停意图字段（reconciler 串行持有，明确 `start`/`stop`/`restart`/`switch` 语义）；<br>3. 新增 `stop_core`（`system.core`，`expose = [local]`）、`get_remote_access_authority_pem`（`remote.settings`，`expose = [local]`）；将 `clear_core_logs`、`get_remote_access_certificate`、`list_local_networks` 增补 `expose = [local]`  | **M1** |
| **U5** | `nyanpasu-core`、`nyanpasu-rpc`、`backend/tauri`                                                        | 1. `SystemProxy`、`AutoLaunch` 设为可选宿主能力（OpenWrt 传 `None` 返回结构化 `Unsupported`）；`ServiceHost` 区分「无服务宿主」与「服务宿主存在但不可在宿主内安装」（兼容 Q4 选 M4-A1 复用 `nyanpasu-service`）；<br>2. 将 `get_transparent_proxy_status`/`_summary`/`_diagnostics` 迁入 `nyanpasu-rpc/src/commands/system/proxy.rs`（`_summary` 暴露 `[http, local]`，完整状态与 `_diagnostics` 仅 `[desktop, local]`）；<br>3. 若 Q4 选 M4-A2 或 M4-B，抽象消费端 `TransparentProxyHostPort`（若选 M4-A1 复用 `ExecutionHost::Service`，此项可省略） | **M1** |
| **U6** | `nyanpasu-rpc`、`nyanpasu-core`、`nyanpasu-config`                                                      | 1. 将静态默认拒绝的 `HostTransportPolicy` 接入 `Authority::offers()`，并同步注入 `registry.rs`（`dispatch` + `describe_context`）、直接路由与 `http/routes.rs:532`（SSE）；全传输禁止 OpenWrt `External` Profile（递归校验依赖图）；<br>2. `LaunchCodeRecord` 绑定 `(grant, listener_generation, expiry)`，新增 `issue_http_launch_code(grant)`（`expose = [local]`，拒绝 `owner`/`remote`）；<br>3. `HttpEndpoint::lan` 改为动态读取 SAN；`lan_allow` 升级 `Vec<IpNet>` 并支持 IPv4+IPv6 双栈（不含 link-local）；TLS accept 循环增加并发信号量       | **M2** |
| **U7** | `nyanpasu-server`、`nyanpasu-cli`                                                                       | 1. `nyanpasu-server` 装配 `HttpServerActor` + `LocalSocketClient` + `ShellCapability::HttpServer`，支持 OpenWrt 宿主模式（Rust 类型化首启种子生成 `application.yaml`、管理用 LocalSocket 常开不可关、禁止 `stdout` 打印含凭证 URL、`--traffic-db=off                                                                                                                                                                                                                                                                                                   | memory | path`、无 RTC 时钟检查）；<br>2. 增强 `DirectoryAssets`：支持 `.gz` 直出、`Accept-Encoding`/`Vary`/`HEAD`/`ETag`/`304`、`wasm`/`ttf`/`webmanifest`MIME 与 hash 资产 immutable 缓存；<br>3.`nyanpasu-cli`新增`call --params-stdin`与可关闭的`keyring`feature（支持`NYANPASU_NO_KEYRING=1`），纳入 `test:backend-musl` | **M2** |
| **U8** | `frontend/nyanpasu`                                                                                     | 1. 非 Tauri 环境 Profile/CSS 编辑器通过 `window.open` 新标签页打开；<br>2. `error-reporting/index.ts:8` 先查 `canCall('report_frontend_events')`；全面审计 `hasPermission` → `canCall`（覆盖 `settings/clash/control` 3 个模块、`latency-test-config.tsx:185`、`configuration-status-provider.tsx:135`），只读区提示前往 LuCI；<br>3. 构建流程支持输出仅 `.gz` 静态资源包                                                                                                                                                                              | **M2** |

---

## 5. 存储分层（逐项对齐 `layout.rs::MANIFEST`）与冷启动闭环

### 5.1 全量 `MANIFEST` 路径处置表（零遗漏、防 Flash 磨损）

依据 `backend/nyanpasu-paths/src/layout.rs:179-289` 的全部 28 项路径及 Mihomo 运行目录，OpenWrt 存储映射如下：

| `PathClass`     | `MANIFEST` 条目                                                                                             | OpenWrt 介质与路径                                                                                                                                                               | 属主/权限                                       | `keep.d` 保留                                                                                                            | 写入频率与约束                              |
| --------------- | ----------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------- |
| UCI（宿主）     | `/etc/config/nyanpasu`                                                                                      | Flash (overlay)                                                                                                                                                                  | `root:root` `0644`                              | 是                                                                                                                       | 极低（仅 `procd`/路径/总开关）              |
| `Portable`      | `application.yaml`、`clash-config.yaml`、`profiles.yaml`、`profiles/`、`icons/`                             | Flash: `/etc/nyanpasu/config/`                                                                                                                                                   | `nyanpasu:nyanpasu` `0750`                      | 是                                                                                                                       | 低（仅用户主动修改/订阅更新）               |
| `Device`        | `profiles/.profile-materialization-v1`、`local/sync.yaml`、`session-state.yaml`、`migration-state.yaml`     | Flash: `/etc/nyanpasu/config/`                                                                                                                                                   | `nyanpasu:nyanpasu` `0750`                      | 是                                                                                                                       | 极低（迁移/会话锚点）                       |
| `Secret`        | `remote-access/`（`auth-secrets.json`）、`sync/credentials.json`                                            | Flash: `/etc/nyanpasu/data/`                                                                                                                                                     | `nyanpasu:nyanpasu`（目录 `0700`、文件 `0600`） | 是（OpenWrt 备份与 `sysupgrade` 共用 `/lib/upgrade/keep.d/nyanpasu`；建议导出配置前停服或用应用级导出，避免热拷贝 redb） | 极低                                        |
| `State`（低频） | `storage.db`（WebUI KV）、`backups/`、`sync/state.redb`、`sync/snapshots/`                                  | Flash: `/etc/nyanpasu/data/`                                                                                                                                                     | `nyanpasu:nyanpasu` `0750`                      | 是                                                                                                                       | 低（`storage.db` 限 `web:` 前缀与体积配额） |
| `State`（高频） | `jobs.redb`、`traffic/`（`traffic.tsdb`）                                                                   | **`jobs.redb` → RAM `/tmp/nyanpasu/logs/jobs.redb`**（上限 ≤ 2 MiB，且无 RTC 时防定时任务补跑风暴）；<br>**`traffic/` → 默认关闭**（仅实时流），可选 RAM（≤ 4 MiB）或外置 USB/SD | `nyanpasu:nyanpasu` `0700`                      | 仅外置保留                                                                                                               | **高频——严禁默认落内部 Flash**              |
| `Derived`       | `runtime/`（`staging`/`control`/`clash-config.yaml`）、`clash.pid` + **Mihomo `working_dir`（`cache.db`）** | **RAM (tmpfs): `/tmp/nyanpasu/run/`**（强制 `profile.store-fake-ip: false`）                                                                                                     | `nyanpasu:nyanpasu` `0700`                      | 否                                                                                                                       | **中~高（零 Flash 磨损）**                  |
| `Logs`          | `logs/`、`logs/core`（redb）、`migration.log`                                                               | **RAM (tmpfs): `/tmp/nyanpasu/logs/`**（硬上限 ≤ 4 MiB）                                                                                                                         | `nyanpasu:nyanpasu` `0700`                      | 否                                                                                                                       | **高（零 Flash 磨损）**                     |
| `Cache`         | `cache/`、`cache/icons`、`cache/geodata`、`cache/pac.js`、`scripts/`、`sync/staging`                        | **RAM (tmpfs): `/tmp/nyanpasu/cache/`**（硬上限 ≤ 8 MiB）                                                                                                                        | `nyanpasu:nyanpasu` `0700`                      | 否                                                                                                                       | **中（零 Flash 磨损）**                     |
| `Binary` / 只读 | `cores/`、`/usr/bin/mihomo`、`/usr/share/nyanpasu/{webui,geodata}`                                          | Flash (squashfs / overlay)                                                                                                                                                       | `root:root` `0755`                              | 随包安装                                                                                                                 | 只读（`core_bin`、`geodata_dir` 显式注入）  |
| `Legacy`        | `nyanpasu-config.yaml`、`clash-guard-overrides.yaml`、`clash.yaml`                                          | 不创建（仅 1.x 迁移兼容输入）                                                                                                                                                    | —                                               | —                                                                                                                        | —                                           |

**量化磨损验收标准（M3 退出门禁）**：在 24 小时持续运行 + 100 次节点切换 + 10 次订阅更新测试周期内，通过统计实际写入字节量（含覆盖写现有文件，如 blkio / overlayfs 写入统计），确认 Flash 写入 ≤ 2 MiB 且稳态空闲期零周期性落盘。

### 5.2 单一配置事实源与冷启动种子（修正 Round 2 P0-1）

- **绝不通过 `uci-defaults` shell 脚本手写应用 YAML**：
  - UCI `/etc/config/nyanpasu` 仅存 `procd`/宿主级参数：`enabled`、路径根、`core_bin`、`geodata_dir`、`traffic_db_mode`、`scripts_enabled`、`network_enabled`（M4 总开关）、`announced_host`（可选公告访问主机名）。自定义 `reload_service` 仅在 bootstrap 参数变更时重启服务，修改无关项不重启 Mihomo。
  - **类型化首启种子**：当 `nyanpasu-server --host-profile=openwrt` 完成 `nyanpasu-migration` 后发现 `/etc/nyanpasu/config/application.yaml` 不存在时，由 Rust 经正规 `application` schema（当前 `SCHEMA_REVISION = 4`）写入首次默认值：
    - 运行时探测路由器 LAN 接口网段（如 `br-lan` IPv4/IPv6 非 link-local 网段）：若成功探测，设置 `remote_access.http = { enabled: true, listen: lan, tls: self_signed, auth: required, port: 7899, serve_webui: true, lan_allow: [<探测到的 LAN CIDRs>] }`；若启动时尚无可用 LAN 网段，则保持 `http.enabled: false`（fail-closed），待管理员在 LuCI `Access` 页一键启用。
    - `remote_access.local_socket` 在 OpenWrt 宿主模式下结构性常开（不可被关闭），保证 LuCI 管理通道永不失联。
    - 已存在 `application.yaml` 时绝不覆盖，严格走现有 `nyanpasu-migration` 升级链。
- **核心与 Geodata 就绪**：`nyanpasu` 包通过显式 `core_bin` 默认探测 `/usr/bin/mihomo`（兼容 OpenWrt Feed `mihomo` 包）与 `geodata_dir` 默认 `/usr/share/nyanpasu/geodata`；LuCI `System` 页展示三份 geodata 与核心状态，不依赖 Mihomo 启动期静默直连 GitHub 下载。

---

## 6. OpenWrt 网络数据面设计（Phase 4：M4a + M4b）

> **分阶段交付**：M1–M3 保持纯代理端口模式；M4a 交付 **TProxy（IPv4 TCP+UDP）+ Mode B（nftables 53 端口劫持，零 `dnsmasq` 改写）**；M4b 交付 **TUN + Redirect + IPv6 捕获 + 可选 Mode A（`dnsmasq` 多实例 RAM 转发）**。透明代理全部配置均归 `nyanpasu-core`（`clash-config.yaml`）单一事实源，由 LuCI 经异步 `rpcd` → `patch_clash_system_config` 修改（不用 `form.Map` + UCI）。

### 6.1 `fw4` / `nftables` 正确集成机制

1. **独立表隔离**：使用独立表 `table inet nyanpasu`（桌面端 `nyanpasu_transparent` 独立保留），由自有 `nft -f -` 原子替换/删除，**绝不写入 `/etc/nftables.d/*.nft`**（避免污染 `table inet fw4` 原子事务拖垮整机防火墙）。
2. **`fw4` 与 `hotplug` 协同**：通过 UCI `firewall.nyanpasu=include`（`option type 'script'` + **`option fw4_compatible '1'`**）及 `/etc/hotplug.d/iface/99-nyanpasu`，仅向单一网络所有者触发幂等的「表完整性校验 + 动态 LAN/WAN 地址集刷新」（并在 24.10 / 25.12 上实测 `fw4 reload`/`restart`/`stop` 行为）。
3. **Flow Offloading 真实处理**：
   - TProxy / Redirect 走本地 `input` 而非 `forward` offload，但**开启透明代理前已进入 flowtable 的旧连接会继续绕过 `prerouting`** → 开启捕获时通过 `conntrack` 仅对 LAN 源地址定向清理已建连接（豁免路由器管理连接）。
   - TUN（M4b）经 `forward` 与硬件 offload（如 MTK PPE）冲突 → 检测 `firewall.@defaults[0].flow_offloading_hw`，启用 TUN 时拒绝或强告警。
4. **fwmark 冲突、同类插件互斥与管理口豁免**：
   - 激活前探测 `ip rule` 优先级/路由表冲突、`fwmark` 位段冲突（显式检测 `pbr` `0x00ff0000`、`mwan3` `0x3F00`、`qosify`/SQM，支持配置自定义 mark/mask/table），以及本机是否运行 `OpenClash` / `OpenWrt-nikki`（检测到活跃实例即拒绝启动）。
   - **控制面管理口豁免**：路由器自身 LuCI 端口、SSH 端口与 `nyanpasu-server` WebUI 端口的 LAN 入站访问硬编码豁免于透明劫持规则；保留地址绕过集合严格置于 Fake-IP 池拦截规则之后。
5. **LAN 访问控制与过滤开关**（仅 `nyanpasu-netd` 渲染；`nyanpasu-server`/`rpcd` 只校验与存储，配置字段位于 `acl`/顶层，随 `net_reconcile` 提交，无 UCI 双写）：
   - **规则顺序（`prerouting`，自上而下先命中先生效）**：入接口 → 管理端口豁免 → 核心 `routing-mark` → DNS 53 → `bypass_macs`/`bypass_ipv4`/`bypass_ipv6` → **允许名单** → `bypass_dst_ports` → [QUIC 拒绝：Fake-IP 目的] → Fake-IP 拦截 → **`proxy_dst_ports`** → 本地/保留地址 → [QUIC 拒绝] → 兜底 TProxy/Redirect。DNS 劫持链同样应用允许名单。
   - **允许名单**（`allow_ipv4`、`allow_ipv6`、`allow_macs`）：任一非空即启用，仅命中任一名单（同族 CIDR 集合 **或** MAC 集合）的源被代理；某一族未配置条目时，该族源仅能靠 MAC 命中，故 fail-closed。绕过名单始终优先。`allow_macs` 含非法条目时 `netd` 拒绝加载配置（不静默丢弃，避免名单变宽）。IPv6 关闭时不渲染 IPv6 名单。
   - **`proxy_dst_ports`**（端口或 `a-b` 范围，如 `80 443 8080 1000-2000`，渲染为 interval 集合并合并重叠项）：非空时，目的端口不在集合内的 TCP/UDP 在 TProxy/Redirect 之前 `return`。优先级：管理端口豁免 > `bypass_dst_ports` > `proxy_dst_ports`。**Fake-IP 目的不受此过滤**（其在核心之外无意义，放行只会导致连接失败）。
   - **`block_quic`**（默认关闭）：对本会被代理的源/目的的 UDP/443 使用 `reject`（ICMP/ICMPv6 port-unreachable），浏览器收到后立即回落 TCP；`drop` 需等握手超时（数秒）。IPv6 仅在启用 IPv6 捕获时覆盖。位于绕过/允许名单/端口过滤/保留地址之后，故不影响被豁免流量；TUN 模式不渲染该规则。
   - 全部选项缺省时渲染结果与未引入这些选项时逐字节一致（黄金文件 `backend/nyanpasu-openwrt/tests/fixtures/nft/`，并以真实 `nft -c` 在 ImmortalWrt 24.10 / OpenWrt 25.12 / snapshot 校验）。

### 6.2 Mode B（M4a 默认）与 Mode A（M4b 可选）DNS 精确机制

- **M4a 默认 — Mode B（`nftables` 53 端口劫持，零 `dnsmasq` 改写）**：
  - **关键技术细节（修正 Round 2 P1-1）**：nftables 在 `prerouting` 的 `redirect` 会将目的地址改写为**入接口主地址**（如 `br-lan` 的 `192.168.1.1`），**不会**改写为 `127.0.0.1`！
  - 因此 M4a 开启 Mode B 时，由 `nyanpasu-core` 受管配置显式注入 **`dns.listen: 0.0.0.0:1053`**（M4b IPv6 时为 `[::]:1053`；对受管注入开例外，仍禁止用户 Profile 自行绑定非回环 DNS；WAN 侧由 `fw4` 默认 WAN input reject 隔离），并合并覆盖用户 Profile 的 `dns` 段。
  - **本地域名（`.lan` / DHCP 主机名 / PTR）闭环**：`nftables` 无法按域名放行，必须由 Mihomo 受管 DNS 配置处理：
    - `fake-ip-filter` 自动注入 `+.lan`、UCI `dhcp.@dnsmasq[0].domain` 与单标签 `*`；
    - `nameserver-policy` 将上述本地后缀与反向解析转发至 `127.0.0.1:53`（本地 `dnsmasq`）。
    - **零环路证明**：路由器自身发出的查询走 `output` 链而非 `prerouting`，`dnsmasq` 上游未改，且 `dnsmasq` 在 `localservice` 下默认监听并放行 `lo`。
    - **显式副作用说明**：Mode B 下 `dnsmasq` 看到的 LAN 查询来源均为 `127.0.0.1`，基于 `dnsmasq` 的按客户端统计或广告过滤将不生效（需要该特性的用户可在 M4b 选用 Mode A）。
  - IPv6 RDNSS（`odhcpd`）与 DoT（TCP 853）拦截在 M4b 完善与提示。
- **M4b 可选 — Mode A（`dnsmasq` 多实例转发）**：
  - 动态探测 `/tmp/dnsmasq.<cfgid>.d` 写入 RAM 片段（**绝不 `uci commit` 写 Flash、绝不设 `localuse=1`** 防路由器自救死循环），Fake-IP 下设 `cachesize=0` 并按 `dnsmasq` 版本实测 `rebind_protection`。

### 6.3 M4 特权执行模型（Q4 已锁定：M4-pre 实测门控，二选一 M4-A1 / M4-A2）

无论选哪一方案，**均严格满足 5 条故障安全铁律**：① 启动先无条件清理残留 `table inet nyanpasu` 与 `ip rule`/`ip route`；② 核心意外退出立即拆除规则；③ `procd` 配置 `respawn 3600 5 0` 与 `term_timeout 15`；④ 卸载脚本 `prerm` 强制清理；⑤ 清理后读回验证归零。验收指标采用量化恢复时间 SLA（**`≤ 10s` 恢复 LAN 直连与原生 DNS**，并注明客户端残留 Fake-IP 短暂过期窗口），不做「瞬间恢复」的虚高承诺。

| 方案                                                  | 架构形态                                                                                                                                                                                | 优势                                                                                                                                                               | 代价 / 风险                                                                                                                                      |
| ----------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| **M4-A1（复用瘦身版 `nyanpasu-service` — 首选候选）** | 复用现有 `nyanpasu-service` + `ExecutionHost::Service` + 现有 2169 行 `transparent_proxy.rs`（扩展 OpenWrt `fw4`/conntrack/DNS）；`nyanpasu-server` 永不持 `CAP_NET_ADMIN`              | 1. 零重复造守护进程，直接复用 `ExecutionHost::Service` 路径（可省去 U5-3）；<br>2. `nyanpasu-server` 崩溃时 `nyanpasu-service` 仍可立即拆除规则（恢复时间 `< 2s`） | 需在 M4-pre 实测 `nyanpasu-service` musl 编译体积与 RSS（目前依赖 `axum`/`sysinfo`/`service-manager`，可能增加 ~6–10 MiB Flash、~10–15 MiB RAM） |
| **M4-A2（极小 `nyanpasu-netd` — 备选落地方案）**      | 新建极小 Linux-only 特权守护进程，复用 `nyanpasu-core-manager` 与既有 `ControlEndpoint` 契约，零 `axum`/`sysinfo`/`redb`/`boa`/`mlua`                                                   | 1. 安全隔离与 `< 2s` 独立崩溃清理同 M4-A1；<br>2. 二进制与内存极轻，严格遵守依赖最小化                                                                             | 需新增一个小型 crate 与 `ControlEndpoint` 传输适配（以及处理 `netd` 自身被 `SIGKILL` 时的 `procd` 启动清理兜底）                                 |
| ~~**M4-B（单进程 `prctl` 能力降权 — 已排除）**~~      | ~~M4 开启时 `nyanpasu-server` 在 Tokio 启动前于主线程通过 `prctl(PR_SET_KEEPCAPS)` + `capset` + `PR_CAP_AMBIENT_RAISE` 从 root 降权至 `nyanpasu` 并保留 `CAP_NET_ADMIN`/`CAP_NET_RAW`~~ | ~~仅一个进程，Flash 与 RAM 占用最小~~                                                                                                                              | **已排除**：拒绝让暴露 HTTP 的 `nyanpasu-server` 持有 `CAP_NET_ADMIN`，且排除崩溃后的 `procd` ~5–10s 黑洞窗口                                    |

> **已锁定决策（2026-11-26）**：M1–M3 MVP 不依赖 Q4 落地；在 **M3 结束 / M4 启动前**执行 1 天 `nyanpasu-service` musl 体积与 RSS 实测探针——体积与内存增幅可接受（目标 stripped ≤ 4 MiB、RSS ≤ 8 MiB）即选用 **M4-A1**，否则选用 **M4-A2**；`nyanpasu-server` 始终保持无特权运行，**正式排除 M4-B**。

---

## 7. LuCI 应用设计（`luci-app-nyanpasu`）与原生 `rpcd` Exec 插件

### 7.1 四视图精简结构（`Services → Nyanpasu`）

1. **`Overview`（服务概览与 WebUI 入口）**：通过 `nyanpasu` 专属 ubus 方法查看状态与执行固定服务启停/开机自启（**不授权通用 `rc.init`**）；核心状态与 Start/Apply/Stop；CA 指纹 + 一键下载 `.crt`（`get_remote_access_authority_pem`）+ 公告 Origin 信任预检；**Open WebUI**（仅 HTTPS LuCI 允许实时签票；同步开空窗 + `opener = null` + 跳转）。只读 ACL 仅见状态摘要，无任何写按钮与 WebUI 入口。
2. **`Network`（透明代理与 DNS — M4）**：直接调用异步 `rpcd` 读写 `nyanpasu-core`（不用 `form.Map` + UCI），展示 `get_transparent_proxy_diagnostics` 内核对象诊断与一键紧急清理按钮。
3. **`Access`（远程访问与凭证）**：监听开关、范围（MVP 限 `local`/`lan`）、端口、`lan_allow`（IPv4/IPv6 CIDR，辅以 `list_local_networks`）、CA 指纹/下载/重置、**Access Token 管理（仅提供 `viewer` 与 `operator`，列出可达 `sensitive` 命令清单）**、活跃浏览器会话踢出。
4. **`System`（核心、存储与安全策略）**：核心二进制路径与版本、Geodata 就绪状态、存储目录与流量 TSDB 开关、脚本引擎总开关（默认关闭）、清空核心日志（`clear_core_logs`）与基础诊断。

### 7.2 原生 `rpcd` Exec 插件与细粒度 ACL（修正 Round 2 P0-2 / P0-3）

- **插件路径与实现形态**：`/usr/libexec/rpcd/nyanpasu`（静态/musl 编译的 Rust 二进制，非 SUID，`0755 root:root`，随 `nyanpasu` 包安装，零 `/bin/sh`）
- **机制优势**：
  - OpenWrt 24.10 与 25.12 的 `rpcd` 对 `/usr/libexec/rpcd/*` exec 插件均**原生**使用 `uloop_process` + `ubus_defer_request` 异步执行，并通过 `stdin`/`stdout` 交换 JSON、内置超时——**彻底消除 ucode 24.10 `ubus.deferred` 兼容性问题与单线程卡死问题，且去除 `rpcd-mod-ucode` 依赖！**
  - 插件内建静态方法表：
    - 固定服务动作（`service_status`、`service_start`、`service_stop`、`service_restart`、`service_enable`、`service_disable`）：硬编码操作 `/etc/init.d/nyanpasu`，**杜绝通用 `rc.init` 跨服务越权**！
    - 应用 RPC 动作：校验方法与参数后，原位降权至 `nyanpasu`（`setgroups(0)` + `setgid(650)` + `setuid(650)`），以 `--endpoint /tmp/nyanpasu/run/rpc.sock --config /tmp/nyanpasu/cli.toml`、`NYANPASU_NO_KEYRING=1` 调用 `/usr/bin/nyanpasu-cli call <method> --params-stdin`，将 JSON 经管道送入 `stdin`，零临时文件、零 `/bin/sh`。
- **ACL（`/usr/share/rpcd/acl.d/luci-app-nyanpasu.json`）**：
  - `read` ACL：仅含 `nyanpasu` 只读方法（`service_status`, `core_status`, `remote_status`, `tls_info`, `net_diagnostics`）与 `uci` 只读 `nyanpasu`；**不含** `rc.init`、`webui_launch`、Token 列表或任何写方法。
  - `write` ACL：仅含显式枚举的 `nyanpasu` 写方法（`service_*`, `webui_launch`, `core_start`, `core_stop`, `core_switch`, `set_remote_access`, `create_token`, `revoke_token`, `revoke_session`, `reset_tls`, `export_ca_pem`, `clear_core_logs`, `net_reconcile`, `net_cleanup`）与 `uci` 读写 `nyanpasu`；**不含通用 `rc.init` 与通用 `call` 转发口**。

---

## 8. 打包、构建系统与三层验证矩阵

### 8.1 预编译二进制 + 多子架构 OpenWrt SDK 封装策略

1. **CI 编译阶段**（GitHub Actions Linux runner，使用仓库锁定 nightly + musl 交叉工具链，**禁用 `+aes`**）：
   - 产出无 AES 的 `x86_64-unknown-linux-musl` 与 `aarch64-unknown-linux-musl` 二进制（`nyanpasu-server`、`nyanpasu-cli` 关闭 `keyring`、`/usr/libexec/rpcd/nyanpasu`、以及 M4 选中方案所需组件）和 `.gz` `nyanpasu-webui` 资产。
   - **版本号规范**：遵守 `apk` 严格语义化版本（禁止裸 git hash 进 `PKG_VERSION`）。
2. **OpenWrt SDK 封装阶段**：
   - 使用 OpenWrt 24.10 SDK（`.ipk` + `usign` 签名）与 OpenWrt 25.12 SDK（`.apk` + `apk` 签名），将同一份无 AES ARM64 musl 二进制按 **`aarch64_generic`、`aarch64_cortex-a53`、`aarch64_cortex-a72`** 分别封包，加上 **`x86_64`**，产出 4 个分包：
     - **`nyanpasu`**：`nyanpasu-server` + `nyanpasu-cli` + `/usr/libexec/rpcd/nyanpasu` + `procd` init + UCI + `/lib/upgrade/keep.d/nyanpasu` + `USERID:=nyanpasu=650:nyanpasu=650`（依赖 `+ca-bundle`）。
     - **`nyanpasu-webui`**（`all`，可选）：`/usr/share/nyanpasu/webui/` 仅含 `.gz` 静态资源（~5.3 MiB）。
     - **`luci-app-nyanpasu`**（`all`）：LuCI 视图、menu、ACL、i18n（依赖 `+nyanpasu +luci-base`，**不再依赖 `rpcd-mod-ucode`**）。
     - **`nyanpasu-tproxy`**（M4 可选）：透明代理组件 + `hotplug.d` + `fw4` 脚本 + `prerm` 清理（依赖 `+nyanpasu +kmod-nft-tproxy +kmod-nft-socket +ip-full +conntrack`，M4b 增补 `+kmod-tun`）。
   - **M3 vs M5 交付边界清晰化**：M3 容器验收阶段使用 CI 产出的测试二进制 + 脚本/测试包安装验证运行态；M5 交付完整 OpenWrt 24.10/25.12 多子架构 SDK 正式包与 CI 流水线。

### 8.2 三层验证矩阵（互不替代）

| 验证层                                    | 覆盖目标                                                                                                                                                                                  | 必过证据                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| ----------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Layer 1：原生 / Musl 编译与单测**       | 中立 crate + `nyanpasu-openwrt` + `nyanpasu-server` + `nyanpasu-cli`                                                                                                                      | `lint:backend-boundaries`、`lint:architecture-ledger`、`rpc_resource_table_is_fresh`、`permission-baseline`、OpenWrt HTTP allowlist fixture、`test:backend-musl`（`arm64`+`amd64` 含 CLI）全绿；独立 production `cargo tree` 无 GUI/测试特性泄漏                                                                                                                                                                                                                                                                                                                                                                                |
| **Layer 2：无 AES CPU 与安全对抗测试**    | **显式验证无 AES 的测试环境**（`qemu-x86_64 -cpu qemu64,-aes` + ARM64 验证 `/proc/cpuinfo` 不含 `aes` + 二进制反汇编确认零 `aes*` 指令，**不盲信 QEMU 默认 `cortex-a53`**）与全量安全单测 | 1. 无 AES CPU 上真实启动、TLS 握手、日志索引零 `SIGILL`；<br>2. Lua `os`/`io`/`loadfile`/`dofile`/跨 coroutine 死循环/内存炸弹与 Boa 死循环/大对象分配均可终止；<br>3. 全传输 `External` Profile 依赖图拒绝、最终产物嵌套字段与 Provider 路径/URL 校验、延迟测试私网 URL 拦截、图标流式大小拦截、全量权限矩阵（含 SSE 与 `rpc_describe`）全绿；<br>4. `PR_SET_PDEATHSIG` 跨线程存活、`kill -9` 无孤儿核心、跨服务 ACL 拒绝测试                                                                                                                                                                                                  |
| **Layer 3：OpenWrt 容器 / VM / SDK 验收** | 24.10 (`opkg`) 与 25.12 (`apk`) 容器 + M4 QEMU VM                                                                                                                                         | 1. **M3**：容器实测首次冷启动 Rust 种子生成 `application.yaml`、原生 `rpcd` exec 异步调用与降权连同 UID Socket、两步 CA 信任 + HTTPS LuCI 签票开 WebUI（`operator`）、完整 MVP 闭环、24h Flash 实际写入量 ≤ 2 MiB、并发压测下 LuCI 可停服；<br>2. **M4**：QEMU VM 实测 `fw4` + TProxy + Mode B DNS（含 `.lan`/PTR 转发）+ conntrack 清理 + `fw4 reload`/hotplug + 核心 `kill -9` 在 SLA（`≤ 10s`）内恢复 + 管理口永不失联；M4b 加测 TUN/Redirect/IPv6/Mode A；<br>3. **M5**：多架构 `{x86_64, aarch64_generic, aarch64_cortex-a53, aarch64_cortex-a72} × {24.10 ipk, 25.12 apk}` 构建签名、干净安装、保留配置升级与卸载归零验收 |

---

## 9. 决策台账（已锁定 `Approved`，2026-11-26）

经过两轮 Codex (`gpt-6.2-sol`) × Claude (`claude-opus-5-5`) 交叉对抗审查并经用户确认，**Q1–Q6 全部决策已锁定**：

| 编号   | 决策议题                                                  | 已锁定结论（2026-11-26）                                                                                                                                                                                                                                                                               |
| ------ | --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Q1** | WebUI 默认角色与 `logs:write` / `restart_sidecar`         | **已锁定**：内置 `Role::Operator`（无定制 Grant，不含 `restart_sidecar`/`logs:write`）；前端修复 `report_frontend_events` 与 `retry_configuration_runtime` 门控；`clear_core_logs` 增补 `local` 归 LuCI                                                                                                |
| **Q2** | LuCI 只读用户能否打开 WebUI                               | **已锁定（拒绝）**：只读 ACL 仅见 LuCI 状态摘要，不开 WebUI（避免 `viewer` 读取含凭证的 Profile/日志）                                                                                                                                                                                                 |
| **Q3** | LAN WebUI 是否强制 HTTPS                                  | **已锁定（强制 HTTPS）**：坚持 `tls: self_signed` + `get_remote_access_authority_pem` 一键下载 CA + 两步信任 + 仅 HTTPS LuCI 允许签票；BYO 证书推迟至 M5 后                                                                                                                                            |
| **Q4** | M4 透明代理特权执行者选型（不阻塞 M1–M3）                 | **已锁定决策路径（M4-pre 实测门控）**：M3 末执行 1 天 `nyanpasu-service` musl 体积/RSS 探针——体积与内存可接受则选用 **M4-A1**（复用瘦身版 `nyanpasu-service` + 现有 `ExecutionHost::Service`），否则选用 **M4-A2**（极小独立 Linux-only `nyanpasu-netd`）；`nyanpasu-server` 保持无特权运行，排除 M4-B |
| **Q5** | OpenWrt HTTP 是否统一执行宿主上限及是否提供 `admin` Token | **已锁定**：`Authority::offers()` 对所有 HTTP 凭证统一执行 OpenWrt 允许白名单上限，且 OpenWrt LuCI 仅提供 `viewer` / `operator` Token 签发，彻底坚守「危险权限只能走 LuCI」                                                                                                                            |
| **Q6** | WebUI 体积（Monaco ~12 MiB）                              | **已锁定**：M3 使用完整预压缩 `.gz` 包（~5.3 MiB，含 `ETag`/immutable 缓存），M5 依实测升级峰值空间决定是否追加无 Monaco 轻量变体                                                                                                                                                                      |
