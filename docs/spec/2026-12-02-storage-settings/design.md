# 存储页：空间占用、目录与备份列表

**日期：** 2026-12-03

**状态：** 设计稿 r3，未实施；Q-1 至 Q-5 待裁定（§9）。

**r3 相对 r2：** 按 keiko 的 UX 裁定（msg#3848，a632079 在 msg#3849 定为准）只改界面层，后端设计（§3、§4.1–§4.4）不变：

1. 页面改用 gallery 的「Asymmetric Grouped Settings」写法：`ItemSection` / `ItemGroup` / `Item*`，不再用 `SettingsLabel` + `SettingsCard`。一个 `Item` 只放一行标题 + 一行说明；需要分隔的地方用 `ItemGroup` 分组（§2.1、§2.4）。
2. 空间占用条拆成独立的组合式组件族 `StorageBar*`，放在 `@nyanpasu/ui`（§4.6）；颜色用一组经过校验的固定分类色（§4.7，新增 Q-5）。
3. 备份列表不再用表格式的列对齐，改为 agy（doc#38）式的卡片行：时间 + 类型标签 / 版本与相对时间（§2.1）。
4. 行内不再并排放「打开 / 复制 / 删除」图标按钮，每行只有一个「更多」下拉菜单（§2.1、§2.4）。

由此带来的任务变化：新增 S5（`StorageBar` 组件族、分类色 token、gallery 示例），S4 依赖 S5；S1–S3 不变（tasks.md）。

**基线：** `origin/main` `5da9b81be`。文中“现状”与行号均指该提交；后端路径相对 `backend/`，前端路径相对 `frontend/`。

**输入：** 两份独立 UX 提案：opus（doc#37）与 agy（doc#38），对比与取舍见 [research.md](research.md)；keiko 的 UX 裁定（msg#3848）；
[Architecture and ownership](../../development/architecture.md)；[Unified RPC](../../development/rpc.md)；
[Backend packages](../../development/backend-packages.md)；[TypeScript and React code style](../../development/typescript.md)；
[Design language](../../development/design-language.md)；[Frontend packages](../../development/frontend-packages.md)。

**权威顺序：** 当前 AGENTS.md 与 development guides > 本 spec。改规则的 PR 同时改 guide。

**执行清单：** [tasks.md](tasks.md)。

## 1. 背景与目标

### 1.1 现状

| 事实                                                                                                                                                                 | 位置                                                                                                                                               |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| 存储页只有两组大按钮：打开配置 / 数据 / 内核 / 日志路径；立即备份、打开备份路径。看不到路径、大小和已有备份                                                          | `nyanpasu/src/pages/(main)/main/settings/nyanpasu/storage/index.tsx`、`_modules/storage-actions.tsx`                                               |
| 存储页用 `SettingsLabel` + 自定义大按钮网格；系统服务、界面等设置页已改用 `ItemSection` / `ItemGroup` / `Item*`                                                      | `storage/index.tsx:17-35`；`settings/system/service/index.tsx:26-80`；`settings/nyanpasu/interface/index.tsx`                                      |
| `ItemGroup` 用 2px 间距 + 外 28px / 内 4px 的不对称圆角分组，不画分隔线；`Item` 最小高 72px，内容是一行标题 + 一行说明                                               | `ui/src/item-group.tsx:36-42, 44-50, 216-301`                                                                                                      |
| gallery 的「Android 17 Asymmetric Grouped Settings」示例只用 `ItemSection`、`ItemGroup`、`ItemSwitch`、`ItemSplitSwitch`、`ItemAction`、`Item` 组合                  | `gallery/src/sections/patterns-page.tsx:540-632`；准则见 `gallery/src/sections/guidelines-page.tsx:48-80`                                          |
| 行内“更多”菜单的现成写法：`DropdownMenu` + `ModalAnchor` + 图标按钮                                                                                                  | `nyanpasu/src/pages/(main)/main/profiles/_modules/folder-actions-menu.tsx:35-60`                                                                   |
| 没有分类配色：`@nyanpasu/theme` 只有 `tc` / `ok` / `warn` 三个固定状态色                                                                                             | `theme/src/styles/tokens.css:168-179`；`docs/development/design-language.md:84-90`                                                                 |
| 占空间的都在数据目录：`storage.db`、`jobs.redb`、`traffic/`、`sync/`、`logs/`、`backups/`、`cache/`、`cores/`、下载的内核与 geodata                                  | `nyanpasu-paths/src/lib.rs:137-179`、`layout.rs:179-289`、`tauri/src/utils/init/mod.rs:239-252`                                                    |
| `layout::MANIFEST` 已给每个已知路径一个 `PathClass`（Portable / Device / State / Derived / Cache / Logs / Secret / Binary / Legacy），备份、诊断、同步共用这一份分类 | `nyanpasu-paths/src/layout.rs:20-43, 179-289`                                                                                                      |
| 备份是 `<data>/backups/` 下的目录：`manual-<UTC 时间戳>`、`migration-<时间戳>-<旧>-to-<新>`，含 `manifest.json`；手动与升级前各保留最近 3 个；没有列出或删除接口     | `nyanpasu-migration/src/backup.rs:18-30, 91-114, 139-172, 196-205`；`nyanpasu-core/src/client/mod.rs:1246-1278`                                    |
| 存储页导航项在 WebUI 也显示，而它的命令全部 `expose = []`                                                                                                            | `nyanpasu/src/pages/(main)/main/settings/_modules/settings-navigate.tsx:264-270`；`tauri/src/ipc/system/os.rs:227-257`；`ipc/settings/backup.rs:3` |
| 「打开内核路径」打开程序目录，但内核优先在数据目录中查找                                                                                                             | `tauri/src/ipc/system/core.rs:22-28`；`nyanpasu-paths/src/lib.rs:198-220`                                                                          |
| 没有目录大小统计                                                                                                                                                     | —                                                                                                                                                  |

