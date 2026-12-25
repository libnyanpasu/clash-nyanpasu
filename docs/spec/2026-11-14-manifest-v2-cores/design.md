# 内核分发接入 resource manifest v2

**日期：** 2026-11-14

**状态：** 设计稿 r7，2026-12-26。前五轮审查（64 → 80 → 86 → 89 → PASS 95）仅覆盖 r5 及以前。下述发布门禁尚未验收。

**基线：**

- app `main@878676705`，由设计分支 `605adafff`（r6）修订；
- runtime 子模块 `d87da5e0ae`（2.0.5），目标 3.0.0；
- resources-manifest `94bef8d335abad4ebb0fda861fac2cefc47c047f`，签名样本 `manifest@f0ddf75`；
- nyanpasu-installer `main@be86409`。

**来源：** 四条需求。① 内核更新改用 manifest v2；保持"同一内核可同时安装多个 channel"，每个 channel 只能选一种变体。② 简化本仓与 runtime 仓里参考 manifest v2 思路写的类型。③ 下载的内核移出 sidecar 目录，放到数据目录；只有随包内核留在 sidecar 路径。④ 评估由 nyanpasu-installer 在安装时下载内核到数据目录。

**已裁定（2026-11-14）：** v2 结构以 manifest 仓为准，nyanpasu 侧用 newtype 扩展，适合放进 manifest 仓的放进去；服务模式先按"服务自有副本"实施（§7）。

**校验边界（2026-12-21 已裁定）。** 我们保证自己的分发流程可靠，不防御安装后同权限主体有计划地篡改本地内容。manifest 签名用于从下载到复制进内核目录的过程。它直接认证清单原始字节，宿主负责比对归档摘要、解包并核对最终副本。安装完成后，每个槽位只保留当前记录。桌面和特权服务各自确认自己管理的程序，预检与启动只核对本机确认的可执行文件 SHA-256，不依赖网络、历史归档或签名记录。

**权威顺序：** `AGENTS.md` > `docs/development/*` > 本设计 > [`tasks.md`](tasks.md)。manifest 协议以 manifest 仓的 `docs/design/manifest-v2.md` 为准。

路径缩写：`U/` = `backend/nyanpasu-updater/src/updater/`，`P/` = `backend/nyanpasu-paths/src/`，`O/` = `backend/nyanpasu-os/src/`，`C/` = `backend/nyanpasu-core/src/`，`T/` = `backend/tauri/`，`R/` = `backend/nyanpasu-runtime/crates/`，`S/` = `scripts/src/`，`M/` = manifest 仓，`I/` = nyanpasu-installer 仓。

---

## 0. 结论摘要

1. **manifest v2 可以直接接入。** 三个内核、六个平台键、默认产物都与现有 v1 清单对齐；Rust 侧直接依赖 `manifest-core`，不经 wasm。
2. **安装槽位是（内核, channel）。** 它与现有的 `ClashCore` 六个取值一一对应。配置里的 `core` 键、可执行文件名、服务 IPC 的 `CoreType` 都不变。每个槽位持久化一个变体选择，同一时刻只有一个变体生效。
3. **清单仓已支持归档定位与独立验签。** 应用与构建工具共用 Rust 实现，服务独立验证同一对原文与签名。两端编译内置相同的两把生产公钥。
4. **下载的内核放 `<data>/core-bin/`，按内容寻址。** 一次安装的提交点是一个记录文件的原子替换。updater 不再写安装目录，也不再提权复制。
5. **服务只执行自己内核库里的文件。** 首次收录一个槽位的新哈希时，服务独立验证官方来源或确认管理员授权，后续按槽位和哈希核对私库副本。alpha 的远端摘要不能授权自动收录。
6. **先过渡再减包。** Release N 仍带六个内核、服务与 CLI。最早 N+1 才只带 Mihomo stable、服务与 CLI。安装器不联网取内核。升级前只拦持久化选中的实际副本，确保当前与目标本体有共同可用的版本。
7. **`CoreDistribution`、`VariantTag` 等镜像类型删除。** 它们没有生产使用者，语义还与 manifest 分叉。
8. **本设计取代 sing-box 设计的清单结构。** [`schema-compat.md`](../2026-11-11-sing-box-core/schema-compat.md) §4.2–§4.5 的 `manifest/v2/cores.json` 不再采用；世代门控的规则保留，改在 nyanpasu 侧实现（§10）。

---

## 1. 目标与非目标

目标：

1. 六个内核槽位的版本查询、下载、校验全部经 manifest v2 与 `manifest-core`。
2. 用户可以为每个槽位选择一个变体；选择持久化，更新时沿用。
3. 下载的内核只写数据目录；安装目录不可写时更新照常工作。
4. 服务不执行自己内核库之外的二进制。
5. 构建期六个内核与三项地理数据统一经 v2 准备，发布按 §9 分两阶段。
6. 删除 v1 清单的读取代码、镜像类型与无调用方的路径函数。

非目标：

- sing-box 的接入。它的清单需求见 §10，实施仍属 sing-box 设计的 S5。
- 运行时更新 geodata，或用清单管理未收录的 Windows 辅助件。
- manifest 本身的生成、签名与发布流程。
- 内核的差分更新、P2P 或断点续传。
- 经 HTTP（WebUI）触发内核下载。下载与更新命令保持只对桌面开放（§12）。
- 用户自行放置的内核二进制。数据目录根下的同名文件不再被识别（§6.5）。
- 防御以同一用户身份运行的恶意进程在非服务模式下替换内核。那时内核以该用户身份运行，没有权限边界可守。

---

## 2. 现状

### 2.1 应用侧

| 事实                                                                                                                                           | 位置                                                                                    |
| ---------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| 内核身份是 `ClashCore`，六个取值：`mihomo`、`mihomo-alpha`、`clash-rs`、`clash-rs-alpha`、`meow`、`meow-alpha`。channel 编码在取值里，不是字段 | `backend/nyanpasu-config/src/application/clash_core.rs`                                 |
| 应用没有编译变体的概念。GOAMD64 `v2`、`static-crt` 写死在 v1 清单的资产名里                                                                    | `manifest/version.json`；`S/manifest/manifest.ts`                                       |
| v1 清单的结构体对每个内核写死一个字段；它经 facade 与 RPC 一路到前端                                                                           | `U/mod.rs:30-60`；`C/client/mod.rs`；`backend/nyanpasu-rpc/src/commands/system/core.rs` |
| 清单从 `clash-nyanpasu` 仓的 `raw/main/manifest/version.json` 取，经测速选出的镜像                                                             | `U/instance.rs:106-132`；`U/mirrors.rs:5-10`                                            |
| alpha 的滚动版本在运行时解析：调度在 `resolve_rolling_versions`，三个上游各有一段专用解析；TODO 写明应由 manifest v2 描述                      | `U/instance.rs:317-365`（调度）；`:367-455`（解析）                                     |
| 只有 Meow 校验 SHA-256；其余内核下载后不校验                                                                                                   | `U/instance.rs:158-162,469-496`                                                         |
| Meow 另外核对二进制报告的版本：stable 去掉前缀 `v` 比较，alpha 比较 banner 的构建字段                                                          | `U/instance.rs:666-691`                                                                 |
| zip 解包靠文件名猜可执行文件                                                                                                                   | `U/instance.rs:498-562`                                                                 |
| updater 把内核写到应用可执行文件所在目录                                                                                                       | `T/src/setup.rs:366-376`；`backend/nyanpasu-server/src/compose.rs:299`                  |
| 写入是原地 `fs::copy`；失败后提权执行 `copy /Y` 或 `cp -f`。没有暂存、没有备份                                                                 | `O/core_install.rs:78-123`                                                              |
| 安装请求的契约刻意不含 updater 的类型                                                                                                          | `backend/nyanpasu-contracts/src/core_install.rs`                                        |
| 替换内核由内核生命周期工作流串行执行                                                                                                           | `C/client/core_lifecycle/workflow.rs:741`                                               |
| 启动时查找内核：数据目录根 → 安装目录 → 开发候选                                                                                               | `P/lib.rs:183-205`                                                                      |
| 读内核版本只看可执行文件所在目录，不走上面的查找                                                                                               | `O/core_version.rs:25-58`                                                               |
| 没有"已安装内核"的查询。前端对六个内核逐个读版本，失败显示 N/A                                                                                 | `frontend/query/src/ipc/use-clash-cores.ts`                                             |
| `update_core` 只对桌面开放，有回归测试保证 HTTP 请求进不了 updater                                                                             | `T/src/ipc.rs`；`backend/nyanpasu-rpc/src/registry/tests.rs`                            |
| 安装包和 Windows portable 均带全部六个内核、服务与 CLI                                                                                         | `T/tauri.conf.json` 的 externalBin 与 `S/release/portable.ts`                           |
| 构建准备及运行时仍各自消费 v1                                                                                                                  | `S/prepare/check.ts`、`U/instance.rs`                                                   |

三条路径规则互相不一致：启动查找认数据目录，updater 写安装目录，版本探测只认安装目录。现在没有任何代码往数据目录根写内核，所以不一致还没有表现出来。

### 2.2 runtime 仓

