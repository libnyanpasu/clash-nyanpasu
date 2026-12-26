# OpenWrt 主推化：应用内管理、ubus 目标、内核管理、TUN 与 TProxy

**日期：** 2026-12-25
**状态：** r5，Gemini Neon 与 Carbon 均已批准，实施中。
**基线：** `main` @ `e5857988f`，`nyanpasu-runtime` @ `d87da5e0a`。

本文件取代以下旧决定：

- `2026-11-25-openwrt-adaptation` §6.3 的 netd 方案（M4-A2）与 4 MiB 体积上限；改用旧文档中的 M4-A1（service 方案）。
- `2026-11-26-openwrt-luci-embedded` 中「`remote.*` 不经 LuCI 提供」和手写的 111 条命令白名单。

## 1. 目标

LuCI 里的「打开 Clash Nyanpasu」成为 OpenWrt 上的主产品，LuCI 只保留入口和启动项。

| #   | 需求                                                 | 章节   |
| --- | ---------------------------------------------------- | ------ |
| R1  | RPC 增加 OpenWrt 的 ubus 目标，权限与桌面一致        | §4     |
| R2  | 去掉独立的 tproxy 包，在 server/runtime 内实现       | §5、§6 |
| R3  | 包之间的依赖版本明确，不会混用不同版本               | §8     |
| R4  | OpenWrt 不支持系统代理                               | §7     |
| R5  | OpenWrt 支持 TUN 和 TProxy，前端用 `<Platform>` 标记 | §5–§7  |
| R6  | 用自己的内核管理下载、更新、切换内核                 | §3     |

已由用户决定：接受以 root 运行 `nyanpasu-service`；DNS 劫持默认开启并可由用户配置；在新 worktree 开发。

非目标：24.10（opkg）的 CI 构建；局域网 WebUI（HTTP）的命令白名单扩大；多 WAN 策略编排；dnsmasq 片段模式；自动下载内核（由用户在应用内点击）。

## 2. 现状中影响设计的事实

- **透明代理在 OpenWrt 上端到端不通。** 没有代码写 `/tmp/nyanpasu/run/tproxy.json`；server 不配置 Mihomo 的 DNS 监听；server 与内核以 uid 650、零 capability 运行，TUN 和 TPROXY 都缺少 `CAP_NET_ADMIN`。
- **内核无法下载，断点有五处。** `update_core`、`get_core_version` 只在 Tauri；最新版本和进度查询不提供给 LuCI 所用的 local 通道；安装目标是可执行文件所在目录 `/usr/bin`，uid 650 不可写；版本读取只看同一目录；`--core-bin` 会让所有内核名都解析到同一个文件。
- `ServiceHostManagement::ExternallyManaged`（守护进程由外部监管，应用只探测和接管）已实现，但还没有组合根使用它。
- service 的 `status` 子命令先调用 `get_service_manager()`，在没有 systemd/OpenRC 的系统上直接失败。
- service 已有透明代理：表 `inet nyanpasu_transparent`、标记 `0x10000`/`0x20000`、路由表 233、规则优先级 10000。没有 DNS 劫持和访问控制。
- `0x10000`、`0x20000` 落在 OpenWrt `pbr` 的掩码 `0x00ff0000` 内，会冲突；`mwan3` 使用 `0x3f00`。
- `nyanpasu_ipc` 的请求没有 `deny_unknown_fields`，旧 service 会静默忽略新字段。
- `UnifiedRpc` 对未 `expose` 的共享命令也已生成中立处理函数，只是不对外提供。
- `FsBinaryInstaller` 直接覆盖目标文件，空间不足会损坏原有内核。
- server 用 `PathResolver::with_base_dirs` 构造路径，`install_dir` 为 `Err`，因此目前找不到 `/usr/bin` 下的内核；只靠 `--core-bin`。
- OpenWrt 的 `OutboundPolicy::PublicOnly` 只作用于延迟测试；订阅和图标的 HTTP 适配器在 `compose.rs` 中没有接上，仍是 `Unrestricted`。
- 协调器在 service 拒绝应用且内核停止时规划「退回本地」；service 端点恢复在 `ExternallyManaged` 下返回不可重试错误并永久暂停。
- `/lib/upgrade/keep.d/nyanpasu` 保留整个 `/etc/nyanpasu/data/`。
- 上游行为（已读源码）：
  - `fw4 reload` 只清空 `inet fw4`；`fw4 flush` 会删除所有表。
  - 包升级时 `default_prerm` 执行 `stop`，`default_postinst` 执行 `start`，不会改变 enable 状态。
  - `luci.mk` 支持 `LUCI_EXTRA_DEPENDS`；`package-pack.mk`（25.12）的 `EXTRA_DEPENDS` 要求带版本约束。
  - Mihomo 所用 sing-tun 在 `auto-redirect` 开启且存在 fw4 时，会写 `/etc/nftables.d/0-*-auto-redirect.nft` 放行 TUN 接口并执行 `fw4 reload`；它的 NAT prerouting 链优先级是 `dstnat + 1`。
  - 上一条已对照 Mihomo `v1.19.35` 与 sing-tun `v0.4.30`：表名固定为 `inet mihomo`，片段是 `/etc/nftables.d/0-mihomo-auto-redirect.nft`；每次启动先清理再建立。`tun.dns-mode: disabled` 只关闭 DNS 改写，不影响其余重定向。标记 `0x2023`/`0x2024` 只在配置了 `route-address-set` 或 `route-exclude-address-set` 时使用，且该形态不允许同时设置全局 `routing-mark`。
  - Mihomo 实际使用的 DNS IPv6 是 `dns.ipv6` 与顶层 `ipv6` 同时为真；后者在本应用中默认由 `overrides.ipv6` 管理为 `false`。

## 3. 内核管理（R6）

### 3.1 一条路径规则

OpenWrt 上内核放在 `data_dir`（默认 `/etc/nyanpasu/data`）。查找顺序在 server、service 和版本读取三处一致：

```text
<data_dir>/<可执行文件名>  →  /usr/bin/<可执行文件名>
```

- server 不再传 `--core-bin`。`PathResolver` 增加设置 `install_dir` 的构造方式，`main.rs` 传入可执行文件所在目录，否则 `/usr/bin` 后备不生效。`--core-bin` 参数保留给其他无界面部署。
- service 的查找顺序相同，启动参数见 §5.1。
- 版本读取改为由注入的来源直接返回该内核的二进制路径。桌面端的来源仍返回 sidecar 路径，行为不变；server 的来源用 `find_binary_path`。
- `HttpUpdaterBackend` 的 `destination_dir` 在 OpenWrt 组合根传 `data_dir`；其他宿主不变。

UCI 选项 `core_bin` 删除。`uci-defaults` 脚本：若旧值不是 `/usr/bin/mihomo`、文件存在且 `<data_dir>/mihomo` 不存在，建立符号链接，再删除该选项。