### 1.2 目标

1. 存储页分三段：空间占用、位置、备份（§2），按 gallery 的不对称分组设置写法组合。
2. 列出备份（时间从新到旧、类型、版本、大小），可打开、可删除。
3. 空间占用条是 `@nyanpasu/ui` 中可复用的组合式组件族 `StorageBar*`。
4. 逻辑在 `nyanpasu-paths`、`nyanpasu-migration` 与 `NyanpasuClient` 中；Tauri 只负责命令与打开文件夹。

### 1.3 非目标

- 更改存储位置、迁移数据（topic#111）。页面本期不放入口。
- 从备份恢复（E-1）；清理日志与缓存（E-2）；修改备份保留数量（3 + 3）。
- WebUI 访问本页。
- 新增 `ItemGroup` 之外的通用列表组件；改动 `Item*` 本身。

### 1.4 成功判据

| 判据                                                                                                                                             | 验证                                                  |
| ------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------- |
| 页面打开时路径立即显示；大小异步出现；单个目录读失败只影响该目录                                                                                 | 前端测试：查询未完成 / 失败 / 部分失败三态            |
| 各分类之和等于总量；配置目录嵌在数据目录内时不重复计数；不跟随符号链接                                                                           | `nyanpasu-paths` 单测（临时目录）                     |
| 备份列表按创建时间从新到旧；`.partial` 不出现；非本应用格式的文件夹标“其他”；删除只接受备份目录的直接子目录名                                    | `nyanpasu-migration` 单测                             |
| 命令全部桌面端，导航项在 WebUI 不显示                                                                                                            | 资源表新鲜度测试；前端平台测试                        |
| 页面只用 `ItemSection` / `ItemGroup` / `Item*` / `Card` / `DropdownMenu` / `StorageBar*` 组合；每个 `Item` 至多标题 + 说明两行；行内至多一个按钮 | 代码评审；截图（浅色、深色、窄窗口）                  |
| `StorageBar*` 不依赖应用代码；分段为 0 不绘制；分类色在浅色与深色下通过校验（§4.7）                                                              | `ui/tests/storage-bar.browser.test.tsx`；gallery 示例 |

## 2. 选定的 UX

以 opus 提案为主体（keiko：「整体以 opus 的 ui/ux 为主」），吸收 agy 提案的备份卡片与几处细节（§2.3），按 keiko 的四条规则改写（§2.4）。完整示意稿（浅色、深色、窄窗口、各状态）在 HTML 报告第二部分。

### 2.1 页面结构与组件树

```text
RouteComponent                                   div.space-y-4.px-4.pb-4（同 system/service）
├─ StorageUsageSection                           ItemSection
│  ├─ ItemSectionHeader › ItemSectionTitle       「空间占用」
│  └─ ItemGroup
│     ├─ Card › CardContent                      storage-usage-card
│     │  ├─ StorageUsageTotal（本地）            347.8 MB · 配置 3.5 MB · 数据 344.3 MB
│     │  └─ StorageBar
│     │     ├─ StorageBarTrack                   aria-label = 全部分类与大小
│     │     │  └─ StorageBarSegment × 6          每段包一个 Tooltip：名称 · 大小 · 占比
│     │     └─ StorageBarLegend
│     │        └─ StorageBarLegendItem × 6       › StorageBarLegendLabel + StorageBarLegendValue
│     ├─ Item（仅部分不可读时）                  ItemLeading(tonal, warning) · 「12 个文件无法读取」/ 第一个路径
│     └─ ItemAction                              「重新统计」/「统计于 17:42」 trailing = refresh 图标
├─ StorageLocationsSection                       ItemSection
│  ├─ ItemSectionHeader › ItemSectionTitle       「位置」
│  └─ ItemGroup
│     └─ StorageLocationItem × 4                 Item：配置 / 数据 / 日志 / 程序目录
│        ├─ ItemLeading(tonal)                   folder 图标
│        ├─ ItemContent › ItemTitle + ItemDescription(路径，单行截断，title 显示全文)
│        ├─ ItemValue                            大小（程序目录不显示）
│        └─ ItemTrailing › StorageLocationMenu   DropdownMenu：打开文件夹 · 复制路径
└─ StorageBackupsSection                         ItemSection
   ├─ ItemSectionHeader › ItemSectionTitle       「备份」
   ├─ ItemSectionDescription                     「自动保留最近 3 个手动备份和 3 个升级前备份」
   ├─ ItemGroup（操作）
   │  ├─ ItemAction(leading tonal)               「立即备份」/「5 个 · 共 79.6 MB」
   │  └─ ItemAction(leading tonal)               「打开备份文件夹」（无备份时不渲染）
   └─ ItemGroup（列表）className="mt-3"         storage-backup-list；无备份时换成 StorageBackupsEmpty
      ├─ StorageBackupItem × ≤ 6                 Item（agy 式卡片行）
      │  ├─ ItemContent
      │  │  ├─ ItemTitle                         「2026-12-02 17:40」+ 类型标签（backupKindChipVariants）
      │  │  └─ ItemDescription                   「v2.0.1 · 2 分钟前」；将被清理时追加「· 下次手动备份时删除」
      │  ├─ ItemValue                            「15.9 MB」
      │  └─ ItemTrailing › StorageBackupMenu     ModalAnchor › DropdownMenu：打开 · ─ · 删除…
      └─ ItemAction                              「显示其余 N 个」（多于 6 个时）
```

