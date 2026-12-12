# OpenWrt / ImmortalWrt 适配路线图（Final Roadmap）

**状态：** `Approved`（M0 已于 2026-11-26 冻结；完成两轮交叉对抗审查且 Q1–Q6 全部拍板，按 M1 → M5 分 PR 实施）。
**基线：** `main @ 4369cd819`
**关联文档：**

- 技术设计总纲：[docs/spec/2026-11-25-openwrt-adaptation/design.md](../spec/2026-11-25-openwrt-adaptation/design.md)
- 产品定义：[docs/design/openwrt-mvp.md](openwrt-mvp.md)
- 开发规范：[docs/development/README.md](../development/README.md)

---

## 1. 恢复门禁核查结果（2026-11-25）

| 门禁项                                                                              | 状态                          | `main @ 4369cd819` 核实证据                                                                                                                      |
| ----------------------------------------------------------------------------------- | ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `NyanpasuClient` 位于 `nyanpasu-core` 且支持 Profile/脚本/持久化/核心控制/状态/关闭 | **通过**                      | Phase A–D、A2b 已合入 `main`                                                                                                                     |
| 纯 Tokio 无 GUI 装配与运行，不链接 Tauri/egui/Slint                                 | **通过**                      | `backend/nyanpasu-server`（E4a/E4b）已在 `main`                                                                                                  |
| Shell/Tauri 拥有呈现与传输，不可用能力不返回静默 no-op                              | **基本通过**（M1-5 补齐余项） | `PresentationEffectsPort` 已可选；`SystemProxy`/`AutoLaunch`/`ServiceHost` 在 M1-5 补齐                                                          |
| 共享事务与降级语义在桌面和无头端一致                                                | **通过**                      | Reconciler、Commit-First、Degradation 已统一                                                                                                     |
| 中立依赖门禁与 musl 测试验证                                                        | **通过（含 P0 清除项）**      | `lint:backend-boundaries`、`lint:architecture-ledger`、`test:backend-musl` 已就位；`gxhash`（无 AES 路由器）与 `PathResolver` 分类分层列为 M1 P0 |

**结论**：恢复门禁满足。不直接 replay 探索分支 `feat/openwrt-headless-spike`，全部基于 `main` 的正规架构演进。

---

## 2. 总体里程碑与严格前置顺序（M0 – M5）

每个里程碑拆分独立可编译、可验证、可回滚的原子 PR；**任一里程碑的退出证据未达成，不得进入下一里程碑**；M2 只验证共享能力，OpenWrt LAN HTTP 直到 M3 实际注入 OpenWrt 宿主策略、出站/产物护栏与沙箱后才启用。

```text
M0 设计冻结与两轮对抗审查（已锁定 Approved，2026-11-26）
 │
 ▼
M1 上游阻塞清除与安全地基（无 AES 哈希 + PathResolver 分层 + 沙箱/最终产物/出站护栏 + 核心绑定 + 可选能力）
 │
 ▼
M2 生产级 nyanpasu-server 与统一权限闭环（Authority::offers 白名单 + Scoped Launch Code + LAN HTTPS + 压缩资源 + 前端适配）
 │
 ▼
M3 OpenWrt MVP 闭环（nyanpasu-openwrt + 原生 rpcd exec 异步插件 + procd + Rust 冷启动种子 + 容器/磨损实测）
 │
 ▼
M4-pre（1 天探针）：实测 nyanpasu-service musl 体积与 RSS，落锤 Q4（可接受选 M4-A1，否则选 M4-A2）
 │
 ▼
M4a OpenWrt 透明代理一期（独立 table inet nyanpasu TProxy IPv4 TCP/UDP + Mode B nft 53 劫持 + conntrack + fail-safe + VM 验收）
 │
 ▼
M4b OpenWrt 完整网关增强（TUN + Redirect + IPv6 捕获 + 可选 dnsmasq 多实例 RAM 转发 + 旁路由验收）
 │
 ▼
M5 预编译二进制 + 多子架构 OpenWrt SDK 打包与 CI（24.10 opkg & 25.12 apk + 安装/升级/卸载回归 + 体积/RSS 基线）
```

---

## 3. 分阶段详细任务与量化验收标准

### M0：设计冻结与交叉对抗审查（已完成）