`keep.d` 改为只列状态文件（配置目录、数据目录中的数据库、备份、`remote-access/` 和 `native-store` 中的 `cache.db`、`selector-cache.json`、迁移标记），不含内核与 geodata。`remote-access/` 存有根证书密钥和令牌，漏掉会使所有客户端失去信任。脚本目录在 `cache_dir`（内存）下，不属于此列。不排除内核时，`sysupgrade` 会把几十 MiB 的内核打进内存里的备份包。`sysupgrade` 本来就不保留软件包，重装包后需要重新下载内核，文档写明。

### 3.2 安装过程

- `FsBinaryInstaller` 的普通复制改为：在目标目录写临时文件，设权限 `0755`，同步文件，原子改名，再同步目录。失败时删除临时文件，原内核不变。临时文件建立失败时沿用现有提权后备。
- 停止运行中的内核之前检查目标文件系统：剩余空间须不小于二进制与 4 MiB 余量之和，否则返回带所需与可用字节数的类型化错误。暂存目录在 OpenWrt 上是内存，压缩包与解压结果会同时存在：下载前要求可用空间不小于 `Content-Length` 的 4 倍，没有该响应头时跳过；解压后若仍不足，报告同一类错误并清空暂存目录。写入中途的 `ENOSPC` 走上一条的清理路径。
- OpenWrt 上不安装内核附带的代理技能文件（`stage_companion`）：路由器用不到，而且它在空间检查之前就写入闪存。
- 首次安装当前选中的内核后触发一次协调，使「缺少内核」直接变成运行。
- **没有内核时允许保存配置。** `CandidateCheck` 目前会因找不到二进制而拒绝导入并启用订阅等修改。改为：目标内核与已提交的内核相同且二进制不存在时，跳过内核校验并提交，运行状态报告「缺少内核」。切换到未安装的内核仍然拒绝。
  - 该路径不调用 `workflow.checked()`，因为候选没有经过内核校验。
  - `ResolveCoreBinary` 与宿主无关，不再触发「退回本地」，`converge()` 也不为它再循环一轮。否则桌面端在服务模式下缺少内核时，会把正常的 service 标记为失败。
  - 安装二进制成功即任务成功。若之前保存的配置随后被内核拒绝，任务不改判失败，由协调状态和内核问题显示原因。
- `clash-rs` 与 `clash-rs-alpha` 的 `linux-aarch64` 制品是 glibc 动态链接。`aarch64` + `musl` 构建中更新器返回明确的「该平台不支持」错误，`fetch_latest_core_versions` 对它们返回空版本，界面据此不提供下载。

### 3.3 geodata

桌面端随包提供 geodata，OpenWrt 不提供。Mihomo 缺少它时从 github.com 下载；`mihomo -t` 每次都在新的临时目录中运行，所以每次保存配置都会重新下载，无法访问 GitHub 时第一份带 `GEOIP`、`GEOSITE` 规则的订阅永远通不过校验。

- 在 OpenWrt 上安装内核的同一个任务里，若 `data_dir` 缺少 `Country.mmdb` 或 `geosite.dat`，用更新器已有的镜像选择一并下载并原子写入。来源与 `scripts/src/prepare` 为桌面端打包的相同。写入前确认闪存在扣除内核与 4 MiB 余量后仍放得下，否则跳过。跳过或下载失败只记录警告，不影响内核安装；再次安装内核时重试。
- 位置就是 `data_dir`，即不传 `--geodata-dir` 时的默认值。`FsNativeStore` 已从这里复制到各内核的工作目录，`FsCountryIndexSource` 也读取这里，不需要改动。PR 5 之前内核工作目录在 `runtime_dir`，第二份在内存；改由 service 运行后在闪存上，体积届时按实测写入文档。
- `check_home()` 在 Unix 上改为符号链接，不再把几十 MiB 复制到内存。Mihomo 若判定文件损坏，只会替换临时目录中的链接。`acquire()` 仍然复制普通文件，因为它拒绝符号链接；`check_config` 的 `SAFE_PATHS` 要加上 `resource_dir`，server 端它与 `data_dir` 不同。
- 只有使用 `geodata-mode` 或 ASN 规则的配置仍由 Mihomo 自行下载对应文件。

### 3.4 命令与进度

`get_core_version`、`update_core` 移到 `nyanpasu-rpc`，保持 `expose = []`：HTTP 与 local 仍不提供，由 §4 自动进入 ubus。

`update_core` 只返回任务编号。下载进度在前端来自完整活动快照的 `tasks`，而 `ActivityHydrator` 对浏览器只取不含 `tasks` 的摘要。改为按 `canCall('get_activity')` 选择完整快照，`readOnly` 也按对应命令的 `canCall` 判断，不再看 `surface`；LuCI 传输没有推送，有进行中的下载时每秒刷新一次，结束后重新读取版本，并对本会话发起的下载显示失败原因。

## 4. Ubus 目标（R1）

### 4.1 派生规则

`RpcTarget` 增加 `Ubus`。资源表生成器的规则：**所有中立命令默认属于 `Ubus`**，与 `expose` 无关；`#[rpc(no_ubus = "原因")]` 显式排除。原生命令和事件不属于它。

`Ubus` 只在 OpenWrt 宿主上存在，所以 `no_ubus` 的含义就是「路由器上没有这个功能」。宿主缺少的能力用它表达，不新增 `ShellCapability`，普通无界面 server、CLI、HTTP 和桌面的行为都不变。已有的必需 capability 仍照常生效。

首批排除：

| 命令                                                                                    | 原因                                                                                                        |
| --------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `patch_system_settings`                                                                 | 系统代理、守护、PAC、自启动（R4）；`get_sys_proxy` 已由必需 capability 排除                                 |
| `set_service_mode`、`get_service_install_prompt`、`status_service`                      | 服务由 procd 管理；`status_service` 还决定服务管理页是否显示。内核状态用 `get_service_status_summary`，保留 |
| `get_hotkeys`、`get_hotkey_functions`、`set_hotkeys`                                    | 无全局快捷键                                                                                                |
| `is_tray_icon_set`、`is_widget_icon_set`、`get_core_dir`、`is_appimage`、`is_portable`  | 桌面外壳                                                                                                    |
| `apply_network_automation`、`get_network_automation_status`、`request_wifi_name_access` | 无网络观察器                                                                                                |
| `commands/settings/sync.rs` 的全部命令                                                  | server 未注入同步适配器                                                                                     |
| `create_http_launch_url`                                                                | 总是签发 admin，被 OpenWrt 策略拒绝                                                                         |
| `get_local_socket_status`                                                               | server 未提供该状态                                                                                         |

- `luci_policy.rs` 删除，不再有第二份白名单。
- 测试：`Ubus 集合 == 中立命令 − no_ubus`；对「命令、原因」列表做快照。实施时逐条核对其余新增命令在 server 上能完成一次调用；做不到的加入排除表，而不是留下 `allowed: true` 却必然失败的命令。
- 当前权限基线包含 `RpcTransport::Ubus` 并重新生成；只有冻结的历史映射在比较前去掉 `ubus`。