| 事实                                                                                              | 位置                                                                |
| ------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| 服务按内核名自己找二进制：数据目录 → 应用目录。应用不经 IPC 传路径                                | `R/nyanpasu-service-runtime/src/server/manager_bridge.rs:1015-1031` |
| 两个目录来自服务安装时写入的命令行参数                                                            | `O/service.rs:70-80`                                                |
| 启动前对二进制只做存在性检查；没有 ACL、属主、签名或哈希校验                                      | `R/nyanpasu-core-manager/src/instance.rs`                           |
| 服务以 root / LocalSystem 运行                                                                    | `R/nyanpasu-service-runtime/src/cmds/install.rs`                    |
| 服务对配置已经采用私有副本：调用方的配置被复制到 `core-runtime/` 下加固过的目录再执行             | `R/nyanpasu-core-manager/src/config/runtime_store.rs`               |
| Windows 上现有的目录加固只设置 DACL（属主、SYSTEM、Administrators），不更改属主，也不检查已有对象 | `nyanpasu-utils` 的 `io/atomic_fs.rs`                               |
| `VariantTag`、`CoreDistribution` 只有定义、再导出与自身单测，没有任何生产使用者                   | `R/nyanpasu-core-metadata/src/dist.rs`                              |
| `VariantTag::new` 把 tag 转成小写；manifest 的 ID 大小写敏感且从不修剪                            | `dist.rs:36-38`；`M/docs/design/manifest-v2.md`                     |
| `ClashCoreResourceVariant` 与 `CoreKind { Clash, SingBox }` 同样没有使用者                        | `R/nyanpasu-core-metadata/src/kind.rs`                              |

结果：任何能写用户数据目录的进程，放一个 `mihomo.exe` 进去，服务下次启动内核时就以 SYSTEM 身份执行它。这是现存问题，不是本设计引入的；但把下载的内核改放数据目录后，这条路径会从潜在变成主路径，所以必须一起处理。

### 2.3 manifest 仓

| 事实                                                                                                                                              | 位置                                                          |
| ------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| 收录 `mihomo`、`meow`、`clash_rs` 三个内核与三个 geodata 文件，`category` 分别为 `core`、`geodata`                                                | `M/packages/manifest-generator/manifest.config.ts`            |
| 六个平台键与 v1 的 `arch_template` 键相同                                                                                                         | `M/crates/manifest-metadata/src/lib.rs:195-208`               |
| 每个内核有 `stable`、`alpha` 两个只带 channel tag 的变体，以及带一个附加 tag 的可选变体（`cpu:x86-64-v3`、`libc:gnu`、`libc:musl`、`crt:static`） | `M/docs/spec/2026-11-06-manifest-core-parsers/design.md` §9.4 |
| `default_variants` 每个平台一个值，全部是 `stable`                                                                                                | `manifest.config.ts:141-143`                                  |
| stable 是 static 历史，内嵌 digest（`authoritative`）；alpha 是 remote，版本与 checksum 都在运行时取（`parsed`）                                  | `manifest.config.ts:120-126`                                  |
| 产物支持 binary 字段，按完整目录选择                                                                                                              | `M/crates/manifest-core/src/archive.rs`                       |
| `select_variant` 按 resource、平台与选择条件匹配，不理解 channel 分组                                                                             | `M/crates/manifest-core/src/plan.rs:156-248`                  |
| 镜像不支持某个 registry 时，带该镜像的规划直接报错，不会自动退回 canonical；`nyanpasu` 镜像不支持 `github-api`                                    | `M/crates/manifest-core/src/plan.rs`；`manifest.config.ts`    |
| parser 的输入上限默认 2 MiB，只针对版本与 checksum 响应                                                                                           | `M/crates/manifest-parser/src/limits.rs`                      |
| `updated_at` 是可选字符串，协议不校验它的格式                                                                                                     | `M/crates/manifest-metadata/src/lib.rs:925`                   |
| 发布物是 `resources.json` 与分离签名 `resources.json.minisig`，每六小时更新；下载器先对原始字节验签再解码                                         | `M/README.md`；`M/packages/manifest-downloader/main.ts`       |
| `manifest-core` 无 IO、无异步依赖；宿主负责 HTTP 与摘要计算                                                                                       | `M/docs/design/manifest-v2.md` "Consumers"                    |
| 上游 specta 约束 rc.25，本仓 rc.28，需实际核对依赖闭包                                                                                            | 两仓 Cargo.toml                                               |
| `@manifest/*` 的 Node 包没有构建步骤，只能在其工作区内使用                                                                                        | `M/README.md` "Requirements"                                  |

与 v1 的一处差异：clash-rs 在 `linux-aarch64` 上 v1 用 gnu 构建，v2 默认用 musl。gnu 构建要求 glibc 2.39，高于应用的 2.35 下限，所以 v2 的选择是修正。

### 2.4 nyanpasu-installer

| 事实                                                                                                       | 位置                                                                                |
| ---------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| 只支持 Windows；payload 的文件集从 `tauri.conf.json` 读出，包含全部 `externalBin`                          | `I/docs/design.md`                                                                  |
| 没有可选组件；每个文件都安装                                                                               | `I/crates/nyanpasu-installer-core/src/model.rs`                                     |
| 全机安装时整个安装器进程提权运行                                                                           | `I/crates/nyanpasu-installer-core/src/wizard.rs`                                    |
| 降权分派用于卸载阶段的当前用户清理任务；安装完成后能降权启动应用。没有安装期的用户任务，也没有内核下载任务 | `I/crates/nyanpasu-installer-core/src/windows/system_state.rs`；`engine.rs:437-463` |
| 网络访问只有 WinINet 下载 WebView2 与 VC++ 运行库；没有重试、续传、哈希或 minisign 校验                    | `I/crates/nyanpasu-installer-core/src/windows/download.rs`                          |
| 升级时删除旧记录里有、新记录里没有的文件                                                                   | `I/crates/nyanpasu-installer-core/src/engine.rs`                                    |
| rc.2 的 Windows payload 里 mihomo 两个各 61.2 MB，clash-rs 两个各 21.6 MB，meow 两个各 13.3 MB             | `I/docs/benchmark/compression.md`                                                   |

---

## 3. 术语

| 术语                | 含义                                                                                                                       |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| 槽位                | 一个可安装的内核位置：（内核, channel）。即 `ClashCore` 的一个取值                                                         |
| 变体                | manifest 的 `ResourceVariant`。语义身份是精确 tag 集合，`id` 只是别名                                                      |
| 基础变体            | 某个 channel 里 tag 集合恰好只有 channel tag 的变体，如 `stable`、`alpha`                                                  |
| 随包内核            | 安装包自带、位于安装目录的内核。只读                                                                                       |
| 受管内核            | updater 下载并放进 `<data>/core-bin/` 的内核                                                                               |
| 内核库              | 服务私有目录里按哈希保存的内核文件                                                                                         |
| 有锚 / 无锚         | 服务独立验证了官方产物或管理员控制的安装来源为有锚。仅管理员逐件批准的其他程序为无锚                                       |
| 兼容交集            | 当前与目标本体都支持、指定平台和变体可取得且符合校验策略的版本                                                             |
| 受阻（`CoreBlock`） | 槽位、实际身份、所需规则与结构化原因。单独表示缺失、版本太低或太高、未知构建、坏记录、不支持、策略无效、无交集和服务未就绪 |

---

## 4. 槽位与变体

### 4.1 槽位映射

`ClashCore` 保留，新增两个纯函数把它映射到 manifest：

| `ClashCore`      | resource   | channel tag      |
| ---------------- | ---------- | ---------------- |
| `mihomo`         | `mihomo`   | `channel:stable` |
| `mihomo-alpha`   | `mihomo`   | `channel:alpha`  |
| `clash-rs`       | `clash_rs` | `channel:stable` |
| `clash-rs-alpha` | `clash_rs` | `channel:alpha`  |
| `meow`           | `meow`     | `channel:stable` |
| `meow-alpha`     | `meow`     | `channel:alpha`  |

- 枚举列表与字符串、标签映射统一用 `strum` 派生，禁止手写枚举数组和字符串表。
- 不新增 channel 字段，不改 `core` 键的取值。将来出现第三个 channel，是新增一个 `ClashCore` 取值。
- "每个 channel 只能选一种变体"由记录保证：一个槽位只有一条当前记录（§6.1）。

### 4.2 `CoreCatalog`

updater 不直接把 `ValidatedManifest` 交给上层，而是包一层 newtype，放在 `nyanpasu-updater`：

```rust
/// A validated manifest narrowed to the core slots this application installs.
pub struct CoreCatalog {
    manifest: ValidatedManifest,
    platform: SupportedPlatform,
}
```

构造时对每个槽位检查：

1. resource 存在，且 `category == "core"`。
2. 该 resource 在本平台上的每个变体恰好有一个 `channel` 组的 tag。
3. 槽位的 channel 下，本平台恰好有一个基础变体。

- 不满足的槽位标记为"清单不可用"，带结构化原因；其他槽位照常工作。清单里应用不认识的 resource 与 channel 被忽略。
- 这三条是 nyanpasu 对清单的约定，不是 manifest 协议。manifest 仓用一条生成器测试断言默认配置满足它，防止配置改动悄悄破坏应用。
- 否决"把 `default_variants` 改成 平台 → channel → 变体"：manifest 协议里 channel 只是一个普通 tag 组，为一个消费者的分组方式改协议不值得；基础变体的约定已经能唯一确定默认值。