- 每个 `ItemGroup` 是一组相关的行；不画 `Separator`。三段之间的间距来自页面的 `space-y-4`；备份段内两个组之间用第二个组的 `mt-3`，因为 `ItemSection` 本身没有子项间距（`ui/src/item-group.tsx:22`），不为此改 `ItemSection`。
- 用量卡片是 `Card` 而不是 `Item`：它包含条形图与多行图例，不符合「一个 Item 只放一行标题 + 一行说明」。`Card` 的 `basic` 变体与 `Item` 同色（`ui/src/card.tsx:6-20`），放在 `ItemGroup` 里时由组的选择器统一改成不对称圆角。
- 「更改位置」入口：**本期不放**，不做禁用态占位（同 r2）。topic#111 交付时在「位置」组末尾加一个 `ItemAction`，其余结构不变。

### 2.2 状态

| 状态           | 呈现                                                                                                                                                                               |
| -------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 统计中         | 位置组、备份组立即可用；总量与图例数值是占位条；`StorageBarTrack aria-busy` 显示一段中性色并脉动；「重新统计」行禁用，说明写「正在统计…」                                          |
| 部分不可读     | 总量写 `≥ N`；用量组在卡片与「重新统计」之间多一个 `Item`：「12 个文件无法读取」/ 第一个路径                                                                                       |
| 根目录不可访问 | 该目录行的 `ItemValue` 写「无法访问」（`text-error`）；另一根照常；重试即「重新统计」                                                                                              |
| 无备份         | 操作组只剩「立即备份」（说明改为「保存当前全部配置与数据库」）；列表组换成一个 `Item`：「还没有备份」/「备份包含全部配置与数据库快照，不含远程访问密钥与日志」                     |
| 备份很多       | 显示最新 6 条，列表组末尾 `ItemAction`「显示其余 N 个」                                                                                                                            |
| 删除中         | 确认对话框 `dismissible={false}`，「删除」按钮 loading；完成后关闭，列表与用量失效重取                                                                                             |
| 窄窗口         | 主窗口最小宽 400px（`tauri/src/window/kinds.rs:98`）。结构不变：`Item` 的标题与说明单行截断，`ItemValue` 保留；图例自动换行；备份行没有前导图标，时间与类型标签在 400px 下完整显示 |
| WebUI          | 导航项不显示；直接访问路由显示一个 `ItemGroup` › `Item`：「存储管理仅在桌面应用中可用」                                                                                            |

### 2.3 两份提案的合并

| 主题           | 采用                                                               | 来源        |
| -------------- | ------------------------------------------------------------------ | ----------- |
| 页面三段       | 两份一致                                                           | 双方        |
| 备份行         | 卡片行：时间 + 类型标签 / 版本与相对时间，大小靠右；操作收进菜单   | agy（r3）   |
| 备份行主操作   | 「打开」该备份文件夹（备份本身是文件夹）                           | agy         |
| 备份时间来源   | `manifest.created_at` → 名称时间戳 → 文件创建时间 → 修改时间       | opus（Q-1） |
| 折叠阈值       | 6（等于默认保留上限，正常情况不折叠）                              | opus        |
| 统计缓存       | `staleTime` 60 秒；备份、删除后失效；手动重新统计                  | agy         |
| 空态文案       | 说明备份包含什么、不包含什么                                       | agy         |
| 分类           | 按 `layout::MANIFEST` 的 `PathClass`，geodata 属于“内核与规则数据” | opus        |
| 扫描上限与超时 | 不设（进程内无超时，见 architecture.md）；只读元数据               | opus        |
| 类型筛选胶囊   | 不做                                                               | opus        |
| 系统服务目录行 | 不列（属于另一个程序，不计入本应用占用）                           | opus        |
| WebUI          | 隐藏导航项 + 路由兜底                                              | 合并（Q-2） |