### 4.2 传输识别

rpcd 在 `Hello.optionalFeatures` 中发送 `ubus`。server 只有在 `HostProfile::OpenWrt` 下才接受它；接受后该连接按 `RpcTransport::Ubus` 准入和审计。不改协议版本，不给 `Hello` 加字段（`Frame` 是 `deny_unknown_fields`）。

实现时要同时改四处，缺一处就不通：

- `Session::receive_inner` 中写死的 feature 列表加入 `ubus`，否则它会被静默丢弃。
- `HostTransportPolicy::allows` 对 `HttpAllowlist` 放行 `Ubus`，与 `Desktop`、`Local` 相同。
- `LocalServer` 目前不知道宿主类型，由组合根传入是否接受 `ubus`；不依赖 PR 3 的 `ServerInfo.host`。
- 替换用的 `response_too_large`（§4.4）仍经 `session.send()` 发出，否则该请求一直占用待处理名额。

server 未接受时（升级过程中旧进程仍在运行），rpcd 返回「服务版本不一致，请重启服务」的类型化错误，不退回 `Local`。

**这不是安全边界。** 能打开套接字的只有 uid 650，它本来就是 Owner。真正的边界是 rpcd 的 `write` ACL：`rpc_*` 和启停方法只在 `write` 中，`read` 只有 `service_status`。因为应用能更换 root 运行的内核和配置，**拥有本应用 LuCI 写权限等同于 root**，ACL 描述和文档要写明。

### 4.3 宿主策略

`RemoteAuthPolicy::openwrt` 已在 server 端强制 HTTPS、必须认证、只签发 viewer/operator、不能监听任意地址、不能关闭本地套接字。因此 `remote.*` 经通用通道提供不会绕过它们，rpcd 里重复的校验和专用方法可以删除。`FinalArtifactPolicy::openwrt_strict` 保留。

`OutboundPolicy::PublicOnly` 需要真正接到 `ReqwestNetworkAdapter` 与 `SubscriptionHttpFetcher`（§2）。这会使局域网地址的订阅在 OpenWrt 上被拒绝，与既定策略一致，单独提交并写入更新说明。`test_stun_server` 只在 ubus 上提供，调用者已等同 root，不加限制。

### 4.4 有状态的功能

rpcd 每次调用一个进程，因此：

- **日志会话**：`Ubus` 连接用固定 owner `ubus`，断开时跳过 `close_logs()`，由已有的 45 秒租约回收。LuCI 管理员之间不隔离，因为他们权限相同；沿用已有的 16 个会话、4 个文件的上限。
- **连接详情**：增加查询 `get_clash_connection_details`。`StreamsActor` 只在有订阅者时计算详情，所以由它持有一个 10 秒的需求租约，每次查询续期；租约由冷变热时立即用最近一帧计算并返回。前端在 LuCI 传输上每 2 秒轮询，仅在页面可见时进行。
- **过大的响应**：`LocalServer` 编码响应超过 4 MiB 时目前直接断开连接，改为返回 `response_too_large` 错误并保留连接。大小检查必须在 `session.send()` 之前，否则该请求已被标记为完成，无法再替换成错误。
- **事件**：继续用现有的轮询与重新同步。

### 4.5 迁移到中立的原生命令

保持原命名空间和 `expose = []`：

- `get_core_version`、`update_core`（在 PR 2）
- `create_config_backup`、`list_config_backups`、`delete_config_backup`
- `probe_profile_url`、`url_delay_test`、`test_stun_server`、`get_ipsb_asn`
- `get_app_update_changelog`

根证书导出使用已有的中立查询 `get_remote_access_authority_pem`。

仍为原生：`accept_usage_notice`（server 不要求首次运行确认）、`flush_system_dns_cache`（需要提权）、`get_storage_locations`（涉及迁移目录，OpenWrt 由 UCI 决定）以及窗口、对话框、服务安装命令。HTTP 下 `update_core` 不可用的两个测试必须原样通过；断言 Tauri 分发器的那个测试改写。

`specta_export.rs` 增加导出 `UBUS_COMMANDS`（带是否为变更）。`luci-transport.ts` 由它推导变更命令，删除手写的 `LOCAL_ONLY_MUTATIONS`。

超过 25 秒的调用（订阅导入等）维持现有语义：结果未知，前端重新同步，不当作失败。

## 5. 权限与进程（R2、R5）

```text
procd ─┬─ nyanpasu-service  (root)  ── mihomo (root，TUN/TPROXY)
       └─ nyanpasu-server   (650)   ── /var/run/nyanpasu_ipc.sock ─→ service
rpcd ─ nyanpasu-rpcd (exec，降权到 650) ── rpc.sock ─→ server
```

### 5.1 启动

`/etc/init.d/nyanpasu` 用同一个脚本管理两个 procd 实例。启动 service 之前：

1. 建立 `config_dir`、`data_dir`（650 所有，与现在相同）和 `/etc/nyanpasu-service`（root 所有，0755）。
2. 写 `/etc/nyanpasu-service/native-store-owner.json`，绑定 `readlink -f` 后的 `data_dir` 与 650:650；临时文件加改名，root 所有，0644。内容未变时不写。
3. 启动命令为 `nyanpasu-service server --service --nyanpasu-config-dir <config_dir> --nyanpasu-data-dir <data_dir> --nyanpasu-app-dir /usr/bin`。两个目录先经 `readlink -f`，server 使用同样的值：service 会报告规范化后的配置目录，server 用它判断内核是否属于自己，不一致会被当作其他实例的内核。
4. `term_timeout` 设为 service 停止内核的上限（90 秒）加余量；procd 的 stdout 关闭。

service 的 `/var/lib/nyanpasu-service`、`/var/run` 在 OpenWrt 上位于 tmpfs（`/var → /tmp`），日志和运行时文件不写闪存。`<data_dir>/native-store` 里的 `cache.db` 会写闪存；`store-fake-ip` 已被策略禁止，写入限于选择记录。

`reload` 执行 `start`，由 procd 比较实例参数，只重启变化的实例；不再先 `stop`。保留现有的 `BOOT_PENDING_FILE` 判断，避免启动等待期间的 UCI 变更提前启动服务。增加对 `dhcp`、`network` 的重载触发，使本地域名和 LAN 设备更新。

不传 `--local-ipc-policy`，与桌面端相同：server 在每次协调时按 `clash_control_channel`（默认 `PreferIpc`）指定。内核的 tmpfs 支持 POSIX ACL 时控制器走 `/var/run/nyanpasu-core` 下的套接字，不支持时退回回环 TCP 加密钥并记录警告，两种都能用。service 自己的套接字用属主和权限位授权，不依赖 ACL。

### 5.2 server 端