`CoreCatalog` 对外提供：

- `variants(slot)`：该槽位在本平台可选的变体，即 tag 集合含槽位 channel tag 的那些。带展开后的 tag、`ChecksumKind` 与当前策略下的裁决。
- `base_variant(slot)`：默认变体。
- `resolve(slot, choice)`：把持久化的选择解析成具体变体（§4.3）。

所有对 `manifest-core` 的调用都以 `CoreCatalog` 选定的 `variant.id` 为参数。上层拿不到绕过槽位的入口。

### 4.3 变体选择的持久化

应用配置新增一个键，按槽位保存选择：

```rust
/// The variant chosen for a core slot. Absent means the slot's base variant.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
pub struct CoreVariantChoice {
    /// The exact tag set; the semantic identity, as in the manifest.
    pub tags: BTreeSet<String>,
    /// The alias the user saw when choosing. Display only.
    pub variant_id: String,
}
```

- 类型放 `nyanpasu-config`，只用字符串，不依赖 manifest crate。键用 `#[serde(default)]`，旧配置文件能读（`rust.md` §6）。
- tag 原样保存，不转小写、不修剪，与 manifest 的比较规则一致。
- 解析只在 `variants(slot)` 内进行，只比较 tag 集合；保存的 `variant_id` 不参与匹配，也不传给 `select_variant`。
  1. 没有选择 → 基础变体。
  2. 有选择，且 `variants(slot)` 里有 tag 集合相同的变体 → 用它。它的 `id` 与保存的别名不同时更新别名。
  3. 原 tag 集消失 → 保留选择，更新返回 `VariantUnavailable`。用户可显式重选基础变体。已安装程序仍按本地记录运行。
- `core_variants` 默认空，普通偏好及系统补丁均拒绝该字段。只有专用命令能写，先按当前已验目录核对完整 tag 集和槽位，目录不可用时拒绝。
- 选择变化不触发下载。它只决定下次安装或更新取哪个产物。界面在"所选变体与已安装变体不同"时提示可以重新安装。

### 4.4 已安装内核的记录

每个槽位在 `<data>/core-bin/<binary_name>/current.json` 有一条记录。类型放 `nyanpasu-contracts`：它由 updater 构造、由 `nyanpasu-os` 的安装实现落盘、由 core 读取，三者都依赖 contracts，彼此不依赖。

```rust
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
pub struct InstalledCoreRecord {
    /// The validated slot, normalized identity and executable SHA-256.
    pub identity: CoreIdentity,
    pub installed_at: String,
    pub provenance: CoreProvenance,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum CoreProvenance {
    /// Downloaded and verified against the manifest by this application.
    Manifest {
        resource: String,
        tags: BTreeSet<String>,
        variant_id: String,
        /// Whether the digest came from the signed manifest or was fetched.
        anchored: bool,
    },
    /// Copied from the install directory by the migration in §9.3.
    Migrated,
}
```

- contracts 不依赖 manifest crate。记录里的 `anchored` 仅说明下载时的摘要来源，真对应 `authoritative`，假对应 `parsed`。服务不据此授权。归档的 checksum 随本次安装结束即丢弃。
- 槽位由目录确定。只保留当前程序的哈希、版本、安装时间和来源，不给本机记录签名，不按安装保存清单、签名或归档。不能从目录里现存的文件反推可信哈希。
- 它取代 `CoreDistribution` 设想的用途（"让 `/status` 说出装的是哪个构建"），并且直接用 manifest 的 tag 字符串。

### 4.5 槽位状态

新增查询 `list_core_slots`，一次返回全部槽位，取代前端逐个读版本：

```rust
pub enum CoreSlotSource {
    /// Nothing installed for this slot.
    Missing,
    /// The read-only binary shipped in the install directory.
    Bundled,
    /// A binary this application installed into the data directory.
    Managed(InstalledCoreRecord),
}
```

- 每个槽位还带当前版本与变体选择。受管内核的版本取自记录；随包内核的版本靠探测。
- `inspect_core_catalog` 只读已验缓存，显式报告缺失或过期。只有桌面变更 `refresh_core_catalog` 能联网刷新。读取本地状态不依赖网络。

---

## 5. 固定的 manifest v2 消费契约

### 5.1 归档

裸文件直接核对，单流 gzip 有界解压。zip 与 tar.gz 先检查完整目录，用 `archive::select_binary` 唯一定位渲染后的相对路径。拒绝绝对路径、越界、重复、链接、特殊文件、歧义和超限。拒绝项不能因出现在目标之后而被跳过。只提取计划指定的主程序及明确允许的 companion。

### 5.2 基础变体

六个平台逐槽核对 §4.2。不得根据平台的 `default_variants` 猜 alpha。清单快照同时覆盖已迁往 oxi-proxy 的 clash-rs 和三项地理数据。

### 5.3 摘要和验签

`verify::check_algorithm` 仅放行 SHA-256、SHA-512。先验证摘要来源，再比对实算值。两仓都对 `manifest-signature` 禁用默认特性，生产依赖不得启用 signing，检查 normal 闭包排除 minisign、scrypt、rpassword。

### 5.4 宿主工具

本仓 `nyanpasu-updater/src/bin/nyanpasu-manifest-prepare.rs` 以 `required-features = ["prepare-cli"]` 隔离。宿主工具与应用共用目录、验签、策略、规划和解包。构建脚本只选任务、目标与输出位置，不解析清单，不增加 wasm 依赖。

### 5.5 依赖与轮换

本仓仅 updater 引入 `https://github.com/libnyanpasu/resources-manifest.git` 的 manifest-core、manifest-parser、manifest-signature，完整 rev 见基线。锁文件核对单实例 specta。边界将上游 snafu 0.8 错误转为本仓 0.9 结构化错误，保留来源、code、path 和字段。公钥见 §8.1，应用、宿主工具与服务用相同原文夹具逐字节核对。

---

## 6. 目录与安装

### 6.1 布局

```text
<install>/                          只读
  clash-nyanpasu[.exe]
  mihomo[.exe]             Release N 另带其余五槽
  nyanpasu-service[.exe]
  nyanpasu-cli[.exe]
<data>/
  core-bin/
    <binary_name>/
      current.json                  InstalledCoreRecord；替换它就是提交
      <binary_sha256>/
        <binary_name>[.exe]         可执行文件
    .staging/                       暂存，与 core-bin 同一文件系统
  cores/<binary_name>/              内核归档附带的文件（现有，不变）
  cache/manifest/
    catalog.json                    仅查更新用的一份可替换清单与签名
```

- 可执行文件按自身的 SHA-256 放进子目录，文件名保持 `<binary_name>[.exe]`。进程名不变，安装器与任务管理器看到的仍是 `mihomo-alpha.exe`。
- `core-bin` 与现有的 `cores/` 分开：`cores/<binary_name>/` 整个目录会在发布 companion 时被原子替换（`O/core_install.rs`），二进制放进去会被一并换掉。
- portable 模式下 `<data>` 是 `<install>/.data/<app>`，布局相同。

### 6.2 查找顺序

`nyanpasu-contracts` 已经依赖 `nyanpasu-paths`，所以 paths 不能反过来认识记录类型。职责这样分：

- `PathResolver` 只推导路径：受管内核的槽位目录、记录文件路径、给定哈希的可执行文件路径。
- contracts 的 `ManagedCoreStore` 由 `nyanpasu-os` 实现并注入 core。读取 `current.json` 时区分未安装和记录损坏。受管槽位有程序却缺记录、记录无效、文件缺失或哈希不符时停止执行并提示重新安装，不回填现场值，不静默切换到随包版本。
- 现有的 `PathResolver::find_binary_path` 只保留安装目录与开发候选两级；"受管优先"的组合放在 core 里调用它的地方。

以下是桌面模式的查找顺序。只有未安装受管内核时才查随包和开发候选。服务模式按 §7.3 查私库。

1. 受管内核；
2. `<install>/<exe>`；
3. 开发候选（仅 debug 构建）。

- 受管内核优先于随包内核：用户更新了 Mihomo stable 之后，随包的旧版本留在安装目录不动，不再被使用。
- 桌面模式下，每次配置预检、启动或重启受管内核前，读取当前记录并复算目标文件的 SHA-256，要求与 `binary_sha256` 相符。此路径不读清单缓存，不触发更新或验签。
- 版本探测接收解析好的路径，不再自己推导目录，消除 §2.1 的不一致。
- `open_core_dir` 打开 `<data>/core-bin/`。

### 6.3 安装事务

安装由现有的内核生命周期工作流串行执行（`C/client/core_lifecycle/workflow.rs`），同一时刻只有一个安装或启动在进行。步骤：