| 任务                                                                        | 产出                                                      | 退出证据                                                                                                                 |
| --------------------------------------------------------------------------- | --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| M0-1 编写与迭代设计总纲、路线图、产品定义                                   | `design.md`、`openwrt-roadmap.md`、`openwrt-mvp.md`（v3） | 与 `main @ 4369cd819` 源码事实逐行核实一致                                                                               |
| M0-2 两轮独立交叉对抗审查（Codex `gpt-6.2-sol` + Claude `claude-opus-5-5`） | Round 1（46 / 58）→ v2 → Round 2（68 / 74）→ v3           | 全部 P0/P1（含 `rpcd` exec 插件、`application.yaml` 种子、Mihomo 最终产物/出站、`PathClass` 分层、多子架构封装）均已闭环 |
| M0-3 用户最终拍板 Q1–Q6                                                     | 文档锁定 `Approved`（2026-11-26）                         | 权限边界、HTTPS 策略、M4-pre 探针门控（M4-A1 / M4-A2）与 M5 预编译策略全部定稿                                           |

---

### M1：上游阻塞清除与安全地基（PR 1–5）

**目标**：扫清所有影响路由器运行、安全边界和 Flash 寿命的底层阻塞，桌面端零回归。

| 单元                                                  | 内容                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | 量化验收证据                                                                                                                                                                                                                     |
| ----------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **M1-1 可移植哈希（解除 F10）**                       | 移除 `nyanpasu-runtime`（`nyanpasu-logging`）、`nyanpasu-core` dev-dep 及 `tools/log-index-bench` 对 `gxhash` 硬件 `+aes` 的强制依赖；清理 musl 目标的 `+aes` rustflags                                                                                                                                                                                                                                                                                                                                                                                                             | `aarch64`/`x86_64` musl 无 `+aes` 编译通过；`qemu-x86_64 -cpu qemu64,-aes` 与已确认 `/proc/cpuinfo` 无 `aes` 的 ARM64 环境启动、TLS、日志索引零 `SIGILL`，且二进制反汇编确认零 `aes*` 指令                                       |
| **M1-2 `PathResolver` 分类分层与核心/Geodata 注入**   | 沿用 `layout.rs::MANIFEST` 的 `PathClass`，为 `PathResolver` 增加易失根覆盖（`Derived`→`runtime_dir`、`Logs`→`logs_dir`、`Cache`→`cache_dir`，及可配置的 `jobs.redb`/`traffic/` 与 Mihomo `working_dir` 路由，桌面端 100% 回退原路径）；增加显式 `core_bin` 与 `geodata_dir` 覆盖                                                                                                                                                                                                                                                                                                   | 桌面端所有路径测试零变动；单测覆盖 `MANIFEST` 全部 28 项路径，高频运行态/日志/缓存与 Mihomo `cache.db` 均不落入 `config_dir`/`data_dir`                                                                                          |
| **M1-3 脚本硬沙箱、最终产物深度策略与全链路出站防护** | 1. Lua 最小 `StdLib` + 清洗 `_G`（移除 `loadfile`/`dofile`/`collectgarbage`、`load` 仅文本）+ 内存与跨 coroutine/pcall 累计指令配额；Boa `RuntimeLimits` + 可终止内存隔离执行边界；OpenWrt 默认禁用脚本与 JS `HttpModuleLoader`；<br>2. 在完整 transform + `keep_inherited` 后的**最终产物边界**实施深度字段与 `proxy-providers`/`rule-providers` 路径/URL 校验（涵盖 `profile.store-fake-ip: false`）；<br>3. `nyanpasu-net`（订阅/图标流式字节上限 + 解析后私网 IP 阻断 + 每跳重定向复检）与 `clash_api.rs:256` 延迟测试最终 URL 校验；<br>4. 回归验证非 Mapping YAML 处理（F12） | 安全对抗单测全绿：Lua `os`/`io`/`loadfile`/`dofile`/coroutine 死循环/内存炸弹与 Boa 死循环/大对象分配均可终止；被禁顶层/嵌套字段与越界 Provider 路径在校验与应用双边界被拒；私网订阅/图标/延迟测试 URL 与超大响应均被拦截        |
| **M1-4 核心绑定与持久启停意图（解除 F7/F8）**         | `CoreLifetime::BoundToHost`（持久监督线程 spawn + `PR_SET_PDEATHSIG` + spawn 后父 PID 复核，禁止对核心二进制用 `setcap`，复用现有 epoch PID 回收）；在 `application.yaml` 现有模型增加核心启停意图字段（reconciler 串行持有）；新增 `stop_core` 与 `get_remote_access_authority_pem`（均 `expose = [local]`）；`clear_core_logs`、`get_remote_access_certificate`、`list_local_networks` 增补 `expose = [local]`                                                                                                                                                                    | 集成测试验证：辅助线程退出不误杀核心、服务端 `kill -9` 后核心同步退出且重启无双核心、显式 `stop_core` 重启后保持停止、`get_remote_access_authority_pem` 仅返公开 CA；`rpc_resource_table_is_fresh` 与 `permission-baseline` 通过 |
| **M1-5 可选宿主能力与透明代理观测迁移（解除 F1–F6）** | `SystemProxy`/`AutoLaunch` 设为可选宿主能力（返回结构化 `Unsupported`）；`ServiceHost` 区分「无服务」与「存在但不可安装」；将 3 个透明代理查询命令迁入 `nyanpasu-rpc/src/commands/system/proxy.rs`（`_summary` 暴露 `[http, local]`，完整状态与 `_diagnostics` 仅 `[desktop, local]`）                                                                                                                                                                                                                                                                                              | `lint:backend-boundaries`、`lint:architecture-ledger` 与全量桌面端测试通过                                                                                                                                                       |