### 2.4 keiko 的四条规则如何落到页面（r3）

| #   | 规则（msg#3848）                                                                                        | r2 的写法                                                              | r3 的写法                                                                                                                                                                                                      |
| --- | ------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | 参考 gallery「Asymmetric Grouped Settings」，充分用 `Item*`；一个 Item 不放多行；要分隔就用 `ItemGroup` | `SettingsLabel` + `SettingsCard`，卡片内自绘行与 1px 分隔线            | 三段各是一个 `ItemSection`；行全部是 `Item` / `ItemAction`；备份分「操作」「列表」两个 `ItemGroup`，不画分隔线                                                                                                 |
| 2   | 存储条独立封装，shadcn/ui 式组合，不要 props 地狱                                                       | 页面内的一段 `div` + 内联 `flex` 比例                                  | `@nyanpasu/ui` 新增 `StorageBar`、`StorageBarTrack`、`StorageBarSegment`、`StorageBarLegend`、`StorageBarLegendItem`、`StorageBarLegendLabel`、`StorageBarLegendValue`；每个部件只有自己的 1–2 个 prop（§4.6） |
| 3   | 不在 Item 内做表格式对齐，用卡片式，参考 agy 的配置备份                                                 | 备份是 5 列表格（时间 / 类型 / 版本 / 大小 / 操作）                    | 每个备份一个 `Item`：标题是时间 + 类型标签，说明是版本与相对时间，右侧只有大小与菜单                                                                                                                           |
| 4   | Item 内不放过多按钮，必要时用下拉菜单                                                                   | 目录行「打开」「复制」两个图标按钮；备份行「打开」「删除」两个图标按钮 | 每行一个「更多」按钮 → `DropdownMenu`；目录：打开文件夹、复制路径；备份：打开、删除…（删除前有分隔并走确认对话框）                                                                                             |

取舍：打开文件夹从一次点击变成两次（先开菜单）。目录行若改成整行可点（`ItemAction`）就无法再在行内放菜单按钮（按钮不能嵌套），而只为此新增一个“双目标行”组件超出本期；见 HTML 报告「不采纳」。

## 3. 架构与依赖方向

```text
frontend/nyanpasu  ──@nyanpasu/query──▶  @nyanpasu/rpc  ──Tauri IPC──▶  tauri/src/ipc/{system/app_dirs, settings/backup}
   │                                                                     │ 命令只做转换；打开文件夹在这里
   └──▶ @nyanpasu/ui（Item*、Card、DropdownMenu、StorageBar*）            ▼
          └──▶ @nyanpasu/theme（series 分类色 token）     nyanpasu-core::client（NyanpasuClient 门面，spawn_blocking）
                                                                         │
                                       ┌─────────────────────────────────┴──────────────┐
                                       ▼                                                ▼
                         nyanpasu-migration::backup                       nyanpasu-paths::{usage, layout}
                                       └──────────────────────▶ nyanpasu-paths ◀────────┘
```

- 没有新 crate、没有新 actor、没有新依赖：这些操作是无状态的文件系统读操作（与删除备份），和 `create_config_backup` 一样经 `spawn_blocking` 运行。
- `NyanpasuClient` 不引入 Tauri 类型。打开文件夹在 `tauri/src/ipc` 的原生命令里。
- `nyanpasu-paths` 仍是叶子：`usage` 只做元数据 IO。
- `StorageBar*` 在 `@nyanpasu/ui`：纯展示，文案、数值、颜色槽位都由调用方传入，不依赖 app、platform、RPC、query（frontend-packages.md）。分类与颜色槽位的对应、文案在 app 的存储页模块里。

## 4. 详细设计

§4.1–§4.4 与 r2 相同。

### 4.1 空间统计（`nyanpasu-paths::usage`）

```rust
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum UsageCategory { Config, Binary, State, Backups, Logs, Other }

pub struct RootUsage {
    pub root: Root,                    // layout::Root
    pub status: RootStatus,            // Measured | Unavailable { kind: io::ErrorKind }
    pub bytes: u64,
    pub files: u64,
    pub unreadable: u64,               // entries whose metadata could not be read
    pub first_unreadable: Option<Utf8PathBuf>,
}

pub struct StorageUsage {
    pub roots: Vec<RootUsage>,                       // config, data
    pub categories: Vec<(UsageCategory, u64)>,       // sums equal the roots' sum
}

/// Walks both roots once, reading metadata only. `binary_names` are the core
/// executables to classify as `Binary` when they sit in the data root.
pub fn measure(paths: &PathResolver, binary_names: &[&str]) -> StorageUsage;
```

分类：按 `MANIFEST` 中**最长前缀**匹配的行；无行匹配时按所在根。