- `ServiceHostManagement::ExternallyManaged`。
- **探测不启动子进程。** 组合根提供一个 `ServiceProcessControl` 实现，直接用 IPC 客户端查询状态并返回 `StatusInfo`。这同时避开 `status` 子命令对服务管理器的依赖。套接字不存在或拒绝连接时报告 `Stopped`。安装、启停等方法返回 `ExternallyManaged` 错误。
- **不退回本地内核。** 引入宿主策略 `Selectable`（现有行为）和 `ServiceOnly`，由 `ServiceHostManagement` 推导，OpenWrt 为后者。它必须贯穿三处，只改 `effective_host` 会造成 `converge()` 死循环：
  - `effective_host` 恒为 `Service`。
  - `plan::plan()` 不产生 `FallBackToLocal`；应用被拒绝时得到 `NotInEffect`，`converge()` 不再 `continue`。
  - service 未就绪时结论为 `Waiting`，就绪后由健康检查触发协调。
- **端点恢复不永久暂停。** 现有两处上限都要处理，它们限制的是提权启动和重连循环，而这里从不启动守护进程：
  - `ServiceActor::recover_endpoint()`：`ExternallyManaged` 下守护进程停止时返回可重试的 `BackendUnavailable`，不尝试启动，不改 `restart_attempts` 与 `exhausted`。
  - `ServiceRecovery`：`ServiceOnly` 下不累加 `attempts`（它是 `u8`），不检查 `RECOVERY_BUDGET`，也不因不可重试的错误暂停，只保留 `RECOVERY_INTERVAL`（5 秒）作为两次尝试的最小间隔。
  - 因此恢复由「端点处于 `Degraded`」驱动，不依赖就绪代次：procd 在 10 秒的健康检查之间就拉起 service，或探测结果为 `Unknown` 时，代次都不会增加。收到 `ServiceReadiness` 且端点为 `Degraded` 时立即尝试一次，不等下一个 tick。
  - 启动竞态（server 先于 service）时所有权尚未建立，走 `WaitForService`，就绪后接管。
- 在同一位置（迁移之后、创建 `NyanpasuClient` 之前，见 §6.3）把 `enable_service_mode` 固定为 `true`，值不同时才写，全新安装和升级都执行。这样已有的「透明代理需要服务模式」检查无需分支。`ServiceOnly` 下拒绝把它改为 `false`。

### 5.3 故障行为

| 事件                 | 结果                                                                                              |
| -------------------- | ------------------------------------------------------------------------------------------------- |
| 内核崩溃             | service 移除规则，局域网直连；内核恢复后由端口发布触发重新应用。TUN 见 §6.4                       |
| server 崩溃          | 期间 service、内核和规则继续工作；server 恢复后会重启内核，有一次短暂中断                         |
| server 正常重启      | 先停止内核并移除规则，恢复后重新应用；期间直连                                                    |
| service 被 `SIGKILL` | 内核（`Independent`）和规则暂时保留；procd 拉起后 `recover()` 清理规则并回收内核，server 重新协调 |
| service 和内核都死亡 | 网关 TPROXY 失败放行（§6.1）；REDIR、本机捕获和 DNS 劫持在 service 被拉起前不可用                 |
| `init.d stop`        | service 收到 `SIGTERM`，清理规则并停止内核                                                        |
| 反复崩溃             | `respawn` 不设次数上限，保证 `recover()` 最终执行                                                 |

server 恢复后重启内核是现有行为：已确认的运行快照只在内存里，未经确认的内核会被停止。本次不改，只要求中断后自动恢复。

### 5.4 安全说明

`data_dir` 归 650 所有，而内核以 root 执行，所以 uid 650 等同于 root。桌面端的安装模型相同（用户可写的数据目录，root 服务）。本设计不声称 server 是权限隔离边界；它保留降权，是为了减少意外写入和网络监听面的直接影响。校验二进制归属没有意义，因为更新正是由 650 写入的。

## 6. 透明代理与 TUN（R5）

### 6.1 service 规则的修改（所有 Linux）

- **标记与路由**：捕获位 `0x01000000`，出口位 `0x02000000`，规则优先级 900，路由表 233 不变。标记避开 `pbr` 和 Tailscale（`0x00ff0000`）、`mwan3`（`0x3f00`），优先级排在 `mwan3`（1001 起）之前，也避开常见的手工优先级 100。常量放在 `nyanpasu_ipc`，供 `runtime_builder` 与 service 共用，不提供用户配置。
- **归属识别按数值解析** `(优先级, 标记/掩码, 路由表)`，不比较字符串，因为 `iproute2` 输出不带前导零。同优先级的无关规则不算冲突；只有标记位重叠或引用表 233 的外部规则才报错。
- **残留清理**：归属检查接受与当前或旧版常量完全一致的条目，与 nft 表是否存在无关；添加规则前总是先清理自己的规则和路由。这样 `fw4 flush` 只删掉表时也能重新应用，不会重复添加。未启用 IPv6 时跳过 IPv6 检查，并容忍内核没有 IPv6。
- **失败放行**：网关规则先执行 `tproxy`，后设置标记。没有监听套接字时 `tproxy` 中断该规则，包按原路转发。本机捕获和 REDIR 没有这个性质。
- **fake-IP 优先**：范围（`fake-ip-range`，启用 IPv6 捕获时加上 `fake-ip-range6`）由 service 从自己持有的 `effective_config()` 读取并截断主机位，不放进请求：它可能来自配置文件，server 的副作用输入里没有。`enhanced-mode` 为 `fake-ip` 而未写范围时用 Mihomo 的默认值。从固定的保留地址中去掉 `198.19.0.0/16`。
- **漂移检查**：处于启用状态时，service 每 30 秒确认表和规则仍存在；缺失时重新应用一次，失败则报告错误状态。因此不需要 fw4 include 和 hotplug 脚本。
- **MihomoAlpha**：service 目前只接受 `Mihomo`，与配置校验不一致，改为两者都接受。

`prerouting` 的规则顺序固定为：

1. 出口标记返回 → 目标为本机返回 → 目标端口 53 返回（仅 DNS 劫持生效时）。
2. 本机 TPROXY 启用时：`iifname "lo"` 且带捕获标记的 TCP/UDP → `tproxy`。本机流量的筛选在 `output` 完成，不受以下规则影响。
3. 入接口不在 `interfaces` 内 → 返回。WAN 和未选中的 VLAN 到此为止。
4. `sources` → `block_quic` → fake-IP 捕获 → `bypass_ports` → 保留地址返回 → 其余捕获。

`output` 链同理：端口 53 返回（DNS 劫持生效时）→ fake-IP 捕获 → 保留地址返回 → 其余捕获，TPROXY 与 REDIR 相同。

`bypass_ports` 必须在 fake-IP 之后：fake-IP 不可路由，先放行会使按域名的连接中断。因此它只对真实 IP 生效，界面说明需要按域名直连时使用 `fake-ip-filter`。

### 6.2 DNS 劫持