---

### M2：生产级 `nyanpasu-server` 与统一权限闭环（PR 6–8）

**目标**：完成共享服务端远程访问、统一准入裁决与前端适配（仅验证共享能力，OpenWrt LAN 在 M3 注入完整策略后启用）。

| 单元                                                        | 内容                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | 量化验收证据                                                                                                                                                                                                                                                                            |
| ----------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **M2-1 `Authority::offers()` 白名单与 HTTP 安全边界**       | 将静态默认拒绝的 `HostTransportPolicy` 接入 `Authority::offers()`，并同步传给 `registry.rs`（`dispatch` + `describe_context`）、直接路由与 `http/routes.rs:532`（SSE）；全传输禁止 OpenWrt `External` Profile（同快照递归检查依赖图）；`LaunchCodeRecord` 绑定 `(grant, listener_generation, expiry)`，新增 `issue_http_launch_code(grant)`（`expose = [local]`，拒绝 `owner`/`remote`）                                                                                                                                                                    | 全量权限矩阵测试：高危命令、4 个敏感配置读（`get_clash_info`/`get_clash_config`/`clash_api_get_configs`/`get_app_config`）、`set_profile_valid_fields`、`clear_storage`、`External` 依赖图在所有 HTTP 凭证下一致被拒，并与 `rpc_describe`、SSE 完全同步；listener 重建即作废旧 code/SSE |
| **M2-2 `nyanpasu-server` 持久化 LAN HTTPS、双栈与压缩托管** | 装配 `HttpServerActor` + `LocalSocketClient` + `ShellCapability::HttpServer`（OpenWrt 下管理 LocalSocket 常开不可关、**严禁 `stdout` 打印含凭证 URL**）；`lan_allow` 升级 `Vec<IpNet>` 支持 IPv4+IPv6 双栈（不含 link-local）；`HttpEndpoint::lan` 改读动态 SAN；TLS accept 循环增加并发信号量 + 握手超时；支持 `--traffic-db=off\|memory\|path` 与无 RTC 时钟检查；`DirectoryAssets` 支持 `.gz`、`Accept-Encoding`/`Vary`/`HEAD`/`ETag`/`304` 与完整 MIME；`nyanpasu-cli` 新增 `call --params-stdin` 与可关闭 `keyring` feature 并纳入 `test:backend-musl` | 集成测试验证 IPv4/IPv6 `lan_allow`、热更新 SAN 生效、`stdout` 零凭证、并发压测下本地 Socket 可响应；`test:backend-musl` 含 `nyanpasu-cli` 全通过                                                                                                                                        |
| **M2-3 前端 WebUI 浏览器与权限协同适配**                    | 非 Tauri 编辑器新标签页打开；修复 `error-reporting/index.ts:8` 先查 `canCall('report_frontend_events')`；全面审计 `hasPermission` → `canCall`（含 `settings/clash/control` 3 模块、`latency-test-config.tsx:185`、`configuration-status-provider.tsx:135`）并补充 LuCI 引导；产出仅 `.gz` 静态资源包                                                                                                                                                                                                                                                        | 浏览器集成测试：`operator` 登录 WebUI 零 403 报错、无死按钮、日常代理/订阅/编辑器新标签页工作正常，只读区明确引导至 LuCI                                                                                                                                                                |