| `PathClass` / 位置                                      | 分类      | 页面文案       |
| ------------------------------------------------------- | --------- | -------------- |
| Portable、Device、Legacy；配置根中的 Derived 与未匹配项 | `Config`  | 配置与订阅     |
| Binary；数据根中名为内核可执行文件或 geodata 的文件     | `Binary`  | 内核与规则数据 |
| State（`backups` 行除外）                               | `State`   | 数据库与记录   |
| `backups` 行（`layout.rs:242`）                         | `Backups` | 备份           |
| Logs                                                    | `Logs`    | 日志           |
| Cache、Secret、数据根中的 Derived 与未匹配项            | `Other`   | 缓存与其他     |

- geodata 文件名取自 `init_resources` 的同一张表（`tauri/src/utils/init/mod.rs:250-252`：`Country.mmdb`、`geoip.dat`、`geosite.dat`、Windows 另有 `wintun.dll`）；把这张表移到 `nyanpasu-paths` 作为常量，两处共用。
- 不跟随符号链接与目录联接；一个根位于另一个根之内时，外层遍历跳过内层根。
- 单个条目读不到时计入 `unreadable` 并继续；根本身读不到时该根为 `Unavailable`。
- 没有超时和数量上限：进程内操作等待真实结果（architecture.md）；它只读元数据。

### 4.2 备份列表与删除（`nyanpasu-migration::backup`）

```rust
pub enum BackupEntryKind {
    Manual,
    Migration { from: Option<String>, target: Option<String> },
    Other,
}

pub enum CreatedAtSource { Manifest, Name, FileCreated, FileModified }

pub struct BackupEntry {
    pub name: BackupName,
    pub kind: BackupEntryKind,
    pub created_at: Option<jiff::Timestamp>,
    pub created_at_source: Option<CreatedAtSource>,
    pub app_version: Option<String>,
    pub bytes: u64,
    /// The oldest manual backup when `KEEP_MANUAL_BACKUPS` exist: the next manual
    /// backup prunes it.
    pub pruned_next: bool,
}

/// A direct child of the backups dir: one normal component, not `.`/`..`, no
/// separator, not a `.partial`. The only way to name a backup to delete or open.
pub struct BackupName(String);

pub fn list_backups(backups_dir: &Path) -> Result<Vec<BackupEntry>, BackupError>; // newest first
pub fn delete_backup(backups_dir: &Path, name: &BackupName) -> Result<(), BackupError>;
```

- 时间：`manifest.created_at`，再退到名称中的时间戳（`STAMP_LEN`，与 `prune_backups` 同一解析），再退到文件系统创建时间、修改时间。排序键 = (时间, 名称) 降序。
- `Manifest` 增加 `Deserialize`（只读字段 `kind`、`created_at`、`app_version`、`from_version`、`target_version`），读不到或格式不对时当作没有 manifest，不报错。
- 删除：`BackupName` 校验之外，再确认 `symlink_metadata` 是目录且不是链接，然后 `remove_dir_all`。
- `pruned_next` 与 `prune_backups` 用同一排序，避免页面提示和真实删除不一致。

### 4.3 `NyanpasuClient` 门面

```rust
impl NyanpasuClient {
    pub fn storage_locations(&self) -> StorageLocations;                       // instant
    pub async fn measure_storage_usage(&self) -> StorageUsage;                 // spawn_blocking
    pub async fn list_config_backups(&self) -> Result<Vec<BackupEntry>, BackupError>;
    pub async fn delete_config_backup(&self, name: BackupName) -> Result<(), BackupError>;
    pub fn config_backup_path(&self, name: &BackupName) -> Result<PathBuf, BackupError>;
}

pub struct StorageLocations {
    pub config: Utf8PathBuf,
    pub data: Utf8PathBuf,
    pub logs: Utf8PathBuf,
    pub install: Option<Utf8PathBuf>,
}
```

`binary_names` 由门面从 `ClashCore` 的全部可执行文件名得到后传给 `usage::measure`。
topic#111 若给 `PathResolver` 加上来源信息，再给 `StorageLocations` 加字段；本期不预留。

### 4.4 RPC 命令

全部是原生命令、`expose = []`；DTO 在命令模块中定义并从领域类型显式转换（解构不用 `..`）。

| 命令                    | 模块（`tauri/src/ipc/`） | 效果     | 权限             | `sensitive` | capabilities | 返回                   |
| ----------------------- | ------------------------ | -------- | ---------------- | ----------- | ------------ | ---------------------- |
| `get_storage_locations` | `system/app_dirs.rs`     | query    | `system:read`    | 是          | —            | `StorageLocationsDto`  |
| `measure_storage_usage` | `system/app_dirs.rs`     | query    | `system:read`    | 是          | —            | `StorageUsageDto`      |
| `list_config_backups`   | `settings/backup.rs`     | query    | `settings:read`  | 是          | —            | `Vec<ConfigBackupDto>` |
| `delete_config_backup`  | `settings/backup.rs`     | mutation | `settings:write` | —           | —            | `()`                   |
| `open_config_backup`    | `settings/backup.rs`     | mutation | `settings:write` | —           | `opener`     | `()`                   |