配置字段 `transparent_proxy.dns_hijack: Option<bool>`，`None` 表示使用宿主默认：OpenWrt 为开，其他为关，现有桌面用户行为不变。`transparent_proxy.dns_port` 默认 1053。

本节与 §6.4 的「Mihomo 系列」只指 `Mihomo` 与 `MihomoAlpha`，不是代码中包含 `Meow` 的 `MIHOMO_FAMILY`。

生效条件：劫持开启、`interfaces` 非空、内核为 Mihomo 系列，并且透明代理或 TUN 已启用。

- 规则：独立的 NAT 链，`dstnat - 10`，对网关接口的 TCP/UDP 53 做 `redirect to :dns_port`，IPv4 与 IPv6 都包含。
- 捕获链对目标端口 53 直接返回。`mangle` 先于 `dstnat`，否则发往 `8.8.8.8:53` 的查询会先被 TPROXY 当作普通 UDP。
- `output` 链同样对目标端口 53 返回。路由器自身的 DNS（dnsmasq 上游）因此直连，不会形成「Mihomo → dnsmasq → Mihomo」回路。
- 应用规则之前，用已有的 `ss` 检查确认内核进程在 `dns_port` 上监听；无论捕获模式都检查 TCP 和 UDP；IPv6 只在内核启用 IPv6 时检查。Go 会打开双栈套接字，因此 `*:端口` 与 `[::]:端口` 都满足 IPv4 检查。
- IPC 请求增加 DNS 与访问控制字段，并提供 `is_active()`（捕获启用或 DNS 劫持启用）。下列位置现在用 `mode == Disabled` 判断停用，都改用它：`CoreActor` 的 `ReconcileTransparentProxy`、`legacy_disabled_transparent_proxy_response`、`client/transparent_proxy.rs`、service 的 `reconcile_locked`。
- `TransparentProxyDesired` 增加 `enable_tun_mode`、内核类型和解析后的 `dns_hijack`。每次应用的运行时版本变化都重新协调一次，不再只在端口变化时触发；service 在版本与请求都未变时直接返回。

运行时配置的注入是 `execute()` 内的最后一个 `BuiltinStepKind`，这样最终配置与配置检查器显示的步骤图一致。它对「由配置文件控制 DNS」同样有效，后续步骤不能改写它：

- 强制 `dns.enable: true`、`dns.listen: ":<dns_port>"`。不改变 `enhanced-mode`。
- `dns.nameserver` 缺失时 Mihomo 使用内置默认值；显式为空时启动失败，此时填入与现有 TUN 相同的默认上游。
- TPROXY/REDIR 捕获启用且 `transparent_proxy.ipv6` 为关时强制 `dns.ipv6: false`，否则客户端得到 AAAA 记录后会从未捕获的 IPv6 绕过代理。TUN 自己处理 IPv6，不改。设置页说明这一点，并说明开启时还需要「IPv6」总开关。
- 合并 `nameserver-policy`：`*`（单标签主机名）、`+.lan`、`+.<本地域名>` 和私有、链路本地地址的反向区（`+.10`、`+.16.172`–`+.31.172`、`+.168.192` 接 `.in-addr.arpa`；`+.d.f`、`+.c.f`、`+.8.e.f`–`+.b.e.f` 接 `.ip6.arpa`）→ `127.0.0.1:53`（dnsmasq）。公网反向查询仍由 Mihomo 处理。配置文件中已有的同名键优先。
- 合并 `fake-ip-filter`：`*`、`+.lan`、`+.<本地域名>`；`fake-ip-filter-mode` 不是黑名单时跳过。
- 本地域名由 init 脚本从 `dhcp.@dnsmasq[0].domain` 读取（默认 `lan`），以 `--local-domain` 传给 server。
- **防止回路**：dnsmasq 可能把上述查询转发给上游，取决于 `domainneeded`、`local`、`server` 等设置，不能逐项推断。因此保证它的上游查询在两种模式下都不回到 Mihomo：
  - TPROXY/REDIR：`output` 链对端口 53 返回（见上）。
  - TUN：OpenWrt 上把 dnsmasq 的 uid 合并进 `tun.exclude-uid`。init 脚本用 `id -u dnsmasq` 取得并以 `--dnsmasq-uid` 传入；取不到时 TUN 下不合并指向 dnsmasq 的策略，诊断给出警告。用户配置了 `include-uid` 或 `include-uid-range` 时同样处理。已被用户的排除项覆盖时不重复添加，重叠的区间会使 nftables 集合创建失败。

`FinalArtifactPolicy` 的 `allow_managed_dns_listen` 删除。每次构建时由 `RuntimeBuilder` 算出本次注入的监听地址，作为参数传给最终校验，只放行完全相同的值；劫持关闭时没有例外。

`redirect` 把目标改为入接口地址，所以监听必须是通配地址；fw4 默认拒绝 WAN 入站，与混合端口的暴露面相同。

### 6.3 网关接口与 allow-lan

- init 脚本用 `ubus call network.interface.lan status` 取 `l3_device`，没有时取 `device`，以 `--lan-interface` 传入；都没有时不传该参数。
- 默认值只写一次。`ClashConfig` 顶层增加持久化字段 `transparent_proxy_defaults_applied`（默认 `false`），与 `dns` 等专用字段一样不进入 `ClashSettings` 和通用补丁。不能放在 `TransparentProxyConfig` 中，它的补丁类型和界面视图是派生的。OpenWrt 上若它为 `false` 且已知 LAN 接口：`interfaces` 为空则写入该接口并把 `local` 设为 `false`，然后置为 `true`。此后完全以用户设置为准，启用时不做推断，因此现有的 `EmptyTarget` 校验保持原位。写入发生在 `compose.rs` 迁移之后、创建 `NyanpasuClient` 之前，直接写带版本的 YAML，文件不存在时创建；全新安装和升级都执行，不经过内核校验和副作用。路由器本机流量默认不捕获，因为它包含 server 自己的下载，而且没有失败放行。
- service 要求监听为通配地址。`allow_lan` 属于 `overrides`，不在同一个补丁类型里，因此在 `ClashConfigActor` 的决策中一并处理：启用网关 TPROXY/REDIR 时原子地写入 `allow_lan: true`；此后任何使「网关捕获启用且 `allow_lan` 为假」的修改都返回校验错误，包括 `patch_runtime_access` 这条路径。仅 DNS（TUN）不要求 `allow_lan`。
- 所选接口的 fw4 区域必须允许入站。默认 `lan` 满足；访客或 IoT 区域常为 `REJECT`，TPROXY 和 DNS 重定向都会被拒绝。诊断对这种接口给出警告，不修改用户的防火墙。

### 6.4 TUN