---

### M3：OpenWrt MVP 闭环（纯代理模式，PR 9–11）

**目标**：在 OpenWrt 24.10 与 25.12 容器中打通安全、低磨损、零断网风险的端到端 MVP 闭环（使用 CI 产出的测试二进制与测试包验收运行态，正式多子架构 SDK 打包在 M5）。

| 单元                                                                  | 内容                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | 量化验收证据                                                                                                                                                                                                                                                                 |
| --------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **M3-1 `nyanpasu-openwrt` Target Crate**                              | 新建 `backend/nyanpasu-openwrt`（仅依赖 foundation + `nyanpasu-paths`）：OpenWrt HTTP 默认拒绝白名单与锁定 fixture、Rust 类型化冷启动种子（生成 `application.yaml` rev 4）、无 `/etc/machine-id` 设备标识（F11）、UCI 主机名/域名 SAN 供给、最终产物深度策略表；更新 `backend-boundaries.ts`、`policy.ts`、`test-backend-musl.ts`                                                                                                                                                                                                                                                                             | `lint:backend-boundaries`、`lint:architecture-ledger`、`test:backend-musl` 与 OpenWrt HTTP allowlist fixture 全绿                                                                                                                                                            |
| **M3-2 原生 `rpcd` Exec 插件、`procd` 与 `luci-app-nyanpasu`（MVP）** | 编写编译型 Rust 原生异步 `rpcd` exec 插件 `/usr/libexec/rpcd/nyanpasu`（零 `/bin/sh`：固定服务名 `/etc/init.d/nyanpasu` 启停 + 原位降权 `setgroups(0)`/`setgid(650)`/`setuid(650)` 经管道 `--params-stdin` 调 CLI）；`openwrt/nyanpasu/`（固定 `USERID:=nyanpasu=650:nyanpasu=650`、`start_service` 安全创建验证 `/tmp/nyanpasu` `0750` 与 `chown -h`、`respawn 3600 5 0`、`term_timeout 15`、窄 reload、`/lib/upgrade/keep.d/nyanpasu`）；`luci-app-nyanpasu`（`Overview` + `Access` + `System` 视图、逐方法 ACL 零通用 `rc.init`、仅 `viewer`/`operator` Token、HTTPS 签票门禁与两步 CA 信任、中英文 i18n） | `read` ACL 仅见状态且全部写方法/`webui_launch`/跨服务控制均被拒；慢 RPC 调用期间 LuCI 其他页面完全不卡顿；重启容器后 `/tmp/nyanpasu/run/rpc.sock` 自动重建且 CLI 正常连通；修改无关 UCI 项不重启服务                                                                         |
| **M3-3 容器端到端验收与磨损/内存基线**                                | 在 `immortalwrt/rootfs:x86-64-openwrt-24.10.4` 与 `openwrt/rootfs:x86-64-25.12.6` 运行真实 `procd` + `uhttpd` + `rpcd` + LuCI + `nyanpasu-server` + `nyanpasu-cli` + `mihomo`                                                                                                                                                                                                                                                                                                                                                                                                                                 | 全闭环通过：冷启动自动种子化 `application.yaml` → CA PEM 导出信任 → HTTPS LuCI 开 WebUI（`operator`）→ 导入/激活 Profile → 切节点 → 高危项 WebUI 被拒/LuCI 成功 → `kill -9` 恢复无孤儿；24h + 100 次切节点 + 10 次订阅更新实际 Flash 写入量 ≤ 2 MiB；记录体积与稳态/峰值 RSS |

---

### M4：OpenWrt 完整网络数据面（M4-pre + M4a + M4b，PR 12–16）

**目标**：交付稳健、可诊断、故障安全的现代 `fw4`/`nftables` 透明代理能力，所有网络配置归 `nyanpasu-core` 单一事实源。