| #   | 步骤                                                                                 | 执行者            | 失败时                                              |
| --- | ------------------------------------------------------------------------------------ | ----------------- | --------------------------------------------------- |
| 1   | 下载产物到暂存目录，边写边算 digest，与计划的 checksum 比较                          | updater           | 删除暂存；无状态变化                                |
| 2   | 按 §5.1 解包出可执行文件，算它的 SHA-256                                             | updater           | 同上                                                |
| 3   | 运行暂存的可执行文件读版本，按 §6.4 与计划的版本比较                                 | updater           | 同上                                                |
| 4   | 服务模式下，首次收录时把本次材料交服务独立核验，暂存候选并比对返回的程序哈希（§7.4） | 工作流            | 清理候选，双方当前记录不变                          |
| 5   | 只把程序放入 `<binary_name>/<binary_sha256>/`，复算目的文件 SHA-256 并与第 2 步比较  | `BinaryInstaller` | 不提交，清理暂存与孤儿                              |
| 6   | **应用提交。** 原子替换 `current.json`                                               | `BinaryInstaller` | 替换前失败保留旧记录，撤销服务候选                  |
| 7   | 服务模式下确认切换私库当前记录。仅该槽位原本在运行时重启                             | 工作流            | 报告 degraded，区分已安装但未完成服务切换与重启失败 |
| 8   | 清理本次暂存、原始归档与不再引用的旧文件                                             | 各自的存储实现    | 文件仍被占用时延后清理                              |

- 第 5、6 步由 `BinaryInstaller::install` 一次完成。工作流负责服务 IPC，`nyanpasu-os` 不接触服务。服务模式的配置预检若需执行新程序，必须先有经服务确认的候选，执行时仍核对该候选的槽位和哈希。
- 两份归档解出同一程序时，复核目标哈希一致即可复用。不同哈希放在不同目录，不覆盖运行中的文件。写入并同步程序、目录和临时记录后才执行第 6 步，再同步父目录。替换后结果不明先重读当前记录，不声称已回滚。
- 应用和服务各自原子提交，不假设跨进程原子性。第 6 步前失败不切换服务记录。第 6 步后若服务切换未确认，先查服务当前哈希，匹配则继续，否则报告未收录，按 §7.4 恢复，不执行另一版本。
- 成功和失败均释放本次材料。崩溃后只清理确定未提交且未被使用的暂存或孤儿，保留仍在运行的旧文件至进程退出。记录异常时先报告修复，不能删除异常现场再当作未安装。
- `BinaryInstaller` 端口保留，请求改为携带暂存路径、目标槽位与 `InstalledCoreRecord`。请求仍然不含 updater 的类型。
- 提权路径删除：`InstallCoreBinaryError` 的 `AuthorizeCoreCopy`、`StartElevatedCopy`、`ElevatedCopyFailed` 三个变体，以及 `ElevationOperation::CoreBinaryCopy`。
- 桌面与 server 两个组合根都不再把安装目录传给 updater。server 原先注入 `RefuseElevation`，在安装目录不可写时无法更新内核；改后不再需要提权。
- 更新前的配置预检（sing-box 设计 D11）在第 3 步后、应用提交前完成。服务模式先完成第 4 步的独立确认。
- 保留 UpdaterObserver、updater_id 与活动中心进度顺序。配置预检通过后才能提交。companion 交换失败恢复旧目录，中断后以提交记录决定恢复方向。

### 6.4 六槽版本身份

在 contracts 纯函数中核对首行产品名、固定位置的版本字段与计划标签。安装时将规范身份和解包后程序 SHA-256 绑定。哈希内部为 32 字节，解码只收 64 个小写十六进制字符。以下 Windows 样本只用于解析测试。

| 槽位           | 参数与样本                              | 计划核对                          |
| -------------- | --------------------------------------- | --------------------------------- |
| mihomo         | `-v` Mihomo Meta v1.19.33               | stable                            |
| clash-rs       | `-V` clash-rs 0.10.10                   | stable                            |
| meow           | `-v` Meow Meta 0.26.1                   | stable                            |
| mihomo-alpha   | `-v` Mihomo Meta alpha-3f27ef3          | 完整 alpha-<hex>                  |
| clash-rs-alpha | `-V` clash-rs 0.10.10-alpha+sha.02b7ee8 | 基版、alpha 与完整 sha.<hex> 一致 |
| meow-alpha     | `-v` Meow Meta 0.26.1-alpha+33ec533     | alpha-33ec533 与完整构建字段对应  |

stable 去可选 v，拒绝预发布标记。SemVer 按优先级判断 `[min, max_exclusive)`，构建元数据不参与排序。alpha 完整匹配验证名单 `exact`，十六进制统一小写，不按时间、前缀、子串或提交号排序。名单外为 `UnknownBuild`。拒绝错产品、日期和任意位置的版本词。

### 6.5 数据目录根下的旧文件

现有查找会认 `<data>/<exe>`。没有代码往那里写，但用户可能手工放过。新的查找不再认它。启动时如果发现这样的文件，记一条 WARN 日志并在内核管理页给出提示；不移动、不删除、不为它写记录。

### 6.6 启动和切换

持久选择 → 解析实际副本（受管优先）→ 核对本地程序哈希及已绑定身份 → 检查内置规则 → 服务模式另核协议和私库 → 允许预检与执行。复用配置、接管、恢复、切换与每次启动均重走此路径。失败返回 CoreBlock，预检与启动调用均为零。保留停机意图、停止、查询和修复操作，不盲停外部进程，不替用户换槽。非选中槽缺失跳过，旧版只提示，切换时强检。

---

## 7. 服务模式

### 7.1 威胁、边界与承诺

- 资产：服务的 SYSTEM / root 身份。
- 现状：在用户数据目录放一个同名文件，服务就会执行它（§2.2）。
- 能写该目录的进程通常以同一用户身份运行，而这个用户也在服务的 ACL 里。所以"放文件"与"向服务发请求"是同一个主体能做的两件事。只堵住前者而允许后者提交任意二进制，并不构成边界。

跨权限收录仍是服务自己的职责。应用提交的哈希只用于选择目标。允许桌面进程同时指定文件和可信值，会把选择 SYSTEM/root 主程序的权力交给调用方。

- 官方下载由服务在首次收录时独立核验一次。随包程序允许从管理员控制的安装目录独立收录（§7.4）。
- `allow-unanchored-cores` 在新装与升级时默认关闭。开启只允许管理员批准具体槽位和程序哈希，不能把普通调用方自报的哈希当作授权。换程序需重新批准，关闭后禁止执行无锚条目。
- 服务只执行自己保护的副本。已确认的副本离线可用。后续检查用于发现复制错误、意外损坏和版本错配，不承诺抵御同权限主体蓄意改写文件与记录。

**承诺只覆盖内核主程序。** 内核进程还会加载别的可执行内容，本设计没有把它们收进信任边界：

- 内核的工作目录仍是用户数据目录（§7.3）。Windows 的 DLL 搜索顺序包含当前目录。
- 服务现在把 `wintun.dll` 从应用数据目录复制给内核使用（runtime 的 native store）。clash-rs 用相对名 `wintun.dll` 加载它。
- 所以即使开关关闭，能写用户数据目录的进程仍可能通过替换 DLL 让代码在高权限的内核进程里运行。

关掉这条路径需要让服务从自己保管的位置提供经过核对的 DLL，并阻止内核从用户可写的位置加载。这涉及 wintun 的分发与内核的工作目录，超出内核主程序的分发。它列为后续工作（§13 的 U6）；在它完成之前，发布说明与界面都不得把"开关关闭"描述成完整的提权防护。

### 7.2 内核库

```text
<service_data_dir>/cores/
  <core_type>/
    current.json          当前槽位、程序 SHA-256、来源与收录时间
    <binary_sha256>/
      <binary_name>[.exe]
```