- OpenWrt 上且内核为 Mihomo 系列时，`auto-redirect` 由应用强制为 `true`，用于放行 fw4 转发；`auto-route`、`auto-detect-interface` 保持现有默认。`clash-rs` 不写入该键。`auto-redirect` 要求 `auto-route`，用户显式关闭后者时不写 `auto-redirect`，诊断给出警告。
- OpenWrt 上配置未指定时写入 `auto-redirect-input-mark: 0x04000000` 与 `auto-redirect-output-mark: 0x08000000`，避开 `mwan3` 的掩码。TUN 下不写全局 `routing-mark`。
- 发往路由器自身的 DNS 由 §6.2 的 NAT 链处理。为此 IPC 请求允许「捕获关闭、仅 DNS」，service 在该形态下要求 TUN 已启用，其他形态仍与 TUN 互斥。
- 我们的 DNS 链先于 sing-tun 的 NAT 链；连接已建立 NAT 映射后，后者不再改写。
- `dns_hijack` 关闭时，OpenWrt 上同时关闭 TUN 自带的劫持：`dns-hijack: []`，并设 `dns-mode: disabled`。劫持开启时不写 `dns-mode`。
- 模式切换（TProxy ↔ TUN）在一个补丁里完成，不经过两者都开的状态。
- **残留**：内核被 `SIGKILL` 时，sing-tun 的表和 fw4 片段会留下，REDIRECT 指向已关闭的端口。下一次以 TUN 启动时它会自行清理；其余情况由 service 负责。
  - **标记**：service 启动或重载到带 `auto-redirect` 的配置之前，在 `/etc/nyanpasu-service` 写标记，记录 sing-tun 的规则优先级范围，以及标记模式下的后备规则优先级（默认 32768）。片段在闪存上，断电后仍在，所以标记也要持久化。没有标记时不动 `inet mihomo`，它可能属于用户自己运行的 Mihomo。
  - **时机**：内核每次离开 `auto-redirect` 都执行清理，包括正常停止、关闭 TUN、切换内核、启动失败和异常退出；另外在 service 启动恢复时，以及停止时 `core_manager.shutdown()` 之后。同一标记对应的下一次 `auto-redirect` 启动不需要先清理。
  - **前提**：按离开方式区分。
    - 停止、切换、崩溃、启动恢复、关闭：先确认旧内核已经退出；`quarantine` 中仍有未确认的进程时保留标记，稍后重试。
    - 原地更新（`PATCH` 或重载，进程不退出，例如关闭 TUN 或 TUN 切到 TProxy）：新配置提交成功后才清理并删除标记。应用前不清理，回滚后保留标记。
  - **步骤**：删除表、片段和 sing-tun 的 `ip rule`（默认优先级 9000–9010 和标记中的后备规则），删除过片段时执行 `fw4 reload`，全部成功后才删除标记。各项不存在视为已完成，断电重启后表已不在也能继续。`ip rule` 必须清理：`strict-route` 留下的 `unreachable` 规则会继续阻断流量。它只删除指向 sing-tun 路由表或属于其 `unreachable` 形态的条目。
- **漂移**：`fw4 flush` 会删除 sing-tun 的表，我们不能单独重建它，只能重启内核。运行中的内核使用 `auto-redirect` 时，service 每 30 秒检查该表，与我们自己的规则是否启用无关。
  - 先在该内核实例上观察到过这张表，之后缺失才算漂移。sing-tun 可能退回 iptables，那时表从未出现，不能据此重启。
  - 发现漂移时用 `CoreManager` 新增的停止方法，发布 `Stopped { reason: None }`。它在控制锁内核对检查时的 `epoch` 与版本，不一致则放弃，避免停掉刚应用的内核。普通的 `stop()` 会发布 `StopReason::User`，协调器把任何原因都当作失败而不再应用；在 service 内部重启则会让协调器再重启一次。协调器看到「已停止、无失败」后应用一次。
  - 协调器对这种停止没有次数限制，因此由 service 限制：10 分钟内最多一次。再次缺失时不停止内核，改为在状态中报告错误。

### 6.5 访问控制

从 netd 移入以下能力，其余不移：

```yaml
transparent_proxy:
  mode: tproxy
  local: true
  interfaces: [br-lan]
  ipv6: false
  dns_hijack: null # null = 宿主默认
  dns_port: 1053
  sources: { mode: all, entries: [] } # all | exclude | include；MAC 或 CIDR
  bypass_ports: [] # 目标端口
  block_quic: false
```

- `sources` 同时作用于代理和 DNS：被排除的设备使用 dnsmasq。TUN 模式不支持 `sources`、`bypass_ports` 和 `block_quic`：sing-tun 接管全部转发流量，只排除 DNS 会造成不一致。界面在 TUN 下禁用这些设置并说明。
- 状态中捕获与 DNS 劫持分开报告：`NetworkTransparentProxyStatus` 的 `active`、`mode` 只表示捕获，另加 `dns_hijack_active`。这样 TUN 加仅 DNS 时，`useTransparentProxy` 的「已生效」判断不变。
- 不移入：DoT 拦截、管理端口列表（`fib daddr type local` 已覆盖路由器自身）、dnsmasq 片段模式、conntrack 清空、自定义标记。

诊断增加警告（不阻止启用）：检测到 OpenClash、PassWall、HomeProxy、nikki 的 nftables 表；mwan3 或 pbr 正在运行；启用了软件或硬件流量卸载（启用前已建立的连接可能继续绕过代理）；接口所在区域拒绝入站。

### 6.6 版本约束

`REQUIRED_SERVICE_MIN` 提高到包含上述字段的 service 版本。旧 service 会静默忽略 DNS 字段，且标记不同，不能只靠解码失败发现。桌面端走已有的启动自动更新。

## 7. 前端（R4、R5）

### 7.1 宿主事实

`ServerInfo` 增加 `host: openwrt | generic`（`serde(default)` 为 `generic`），`kind` 不变。`rpc_describe` 在应用路由渲染前完成，没有闪烁问题。

`PlatformInfo` 增加可选的 `backendHost`。应用在认证入口内用快照的值嵌套一层 `PlatformProvider`，并转交外层的 `bridge` 与 `window`（不传会重置为 `none`），`usePlatform`、`matchesPlatform` 因此直接可用：

```tsx
<Platform when="openwrt">…</Platform>
<Platform unless="openwrt">…</Platform>
<Platform when={['linux', 'openwrt']}>…</Platform>
```

- `when` 与 `unless` 互斥，用类型约束。`'linux'` 仍表示 Linux 桌面端。
- `openwrt` 表示后端宿主，LuCI 内嵌和局域网 WebUI 都匹配。不从 `bridge === 'luci'` 推断。
- 没有 `backendHost` 时 `openwrt` 为假。`detectRuntime` 保持同步，不变。
- `<Platform>` 决定「该宿主上有没有这个功能」，`canCall` 决定「当前通道能不能调用」，两者同时使用。
- `matchPlatform` 的映射形式不接受 `openwrt`，避免优先级歧义。

### 7.2 清单

