# OpenWrt / ImmortalWrt 产品定义

**状态：** `Approved`（M0–M5 基础适配已完成；2026-11-26 在 `feat/openwrt-luci-embedded` 补充交付 **OpenWrt 26** 与 **LuCI 内嵌全屏应用模式**；2026-12-11 合入主线时的容器实测发现透明代理控制面尚未贯通，见路线图 [M7 已知缺口](openwrt-roadmap.md#m7主线合入nightly-构件与功能补齐2026-12-11)）。排期与量化验收门禁见 [OpenWrt 适配路线图](openwrt-roadmap.md)，基础适配技术方案见 [OpenWrt 适配技术设计方案](../spec/2026-11-25-openwrt-adaptation/design.md)，LuCI 内嵌与 OpenWrt 26 设计方案见 [OpenWrt 26 与 LuCI 内嵌全屏应用设计方案](../spec/2026-11-26-openwrt-luci-embedded/design.md)。

---

## 1. 产品形态：单核心守护进程 + LuCI 内嵌全屏应用（主入口）+ 可选独立 LAN HTTPS WebUI

在 OpenWrt / ImmortalWrt 路由器上，Clash Nyanpasu 与桌面端共享同一套 `nyanpasu-core` 与 `nyanpasu-rpc`，不在路由器运行 Tauri 二进制；LuCI 作为认证、会话与 `acl.d` 安全边界，提供**全屏同源弹窗内嵌 React 前端**作为默认主操作面：

- **守护进程（`nyanpasu-server`）**：由 `procd` 托管，以固定数值 UID 的专用非 root 用户 `nyanpasu`（`650:650`）运行（MVP 阶段零 Linux capabilities），独占 `NyanpasuClient`、Profile/变换链、核心生命周期与事件总线；依据 `layout.rs::MANIFEST` 的 `PathClass` 将高频运行态、日志、缓存与 Mihomo `working_dir` 严格隔离至 tmpfs（保护路由器 Flash）；冷启动默认关闭独立 `:7899` HTTP/HTTPS 监听（`http.enabled = false`），仅开放同 UID 本地管理 Socket `/tmp/nyanpasu/run/rpc.sock`。
- **主操作面（LuCI 内嵌全屏应用模式，默认）**：管理员在 HTTPS LuCI Overview 页点击 **「Open Clash Nyanpasu」**，在当前页面打开全屏同源 Overlay Dialog（`<iframe>` 仅加载经 `write` ACL + HTTPS + 严格 CSP 保护的 `/cgi-bin/luci/admin/services/nyanpasu/app`，静态 `.gz` 资源由零 `ubus` CGI `/cgi-bin/nyanpasu-ui/*` 直出，右上角提供桌面风关闭按钮）。前端 `@nyanpasu/rpc` 的 `LuciRpcTransport` 在 iframe 自有 Realm 内通过 `/ubus` 调用 `nyanpasu` 对象的 `rpc_call` / 双向分片方法，由无 Tokio 运行时的同步 `/usr/libexec/rpcd/nyanpasu`（原位降权 `650:650`）直连 `rpc.sock`，在 `OPENWRT_LUCI_RPC_COMMANDS`（108 条封闭白名单 + `rpc_describe` 后置过滤）下安全开放完整代理/订阅/`system:*`/`settings:*`/`logs:write` 能力，零额外端口暴露、零 CA 手动信任门槛。
  - _注：静态 `.gz` CGI 依赖标准 `uhttpd` CGI 支持；使用 `luci-ssl-nginx` 等无 CGI 后端时可按需开启下方独立 LAN HTTPS WebUI。_
- **极简宿主与远程访问面（原生 `luci-app-nyanpasu` + 可选独立 LAN HTTPS WebUI）**：LuCI 原生页保留 Daemon/UCI `enabled` 启停、应急 `net_cleanup`、宿主引导参数（`System`）、透明代理配置（`Network`）以及独立 `:7899` LAN HTTPS WebUI 的按需开关、CA 证书与 `viewer`/`operator` Token 管理（`Access`）。`remote:*` 命令仍由服务端 `OpenWrtRemoteAccessPolicy` + 专用 `rpcd` 校验包装方法双层守护，独立 `:7899` 端口维持原有 `OPENWRT_HTTP_ALLOWLIST` 最小权限上限。

```text
默认主入口（LuCI 内嵌全屏应用，零额外开放端口、零 CA 手动信任）:
  浏览器 ──HTTPS LuCI (write ACL + 严格 CSP + postMessage nonce)──▶ /cgi-bin/luci/admin/services/nyanpasu/app
         ──静态 .gz (immutable 缓存)─────────────────────────────▶ /cgi-bin/nyanpasu-ui/* (零 ubus CGI)
         ──POST /ubus (2 并发槽 + 36 KiB/512 KiB 双向分片)────────▶ /usr/libexec/rpcd/nyanpasu (同步降权 650)
                                                                     ──(/tmp/nyanpasu/run/rpc.sock)──▶ nyanpasu-server

可选独立入口（按需开启 :7899，适合外部桌面/移动端直连或非 uhttpd 环境）:
  浏览器 ──LAN HTTPS (Session Cookie, operator + Authority::offers 白名单)──▶ nyanpasu-server (uid=nyanpasu)
```

---

## 2. 两阶段产品闭环

### 阶段 A：MVP 闭环（M1–M3，零路由器网络接管）

1. 首次启动时，`nyanpasu-server` 自动探测路由器 LAN 网段，经 Rust 类型化路径生成 `application.yaml`（rev 4）并初始化 LAN HTTPS 监听与常开本地管理 Socket；管理员在 LuCI **Services → Nyanpasu** 管理服务启停与开机自启，检查 Mihomo 与 Geodata 就绪状态。
2. 在 LuCI **Access** 页查看 CA 指纹、一键下载公开 CA `.crt`、管理 `viewer`/`operator` Access Token 与活跃会话；只读 ACL 用户仅见状态摘要，无法执行任何写操作、跨服务控制或打开 WebUI。
3. 完成 CA 信任后在 HTTPS LuCI 点击 **Open WebUI**，通过一次性 `operator` Launch Code 打开独立窗口进入 React WebUI。
4. 在 WebUI 中导入/更新受控订阅、管理 Managed Profile、激活驱动真实 Mihomo、切换节点、测延迟、看日志与实时流量；验证 `External` 路径、危险 Mihomo 字段/Provider、`system:write`、`remote:*` 与敏感配置读在服务端一律被拒，前端零 403 报错且有清晰 LuCI 引导；用户脚本引擎默认关闭，仅在 LuCI 显式开启后运行于硬沙箱中。
5. 服务重启或遭遇 `kill -9` 崩溃时，`procd` 自动拉起，保留已提交配置与最后一次显式核心启停意图，绝不遗留孤儿核心进程，且常规运行期不对内部 Flash 进行高频磨损写入。

### 阶段 B：完整路由器网关闭环（M4a–M4b + M5，透明代理 + 多子架构双生态分包）

1. **M4a**：在 LuCI **Network** 页（直接读写 `nyanpasu-core` 单一事实源，无 UCI 双写分裂）启用基于独立 `table inet nyanpasu` 的 **TProxy（IPv4 TCP+UDP）+ Mode B（nftables 53 端口 DNS 劫持，零 `dnsmasq` 改写，`.lan`/PTR 经 Mihomo 回落本地 `dnsmasq`）**，支持入站接口与绕过、LAN `conntrack` 定向清理、fwmark/同类插件冲突探测、实时内核对象诊断与一键紧急清理；`fw4 reload` 与 WAN 重拨自动保活；核心停止/崩溃在 `≤ 10s` SLA 内恢复直连与原生 DNS，且管理端口永不失联。
2. **M4b**：扩展 **TUN 模式**（含硬件 flow offload 冲突检测）、**Redirect 模式**、**IPv6 捕获**、设备 MAC/IP/端口 ACL 与可选的 `dnsmasq` 多实例 RAM 配置转发（Mode A）。

   透明代理访问控制与过滤选项（LuCI **Network** 页，经 `net_reconcile` 写入 `nyanpasu-core`；规则只由 `nyanpasu-netd` 渲染）：

   | 选项                                              | 默认 | 说明                                                                                                                            |
   | ------------------------------------------------- | ---- | ------------------------------------------------------------------------------------------------------------------------------- |
   | `acl.bypass_macs` / `bypass_ipv4` / `bypass_ipv6` | 空   | 这些客户端不被代理，优先于允许名单                                                                                              |
   | `acl.allow_macs` / `allow_ipv4` / `allow_ipv6`    | 空   | 任一非空即进入允许名单模式：仅命中的客户端被代理（同族 CIDR 或 MAC）；未匹配的 IP 族 fail-closed                                |
   | `acl.bypass_dst_ports`                            | 空   | 这些目的端口不被代理                                                                                                            |
   | `acl.proxy_dst_ports`                             | 空   | 仅代理这些目的端口/范围（如 `80 443 1000-2000`）；优先级：管理端口 > `bypass_dst_ports` > `proxy_dst_ports`；Fake-IP 目的不受限 |
   | `block_quic`                                      | 关   | 对被代理流量 `reject` UDP/443（ICMP port-unreachable），浏览器立即回落 TCP；IPv6 仅在启用 IPv6 捕获时生效                       |

   选项全部缺省时 `table inet nyanpasu` 渲染结果不变；管理端口（22/80/443/7899）永不被拦截。

   **现状（2026-12-11）**：`nyanpasu-netd` 已能按上述选项渲染并加载规则，但 `net_reconcile` 尚未把设置写入 `nyanpasu-core` 并下发给 `netd`，`nyanpasu-server` 也尚未为 Mihomo 配置 TProxy/Redirect 监听、DNS 监听与 routing-mark，因此这些选项暂不生效；LuCI 的 Network 页已移除，只保留清理残留规则，设置入口随贯通工作一并决定。

3. **M5**：CI 预编译无 AES 的 `x86_64`/`aarch64` musl 二进制，由 OpenWrt 24.10 SDK（`opkg` `.ipk` + `usign`）与 25.12 SDK（`apk` 语义化版本）按 `{x86_64, aarch64_generic, aarch64_cortex-a53, aarch64_cortex-a72}` 分别封装为 `nyanpasu`、`nyanpasu-webui`（预压缩可选）、`luci-app-nyanpasu`、`nyanpasu-tproxy`（可选）4 个标准包（M3 容器验收先用测试二进制/测试包验证运行态，正式 SDK 软件包由 M5 统一交付）。

---

## 3. 目标设备与交付边界

- **目标发行版**：OpenWrt ≥ 24.10 / ImmortalWrt ≥ 24.10（`opkg`）、OpenWrt ≥ 25.12（`apk`）以及 OpenWrt 26 / `snapshots`（`apk`），均要求 `firewall4` (`nftables`)。
- **首批目标架构**：`x86_64`、`aarch64_generic`、`aarch64_cortex-a53`、`aarch64_cortex-a72`（Linux/musl，**零硬件 AES 依赖**）。
- **推荐硬件门槛**：软路由及中高端路由器（≥ 128 MiB Flash / ≥ 256 MiB RAM，或外置存储/extroot）。不承诺 16/32 MiB 极小闪存机型。
- **验收声明**：M3–M5 以容器与 QEMU VM 实测建立工程验收证据；物理路由器认证待真实硬件实测记录补齐后再行声明。

---

## 4. 完成判据

- **共享语义与门禁**：无 GUI 宿主复用 `nyanpasu-core` 事务/持久化/回滚语义，桌面端零回归，`lint:backend-boundaries`、`lint:architecture-ledger`、`rpc_resource_table_is_fresh`、`test:backend-musl`（含 CLI）与 OpenWrt allowlist fixture 全通过。
- **无 AES 可移植性实证**：`qemu-x86_64 -cpu qemu64,-aes` 与已确认无 `aes` 特性的 ARM64 环境运行零 `SIGILL`，且二进制反汇编确认零 `aes*` 指令。
- **权限与安全硬隔离**：`Authority::offers()` 统一强制全 HTTP 凭证上限；`External` 依赖图、最终产物嵌套字段与 Provider、全链路出站 SSRF（含 Mihomo 延迟测试）、Lua/Boa 硬沙箱与可终止内存隔离、原生 `rpcd` exec 异步降权与跨服务 ACL 拒绝、零 `stdout` 凭证泄漏全部通过自动化对抗测试。
- **生命周期与存储保护**：`kill -9` 不留孤儿核心、重启遵循持久意图；24 小时压测 + 100 次切节点 + 10 次订阅更新实际 Flash 写入量 ≤ 2 MiB。
- **网络数据面与分包验收（M4–M5）**：QEMU VM 真实 `fw4` 环境下 TProxy/Mode B DNS/TUN/IPv6、重载保活与崩溃 `≤ 10s` fail-safe 恢复实证通过；多子架构 × 双包管理器安装、保留配置升级与卸载归零验证通过并记录体积/RSS。

---

## 5. 路由器运维选项与诊断包

### 5.1 开机可靠性（UCI `nyanpasu.main.*`，LuCI **System** 页可编辑）

| 选项           | 默认 | 说明                                                                                                                                                                                                                   |
| -------------- | ---- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `start_delay`  | `0`  | 开机后延迟 N 秒（0–600）再启动。仅对开机生效，手动 `start`/`restart` 不延迟。                                                                                                                                          |
| `wait_for_wan` | `0`  | 开机时等到内核出现默认路由（IPv4，或经真实接口的 IPv6）再启动；超时（默认 60 秒，高级选项 `wait_for_wan_timeout`，上限 600）后记录 `daemon.warn` 并照常启动。                                                          |
| `restart_cron` | 空   | 五段 cron 表达式（仅数字与 `* / , -`，拒绝 `@reboot` 等宏与任何 shell 元字符）。非空且服务启用时，在 `/etc/crontabs/root` 维护**唯一一条**带 `# nyanpasu-managed:restart` 标记的 `/etc/init.d/nyanpasu restart` 记录。 |

- **procd 模式**：覆盖 `boot()`。未设置延迟/等待时与默认行为完全一致（内联 `start`）；设置后在后台子 shell 中等待再调用 `start`，因此不会阻塞 rcS 与其他服务，`start_service` 仍由 procd 正常托管，崩溃重启（`respawn`）不会重复延迟。不使用 `procd_add_interface_trigger`，因为默认路由所在接口名事先未知，且该触发器每次接口 up 都会触发。后台等待以 `/var/run/nyanpasu-boot.pending` 标记取消：`start`/`stop` 删除标记，等待循环每秒检查。
- **cron 记录**：仅重写带标记的行，其余行（含其他用户的 crontab 文件）逐字保留；内容无变化时不写文件、不重载 cron，重复执行幂等。服务 `stop`、禁用、`restart_cron` 置空/非法、以及软件包 `prerm`（`/etc/init.d/nyanpasu cron_remove`）都会移除该记录；`restart` 与 `reload` 保留它，避免 cron 触发的重启在执行中改写 crontab。写入后在 cron 已启用/运行时执行 `/etc/init.d/cron reload`。

### 5.2 诊断包（LuCI **Overview** → Download Diagnostics）

`diagnostics_bundle` rpcd 方法（仅 `write` ACL，已纳入 ACL 一致性测试）返回单个脱敏纯文本文件（上限 256 KiB，单节 48 KiB，超出会截断并标注）。`nyanpasu-rpcd` 先以 root 读取仅 root 可得的事实，再降权到 `650:650` 才访问 `nyanpasu-server` 与核心二进制；`nyanpasu-server` 本身始终非特权。

| 内容                                                                                                                 | 来源与权限                                                                                       |
| -------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| `/etc/openwrt_release`、`uname -srm`、`nyanpasu*`/`mihomo` 包版本（`apk list -I` 或 `opkg list-installed`）          | rpcd（root）                                                                                     |
| 服务运行/自启状态、Socket/核心/Geodata 就绪                                                                          | rpcd `service_status`（root，`init.d running/enabled`）                                          |
| `uci show nyanpasu`                                                                                                  | rpcd（root）                                                                                     |
| 透明代理冲突报告、`nft list table inet nyanpasu`、`ip rule`、`ip -6 rule`、`ip [-6] route show table <本程序路由表>` | `nyanpasu-netd diagnostics`（root；`nyanpasu-tproxy` 未安装时标注 `not installed`）              |
| 相关 `logread` 行（含 `nyanpasu`/`mihomo`/`fw4`/`firewall`，最近 200 行）                                            | rpcd（root）                                                                                     |
| `nyanpasu-server --version`、核心 `-v`（读取 UCI `core_bin`）                                                        | 降权后（650）执行                                                                                |
| 核心状态摘要、核心日志状态与最近 200 条核心日志                                                                      | 降权后经本地 Socket：`get_core_status_summary`、`get_core_log_status_summary`、`query_core_logs` |

应用日志经 procd `stderr` 进入 syslog，故由 `logread` 覆盖；核心日志存于 redb，只能经 RPC 读取。任何一项失败只在该节内标注 `(unavailable: …)`，不影响其余内容。

**脱敏规则**（每一节在写入前经 `diagnostics::redact_text`，幂等）：

1. 所有非回环 URL（订阅链接、`ss://`、`vless://` 等，含用户信息、路径、查询与片段）替换为 `scheme://<redacted-url>`；`127.0.0.1`/`localhost`/`[::1]` 的 URL 保留，但其中的敏感参数仍会被规则 2 处理。
2. 键名含 `secret`、`token`、`password`、`passwd`、`passphrase`、`private_key`（及 `private-key`/`privatekey`）、`preshared`、`psk`、`authorization`、`cookie`、`api_key`、`access_key`、`credential`、`uuid`（不区分大小写）的值替换为 `<redacted>`，支持 `k=v`、`k: v`、`"k":"v"`（含单行紧凑 JSON）与 UCI `option k 'v'` / `uci show` 形式；`authorization`/`cookie` 的值取整行；空值保留以便判断“未设置”。
3. 局限：核心日志中的目标域名等非凭证信息不会被移除，LuCI 在下载时提示用户分享前自行检查。