- 目录由服务自己创建，并在每次打开时验证，不能只套用现有的加固函数。验证从文件系统根开始，覆盖 `<service_data_dir>` 的每个祖先：可写的祖先能把整个库换掉（Windows 上父目录的删除子项权限就足以改名）。
  - 路径分两段，规则不同。**系统祖先**是服务专有目录之上的各级（如 Windows 的 `C:\`、`C:\ProgramData`，Unix 的 `/`、`/var/lib`）；**服务专有目录**是其下由服务创建的各级，直到条目文件。
  - 两段共同的要求：每一级都不是符号链接或重解析点；属主是可信的系统身份（Unix 上 root；Windows 上 SYSTEM、Administrators 或 TrustedInstaller）；非管理员不能修改它的安全描述符。
  - 系统祖先的判据是"非管理员不能替换路径上的下一级"：不能把下一级改名、删除后重建。允许非管理员在其中创建无关的子项。Windows 的 `C:\ProgramData` 默认让 Users 创建子项但不能删除或改名别人的目录，符合这一条；Unix 上带 sticky 位、属主为 root 的目录同理。
  - 服务专有目录更严：Unix 上组与其他用户不可写；Windows 上 DACL 只给 SYSTEM 与 Administrators 写权限，并关闭继承。
  - 条目是普通文件，硬链接数为 1。
- 验证与使用针对同一组已打开的对象：服务逐级打开目录并在句柄上检查，从最后一级的句柄下打开条目文件，并持有这些句柄直到内核进程启动完成。这样验证之后、执行之前，路径上的任何一级都不能被替换。
- 服务的安装步骤负责让 `<service_data_dir>` 及其服务专有的祖先（如 Windows 上的 `ProgramData\<service>`）满足这些条件；系统目录本身（`ProgramData`、`/var/lib`）按系统默认的管理员属主与权限通过检查。
- 预先存在但不满足这些条件的目录或文件不被采用：服务拒绝启动内核并报告库不可信，不尝试修复后继续用。
- 每个 `core_type` 只有一条当前记录。候选在事务结束时发布或丢弃。被替换的文件只在运行中的进程仍需使用时暂留，释放后清理，不提供历史选择。

### 7.3 按哈希启动

`POST /core/check` 和 `POST /v2/core/submit` 的 Reconcile 必填 `binary_sha256`（§6.4），保留原配置摘要、版本条件与操作 ID。停止与恢复不新增参数。删除旧 `/core/start`、快捷方法和契约。核心管理器 capability、kind、instance 的版本探测、预检、执行与 Supervisor 重启每次均重核句柄、哈希与兼容性。

- 启动、协调、配置检查共用同一检查。按槽位读取服务当前记录，核对请求哈希和来源策略，复算私库程序 SHA-256 并与服务记录比对，全部一致才执行。安装中的候选只允许在该事务内用于预检，同样核对。普通请求不能选择暂存或历史文件。
- 没有对应记录返回 `CoreNotIngested`。记录损坏、程序缺失或实算值不符时停止并提示重新收录，绝不以现场值覆盖。启动路径不验清单、不自动联网或收录、不降级。
- 删除 `find_binary_path`。用户数据目录与应用目录都不参与查找，`--nyanpasu-data-dir` 仅作内核工作目录。

### 7.4 收录

**同一槽位的新哈希首次进入服务库时确认一次。** 已有合规的当前副本且哈希一致时，按 §7.3 复核即可，跳过候选暂存与切换。服务按 `core_type` 推导 resource 与 channel（§4.1），平台取服务自身的编译目标。服务不打开调用方指定的路径。

`POST /v2/core/ingest` 复用鉴权和响应信封。请求按大端 u32 头长、UTF-8 JSON 控制头、清单原文、分离签名、产物顺序流式接收。头含 format=1、core_type、source（snake_case）、manifest_len 与 signature_len（u32）、payload_len（u64）。头最多 16 KiB，清单 2 MiB，签名 64 KiB。产物、解压、并发、空闲和总时间均单独设上限。长度溢出、短读、尾随、中断或超时都清理。安装目录三段均空，管理员批准仅传程序。来源只选择检查方式，不能授予权限。

1. 服务限量接收，在受保护目录暂存，之后只使用私有副本。按来源完成下列独立确认。
   - `SignedManifest` 用服务内置公钥对本次清单原始字节验签，再解码并 `validate_manifest`。在本槽位、本平台的静态历史中按实算归档摘要匹配 `authoritative` SHA-256 或 SHA-512。没有匹配或匹配记录的提取路径等执行语义不一致就拒绝。服务按 §5.1 自行限量解包，拒绝链接与重复条目。
   - `InstallDirectory` 只读管理员配置的安装目录。按 §7.2 从根逐级打开并在同一组句柄上检查祖先、安装目录与普通文件，直接从已核对的文件句柄复制。用户可写安装目录和便携目录不符合条件。
   - `AdminApproved` 要求开关开启，并由服务通过可信管理员授权渠道核对本次批准的槽位及私有暂存程序的实际 SHA-256。没有逐件批准就拒绝。桌面确认框、请求里的标记或自报摘要均不能替代批准。
2. 服务计算程序 SHA-256，复制到私库后再比对，返回确认的哈希与来源。应用核对它与本次暂存程序或待收录的本机记录相同。提交前任一步失败都清理本次材料并停止，不能改用较弱来源自动重试。
3. 服务串行处理收录、预检与启动。确认切换只能指向本次事务已核对的槽位和候选哈希，断开或失败后清理未提交候选。应用提交成功后确认切换，服务同步文件并原子替换该槽位的 `current.json`。单独启用服务时，核对已有记录后即可确认切换。只记录调用方、来源、哈希与结果，清理暂存，不保存清单、签名和原始归档。

**延后启用、重装服务或清库。** 用户显式发起重新收录。若当前已验清单仍含该版本，重新取件并走上述流程。版本已移出历史或无法取件时，提示安装可验证的版本或请管理员逐件批准。未确认前服务模式不可用。已收录的当前版本即使移出历史仍可离线使用。alpha 的 `parsed`、迁移文件、自定义源和本地导入均不自动收录。

### 7.5 版本错位

服务版本必须同主版本 3 且至少 3.0.0，状态同时声明 `core-store`。只有完整实现 §7.2–§7.4 才声明，缺省拒绝。

- **新应用 + 旧服务。** 旧服务仍会先执行用户数据目录根下的同名文件，这个问题只能靠升级服务消除。新应用发现服务不声明 `core-store` 时，不向它发送任何内核启动、检查、重启或恢复请求，统一返回"需要升级服务"，并提供现有的服务升级入口。
- **旧应用 + 新服务。** 旧应用的请求不带 `binary_sha256`。新服务拒绝这样的启动请求并返回"需要升级应用"。不保留按名字查找的兼容路径。
- 服务与应用因此必须一起发布：应用的发布说明与服务的最低版本一并更新（任务 A6）。

### 7.6 剩余风险

- 管理员逐件批准的主程序没有官方静态摘要担保，界面显示来源及其限制。
- `InstallDirectory` 信任管理员控制的安装目录。全机安装被有管理员权限的攻击者改写不在防御范围内。
- 内核主程序之外的可执行内容不在边界内（§7.1）。
- 服务内置的清单公钥随服务发布。轮换影响新收录，已收录程序不会因轮换自动失效。需要撤下既有副本时应显式移除并重新收录。

### 7.7 服务兼容策略与错误

服务编译同源兼容快照并在 `/status` 公布原文 SHA-256。普通调用方不能降低限制，管理员批准也不能绕过版本检查。升级服务保留私库，卸载服务清库。`error_kind`、`retryable` 经 check、操作终态和 RPC 保留。区分未收录、程序不符、收录拒绝、无锚关闭和配置无效。未知错误停止自动重试，失联先查同 ID 操作结果。

---

## 8. 更新流程

### 8.1 运行时

```text
取清单与签名（经镜像） → 对原始字节验签 → 解码 → validate_manifest → CoreCatalog
    → 选变体（§4.3） → plan_version
        static：按兼容交集降序筛选 releases，用原始标签逐条核验摘要来源
        remote：按计划请求各 part → finish_version
    → plan_download(version)
        static：计划里已有 authoritative checksum
        remote：请求 checksum 资源 → finish_checksum（parsed）
    → check_policy → §6.3 的安装事务
```

- **清单来源。** `https://libnyanpasu.github.io/resources-manifest/resources.json` 与同名的 `.minisig`。清单仓的 `manifest` 分支经 GitHub raw 与现有镜像提供后备来源。清单走哪个来源不影响信任，因为验签在解码之前。
- **双生产公钥。** 在线 2A125BC4593A4C69 为 `RWRpTDpZxFsSKrJTgCF8gZvNYBlZ0OzfJUF56iKpmyc/p3Mhu2UHqytn`，离线备用 60C7AAE46E0BE0F2 为 `RWTy4Atu5KrHYFgD2rmmk+8CCUAsFdy9ffYnflSEit9jxn9BaED8IYzC`。先发同时信任新旧键的应用和服务，再换签，最后撤旧。拒绝空集或仅凭 ID 放行。同源整对限量获取，错配同源重取一次再换源。异常未来时间和早于内置下限的目录也拒绝。
- **静态历史。** 过滤当前规则和待升级目标规则，按 SemVer 优先级降序，跳过无合格摘要的条目。实物校验失败立即停止，不降级已装程序，不换变体。滚动版本只核对当前构建，拒绝 Snapshot。
- **缓存。** 仅为查询和更新保留一份可替换的 `catalog.json`。清单原始字节和签名成对原子写入，查更新时重验。缓存不能证明某个历史安装。预检和启动不读缓存。
- **防重放。** 应用要求清单带 `updated_at` 且能解析为 RFC 3339 时间；缺失或无效的清单被拒绝。新取到的清单时间早于缓存时拒绝并继续用缓存；比较的是时间值，不是字符串。这只防网络上的重放。缓存在用户可写的目录里，不是可信的防降级状态；服务不依赖它（§7.4 的有锚核对只看签名与 digest）。
- **校验策略。** stable 槽位只接受 `authoritative`。alpha 槽位设 `allow_parsed`。`allow_snapshot` 不开：离线时不安装 alpha。策略由 updater 按槽位的 channel 决定，不做成用户设置。最终摘要只接受 SHA-256 或 SHA-512。`parsed` 只证明和本次远端响应一致，不等同官方签名覆盖的静态摘要。
- **镜像。** 对每个请求，只在清单声明支持该请求 registry 的镜像里选；没有可用镜像时不带镜像规划。例如 clash-rs alpha 的版本请求走 `github-api`，`nyanpasu` 镜像不支持它，这些请求直连。请求失败后退回计划里的 `canonical_url`。现有 `mirrors.rs` 的 URL 拼接删除；测速只用来在清单声明的镜像里排序。
- **大小限制。** 分四类，各自有常量上限：清单与签名；版本与 checksum 响应（沿用 `manifest-core` 的 parser 上限）；产物下载；解包后的可执行文件。产物流式写盘并计算 digest，不整体读进内存。
- **HTTP。** 仍由 `nyanpasu-updater` 的后端执行，沿用现有的代理与超时设置。
- **依赖方向。** updater 依赖 manifest crate、`nyanpasu-config` 与 `nyanpasu-contracts`，不依赖 core；与现状相同。
- **错误。** manifest 的错误带稳定的 `code`、`path` 与字段。updater 的错误类型按来源分变体并保留这些字段（`rust.md` §7.2），前端按 `code` 选文案。