- `app_dirs` 而不是 `storage`：`settings::storage` 已是前端键值存储（`nyanpasu-rpc/src/commands/settings/storage.rs`）。
- 重新生成资源表、能力清单与三份前端绑定。
- 「复制路径」用现有 `writeClipboardText`（`nyanpasu/src/utils/clipboard.ts`），不新增命令。

### 4.5 前端（存储页）

| 文件                                               | 内容                                                                                          |
| -------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| `query/src/ipc/use-app-dirs.ts`                    | `useAppDirs()`：locations（立即）、usage（`staleTime: 60_000`）                               |
| `query/src/ipc/use-config-backups.ts`              | `useConfigBackups()`：list、create（迁入现有调用）、delete、open；成功后让 list 与 usage 失效 |
| `nyanpasu/.../settings/nyanpasu/storage/index.tsx` | 三个 `ItemSection` 的组合；`PlatformDesktop` 兜底                                             |
| `…/storage/_modules/storage-usage-section.tsx`     | 用量卡片（`Card` + `StorageBar*`）、不可读提示 `Item`、「重新统计」`ItemAction`               |
| `…/storage/_modules/storage-usage-categories.ts`   | `UsageCategory` → 文案、`StorageBarTone` 的固定对应表（顺序即颜色顺序）                       |
| `…/storage/_modules/storage-locations-section.tsx` | 四个 `StorageLocationItem` 与 `StorageLocationMenu`                                           |
| `…/storage/_modules/storage-backups-section.tsx`   | 操作组、列表组、空态、折叠                                                                    |
| `…/storage/_modules/storage-backup-item.tsx`       | `StorageBackupItem`、`StorageBackupMenu`、`backupKindChipVariants`、删除确认 `Modal`          |
| 删除 `…/storage/_modules/storage-actions.tsx`      | 被三段取代                                                                                    |
| `…/settings/_modules/settings-navigate.tsx`        | 存储导航项包进 `PlatformDesktop`                                                              |
| `nyanpasu/messages/*.json`（6 种语言）             | 新键用 `settings_storage_*` 前缀，放在现有存储键旁                                            |

- 大小用 `@/utils/format-bytes`，相对时间用 `@/utils/date` 的 `formatRelativeTime`。
- JSX 不嵌套三元；状态分支拆成子组件并提前返回（例如 `StorageUsageTotal` 对 loading / error / data 各自 `return`）。
- 菜单项图标 + 文字靠起始边对齐，不用 `justify-between` / `ml-auto`（typescript.md:177-181）。
- 删除确认：`Modal` 根与 `ModalContent` 常驻；菜单按钮外包 `ModalAnchor`，菜单项通过 `useModal().setOpen(true)` 打开（typescript.md:262-266）；删除中 `dismissible={false}`，提交用 `useLockFn`。
- 类型标签是本地 `cva`（`backupKindChipVariants`：`manual` → `bg-secondary-container text-on-secondary-container`，`migration` → `bg-tertiary-container text-on-tertiary-container`，`other` → `bg-surface-container-highest text-on-surface-variant`）；只在这一个模块使用，不提升到 ui。

### 4.6 `StorageBar` 组件族（`@nyanpasu/ui`）

**位置：** `frontend/ui/src/storage-bar.tsx`，经 `src/index.ts` 导出，子路径 `@nyanpasu/ui/storage-bar` 由包的通配导出提供。
理由：它是可复用的展示控件，不含应用知识（frontend-packages.md 中 `@nyanpasu/ui` 的职责）；放在 app 会让 gallery 无法展示、也无法被将来的流量配额等页面复用。
分类含义、文案、数值都由调用方传入；组件只负责比例、配色槽位、间隙、圆角、可访问性。

**部件与 props：** 每个部件都是一个 DOM 元素，接收该元素的全部原生 props（`className`、`data-*`、`aria-*`、`ref`），另有下表中的少量 prop。

| 部件                    | 元素   | 自有 props                              | data-slot                  | 职责                                                                                                    |
| ----------------------- | ------ | --------------------------------------- | -------------------------- | ------------------------------------------------------------------------------------------------------- |
| `StorageBar`            | `div`  | —                                       | `storage-bar`              | 纵向排列条与图例（`flex flex-col gap-3`）                                                               |
| `StorageBarTrack`       | `div`  | —（调用方必须给 `aria-label`）          | `storage-bar-track`        | `role="img"`；`flex h-2 gap-0.5`；`aria-busy` 时脉动（`motion-reduce` 时不动）                          |
| `StorageBarSegment`     | `div`  | `value: number`、`tone: StorageBarTone` | `storage-bar-segment`      | `flex-grow: value`；`value <= 0` 返回 `null`；首段左端、末段右端全圆角，中间段直角，相邻段之间 2px 间隙 |
| `StorageBarLegend`      | `ul`   | —                                       | `storage-bar-legend`       | `flex flex-wrap gap-x-5 gap-y-2`，不做列对齐                                                            |
| `StorageBarLegendItem`  | `li`   | `tone: StorageBarTone`                  | `storage-bar-legend-item`  | 先画 10px 圆点色块，再放 children                                                                       |
| `StorageBarLegendLabel` | `span` | —                                       | `storage-bar-legend-label` | `text-on-surface`                                                                                       |
| `StorageBarLegendValue` | `span` | —                                       | `storage-bar-legend-value` | `text-on-surface-variant tabular-nums`                                                                  |