| 位置                                                                       | OpenWrt 上               |
| -------------------------------------------------------------------------- | ------------------------ |
| 系统代理：设置页磁贴、标题栏菜单、当前代理、代理守护、PAC                  | 隐藏                     |
| 仪表盘代理快捷方式：`system` 按钮、「至少一个」计数、顺序选择              | 隐藏并排除               |
| 托盘、桌面组件、快捷键、自启动、服务管理、应用更新、设备同步：导航项和路由 | 隐藏，直达时重定向       |
| 活动中心、内核状态、内核问题操作中指向服务页和更新页的链接                 | 隐藏                     |
| TUN、透明代理的磁贴、配置、诊断                                            | 显示                     |
| DNS 劫持、访问控制                                                         | 显示（新增）             |
| 内核管理                                                                   | 显示                     |
| 远程访问，以及集成页中的 HTTP 服务与令牌                                   | LuCI 内显示              |
| 存储页的配置备份、自定义 STUN 服务器测试                                   | 由桌面限定改为 `canCall` |
| 存储页的目录迁移                                                           | 隐藏                     |
| 外部控制面板「打开」                                                       | 改用 `window.open`       |

- 标题栏「收集日志」维持现状：LuCI 内隐藏，局域网 WebUI 由其现有条件决定。
- `useTransparentProxy`：支持的宿主为 `linux` 或 `openwrt`。OpenWrt 上 `enable_service_mode` 由后端固定为真，现有判断不需分支；指向服务页的提示改为指向网络设置。
- 仪表盘磁贴的已保存配置只含 `system` 时，在 OpenWrt 上按空配置处理并显示默认项，不改写保存值。
- 诊断卡片目前嵌套在「当前代理」中，需移出。
- `capabilities.tsx` 对非桌面主体拒绝 `remote:*` 的规则删除，改为信任 `rpc_describe`。
- 没有内核时，仪表盘的内核状态显示「未安装内核」并链接到内核管理。
- 顺带修正：`canCall('get_sysproxy')` 与实际命令名 `get_sys_proxy` 不符。该修正单独提交。

远程访问页在 OpenWrt 上：

- 只提供策略允许的选项：不显示「任意地址」、纯 HTTP、可选认证，以及 admin 与自定义授权。
- 不显示 `127.0.0.1` 地址；它指向访问者自己的电脑。隐藏打开系统证书查看器的按钮；根证书用 §4.5 的查询加浏览器下载。
- 「在浏览器打开」：同步打开空白页，清除其 `opener`，再请求 operator 启动码并跳转到 `https://<当前路由器主机名>:<端口>/?code=<启动码>`，避免弹窗拦截。主机名是 IPv6 字面量时加方括号。监听范围为「本机」时禁用。LuCI 本身是纯 HTTP 时沿用现有规则，拒绝签发启动码。

局域网 WebUI 不能调用 `patch_clash_system_config`，因此 TUN/TProxy 的开关由 `canCall` 隐藏。

### 7.3 LuCI

删除 `access.js`（`network.js` 已由 #7123 删除）。保留：

- 概览：应用入口、运行状态、启动/停止/重启、开机启用、下载诊断包。
- 系统：启动延时、等待 WAN、定时重启、数据目录，以及只有启动参数能决定的 `scripts_enabled`、`traffic_db`、`announced_host`、`allow_insecure_http_embed`。

只用 LuCI 标准组件。ACL 只保留这些页面和通用通道需要的方法，读写划分见 §4.2。停止服务即紧急恢复网络，不再单独提供清理按钮。诊断包里的 netd 部分改为 `get_transparent_proxy_diagnostics` 的结果。

UCI 删除 `core_bin`、`geodata_dir`、`network_enabled`。geodata 见 §3.3，包内的空目录不再安装。升级脚本把旧 `geodata_dir` 中已有而 `data_dir` 缺少的文件移入后者，再删除选项。

## 8. 软件包（R3）

| 包                    | 架构   | 内容                                                    | 依赖                                   |
| --------------------- | ------ | ------------------------------------------------------- | -------------------------------------- |
| `nyanpasu`            | 每架构 | server、cli、rpcd 插件、**nyanpasu-service**、init 脚本 | 见下                                   |
| `nyanpasu-webui`      | all    | 前端资源                                                | `nyanpasu (=本版本)`                   |
| `luci-app-nyanpasu`   | all    | LuCI 入口                                               | `nyanpasu`、`nyanpasu-webui (=本版本)` |
| ~~`nyanpasu-tproxy`~~ | —      | 删除                                                    | —                                      |

- `nyanpasu` 依赖：`ca-bundle`、`kmod-tun`、`kmod-nft-tproxy`、`ip-full`、`ss`。`fw4` 通常带来的 `nftables-json`、`kmod-nft-fib`、`kmod-nft-nat` 也显式列出。
- 精确版本用 `EXTRA_DEPENDS` / `LUCI_EXTRA_DEPENDS` 写成 `nyanpasu (=$(PKG_VERSION)-r$(PKG_RELEASE))`。三个 Makefile 的版本来自同一次构建。这样 `apk upgrade nyanpasu` 要么同时升级全部，要么报错，不会留下混合版本。
- 旧的 webui 和 LuCI 包对 `nyanpasu` 的依赖没有版本，单靠上一条挡不住第一次升级时的混合。`nyanpasu` 另外声明与低于本版本的 `nyanpasu-webui`、`luci-app-nyanpasu` 冲突（`EXTRA_DEPENDS` 中的 `!包名 (<版本)`）；若 SDK 不支持，则由升级说明要求整体 `apk upgrade`，并依靠 §4.2 的版本不一致提示。
- `nyanpasu` 以 `PROVIDES:=nyanpasu-tproxy` 替代旧包。25.12 的 `FormatProvides` 会写成带版本的 provides，同名只能安装一个，因此 apk 应移除旧包并执行它的 `prerm`（停止 netd、删除规则和 `firewall.nyanpasu`）。新包的 `uci-defaults` 再检查一次该 UCI 段，防止遗留。
- 保留 `nyanpasu-webui` 为独立包：它与架构无关，合并会让文件归属在升级中转移，没有对应收益。
- 升级时两个 procd 实例由系统默认脚本停止并启动，不增加自定义重启逻辑。

`scripts/src/openwrt/matrix.ts` 增加 `nyanpasu-service`（Cargo 包名 `nyanpasu-service`，来自子模块自己的 workspace，需要独立的 manifest 路径和目标目录；含运行时检测的 AES 代码，设 `linksRuntimeDispatchedAes`；CI 缓存加入该 workspace；子模块固定的 Rust 工具链版本与主仓库不同，CI 要为它也安装 musl 目标），删除 `nyanpasu-netd`。安装体积按实测写入文档；service 此前实测约 9.99 MiB。

## 9. 实施拆分

service 的修改在 `nyanpasu-runtime` 仓库先行，合并后本仓库再更新子模块指针。