删除的代码：`ManifestVersion`、`ManifestVersionLatest`、`ArchTemplate`、`get_matches`、`get_arch`、`get_download_path`、`resolve_rolling_versions` 及其三个上游专用解析、`verify_sha256` 的 Meow 专用分支、`extract_core` 的文件名猜测。`verify_meow_version` 并入 §6.4 的规则表。这些删除与它们的消费者（facade、RPC 命令、前端）的迁移在同一张任务卡里完成。

### 8.2 K1 构建准备

`pnpm run prepare:check` 先 filterTasks，未命中清单任务（例如 `--only fixed-webview`）不编译宿主工具。命中时单次 `--locked` 构建，按 rustHost 执行，按目标平台取件，保留 --arch 和 --sidecar-host。批量准备六槽和 country_mmdb → Country.mmdb、geoip.dat、geosite.dat。地理数据允许 Parsed + SHA-2。跨架构不运行目标程序，原生 CI 验六槽输出。印记绑定清单摘要、目标平台、tag 集、版本、产物摘要和落盘 SHA-256，缺失或不符均重取。错签、弱摘要或取件失败阻止打包，不用 stable 冒充 alpha。

服务、CLI、wintun、VC 运行库、固定 WebView 与两项回环辅助件保留原流程。N 保留八项 externalBin，B2 最早在 N+1 保留 mihomo、nyanpasu-service 和 nyanpasu-cli。

### 8.3 K2 旧客户端过渡

主线从已验 v2 单向投影兼容 `manifest/version.json`，保留 clash_premium 占位及旧模板的 URL 可达性检查。任何失败均不得覆盖旧文件。daily 只执行一次主线工具，取消 dev 检出和独立抓取。2.0.x 支持结束后删除文件、投影和维护任务。

---

## 9. 安装包与安装器

### 9.1 不在安装时下载

否决由 nyanpasu-installer 下载内核到数据目录：

| 问题             | 说明                                                                                                                    |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------- |
| 写到谁的数据目录 | 全机安装时安装器整体提权。管理员代普通用户安装时，写进的是管理员的 `LocalAppData`。安装期没有以使用者身份执行任务的步骤 |
| 能力             | 需要补齐清单解析、镜像、重试、minisign 与 digest 校验。这些应用里都会有，等于实现两遍                                   |
| 覆盖面           | 安装器只支持 Windows。macOS 与 Linux 仍然需要应用内的方案                                                               |
| 离线             | 用户常在没有代理时安装代理软件。安装必须在离线时得到一个能用的内核                                                      |
| 多用户           | 一次全机安装对应多个用户的数据目录，安装器只能处理其中一个                                                              |

最终目标为安装包带一个默认内核；其余由应用按需下载。

### 9.2 安装器的改动

- 安装器的文件集来自 `tauri.conf.json`，`externalBin` 缩减后自动生效，不需要改安装器代码。
- `installer.toml` 的 `[processes] names` 保留全部六个内核名：升级与卸载时仍要结束从数据目录启动的内核进程。
- 卸载时"删除用户数据"已经覆盖 `<data>`，受管内核随之删除。不勾选时保留，与其他用户数据一致。服务的内核库需要在卸载服务时删除。runtime 的卸载命令现在只停止并注销服务，不删数据目录；Windows 上由应用安装器另行清理。R3 把删除内核库加进服务的卸载命令，使三个平台一致。

### 9.3 升级迁移

安装器升级时会删除新版本不再包含的文件。直接缩减 `externalBin` 会让正在用 clash-rs 或 meow 的用户在升级后丢失内核。分两个版本处理：

1. **Release N** 保留八项随包文件。仅从确认过的随包来源迁移无受管副本的非默认槽，核验版本身份、来源和程序 SHA-256 后按 §6.3 提交 `Migrated`。旧 v1 下载不得冒用此来源。跳过已有记录，损坏或失败保留现场并提供修复，不自动授予服务权限。
2. **Release N+1** 只有通过迁移矩阵与 §9.6 门禁后才可减包。

选中的槽位缺失时（跳过版本 N、迁移失败、或首次安装后选了非随包内核）：

- 内核不启动。应用不自动换成别的内核：不同内核的能力与受管配置不同，替用户换内核会带来未经确认的行为变化。
- 界面给出两个明确的操作：下载所选内核；或切换到随包的 Mihomo。切换走现有的换内核工作流，会改写保存的 `core` 选择。
- 状态查询把这种情况报告为"所选内核未安装"，与内核崩溃区分。

来源为 `Migrated` 的内核在桌面模式按本机记录核对，服务模式需安装可验证的版本或由管理员逐件批准（§7.4）。

#### Release N 升级验收矩阵

在原生平台准备六个内核及构建印记后，运行 `cargo test --manifest-path backend/Cargo.toml -p clash-nyanpasu --lib migrate_prepared_release_n_sidecars -- --ignored`，再按下表实装验收。测试使用临时安装和数据目录，不能代替安装器或服务的实机验证。

| 平台    | 升级起点                         | 必查项                                                                                     |
| ------- | -------------------------------- | ------------------------------------------------------------------------------------------ |
| Windows | 全机安装、当前用户安装、便携目录 | 八项文件仍在，升级前运行和停机两种意图保留，旧下载不进入受管目录，服务独立核对安装目录权限 |
| macOS   | 旧应用包替换为新应用包           | 从目标架构的应用包核对可执行文件，保留用户数据，移走旧应用包后仍能离线使用迁移副本         |
| Linux   | 系统包升级、便携包替换           | 保留可执行位，拒绝符号链接，核对实际平台和版本，用户可写目录不取得服务授权                 |

每项都检查非默认稳定槽首次写入和再次启动、已安装与损坏记录不被覆盖、未验证 alpha 被拒绝、缺失槽明确修复、服务未收录时停机。分别验证升级保留服务库、卸载服务清库。任何一项未通过都不进入减包阶段。

### 9.4 目标声明

仓根 `core-compat.json` 的 schema 1 覆盖六个 slots（§4.1），stable 规则含 min、max_exclusive，exact 规则含 builds，停用显式 unsupported。本体编译同一份经验证快照，流水线从目标 release 产物读取，禁止借用执行时的主线文件。发布授权独立于资源公钥。`platforms[target].core_compat` 携带有界原文和分离签名，绑定 app 完整版本、channel、target、package_sha256 和规则。稳定、测试、夜间、固定 WebView 各包独立绑定，同包直连、代理及 SourceForge 镜像逐字节复用。保留 Tauri 原包验签，下载后复算实包摘要。

### 9.5 本体更新门禁

适配器验签并核对目标，类型化声明摘要进入 PreparedAppUpdate.identity。声明缺失、未知 schema、错目标、缺槽均阻断，不能报告已是最新版。发现更新即检查停机也会使用的所选实际副本，受阻暂停下载与安装。只随包时还需确认目标保留该槽或已迁移。AppUpdateSnapshot.core_compatibility 给出原因，详情按权限投影。

自动路径、手动下载后安装、缓存包直装均汇入 start_install。直接 RPC、重试也在派发前由生命周期所有者串行重核实际哈希、来源、兼容交集、服务及策略身份。交接期间拒绝冲突替换，失败释放，不占邮箱等待安装器。修复先装双方都支持的可验证版本，成功复核后由用户确认继续。

### 9.6 发布顺序

N 联合发布服务 3.0、受管安装、迁移和双向兼容门禁。按升级起点 × 平台 × 变体验证交集与配置预检，监测最近八条静态历史滑出。无交集时阻止提高下限，保留已签过渡资源。未来启用跨代硬下限时，旧 update*.json 锚定 N，新客户端读取 update-v2*.json。失败时恢复过渡入口和规则，不强制老用户直接跨代。

---

## 10. 与 sing-box 设计的关系

[`schema-compat.md`](../2026-11-11-sing-box-core/schema-compat.md) §4 设计了一份独立的 `manifest/v2/cores.json`。按 2026-11-14 的裁定，它被本设计取代：

| schema-compat 的内容                                                            | 处理                                                                                                       |
| ------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| §2、§3 世代的定义、按世代写受管设定                                             | 不变                                                                                                       |
| §4.2 新文件 `manifest/v2/cores.json` 与新生成脚本                               | 不采用。清单是 manifest 仓的 `resources.json`                                                              |
| §4.3 结构：`releases[].channel`、`generation`、`artifacts.*.name/binary/sha256` | 不采用。channel 是变体的 tag；`binary` 进 manifest（§5.1）；digest 是 static 历史里的 `checksum`           |
| §4.3 `generation` 字段                                                          | 不进清单。世代由版本号纯函数得出（`1.14.4` → `1.14`），应用在 static 历史里筛出受支持世代的版本再取最新    |
| §4.4 选版本的四步                                                               | 规则不变，数据来源改为 static 历史                                                                         |
| §4.5 每个世代保留最新补丁版                                                     | 需要 manifest 的 history 来源支持按版本段保留，而不只是"最新 N 个"。作为 manifest 仓的后续修订，随 S5 提出 |
| §4.6 随包内核按同一规则取版本                                                   | 不变                                                                                                       |
| §6 升级预检                                                                     | 不变，接在 §6.3 第 3 步之后                                                                                |