```ts
export type StorageBarTone =
  'series-1' | 'series-2' | 'series-3' | 'series-4' | 'series-5' | 'neutral'

/** Shared by segments and legend swatches so both always match. */
export const storageBarToneVariants = cva('', {
  variants: {
    tone: {
      'series-1': 'bg-series-1',
      'series-2': 'bg-series-2',
      'series-3': 'bg-series-3',
      'series-4': 'bg-series-4',
      'series-5': 'bg-series-5',
      neutral: 'bg-outline-variant',
    },
  },
})

export const storageBarTrackVariants = cva([
  'flex h-2 w-full min-w-0 gap-0.5',
  'aria-busy:animate-pulse motion-reduce:aria-busy:animate-none',
])

export const storageBarSegmentVariants = cva([
  'h-full min-w-1 basis-0',
  'first:rounded-l-full last:rounded-r-full',
  'transition-[flex-grow] duration-300 motion-reduce:transition-none',
])
```

不提供的 prop（避免 props 地狱）：`segments`、`items`、`showLegend`、`legendPosition`、`formatValue`、`loading`、`total`、`colors`。
加载态是调用方组合出来的（`aria-busy` + 一段 `neutral`），图例是否显示、数值怎么格式化、段外是否包 `Tooltip`，都由组合决定。
不要求 `total`：段宽按 `flex-grow` 相对分配，总和就是整条。将来若要表示“剩余容量”，调用方加一段 `neutral` 即可，不改组件。

**用法（存储页）：**

```tsx
<Card data-slot="storage-usage-card">
  <CardContent>
    <StorageUsageTotal usage={usage} />

    <StorageBar>
      <StorageBarTrack aria-label={summary}>
        {STORAGE_USAGE_CATEGORIES.map(({ category, tone, label }) => (
          <Tooltip key={category}>
            <TooltipTrigger asChild>
              <StorageBarSegment value={bytesOf(category)} tone={tone} />
            </TooltipTrigger>
            <TooltipContent>
              {label()} · {formatBytes(bytesOf(category))}
            </TooltipContent>
          </Tooltip>
        ))}
      </StorageBarTrack>

      <StorageBarLegend>
        {STORAGE_USAGE_CATEGORIES.map(({ category, tone, label }) => (
          <StorageBarLegendItem key={category} tone={tone}>
            <StorageBarLegendLabel>{label()}</StorageBarLegendLabel>
            <StorageBarLegendValue>
              {formatBytes(bytesOf(category))}
            </StorageBarLegendValue>
          </StorageBarLegendItem>
        ))}
      </StorageBarLegend>
    </StorageBar>
  </CardContent>
</Card>
```

```ts
// storage/_modules/storage-usage-categories.ts — order is the colour order;
// colour follows the category, never its rank by size.
export const STORAGE_USAGE_CATEGORIES = [
  {
    category: 'Config',
    tone: 'series-1',
    label: m.settings_storage_usage_config,
  },
  {
    category: 'Binary',
    tone: 'series-2',
    label: m.settings_storage_usage_binary,
  },
  {
    category: 'State',
    tone: 'series-3',
    label: m.settings_storage_usage_state,
  },
  {
    category: 'Backups',
    tone: 'series-4',
    label: m.settings_storage_usage_backups,
  },
  { category: 'Logs', tone: 'series-5', label: m.settings_storage_usage_logs },
  { category: 'Other', tone: 'neutral', label: m.settings_storage_usage_other },
] as const satisfies readonly StorageUsageCategoryEntry[]
```

加载态：

```tsx
<StorageBarTrack aria-label={m.settings_storage_usage_measuring()} aria-busy>
  <StorageBarSegment value={1} tone="neutral" />
</StorageBarTrack>
```

### 4.7 分类色（`@nyanpasu/theme`）

占用条需要 5 个能互相区分的颜色 + 1 个中性色。现有的 `primary` / `secondary` / `tertiary` 由种子色生成，彼此色相接近，换主题色后无法保证可区分；固定色相的 `*-container` 是 90 / 30 色调的浅色底，在白卡片上几乎看不见。
因此在 `theme/src/styles/tokens.css` 的状态色旁边新增一组固定的分类色，并在 design-language.md「Permitted non-dynamic color exceptions」第 3 条（数据可视化）里写明：

| token                     | 浅色      | 深色      | 存储页用途     |
| ------------------------- | --------- | --------- | -------------- |
| `series-1`                | `#257de0` | `#338ced` | 配置与订阅     |
| `series-2`                | `#f47230` | `#e76624` | 内核与规则数据 |
| `series-3`                | `#00b894` | `#00a888` | 数据库与记录   |
| `series-4`                | `#f2a600` | `#d28e05` | 备份           |
| `series-5`                | `#ee7fac` | `#e24d8b` | 日志           |
| `outline-variant`（已有） | `#afb1bc` | `#454850` | 缓存与其他     |