| PR  | 内容                                                                                                                                    |
| --- | --------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | §4 ubus 目标、`no_ubus`、握手、日志会话、连接详情、过大响应、命令迁移（除内核两条）；接上 `OutboundPolicy`；§8 现有四个包的精确版本依赖 |
| 2   | §3 内核管理与 geodata；同时改 init、rpcd、`system.js` 和 E2E 中的 `core_bin`、`geodata_dir`，以及 `keep.d`、下载进度                    |
| 3   | §7.1、§7.2 中的隐藏、重定向、备份、STUN 和远程访问页；删除 `access.js`、它的菜单与 ACL 条目，以及只有它使用的 rpcd 方法                 |
| 4   | `nyanpasu-runtime`：§6.1、§6.2、§6.4、§6.5 的规则、残留与漂移处理、IPC；§3.3 的 `check_home()`                                          |
| 5   | §5、§6 接入 server、配置、运行时构建和界面；打包 service；同时删除 netd、`nyanpasu-tproxy`；§8 的替换关系与升级脚本                     |
| 6   | 清理 LuCI/rpcd 剩余代码和旧文档；文档站                                                                                                 |

- PR 5 必须一次完成 service 与 netd 的交替，否则两套规则会同时存在。提交仍按职责拆分。
- PR 1 至 PR 3 期间内核仍由 server 以 650 运行，代理功能与现在相同。TUN 磁贴目前没有平台限制，PR 3 用 `<Platform unless="openwrt">` 隐藏它和 TUN 快捷方式；PR 5 再同时开放 TUN、透明代理、DNS 劫持和访问控制的界面。
- 每个 PR 合并后 nightly 都可安装和使用。`remote_status`、`tls_info`、`export_ca_pem`、`webui_launch` 只有 `access.js` 使用，随它在 PR 3 删除。版本依赖放在 PR 1，因为 PR 2、PR 3 就会删除旧 LuCI 包所用的 rpcd 方法。

## 10. 验证

自动化：

- 纯函数：nft 渲染的 golden 测试（TPROXY、REDIR、仅 DNS、IPv6、访问控制、fake-IP）；规则归属的数值解析、旧版常量、只有路由残留的情况。
- 协调器（`ServiceOnly`）：应用被拒绝、缺少内核、service 未就绪、service 重启超过原重试次数后仍能恢复；service 在两次健康检查之间重启（就绪代次不变）后仍能恢复；每种都断言一轮协调会结束，并且从不使用本地宿主。
- 配置：托管 DNS 合并（配置文件控制 DNS、黑/白名单模式、已有键）；策略只放行注入值。
- 安装器：空间不足、写入中断后原内核完整；geodata 下载失败不影响内核安装。
- RPC：§4.1 的不变量；`Hello` 与旧 server 的组合；非 OpenWrt server 不接受 `ubus`；断开后日志会话可续用、租约到期回收；连接详情的冷启动与租约过期；过大响应返回错误。
- 前端：宿主 provider、`unless`、导航与直达路由、磁贴空配置。

Podman E2E（25.12 与 26，x86_64）：

1. 从上一个 nightly 的四个包升级：tproxy 包和 `firewall.nyanpasu` 消失，服务在运行，配置保留。
2. `apk add` 旧版 webui 与新版 `nyanpasu` 的组合被拒绝。
3. 没有内核时可以导入并启用订阅；安装内核后断开外网，带 `GEOIP`、`GEOSITE` 规则的配置仍能通过校验；从 LuCI 通道下载内核，状态变为运行；重启后仍在；`sysupgrade -l` 不含内核。
4. 用 veth 和网络命名空间模拟 `br-lan` 客户端：TCP/UDP 经 TPROXY；发往路由器和 `8.8.8.8` 的 DNS 都被劫持；`.lan` 由 dnsmasq 应答；TUN 模式重复同样检查。
5. 对内核、service、server 分别 `SIGKILL`，对照 §5.3。
6. `fw4 reload` 与 `fw4 flush` 后规则恢复，TProxy 与 TUN 各一次。
7. 与 `mwan3`、`pbr` 同时安装时标记和规则不冲突。

真机：至少一台 aarch64 路由器，确认 `ip -j`、`ss` 输出、`kmod-nft-tproxy`、重启、`sysupgrade` 保留配置、内存与闪存占用。真机验证完成前，发行说明把 TUN/TProxy 标为实验性。

## 11. 文档

- 更新 `docs/design/openwrt-mvp.md`、`openwrt-roadmap.md`、`linux-transparent-proxy.md`、`docs/testing/openwrt-packages.md`；旧 spec 顶部注明被取代的部分。
- `docs/development/rpc.md`：`Ubus` 目标与 `no_ubus`；`frontend-platform.md`：`openwrt` 键。
- 文档站 `en` 与 `zh-cn`：安装、升级、DNS 劫持、写权限等同 root。

## 12. 待验证的假设

实施中任一项不成立时，先更新本文件：

- A1：apk 因 `PROVIDES` 自动移除旧的 `nyanpasu-tproxy`，并执行其卸载脚本，包括它被用户显式安装（列在 `/etc/apk/world`）的情况。PR 5 开始时先试；不成立则保留一个依赖 `nyanpasu` 的空包，一个版本周期后删除。
- A2：`tproxy` 无套接字时中断规则，包按原路转发（E2E 5）。
- A3：Mihomo 接受 `dns.listen: ":1053"`，且 IPv4、IPv6 都监听（E2E 4）。
- A4：Mihomo 在 fw4 存在时使用 sing-tun 的放行逻辑，且与我们的 DNS 链次序如 §6.4（E2E 4）。
- A5：service 的 musl 构建在两个架构上通过，且 uid 650 能连接它在 tmpfs 上的套接字（PR 5 开始时先做）。
- A6：`ss`、`ip -N`、`ip -j` 在 OpenWrt 上的输出能被正确解析（E2E 4、真机）。
- A7：已由源码确认，见 §2；E2E 4 至 6 只做运行验证。旧版 Mihomo 会忽略未知的 `dns-mode`，该选项对它不生效。
- A8：uid 650 能对含 TUN 与 `auto-redirect` 的配置执行 `mihomo -t`。PR 5 开始时先试；不成立则校验改由 service 执行，先更新本文件。
- A9：SDK 接受 `!包名 (<版本)` 形式的依赖（PR 1 开始时先试）。
- A10：Mihomo 的 `nameserver-policy` 接受 `*` 作为单标签匹配（E2E 4）。
- A12：`sysupgrade` 接受 `keep.d` 中 `native-store/v1/*/cache.db` 这样的通配路径；不接受则保留整个 `native-store/`（PR 2，E2E 3）。已在 24.10、25.12 与快照的 rootfs 中确认：列表未加引号传给 `find`，由 shell 展开。
- A13：`tun.exclude-uid` 使 dnsmasq 的上游查询不进入 TUN，`auto-redirect` 开启时同样成立（源码已确认有对应规则，E2E 4 运行验证）。