| 单元                                                      | 内容                                                                                                                                                                                                                                                                                                                                                                     | 量化验收证据                                                                                                                                                                                                                                                                 |
| --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **M4-pre 探针（1 天）**                                   | 实测 `nyanpasu-service` 在 `x86_64`/`aarch64` musl 下的编译可行性、stripped 体积与运行时 RSS                                                                                                                                                                                                                                                                             | 产出实测对比数据，最终落锤 Q4（体积与内存可接受选 M4-A1，否则选 M4-A2；排除 M4-B）                                                                                                                                                                                           |
| **M4a-1 透明代理规则引擎与特权执行者**                    | 按 Q4 选定方案实现 OpenWrt 透明代理控制与 `table inet nyanpasu` 规则（TProxy IPv4 TCP+UDP + Mode B nftables 53 劫持；受管注入 `dns.listen: 0.0.0.0:1053`、`fake-ip-filter` 含 `+.lan`/UCI domain/`*` 及 `nameserver-policy` 回落 `127.0.0.1:53`；管理端口豁免；Fake-IP 优先）+ fwmark（`pbr`/`mwan3`）/路由表/OpenClash/nikki 冲突探测 + LAN 源地址 `conntrack` 定向清理 | 单测覆盖规则生成、冲突拒绝、管理口豁免、清理后读回验证；**绝不写入 `/etc/nftables.d/*.nft`**                                                                                                                                                                                 |
| **M4a-2 `fw4` 协同、故障安全与 LuCI `Network` 页**        | 启动无条件清理、核心退出即时拆除、`fw4` include（带 `fw4_compatible '1'`）与 `hotplug.d/iface` 刷新、`prerm` 卸载清理；LuCI `Network` 页直接经异步 `rpcd` 调 `patch_clash_system_config` 与 `get_transparent_proxy_diagnostics`（零 `form.Map` 回滚分裂）+ 一键紧急清理                                                                                                  | OpenWrt QEMU VM（真实 `fw4` + `nftables` + `netifd` + `mihomo`）实测：IPv4 TCP/UDP TProxy、Fake-IP、Mode B DNS（含 `.lan`/PTR 正常解析零环路）、开启前旧连接 conntrack 清理、`fw4 reload`/WAN 重拨保活、核心 `kill -9` 在 SLA（`≤ 10s`）内恢复直连与原生 DNS、管理口永不失联 |
| **M4b-1 TUN、Redirect 与 IPv6 捕获**                      | 扩展 TUN（含 `flow_offloading_hw` 冲突检测）、Redirect、IPv6 捕获（受管 `[::]:1053`、`odhcpd` RDNSS 提示与可选 DoT 853 拦截）及设备 MAC/IP/端口 ACL                                                                                                                                                                                                                      | QEMU VM 实测 IPv4/IPv6 TProxy、TUN、Redirect 与硬件 offload 冲突拒绝/诊断                                                                                                                                                                                                    |
| **M4b-2 可选 `dnsmasq` 多实例转发（Mode A）与旁路由验收** | 动态探测 `/tmp/dnsmasq.<cfgid>.d` 写 RAM 片段（绝不 `uci commit`、绝不设 `localuse=1`、Fake-IP 下 `cachesize=0` 并实测 `rebind_protection`）及旁路由验收文档                                                                                                                                                                                                             | QEMU VM 实测多实例 `dnsmasq` 转发与崩溃/停服零残留还原                                                                                                                                                                                                                       |

---

### M5：预编译二进制 + 多子架构 OpenWrt SDK 打包与发布 CI（PR 17–18）

**目标**：交付 OpenWrt 24.10（`opkg`）与 25.12+（`apk`）双生态多子架构正式软件包与自动化 CI。