- 校验（相邻色对，浅色以 `#ffffff`、深色以 `#171a1f` 即卡片底色为背景）：亮度带、彩度、色觉缺陷下的相邻区分度（最差 ΔE 11.8 / 10.1，目标 ≥ 8）、正常视觉区分度（最差 20.5 / 21.1，下限 15）全部通过；深色下对卡片底的对比度全部 ≥ 3:1。
- 浅色下橙、青绿、黄、粉对白底低于 3:1，因此图例**始终显示**名称与数值（不只靠颜色），位置组也逐行列出大小；这是采用这组颜色的前提。
- 文字一律用 `on-surface` / `on-surface-variant`，不用分类色。
- 是否采用固定分类色是 Q-5。

## 5. 平台行为

| 平台                    | 位置与大小 | 备份 |
| ----------------------- | ---------- | ---- |
| Windows（安装版、便携） | 有         | 有   |
| macOS / Linux           | 有         | 有   |
| WebUI                   | 无         | 无   |

## 6. 行为变化

- 「打开内核路径」改名为「程序目录」，行为不变。存储页的大按钮被三段分组取代。
- 打开目录由一次点击变为两次（行尾菜单 → 打开文件夹）。
- WebUI 不再显示存储导航项。
- `set_custom_app_dir`、`get_custom_app_dir`、`migrate-home-dir` 本期不改（由 topic#111 处理）。

## 7. 测试

| 层                   | 测试                                                                                                                                      |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `nyanpasu-paths`     | `usage::measure` 分类、去重、链接、不可读条目、根不存在                                                                                   |
| `nyanpasu-migration` | `list_backups` 排序与时间回退链；`BackupName` 拒绝 `..`、分隔符、`.partial`；删除链接时拒绝；`pruned_next`                                |
| `nyanpasu-core`      | 门面用测试 `NyanpasuClient`：`storage_locations`、列出与删除备份                                                                          |
| tauri                | 资源表、能力清单新鲜度                                                                                                                    |
| `@nyanpasu/ui`       | `storage-bar.browser.test.tsx`：段宽与 `value` 成比例；`value = 0` 不渲染；`role="img"` 与 `aria-label`；`aria-busy`；图例色块与段同 tone |
| 前端（存储页）       | 三段的加载 / 失败 / 部分失败 / 空 / 7 个备份折叠；菜单项：打开、复制路径、删除确认；WebUI 不渲染导航项                                    |
| 截图                 | 存储页：浅色、深色、窄窗口（≤ 400px）、统计中、无备份；gallery 的 `StorageBar` 示例                                                       |

## 8. 风险与待核实

| 项                                                                                                | 处理                                                                           |
| ------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| 大目录（流量库、日志很多）时统计耗时                                                              | 只读元数据；异步显示；可重新统计                                               |
| `nyanpasu-runtime` 子模块在本 worktree 未检出，默认目录读自主仓库副本（`nyanpasu-utils 9a4e956`） | 实施时在完整检出中复核                                                         |
| `Card` 放进 `ItemGroup` 时圆角由组的选择器覆盖，未实际渲染验证                                    | S4 截图核对；不行则给卡片加 `rounded-[inherit]` 之外的显式类，不改 `ItemGroup` |
| 长路径在 `ItemDescription` 中单行截断，末尾的文件夹名可能被截掉                                   | `title` 显示全文；「复制路径」给全文；S4 截图核对窄窗口                        |

## 9. 待决定

| #   | 问题                  | 选项                                                                                                                                                                                   | 推荐 |
| --- | --------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---- |
| Q-1 | 备份时间来源          | A manifest 优先；B 文件系统创建时间优先                                                                                                                                                | A    |
| Q-2 | WebUI                 | A 隐藏导航 + 路由兜底；B 只读脱敏概览                                                                                                                                                  | A    |
| Q-3 | 备份恢复              | A 后续单独做（E-1）；B 本期                                                                                                                                                            | A    |
| Q-4 | 备份保留数            | A 维持 3 + 3 并在页面提示下一次会删哪条；B 本期可配置                                                                                                                                  | A    |
| Q-5 | 占用条配色（r3 新增） | A 新增一组固定分类色 token `series-1…5`（§4.7，校验通过，浅色下靠常显图例补足对比）；B 用种子色生成的 `primary` / `secondary` / `tertiary` 等角色（跟随主题色，但 5 类无法保证可区分） | A    |

Q-1…Q-4 与 r2 相同，编号不变（r1 编号对照：Q-1 ← r1 Q-6；Q-2 ← r1 Q-7；Q-3 ← r1 Q-5；Q-4 ← r1 Q-9）。
Q-5 来自 keiko 规则 2：占用条做成 ui 组件后，颜色不能再是页面里的写死值，需要一个归属。