- 世代门控是 nyanpasu 侧的规则，放在 `CoreCatalog` 之上的一层筛选里。六个 Clash 槽位执行 §6.4 和 §9 的兼容规则。
- sing-box 设计的 `core-manager.md` 计划把 `CoreDistribution.kind` 改成 `CoreKind`。`CoreDistribution` 删除后这一条作废。
- 落地 S5 时在 sing-box 的设计文档里加注指向本设计。本次不改那些文档。

---

## 11. 类型清理

| 类型或函数                                                                                  | 位置                                                                             | 处理                                                     |
| ------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- | -------------------------------------------------------- |
| `VariantTag`、`CoreDistribution`                                                            | `R/nyanpasu-core-metadata/src/dist.rs`                                           | 删除整个模块。无生产使用者；小写化与 manifest 语义不一致 |
| `ClashCoreResourceVariant`                                                                  | `R/nyanpasu-core-metadata/src/kind.rs`                                           | 删除。无使用者；与 `ClashCoreType` 重复                  |
| `CoreKind { Clash, SingBox }`                                                               | 同上                                                                             | 本设计不动。它与 sing-box S3 的计划有关，由那边决定      |
| `ClashCoreKind`                                                                             | 同上                                                                             | 保留。它是行为轴，随日志帧上线                           |
| 服务的 `find_binary_path`                                                                   | `R/nyanpasu-service-runtime/src/server/manager_bridge.rs`                        | 删除，由按哈希取用取代（§7.3）                           |
| `ManifestVersion` 等 v1 结构与解析                                                          | `U/mod.rs`、`U/shared.rs`、`U/instance.rs`                                       | 删除，见 §8.1                                            |
| `fetch_latest_core_versions` 及其返回类型                                                   | `C/client/mod.rs`；`backend/nyanpasu-rpc/src/commands/system/core.rs`            | 由 `inspect_core_catalog` 取代，与上一行同卡             |
| `data_or_sidecar_path`                                                                      | `P/lib.rs:209`                                                                   | 删除。无调用方                                           |
| `SidecarCoreVersionReader` 的目录推导                                                       | `O/core_version.rs`                                                              | 改为接收解析好的路径；名字随之改为不带 sidecar           |
| 提权复制                                                                                    | `O/core_install.rs`；`ElevationOperation::CoreBinaryCopy`                        | 删除                                                     |
| 前端 `kebabCase` 合并最新版本                                                               | `frontend/query/src/ipc/use-clash-cores.ts`                                      | 由类型化的查询结果取代                                   |
| 旧启动、构建抓取和开发分支双跑                                                              | runtime 的 /core/start、S/prepare/versions.ts、S/manifest/manifest.ts、daily.yml | 删除旧启动及契约、手写 parser 和二次生成                 |
| runtime 仓 `dist` 模块的删除是破坏性的公开 API 变更，但没有调用方；随该仓的下一个版本发布。 |

---

## 12. RPC 与前端

命令：

| 命令                   | 类别                    | 传输                                   |
| ---------------------- | ----------------------- | -------------------------------------- |
| `list_core_slots`      | system:read 本地状态    | 桌面，HTTP 安全投影                    |
| `inspect_core_catalog` | system:read 缓存查询    | 桌面，HTTP 安全投影                    |
| `refresh_core_catalog` | system:write 网络刷新   | 仅桌面                                 |
| `set_core_variant`     | system:write 选择       | 仅桌面                                 |
| `update_core`          | system:write 安装或更新 | 仅桌面                                 |
| `change_clash_core`    | system:write 切换       | 保留桌面、HTTP、Local 与现有路由器范围 |

按资源表区分 SensitiveRead 详情与 *_summary 安全投影。禁止公开路径、URL 和原始诊断。新命令不扩大 Local、CLI 或 LuCI 写权限，按实际宿主声明 no_ubus，验证 unsupported。用统一 RPC 生成权限表、能力清单与三份绑定。

- 移除提权不改变下载命令的暴露范围。WebUI 上缺失的槽位显示为不支持下载，并说明需要在桌面端操作。把下载开放给 HTTP 需要单独的效应审查（`rpc.md`），不在本设计内。
- 命令的目标、能力与生成的目录按 `rpc.md` 同步更新，新命令在其开放的每个传输上验证。

页面：

- 内核管理页按槽位列出：来源（随包、受管、缺失）、版本、变体、可更新版本。
- 每个槽位有变体选择。选项来自 `inspect_core_catalog`，直接渲染 manifest 展开的 tag；`tag.id` 作翻译键，`name` 作回退（manifest 设计的约定）。
- 每个变体显示 `ChecksumKind` 与策略裁决。`parsed` 显示提示；被策略拒绝的变体不可安装并说明原因。
- 需要更高 CPU 级别或不同 libc 的变体，界面显示 tag 的 `description`。应用不自动检测 CPU 级别来替用户选择；默认始终是基础变体。
- 缺失的槽位显示"下载"而不是"更新"；所选内核缺失时显示 §9.3 的两个操作。
- 服务模式下，无锚与迁移来源的槽位带标记（§7.4、§7.6）。
- 页面经 `@nyanpasu/rpc` 与 `@nyanpasu/query` 调用，不直接读内核名判断（`frontend-packages.md`）。

---

## 13. 裁定与待确认

2026-12-25 确认双公钥、构建期九项迁移和所选实际副本门禁。2026-12-26 确认三项 A 方案。

| 决策         | 采用                     | 代价                                     |
| ------------ | ------------------------ | ---------------------------------------- |
| D-1（Q-1=A） | 从已验 v2 单向投影 v1    | 维护至 2.0.x 退役，避免旧 alpha 资源失效 |
| D-2（Q-2=A） | 服务内置同源策略         | 改变服务限制须发新服务                   |
| D-3（Q-3=A） | 无交集时保留旧入口指向 N | 需维护新旧入口                           |

发布前按真实配置和 API 回归确定 stable 边界和 alpha 验证名单。三平台实测 §6.4。额外来源覆盖、本地导入和 DLL 信任（U6）另议。

---

## 14. 风险

| 风险                                                                    | 影响                       | 缓解                                                                    |
| ----------------------------------------------------------------------- | -------------------------- | ----------------------------------------------------------------------- |
| 清单发布中断或签名密钥丢失                                              | 无法检查更新               | 缓存的清单继续可用；应用支持多把公钥；已安装的内核不受影响              |
| GitHub API 未认证限流（clash-rs alpha 的版本要两次 API 请求，且无镜像） | alpha 版本解析失败         | 与现状相同；失败是结构化错误，界面提示稍后重试                          |
| 上游改归档内的文件名                                                    | 解包失败                   | `binary` 在清单里，改清单即可，不需要发应用；失败在提交之前，旧内核仍在 |
| 服务与应用必须同时升级                                                  | 只升级一方时服务模式不可用 | §7.5 的显式提示；应用内已有服务升级入口                                 |
| 跳过迁移版的升级                                                        | 所选内核缺失               | §9.3 的两个操作                                                         |
| manifest crate 的 git 依赖                                              | 构建依赖另一个仓的可达性   | 固定提交；首个 tag 后改固定 tag；必要时 vendor                          |
| 延后启用服务或私库丢失                                                  | 旧版移出清单后不能离线补证 | 重新取可验证的版本或管理员逐件批准。已收录的当前程序照常离线启动        |
| 安全软件拦截数据目录里的可执行文件                                      | 内核无法启动               | 与 portable 模式的现状同级；错误映射为专用种类并提示                    |
| 旧版退出静态历史                                                        | 两代无共同可取候选         | §9.6 发布回退与监测                                                     |

---

## 15. 测试