| 单元                                               | 内容                                                                                                                                                                                                                                                                                                                                                                                              | 量化验收证据                                                                             |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| **M5-1 预编译二进制 CI 与 OpenWrt Feed Makefiles** | 新增遵循 `docs/development/workflow.md#github-workflows` 与 `actions.lock` 的工作流：CI 用锁定 nightly 编译无 AES `x86_64`/`aarch64` musl 二进制与 `.gz` WebUI；OpenWrt 24.10 SDK（`usign`）与 25.12 SDK（`apk` 语义化版本 + 签名）按 `{x86_64, aarch64_generic, aarch64_cortex-a53, aarch64_cortex-a72}` 封装 4 个标准包（`nyanpasu`、`nyanpasu-webui`、`luci-app-nyanpasu`、`nyanpasu-tproxy`） | 全架构矩阵 × 双包管理器全部构建签名成功                                                  |
| **M5-2 安装 / 升级 / 卸载全周期回归与体积评估**    | 在干净容器中实测安装、`/lib/upgrade/keep.d/nyanpasu` 升级保留、卸载 `prerm` 规则与文件归零；测量升级峰值空间、首载耗时与 RSS，据此决定是否追加无 Monaco 轻量 WebUI 变体                                                                                                                                                                                                                           | 全矩阵安装/升级/卸载报告入档；明确注明容器/QEMU 验收边界，物理路由器支持待实测后另行声明 |

---

## 4. 核心风险台账（全部在设计期闭环）

| 风险                                                                                                   | 严重度 | 设计期拦截措施                                                                                                                                                                                  |
| ------------------------------------------------------------------------------------------------------ | ------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `gxhash` 致无 AES 路由器 `SIGILL`                                                                      | **P0** | M1-1 移除强依赖；`qemu-x86_64 -cpu qemu64,-aes` + ARM64 无 `aes` 实测 + 二进制零 `aes*` 反汇编检查                                                                                              |
| WebUI 经 `External` 路径 / Lua `os`/`io`/`loadfile` / Mihomo 嵌套字段与 Provider / 延迟测试越权或 SSRF | **P0** | M1-3 + M2-1：全传输禁 `External`（递归依赖图）、脚本默认关+硬沙箱+可终止内存隔离、最终产物边界深度校验（覆蓋 `keep_inherited` 与 `providers`）、`nyanpasu-net` + `clash_api.rs` 全链路出站过滤  |
| `rpcd` `rc.init` 跨服务越权、24.10 `ucode.c` 异步不兼容、跨 UID 临时文件 `EACCES`、`/var` symlink      | **P0** | M3-2：原生 `rpcd` exec 插件 `/usr/libexec/rpcd/nyanpasu`（原生异步 `uloop_process` + `ubus_defer_request` + 固定服务名 + 原位降权管道 `--params-stdin`）+ 规范路径 `/tmp/nyanpasu/run/rpc.sock` |
| `uci-defaults` 手写遗留 `nyanpasu-config.yaml` 导致 schema 漂移/属主错误                               | **P0** | M3-1：彻底废弃 shell 写 YAML，由 `nyanpasu-server` Rust 首启按 `application.yaml` rev 4 类型化生成                                                                                              |
| `procd stdout` 将 Launch URL 泄入 `logread` / 明文 HTTP LuCI 签票                                      | **P0** | M2-2 + M3-2：受管模式禁止 `stdout` 打印凭证 URL；LuCI 仅 HTTPS 允许签票；`get_remote_access_authority_pem` 仅返公开 CA PEM                                                                      |
| `/etc/nftables.d` 污染 `fw4` 事务 / 崩溃残留规则致断网                                                 | **P0** | M4a：独立 `table inet nyanpasu` 不进 `fw4` 事务 + 启动无条件清理 + 核心退出拆除 + `respawn 3600 5 0` + `term_timeout 15` + 管理口豁免 + `≤ 10s` SLA                                             |
| `runtime/`、`logs/`、`jobs.redb`、`traffic.tsdb`、Mihomo `cache.db` 磨损 Flash                         | **P0** | M1-2：按 `layout.rs::MANIFEST` `PathClass` 全量分层，全部高频/衍生/日志/缓存与 Mihomo `working_dir` 导向 tmpfs，禁 `store-fake-ip`，默认关持久化 TSDB                                           |
| Rust nightly 与 OpenWrt SDK 稳定版冲突 / ARM64 子架构拒装                                              | **P0** | M0 锁定「CI 预编译无 AES musl 二进制 + SDK 多子架构（`generic`/`cortex-a53`/`cortex-a72`）封装」                                                                                                |
| 无 RTC 时钟滞后、fwmark/同类插件冲突、并发 DoS                                                         | **P1** | M2-2 + M4a-1：无 RTC 保留 Local 管理并延迟证书、单调时钟 TTL、探测 `pbr`/`mwan3`/OpenClash/nikki、TLS/SSE/下载/重建并发限额                                                                     |