| 对象          | 方法                                                                                                                                                                                                                                                                                                                                                                                                |
| ------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 槽位映射      | 表格化：六个 `ClashCore` 取值各自的 resource 与 channel                                                                                                                                                                                                                                                                                                                                             |
| `CoreCatalog` | 用 manifest 仓的真实快照构造；逐条破坏三条约定，断言对应槽位不可用而其余可用                                                                                                                                                                                                                                                                                                                        |
| 变体解析      | §4.3 的三条规则各一个用例；tag 顺序无关；大小写敏感；另一个 channel 的 tag 集合被拒绝；陈旧别名不影响匹配                                                                                                                                                                                                                                                                                           |
| 更新流程      | 假 HTTP 后端：static 与 remote 各走一遍；checksum 不符、策略拒绝、版本 part 失败；clash-rs alpha 配 `nyanpasu` 镜像时 API 请求直连；镜像请求失败后退回 canonical                                                                                                                                                                                                                                    |
| 大小限制      | 四类请求各自超限被拒；产物不整体进内存                                                                                                                                                                                                                                                                                                                                                              |
| 清单缓存      | 验签失败不落盘；缺失或无效的 `updated_at` 被拒；时间回退被拒；清单与签名总是配对；离线用缓存                                                                                                                                                                                                                                                                                                        |
| 版本核对      | §6.4 每个槽位"相符"与"不符"各一个用例                                                                                                                                                                                                                                                                                                                                                               |
| 安装事务      | 临时目录逐步注入失败，包括复制后目的哈希不同、服务候选未确认、应用已提交但服务切换失败与重启失败。检查 §6.3 的记录、degraded 与清理结果。两份归档产生相同程序时复用已核对文件，结束后无逐次签名记录或原始归档                                                                                                                                                                                       |
| 查找顺序      | 受管优先。未安装可查随包。记录丢失或损坏、程序缺失或哈希不符时不执行、不回填、不静默回退。清空目录缓存且断网时，已确认程序预检和启动均成功，网络与验签调用为零                                                                                                                                                                                                                                      |
| v1 等价       | 用同一时刻的 v1 清单与 v2 清单，断言六个槽位基础变体的版本与资产名相同（clash-rs `linux-aarch64` 除外，断言为 musl）                                                                                                                                                                                                                                                                                |
| 内核库的验证  | 受支持的默认布局通过（Windows 的 `C:\ProgramData\<service>\data`，属主含 TrustedInstaller、`ProgramData` 允许 Users 创建子项；Unix 的 `/var/lib/<service>`）；`<service_data_dir>` 的某个祖先能被非管理员替换下一级时被拒；验证之后经父目录替换 `<service_data_dir>` 不能改变被执行的文件；祖先目录是链接、目录属主不对、文件可被非管理员写、条目是重解析点或硬链接、预先存在的不可信目录：各自被拒 |
| 按哈希运行    | 启动、协调、配置检查共用私库核对。错槽、错哈希、无锚开关关闭、缺记录均拒绝，不按目录回退。清空清单缓存、版本移出历史或密钥轮换后已收录副本可离线使用。清库后报 `CoreNotIngested`，不自动取件                                                                                                                                                                                                        |
| 收录          | 首次独立验签，拒绝错签、弱摘要、摘要不符、错误槽位或平台、无匹配或歧义、非 authoritative、链接或重复条目。拒绝普通调用方自报授权、管理员批准后换槽或换文件、安装目录祖先可写与替换竞争。验证重取、升级和逐件批准路径，重复启动不再验签                                                                                                                                                              |
| 版本错位      | 新应用对不声明 `core-store` 的服务不发任何内核请求；新服务拒绝不带 `binary_sha256` 的请求                                                                                                                                                                                                                                                                                                           |
| 迁移          | 核验过随包来源与版本身份且未安装受管副本时装为 `Migrated`；已有记录时不动；所选槽位缺失时内核不启动并报告专用状态                                                                                                                                                                                                                                                                                   |
| RPC           | 下载与更新的 HTTP 请求仍进不了 updater；新查询在其开放的传输上各验证一次                                                                                                                                                                                                                                                                                                                            |
| 构建与投影    | 九项强印记、错签与弱摘要阻断、无关任务短路、交叉架构、旧 URL 无效不覆盖                                                                                                                                                                                                                                                                                                                             |
| 跨仓          | 两把公钥逐字节一致、真实签名、错配重取、流式断连、长度越界与尾随                                                                                                                                                                                                                                                                                                                                    |
| 本体更新      | 缺声明、换槽、并发替换、包不符、无共同版本时三路安装器调用均为零                                                                                                                                                                                                                                                                                                                                    |

---

## 16. 涉及的规范条款

| 条款                                                                                 | 落点                                                                                                                                |
| ------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------- |
| `backend-packages.md`：updater 不依赖实现 crate 与 GUI；实现 crate 只依赖 foundation | manifest crate 只进 updater；`InstalledCoreRecord` 放 contracts；`nyanpasu-os` 不依赖 updater                                       |
| `backend-packages.md`：OS 机制归 `nyanpasu-os`；paths 不依赖 contracts               | 目录移动、记录的读写与清理在 `nyanpasu-os`，经 contracts 的 `BinaryInstaller` 与 `ManagedCoreStore` 端口；`PathResolver` 只推导路径 |
| `rust.md` §5.2、§5.5：有限状态用枚举；工作区内枚举保持穷尽                           | `CoreSlotSource`、`CoreProvenance`、槽位映射                                                                                        |
| `rust.md` §6：持久化字段要能解旧文件                                                 | `CoreVariantChoice` 的键用 `#[serde(default)]`                                                                                      |
| `rust.md` §7.2 与 degraded 规则：类型化错误；提交后的失败报告 degraded               | updater 错误保留 manifest 的 `code`、`path` 与字段；§6.3 第 7 步                                                                    |
| `rpc.md`：命令是薄适配；HTTP 显式开启并经效应审查                                    | §12 的传输范围                                                                                                                      |
| `testing.md`：纯函数用值测试；宿主效应用本地夹具                                     | §15                                                                                                                                 |
| `workflow.md`：一个提交做一件事                                                      | [`tasks.md`](tasks.md) 的卡片划分                                                                                                   |
| Rust 与前端                                                                          | strum 派生，禁 JSX 嵌套三元。六语 i18n，交付前后宽窄明暗截图                                                                        |

---

## 17. 修订记录

r7 对 r6 的改动（2026-12-26）包括固定上游与双钥、六槽兼容规则、服务 3.0 有界收录、构建期九项迁移、旧客户端单向投影、三路升级复核和过渡发布门禁。
r6 对 r5 的改动（2026-12-21）：

- 将签名的使用范围限定为下载到复制完成。桌面和服务各自保存每槽当前记录，移除旧版归档留存和离线补证。以下历次修订中的旧规则仅作历史记录。
- 服务首次收录独立确认，预检与启动只按本机记录核对。落实 U1 默认关闭，补充延后启用、清库与管理员逐件批准的处理。

r2 对 r1 的主要改动（codex 审查，2026-11-14）：

- **服务信任模型重写。** r1 允许服务直接执行"通过目录检查"的应用目录，并在缺内核时自动接受调用方担保，同时声称关闭了植入路径。r2 改为：服务只按哈希执行内核库里的文件；承诺按管理员开关分两档写明（§7.1）；内核库的验证覆盖完整路径、属主、链接与预先存在的对象（§7.2）；应用目录改为由服务自己读取并验证后收录（§7.4）。
- **按哈希启动。** 取代"库里有就用"，消除旧副本遮蔽新版本的问题（§7.3）。
- **收录请求不再由调用方指定 resource 与平台**（§7.4）。
- **新应用不向旧服务发内核请求**，不再假设旧服务只会找到随包内核（§7.5）。
- **安装改为内容寻址加单一提交点**，写明每一步的失败结果与服务收录的先后（§6.3）。
- **保留原始产物**，使延后启用服务模式时仍能做有锚收录（§6.1、§7.4）。
- **版本核对改为按槽位的规则表**，保留 Meow 的现有语义（§6.4）。
- **变体解析限定在槽位内**，别名不参与匹配（§4.3）。
- **记录改为带来源枚举**，迁移来源不伪造已验证字段；类型归属 contracts（§4.4）。
- **所选内核缺失时不自动换内核**（§9.3）。
- **构建期必须验签**：准备脚本只经 manifest 仓的下载器取内核，删去手写读取清单的过渡方案（§5.4、§8.2）。
- **镜像按 registry 筛选；四类大小限制分开；缓存的清单与签名合成一个文件并写明防重放的范围**（§8.1）。
- **下载命令保持只对桌面开放**（§12）。
- 事实修正：安装器的降权机制描述、两处行号范围、体积估算改为 131 MB（§2、§0）。

r3 对 r2 的主要改动（codex 审查，2026-11-14）：

- **承诺收窄到内核主程序。** 内核的工作目录与 `wintun.dll` 仍在用户可写的位置，DLL 加载路径没有被本设计关闭；写明并列为 U6（§7.1、§7.6、§13）。
- **`InstallDirectory` 的检查与读取绑定在同一个已打开的对象上**，并覆盖 `<app_dir>` 的祖先（§7.4）。
- **配置检查同样按哈希取用二进制**（§7.3）。
- **服务收录移到 `BinaryInstaller` 调用之前**，安装端口仍是单个等待点，`nyanpasu-os` 不接触服务 IPC（§6.3）。
- **复用哈希目录时补齐证据**（§6.3）。
- **读记录改为 contracts 的端口**，避免 paths 与 contracts 互相依赖（§6.2）。
- **Meow alpha 的版本比较保持精确相等**（§6.4）。
- **下载器要给出可执行文件**，M4 依赖 M1（§5.4）。
- **迁移有自己的步骤**，不借用需要清单计划的安装步骤（§9.3）。
- **卸载服务时删除内核库**，写入 R3（§9.2）。

r4 对 r3 的改动（codex 审查，2026-11-14）：

- **内核库的验证从文件系统根开始**，覆盖服务数据目录的祖先，并持有句柄直到内核启动，使验证后的路径不能被替换（§7.2）。
- **原始产物按自身 digest 命名且不可变**，由记录选择；相同可执行文件的不同归档互不覆盖（§6.1、§6.3）。

r5 对 r4 的改动（codex 审查，2026-11-14）：

- **系统祖先与服务专有目录分开判断。** r4 把专有目录的严格规则套到了所有祖先上，会拒绝 Windows 的默认系统目录。系统祖先改按"非管理员不能替换下一级"判断，可信属主包含 TrustedInstaller；祖先的完整覆盖与在句柄上验证不变（§7.2、§7.4）。
