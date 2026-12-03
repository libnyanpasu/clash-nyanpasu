# 存储迁移：配置、数据分别迁移，多来源位置、按卷预检、先复制后删除与 Slint 进度界面

**日期：** 2026-12-03

**状态：** 设计稿 r2，已通过（a632079，msg#4490，2026-12-03），实施中。D-1 至 D-12 已裁定（§12）。

**基线：** `origin/main` `3c5922b9c`（实施基于 `bbef90304`）。文中“现状”与行号均指该提交；后端路径相对 `backend/`，前端路径相对 `frontend/`。`nyanpasu-utils` 是子模块，本检出未拉取，默认目录一行沿用 r1 的引用。

**输入：** a632079 的四项要求 msg#3679；裁定 msg#4440（可只迁配置、只迁数据或一起迁）与 msg#4490（其余各项按推荐）；r1（doc#40 v1，msg#3699）；
已合并的存储页 `docs/spec/2026-12-02-storage-settings/`（topic#110）；
[Architecture and ownership](../../development/architecture.md)；[Unified RPC](../../development/rpc.md)；
[Backend packages](../../development/backend-packages.md)；[TypeScript and React code style](../../development/typescript.md)。

**执行清单：** [tasks.md](tasks.md)。r2 与 r1 的差别见 §13。

## 1. 背景与目标

### 1.1 要求

1. `PathResolver` 支持三种来源：环境变量、注册表（仅 Windows）、指向本地位置的占位文件（JSON 或 YAML）。（msg#3679）
2. 确认迁移时、启动迁移进程前，都用 fs4 或类似库预检目标盘空间。（msg#3679）
3. 迁移是原子操作：先复制，再删除原文件；复制考虑现有 copy 库带进度的接口。（msg#3679）
4. 单独的 Slint 界面显示迁移过程。（msg#3679）
5. **配置目录与数据目录可以只迁一个，也可以一起迁。**（D-1，msg#4440）

### 1.2 现状

| 事实                                                                                                                                                                                                                                        | 位置                                                                                                                                                                     |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `PathResolver::discover` 由平台模块给出两个根：Windows 先便携布局，再注册表 `HKCU\Software\Clash Nyanpasu` 的 `AppDir`（**只改配置目录**），否则平台默认；数据目录从不读注册表。非 Windows 只有默认                                         | `nyanpasu-paths/src/lib.rs:81-89`、`windows.rs:10-34`、`registry.rs:19-33`、`unix.rs:4-14`                                                                               |
| `HostInputs` 只有 `app_name`、`install_dir`、`portable`、`development_binaries`；没有环境变量输入                                                                                                                                           | `nyanpasu-paths/src/lib.rs:53-63`                                                                                                                                        |
| 默认目录：Windows `%APPDATA%\Clash Nyanpasu\config` 与 `%LOCALAPPDATA%\Clash Nyanpasu\data`；macOS `~/Library/Application Support/Clash Nyanpasu/{config,data}`；Linux `$XDG_CONFIG_HOME/clash-nyanpasu` 与 `$XDG_DATA_HOME/clash-nyanpasu` | `nyanpasu-utils/src/dirs.rs:5-35`（沿用 r1 引用）                                                                                                                        |
| GUI 解析一次并向下传递；`nyanpasu-cli` 自己调用 `discover`，**用数据目录找本地 RPC 端点**，也接受显式端点                                                                                                                                   | `tauri/src/host_paths.rs:28-48`；`nyanpasu-cli/src/endpoint.rs:30-69`                                                                                                    |
| 启动顺序：解析路径（140）→ 子命令（172）→ 单实例，**以配置目录为标识**（190）→ 建目录（211）→ 版本迁移子进程（222，日志写进数据目录 `migration.log`）→ 日志（237）→ Tauri                                                                   | `tauri/src/lib.rs:140-237`；`utils/init/mod.rs:64-85`                                                                                                                    |
| 运行中 `storage.db`、`jobs.redb`、日志一直被持有，没有“运行中关闭”的生命周期                                                                                                                                                                | r1 §1.2，未变                                                                                                                                                            |
| 系统服务安装时同时记录数据目录与配置目录；Unix 的 `update` 只能改数据目录，Windows 的 `update` 不带目录                                                                                                                                     | `nyanpasu-os/src/service.rs:52-80`、`199-213`                                                                                                                            |
| 协调器只按**配置目录**判断服务是否“为本实例服务”，不比较数据目录                                                                                                                                                                            | `nyanpasu-core/src/client/reconciler/plan.rs:283-289`                                                                                                                    |
| 存储页已合并：`get_storage_locations`（立即）与 `measure_storage_usage`（流式，按根统计，识别两根嵌套）                                                                                                                                     | `tauri/src/ipc/system/app_dirs.rs:41-72`；`nyanpasu-core/src/client/storage.rs:30-64`；`nyanpasu-paths/src/usage.rs:162-200`                                             |
| 存储页「位置」组：配置、数据、日志、程序目录四行，每行一个菜单（打开文件夹 · 复制路径）；topic#110 设计约定「更改位置」由 topic#111 交付                                                                                                    | `frontend/nyanpasu/src/pages/(main)/main/settings/nyanpasu/storage/_modules/storage-locations-section.tsx:47-133`；`docs/spec/2026-12-02-storage-settings/design.md:117` |
| 旧入口仍在：`set_custom_app_dir`（Windows 弹窗 → 管理员 PowerShell 启动 `migrate-home-dir`，`spawn().unwrap()`）、`get_custom_app_dir`；`migrate-home-dir` 按进程名结尾结束进程、覆盖式移动                                                 | `tauri/src/ipc/system/os.rs:174-193`、`341-389`；`cmds/migrate.rs:184-256`；`cmds/mod.rs:95-96`；`utils/init/mod.rs:290`                                                 |
| 卸载程序“删除应用数据”只删默认目录                                                                                                                                                                                                          | `tauri/templates/installer.nsi:1266-1270`                                                                                                                                |
| `fs4 = 1.0.0` 在工作区声明但无 crate 使用；`fs_extra 1.3` 已被 `nyanpasu-paths` 使用；崩溃报告窗口用 Slint 1.19                                                                                                                             | `backend/Cargo.toml:123`；`nyanpasu-paths/Cargo.toml:13`；`nyanpasu-crash-reporter/Cargo.toml:14`                                                                        |
| `fs_extra::dir::copy_with_progress` 跟随符号链接；`fs_extra::file::copy_with_progress` 的回调不能中止；`fs4::available_space` 返回调用者可用字节                                                                                            | r1 §1.2（`fs_extra-1.3.0/src/dir.rs:715-758`、`file.rs:155-165`；`fs4-1.1.0/src/lib.rs:212`）                                                                            |

### 1.3 分开迁移带来的新约束

| #   | 约束                                                                                     | 证据                                                                | 本设计的处理                                                                              |
| --- | ---------------------------------------------------------------------------------------- | ------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| N1  | 只迁数据时，系统服务仍被视为“为本实例服务”，却用旧数据目录运行内核；原目录删除后静默出错 | `plan.rs:283-289` 只比较配置目录；`service.rs:52-80` 记录了两个目录 | 已装服务时任何形态都阻止（D-6）                                                           |
| N2  | 只迁配置时，单实例标识改变；父进程持有旧标识的锁，新标识无人持有                         | `lib.rs:190`                                                        | 迁移成功后父进程重新解析路径，先取得新配置目录的锁再释放旧锁，原进程继续启动（§7.2）      |
| N3  | 只迁数据时，CLI 用数据目录找端点，必须读到同一来源                                       | `endpoint.rs:30-53`                                                 | CLI 与 GUI 用同一解析（含占位文件与环境变量）；只给 GUI 设的环境变量 CLI 看不到，文档说明 |
| N4  | 两个目标可能在不同卷                                                                     | —                                                                   | 按卷分组预检（§5）                                                                        |
| N5  | 两根可能嵌套（测试夹具里数据在配置之内；旧版 `AppDir` 可指向任意位置）                   | `usage.rs:175-183`；`client/storage.rs:150-153`                     | 迁移一根时计划排除另一根的子树；迁移后两根不得互相包含（§4.3）                            |
| N6  | 两根一起迁时可能只成功一半                                                               | —                                                                   | 一次迁移只有一个提交点：一次原子写占位文件同时改两个字段（§6.3，D-11）                    |

### 1.4 目标

1. `PathResolver` 对配置目录、数据目录**分别**按固定优先级解析，给出每个目录的来源与被覆盖的来源。
2. 应用内对配置、数据或两者选择新位置（或恢复默认），两次按卷的空间预检；下次启动、打开任何存储之前，在独立子进程中复制、校验、提交、删除原文件，Slint 窗口显示进度。
3. 任一步中断，下次启动都以“全部原位置”或“全部新位置”之一完整运行；提交后的删除可续做。
4. 删除 `set_custom_app_dir`、`get_custom_app_dir`、`migrate-home-dir`、`do_config_migration`。

### 1.5 非目标

- 便携版更改位置（移动整个程序文件夹）。
- 由环境变量决定的目录在应用内更改。
- 同卷改名代替复制（E-1）、可移动磁盘警告（E-2）、从备份恢复（E-3）。
- `nyanpasu-server`（用命令行给定目录，不经 `discover`）。
- 日志目录单独迁移：日志在数据目录下，随数据走。

### 1.6 成功判据

| 判据                                                                                           | 验证                                              |
| ---------------------------------------------------------------------------------------------- | ------------------------------------------------- |
| 每个目录的来源优先级与冲突对每种组合给出确定结果；无效的显式来源报错而不回落                   | `nyanpasu-paths` 单测（注入环境值与占位文件）     |
| 只迁配置、只迁数据、一起迁三种形态，空间不足在确认时与复制前都被拦下；两个目标同卷时按合计检查 | `nyanpasu-migration` 单测（注入可用空间与卷标识） |
| 在复制中、校验后、提交后、删除中各注入中断，重启后两个目录都在原位置或都在新位置               | 状态机单测，三种形态各一组                        |
| 只删除计划列出的条目；另一根嵌套在本根内时不被删除；取消后目标只剩原有内容                     | 单测                                              |
| 只迁配置后，原进程取得新配置目录的单实例锁再释放旧锁，第二次启动交给它                         | 启动钩子测试（假子进程）+ 手动验收                |
| 只迁数据后，CLI 能找到 GUI 的本地端点                                                          | CLI 集成测试（临时占位文件）                      |

## 2. 选定的 UX

### 2.1 入口：存储页「位置」组

按已合并页面的 Item 规则：一行一个菜单；整组的操作用组末尾的 `ItemAction`。

```text
位置
┌──────────────────────────────────────────────────────────────┐
│ [📁] 配置  [自定义]                              3.5 MB   [⋮] │  菜单：打开文件夹 · 复制路径 ─ 更改位置… · 恢复默认位置…
│      D:\Nyanpasu\config                                       │
│ [📁] 数据                                      344.3 MB   [⋮] │  菜单：打开文件夹 · 复制路径 ─ 更改位置…
│      C:\Users\me\AppData\Local\Clash Nyanpasu\data            │
│ [📄] 日志                                       12.0 MB   [⋮] │  不变（随数据目录）
│ [▦] 程序目录                                             [⋮] │  不变
│ [!]  原位置还有 2 项未能删除                              [⋮] │  菜单：重试清理 · 打开原位置 · 忽略（仅有遗留时）
│ [⇄]  一起移动配置和数据…                                    › │  ItemAction；两个目录都可更改时才显示
└──────────────────────────────────────────────────────────────┘
```

| 目录来源             | 行标题旁的标签 | 菜单中的「更改位置…」                               | 「恢复默认位置…」 |
| -------------------- | -------------- | --------------------------------------------------- | ----------------- |
| 默认                 | 无             | 可用                                                | 不显示            |
| 占位文件             | 「自定义」     | 可用                                                | 显示              |
| 旧版注册表（仅配置） | 「旧版设置」   | 可用                                                | 显示              |
| 环境变量             | 「环境变量」   | 禁用，第二行写「由 `CLASH_NYANPASU_DATA_DIR` 指定」 | 不显示            |
| 便携（两个目录）     | 「便携」       | 禁用，第二行写「便携版固定在程序文件夹」            | 不显示            |

- 「一起移动配置和数据…」只在两个目录都可更改时显示；任一目录为环境变量或便携时隐藏（单行菜单仍可用于另一个）。
- 提示行（同一组、`ItemLeading` 警告色、一个菜单）：上次迁移失败（原因 + 忽略）、原位置清理遗留（重试清理 · 打开原位置 · 忽略）、来源被覆盖（例如环境变量覆盖了占位文件）。没有提示时不渲染。
- WebUI：存储页整页桌面专属，不变。

### 2.2 对话框（三种形态共用一个组件）

| 形态               | 标题                     | 选择                                               | 结果预览                                 |
| ------------------ | ------------------------ | -------------------------------------------------- | ---------------------------------------- |
| 只迁配置           | 更改配置目录位置         | 一个文件夹 = 新的配置目录                          | `配置  C:\…\config → D:\Nyanpasu\config` |
| 只迁数据           | 更改数据目录位置         | 一个文件夹 = 新的数据目录                          | `数据  C:\…\data → E:\NyanpasuData`      |
| 一起迁             | 一起移动配置和数据       | 一个父文件夹 P；配置 = `P\config`，数据 = `P\data` | 两行映射                                 |
| 恢复默认（某目录） | 把数据目录恢复到默认位置 | 无选择，目标是该目录的默认路径                     | 一行映射                                 |

步骤：选择文件夹 → 立即检查（第一次空间检查，按卷）→ 方式 → 「退出并移动」。

- **方式按目标内容自动确定，不让用户选：** 目标不存在或为空 → 「移动」（复制、校验、提交、删除原文件）；目标已有本应用该目录的文件（配置：`application.yaml` 或 `profiles.yaml`；数据：`storage.db`）→ 「改用那里的文件」（不复制不删除，当前文件留在原处，横幅提示）；其他非空或盘符根 → 阻止，一键改用 `<所选>\Clash Nyanpasu\config`（或 `\data`）。一起迁时两个目录分别判定。
- 检查列表按卷列出：「D: 需要 430 MB，可用 812 GB」；两个目标同卷时合并为一行。
- 已安装系统服务：阻止，说明「先在“系统服务”中卸载，移动完成后再安装」（D-6）。
- 主按钮「退出并移动」写明会退出应用；提交中不可关闭。

### 2.3 进度窗口（Slint，下次启动时）

标题写形态：「正在移动数据目录」「正在移动配置目录」「正在移动配置和数据目录」；下面一行或两行「从 → 到」。

步骤按形态生成：检查空间 → 复制配置（仅当迁配置）→ 复制数据（仅当迁数据）→ 校验 → 切换 → 清理原位置。「改用那里的文件」的目录没有复制、校验、清理步骤。

- 「取消」在「切换」之前可用：删除所有目标中已复制的条目，**两个目录都**留在原位置。
- 进入「切换」后取消禁用；「清理原位置」某项失败不算迁移失败，写入台账，存储页提示可重试。
- 失败窗口先说结果（“存储位置没有更改”），再说原因与已做的清理；按钮「查看日志」「继续启动」。

## 3. 位置来源（要求 1、5）

### 3.1 每个目录的优先级

| 优先级 | 来源           | 配置目录                                   | 数据目录                  | 谁写                           | 平台    |
| ------ | -------------- | ------------------------------------------ | ------------------------- | ------------------------------ | ------- |
| 1      | 便携           | `<程序目录>/.config/<app>`                 | `<程序目录>/.data/<app>`  | 安装包                         | Windows |
| 2      | 环境变量       | `CLASH_NYANPASU_CONFIG_DIR`                | `CLASH_NYANPASU_DATA_DIR` | 用户 / 脚本                    | 全部    |
| 3      | 占位文件字段   | `config:`                                  | `data:`                   | 本应用（提交点）               | 全部    |
| 4      | 注册表（旧版） | `HKCU\Software\Clash Nyanpasu` 的 `AppDir` | —                         | 旧版本；首次提交后清除（D-12） | Windows |
| 5      | 默认           | 平台默认                                   | 平台默认                  | —                              | 全部    |

- 两个目录**各自独立**走这张表：例如配置来自环境变量、数据来自占位文件是合法组合。
- 便携是整体属性：便携时两个目录都取便携路径，其他来源全部记为“被覆盖”。
- 环境变量名由 app 名推出：`<APP_NAME 大写下划线>_CONFIG_DIR` / `_DATA_DIR`，开发版是 `CLASH_NYANPASU_DEV_CONFIG_DIR` / `CLASH_NYANPASU_DEV_DATA_DIR`，与正式版互不影响（D-10）。空字符串视为未设置。
- 占位文件优先于注册表（D-2）：应用在所有平台只写占位文件。
- 被覆盖的来源（低优先级来源也已设置且指向别处）记在 `shadowed` 中，存储页提示。

### 3.2 冲突与错误

| 情况                                                       | 处理                                                                                                                                     |
| ---------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| 环境变量不是绝对路径或不是 UTF-8                           | 启动失败 `FailureKind::StorageLocation`，写明哪个目录、哪个变量、什么值；不回落                                                          |
| 环境变量指向的目录不存在                                   | 创建（显式的每进程意图，便于测试与多实例）                                                                                               |
| 占位文件无法解析、版本未知、字段不是绝对路径、两个字段都缺 | 启动失败；窗口给出「打开占位文件所在文件夹」                                                                                             |
| 占位文件某字段指向的目录不存在（例如移动硬盘未接）         | 启动失败「数据目录不可用：E:\NyanpasuData」，按钮「重试」「退出」；**不**以空白数据在默认位置启动（D-8）。另一个目录不受影响也不单独启动 |
| 注册表 `AppDir` 为空、相对路径或读取失败                   | 视为未设置（保持现有行为，`windows.rs:23`、`registry.rs:19-33`）                                                                         |
| 解析结果两根相同或互相包含                                 | 允许（现状也可能如此，`usage.rs` 已处理）；只在应用内迁移时阻止产生新的嵌套（§4.3）                                                      |

### 3.3 占位文件

```yaml
# <默认配置目录>/storage-location.yaml —— 由 Clash Nyanpasu 写入
version: 1
config: 'D:\Nyanpasu\config' # 可省略：省略时配置目录继续向下解析
data: 'E:\NyanpasuData' # 可省略：省略时数据目录继续向下解析
```

- 两个字段都可省略，但不能都省略（没有字段时删除文件）。字段值必须是绝对路径。
- 格式 YAML（D-3）：面向用户的配置都是 YAML，允许注释；`nyanpasu-paths` 新增 `yaml_serde.workspace = true`。
- 位置固定在**默认配置目录**：它不依赖任何来源就能算出。只迁配置后，默认配置目录里只剩这个文件；只迁数据时它与配置文件同处。
- 写入：临时文件 → `fsync` → 改名覆盖，读者只看到旧文件或新文件。**一次写入同时改两个字段**，因此一起迁时两个目录在同一瞬间切换。
- 卸载程序“删除应用数据”删掉默认目录及其中的占位文件，但不删自定义目录；卸载页文案说明（M6）。

### 3.4 类型

```rust
// nyanpasu-paths
pub enum DirSource {
    Portable,
    Environment { variable: String },
    LocationFile { file: Utf8PathBuf },
    LegacyRegistry,                 // config only
    Default,
}

pub struct ResolvedDir {
    pub path: Utf8PathBuf,
    pub source: DirSource,
    pub default: Utf8PathBuf,                     // what Default would give
    pub shadowed: Vec<(DirSource, Utf8PathBuf)>,  // lower sources that were set
}

impl PathResolver {
    pub fn config_location(&self) -> &ResolvedDir;
    pub fn data_location(&self) -> &ResolvedDir;
    pub fn location_file(&self) -> &Utf8Path;     // <default config>/storage-location.yaml
}

pub struct LocationFile { pub config: Option<Utf8PathBuf>, pub data: Option<Utf8PathBuf> }

pub mod location_file {
    pub fn read(file: &Utf8Path) -> Result<Option<LocationFile>, StorageLocationError>;
    pub fn write(file: &Utf8Path, value: &LocationFile) -> io::Result<()>;  // temp + fsync + rename; removes the file when both are None
}

pub enum StorageLocationError {
    InvalidEnvironment { root: Root, variable: String, value: OsString },
    UnreadableLocationFile { file: Utf8PathBuf, source: io::Error },
    InvalidLocationFile { file: Utf8PathBuf, problem: LocationFileProblem },
    DirUnavailable { root: Root, source: DirSource, path: Utf8PathBuf },
}
// DiscoverError gains `StorageLocation { source: StorageLocationError }`.
```

`HostInputs` 新增 `environment: StorageEnvironment { config: Option<OsString>, data: Option<OsString> }`：前端读取两个变量后传入，`discover` 不读进程环境，测试可注入。GUI（`host_paths.rs`）与 CLI（`endpoint.rs`）都传。现有的 `app_config_dir()`、`app_data_dir()` 不变。

## 4. 迁移请求与检查

### 4.1 请求

```rust
// nyanpasu-migration::relocation
pub enum Target { Folder(Utf8PathBuf), Default }

pub struct RelocationRequest {
    pub config: Option<Target>,   // None: config stays
    pub data: Option<Target>,     // None: data stays
}                                 // at least one is Some
```

「一起移动」由前端展开成 `config: Folder(P/config), data: Folder(P/data)`；后端不区分“一起”与“分别选了两个”，规则相同。

### 4.2 每个目录的检查

| 检查                                   | 结果                                                    |
| -------------------------------------- | ------------------------------------------------------- |
| 来源是便携或环境变量                   | 阻止（不可更改）                                        |
| 目标等于当前位置                       | 阻止（没有变化）                                        |
| 目标是盘符根，或非空且不像本应用该目录 | 阻止，建议 `<所选>\Clash Nyanpasu\config`（或 `\data`） |
| 目标为空或不存在                       | 方式 `Move`                                             |
| 目标含本应用该目录的标志文件           | 方式 `Adopt`（不复制不删除）                            |
| 目标不可写（写入并删除测试文件失败）   | 阻止                                                    |
| 目标在程序目录内                       | 阻止（卸载或更新会删掉它）                              |

恢复默认时，默认配置目录里的占位文件不算“非空”，也不进入计划。

### 4.3 两个目录之间的检查

令迁移后两根为 `C'`、`D'`（不迁的目录取当前值），原位置为 `C`、`D`：

- `C'` 与 `D'` 不得相同或互相包含（迁移不产生新的嵌套）。
- 每个目标不得位于本目录原位置之内，也不得包含它（避免把自己复制进自己）。
- 迁移一根时，若另一根嵌套在本根内（现状 `DataInConfig` / `ConfigInData`），复制计划与清理都排除那棵子树。

### 4.4 纯判定

```rust
pub struct TargetProbe { pub exists: bool, pub is_volume_root: bool, pub entries: Vec<String>,
                         pub writable: bool, pub volume: VolumeKey, pub available: u64 }

pub fn evaluate(current: &Locations, request: &RelocationRequest,
                probes: &Probes, plan_bytes: &PlanBytes) -> RelocationCheck;
```

`probe_target` 做文件系统读取；`evaluate` 是纯函数，测试直接给值。

## 5. 空间预检（要求 2，按卷）

```rust
pub enum VolumeKey { Known(u64 /* Unix st_dev, Windows volume serial */), Unknown }

/// Bytes a move needs on one volume: everything copied there, plus a margin.
pub fn required_bytes(plan_bytes: u64) -> u64 {
    plan_bytes + plan_bytes / 20 + 64 * 1024 * 1024
}
```

- 每个 `Move` 目录计算计划字节数；按目标的 `VolumeKey` 分组求和，每组对 `fs4::available_space(最近的已存在上级)` 比较。`Unknown` 与任何卷都视为同卷（保守地合计）。卷标识：Unix 用 `MetadataExt::dev()`；Windows 用 `GetVolumeInformationByHandleW` 的卷序列号（经 `windows-sys 0.61`，与 `nyanpasu-single-instance/Cargo.toml:25` 同版本，只在 `nyanpasu-migration` 内用）。
- 同卷也按全量计算：先复制后删除，峰值是两份。`Adopt` 目录不占空间。

| 时机                                                                         | 字节数从哪来                                                                     | 不足时                                                                    |
| ---------------------------------------------------------------------------- | -------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| 第一次：对话框选定文件夹后（`check_storage_relocation`），确认时后端再算一次 | 复用 `usage::measure` 的按根结果（已识别嵌套，流式、限并发）；只迁一根时只取该根 | 阻止，按卷显示「需要 X，可用 Y」                                          |
| 第二次：迁移子进程开始复制前                                                 | 应用已退出，按实际文件生成复制计划重算                                           | 不复制任何文件；待办记为失败 `InsufficientSpace { volume }`，以原位置启动 |
| 复制中写入失败（磁盘满）                                                     | —                                                                                | 回滚所有目标中已复制条目；失败同上                                        |

## 6. 迁移过程（要求 3）

### 6.1 待办（一次迁移一个，内含一到两个目录）

```rust
// <当前配置目录>/local/storage-relocation.json   (MANIFEST: Device)
pub struct RelocationIntent {
    pub id: uuid::Uuid,
    pub requested_at: jiff::Timestamp,
    pub moves: Vec<DirMove>,            // 1 or 2, at most one per Root
    pub state: IntentState,             // Pending | Interrupted { attempts } | Failed { failure }
}

pub struct DirMove {
    pub root: Root,                     // Config | Data
    pub from: Utf8PathBuf,              // resolved when scheduled
    pub from_source: DirSource,
    pub to: Utf8PathBuf,                // Default already expanded to the default path
    pub mode: MoveMode,                 // Move | Adopt
}
```

- 待办放在**当前**配置目录：提交前，下次启动一定解析到它。
- 下次启动时用当前解析结果判定待办所处阶段，不另存“已提交”标志：每个 `DirMove` 的当前路径都等于 `from` → 未提交；都等于 `to` → 已提交（只剩清理）；其他 → 过期（来源被外部改了），丢弃并在存储页提示。

### 6.2 复制计划与复制（每个 `Move` 目录各一份）

- 计划：源根下全部条目，按 `layout::MANIFEST` 排除 Derived（`runtime/`、`clash.pid`）、待办文件、`backups/.*.partial`、占位文件本身，以及嵌套在本根内的另一根子树；Secret 一并复制。
- 遍历用 `symlink_metadata`，不跟随链接；符号链接与目录联接不重建，记入结果；非普通文件跳过（同备份，`nyanpasu-migration/src/backup/mod.rs`）。
- 每个文件 `fs_extra::file::copy_with_progress`，字节汇入总进度；取消在文件之间检查。
- 目标为空或不存在（检查保证），回滚只删计划列出的条目，以及本次创建的目标目录本身（`target_created`）。

### 6.3 校验、提交、删除

1. 校验：逐文件比较大小；`storage.db`、`jobs.redb`、`sync/state.redb` 逐字节比较。
2. 写清理台账到**迁移后的**配置目录 `local/storage-relocation-cleanup.json`，每个 `Move` 目录一节：源根、顶层条目、字节数。（只迁数据时它就是当前配置目录。）
3. **提交（唯一改变下次解析结果的一步）**：按迁移后的目标值一次原子写占位文件：
   - `config` 字段：`C'` ≠ 默认，或注册表 `AppDir` 仍有值时写 `C'`（恢复默认也写默认路径的绝对值，免得注册表重新生效）；否则省略。
   - `data` 字段：`D'` ≠ 默认时写；否则省略。
   - 两个字段都省略 → 删除占位文件即提交。唯一例外：没有占位文件、配置来自注册表、只把配置恢复默认 → 清除 `AppDir` 即提交。
4. 提交后（每步都不改变解析结果，失败只记日志）：清除注册表 `AppDir`；规范化占位文件（删掉等于默认的字段，空则删文件）；删除待办。
5. 删除原文件：按台账逐节逐项删除；每项须仍是源根的直接子项、不是链接、不在任一新根之内；源根为空时删除源根（默认配置目录里有占位文件时保留）。逐项更新台账，全部完成后删除台账。
6. `Adopt` 目录：跳过 1、2、5，只参与提交。

### 6.4 中断与恢复

| 中断位置                 | 下次启动                                                                                                                              |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------- |
| 复制或校验中（任一目录） | 判定“未提交”：删除**所有**目标中计划列出的条目，`Interrupted { attempts + 1 }`，再试一次；第二次仍中断则 `Failed`，两个目录都在原位置 |
| 写台账后、提交前         | 同上；只迁配置时台账在目标里，随目标一起删除                                                                                          |
| 提交后、删除完成前       | 判定“已提交”：解析到新位置，迁移后配置目录里有台账 → 启动钩子在子进程中继续删除，窗口显示「清理原位置」                               |
| 删除时某项失败（被占用） | 台账保留剩余条目；不阻止启动；存储页提示可重试                                                                                        |

### 6.5 状态机

```text
无待办 ─确认─▶ Pending ─下次启动─▶ 判定阶段
                                  ├─ 过期 ─────────────────────────▶ 丢弃，提示
                                  ├─ 已提交 ─────────────────────────────────────────▶ 清理原位置 ─▶ 完成
                                  └─ 未提交 ─▶ 预检② ─▶ 复制(配置) ─▶ 复制(数据) ─▶ 校验 ─▶ 写台账 ─▶ 提交 ─┘
                                                │ 空间不足    │ 取消/失败（任一目录）│ 不一致
                                                ▼             ▼                      ▼
                                              Failed ◀──── 回滚：删除所有目标中已复制条目（两个目录都留在原位置）
```

## 7. 进度界面与启动（要求 4）

### 7.1 在哪个进程、何时运行

| 问题        | 选择                                                                                                                                                          |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 何时        | 下次启动：单实例之后、`run_pending_migrations` 之前（`tauri/src/lib.rs` 211 与 222 之间），仅 Primary（D-4）                                                  |
| 哪个进程    | 同一可执行文件的子命令 `relocate-storage --result-file <tmp>`，与 `migrate --result-file` 同一模式（`utils/init/mod.rs:64-85`）                               |
| 窗口        | `nyanpasu-crash-reporter` 新增 `show_relocation(text, steps, events: Receiver<RelocationProgress>, cancel: Sender<()>)`；Slint 在子进程主线程，复制在工作线程 |
| 锁          | 父进程在子进程运行期间持有当前配置目录的单实例锁；再次启动只把参数交给父进程                                                                                  |
| 失败 / 取消 | 父进程写回待办状态，以原位置继续启动                                                                                                                          |

不在运行中迁移的理由同 r1：运行中存储与日志一直被持有，没有运行中关闭的生命周期。

### 7.2 成功后：原进程继续，不重新生成进程

r1 让父进程“以相同参数生成新进程后退出”。只迁配置时，新进程会因为父进程还持有锁而把启动交给正在退出的父进程（N2）。r2 改为：

1. 子进程返回 `Relocated` → 父进程重新调用 `host_paths::discover()`。
2. 配置目录没变（只迁数据）：保留现有的锁，用新的 `PathResolver` 继续 `create_base_dirs` 及其后的启动。
3. 配置目录变了：对新配置目录 `acquire`。`Primary` → 换用新的 `Launches`，释放旧锁，继续启动；`HandedOff`（目标是 `Adopt` 且另一个实例正在用它）→ 退出；`Unchecked` → 同现有策略继续。
4. 迁移期间排队在旧锁上的启动请求（再次双击）在继续启动后照常处理为“显示主窗口”。

## 8. 系统服务（D-6）

- 安装时记录配置与数据两个目录（`service.rs:52-80`）。迁配置 → 协调器把它视为其他实例的服务，不接管内核；迁数据 → 协调器仍认为它是本实例的服务，但内核用旧数据目录运行，原目录删除后静默出错（N1）。Windows 的 `update` 不能改目录，Unix 只能改数据目录（`service.rs:199-213`）。
- 推荐：已安装服务时，三种形态都在检查时阻止，提示先卸载，完成后再装。
- 应用退出时内核由 `wait_shutdown` 停止；服务模式下的行为在 M4 以测试确认（沿用 r1 的未核实项）。

## 9. RPC 与门面

| 命令                                               | 模块（`tauri/src/ipc/`） | 效果     | 权限           | 标记      | 返回                                                                                          |
| -------------------------------------------------- | ------------------------ | -------- | -------------- | --------- | --------------------------------------------------------------------------------------------- |
| `get_storage_relocation`                           | `system/app_dirs.rs`     | query    | `system:read`  | sensitive | `StorageRelocationInfo`：两个目录的来源、默认路径、能否更改、被覆盖的来源；上次失败；清理遗留 |
| `check_storage_relocation`                         | `system/app_dirs.rs`     | query    | `system:read`  | sensitive | `RelocationCheckInfo`：每个目录的方式与检查项，按卷的空间                                     |
| `schedule_storage_relocation`                      | `system/app_dirs.rs`     | mutation | `system:write` | lifecycle | `()`，随后重启                                                                                |
| `retry_storage_cleanup`                            | `system/app_dirs.rs`     | mutation | `system:write` | —         | `CleanupOutcomeInfo`                                                                          |
| `dismiss_storage_notice`                           | `system/app_dirs.rs`     | mutation | `system:write` | —         | `()`                                                                                          |
| `open_native_folder_dialog`                        | `system/os.rs`           | mutation | `system:write` | dialog    | `Option<String>`（与现有 `open_native_file_dialog` 同形）                                     |
| ~~`set_custom_app_dir`~~、~~`get_custom_app_dir`~~ | `system/os.rs`           | 删除     |                |           |                                                                                               |

`get_storage_locations` 保持立即返回路径不变；来源信息要读占位文件与台账，单独成一个查询（topic#110 设计 §3 写明“topic#111 再加字段”，这里改为加查询，不拖慢路径查询）。全部 `expose = []`。

```rust
impl NyanpasuClient {
    pub async fn storage_relocation(&self) -> Result<StorageRelocation, RelocationError>;
    pub async fn check_storage_relocation(&self, request: RelocationRequest) -> Result<RelocationCheck, RelocationError>;
    pub async fn schedule_storage_relocation(&self, request: RelocationRequest) -> Result<(), RelocationError>;
    pub async fn retry_storage_cleanup(&self) -> Result<CleanupOutcome, RelocationError>;
    pub async fn dismiss_storage_notice(&self, notice: StorageNotice) -> Result<(), RelocationError>;
}
```

`schedule` 再做一次检查（含服务状态，`client.service_status()`），写待办；命令随后调用 `restart_application`。

## 10. 架构与依赖方向

```text
存储页 ─ @nyanpasu/query ─ @nyanpasu/rpc ─▶ tauri/src/ipc/system/app_dirs.rs ─▶ NyanpasuClient ─▶ nyanpasu-migration::relocation
tauri/src/lib.rs（单实例之后）─▶ init::run_pending_relocation ─▶ 子进程 relocate-storage ─▶ relocation::run
                                                                     └─▶ nyanpasu-crash-reporter::show_relocation（Slint）
nyanpasu-paths::{location_file, registry} ◀── nyanpasu-migration（fs4、fs_extra::file、windows-sys）
nyanpasu-cli::endpoint ─▶ nyanpasu-paths（同一解析）
```

- 不新增 crate、actor 或 Tauri 依赖；领域逻辑在 `nyanpasu-migration::relocation`（纯判定 + 文件 IO），`NyanpasuClient` 是门面；启动编排与子进程在 tauri。
- 进度窗口只接收自己的进度类型，不依赖 `nyanpasu-migration`；tauri 子命令把两者接起来。

## 11. 平台行为

| 平台           | 来源                                       | 更改位置                                               |
| -------------- | ------------------------------------------ | ------------------------------------------------------ |
| Windows 安装版 | 环境变量、占位文件、注册表（仅配置）、默认 | 配置、数据各自可改（D-7）                              |
| Windows 便携版 | 便携                                       | 禁用                                                   |
| macOS          | 环境变量、占位文件、默认                   | 可改                                                   |
| Linux          | 环境变量、占位文件、默认                   | 可改；默认配置目录即应用目录，迁配置后里面只剩占位文件 |
| WebUI          | —                                          | 不显示                                                 |

## 12. 裁定

| #    | 问题                     | 选项                                                                                                                                | 裁定                      |
| ---- | ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------- | ------------------------- |
| D-1  | 存储位置的形态（原 Q-1） | 配置、数据可只迁一个或一起迁                                                                                                        | 2026-12-03（msg#4440）    |
| D-2  | 每个目录的来源优先级     | A 便携 > 环境变量 > 占位文件 > 注册表（仅配置）> 默认，两个目录各自解析，应用只写占位文件；B 注册表优先于占位文件，Windows 写注册表 | A，2026-12-03（msg#4490） |
| D-3  | 占位文件格式             | A YAML（`version`、可选 `config`、可选 `data`）；B JSON                                                                             | A，2026-12-03（msg#4490） |
| D-4  | 何时、何处执行           | A 下次启动、打开存储前，子进程 + Slint 窗口；B 运行中冻结存储后在应用内复制                                                         | A，2026-12-03（msg#4490） |
| D-5  | 原文件何时删除           | A 校验并提交后由迁移进程自动删除（msg#3679）；B 保留，由用户删除                                                                    | A，2026-12-03（msg#4490） |
| D-6  | 已安装系统服务           | A 三种形态都阻止，先卸载；B 只迁配置时阻止，只迁数据时允许并提示重装；C 迁移进程提权重装                                            | A，2026-12-03（msg#4490） |
| D-7  | 平台                     | A Windows、macOS、Linux；B 仅 Windows                                                                                               | A，2026-12-03（msg#4490） |
| D-8  | 占位文件指向的目录不可用 | A 启动失败窗口，写明哪个目录（重试 / 退出）；B 该目录回落到默认位置启动                                                             | A，2026-12-03（msg#4490） |
| D-9  | 恢复默认位置             | A 每个目录各自提供（一起迁对话框不提供“都恢复默认”，分别操作）；B 不提供                                                            | A，2026-12-03（msg#4490） |
| D-10 | 环境变量                 | A 两个变量 `CLASH_NYANPASU_CONFIG_DIR`、`CLASH_NYANPASU_DATA_DIR`；B 另加一个根变量 `CLASH_NYANPASU_STORAGE_DIR` 同时指定两者       | A，2026-12-03（msg#4490） |
| D-11 | 一起迁时一个目录失败     | A 全有或全无：一次提交，任一失败两者都回滚；B 每个目录各自提交                                                                      | A，2026-12-03（msg#4490） |
| D-12 | 旧版注册表 `AppDir`      | A 首次提交时把它的值收进占位文件 `config` 字段，再清除注册表；B 保留不动（被占位文件覆盖）                                          | A，2026-12-03（msg#4490） |

理由：

- D-2：A 在所有平台只有一个提交点，一起迁时两个目录在同一次写入里切换；B 需要注册表与文件两处写，Windows 与其他平台行为不同。
- D-6：只迁数据时协调器无法发现服务指向旧目录（`plan.rs:283-289`），B 的“允许”会静默出错；C 回到提权。
- D-8：B 会以空白数据启动，新数据写进错误位置，插回移动硬盘后两份分叉。
- D-10：A 与“分别迁移”一一对应；B 多一条优先级规则（根变量与单目录变量谁优先），收益只是少设一个变量。
- D-11：A 让“两个目录都在原位”或“都在新位”成为唯一结果；B 会出现配置在新盘、数据在旧盘的中间状态，用户难以理解。
- D-12：A 之后只剩一种持久来源，存储页不再需要“旧版设置”的长期说明；代价是降级到旧版本后配置目录回到默认（任何迁移后降级都有同样问题）。B 留下一个指向已删除目录的值，用户手动删占位文件时会让它重新生效。

与 r1 的对应：D-2…D-9 即 r1 的 Q-2…Q-9，内容按新形态改写；D-10…D-12 为新增。r2 送审时编号为 Q-2…Q-12，2026-12-03 全部按推荐 A 裁定（msg#4490）。

## 13. r2 相对 r1 的变化

| 主题               | r1                                         | r2                                                                                      | 原因                                   |
| ------------------ | ------------------------------------------ | --------------------------------------------------------------------------------------- | -------------------------------------- |
| 形态               | 一个存储根 `R/config` + `R/data`，一起迁   | 配置、数据分别解析、分别或一起迁                                                        | D-1                                    |
| 占位文件           | `root: <R>`                                | `config`、`data` 两个可选字段                                                           | D-1                                    |
| 环境变量           | `CLASH_NYANPASU_STORAGE_DIR` 一个          | `_CONFIG_DIR`、`_DATA_DIR` 两个（D-10）                                                 | D-1                                    |
| 注册表 `AppDir`    | 作为“根”的旧版来源，迁移后清除             | 只映射到配置目录的第 4 级来源；首次提交时收进占位文件（D-12）                           | 与它原本只改配置目录的语义一致         |
| 空间预检           | 一个目标卷                                 | 按卷分组，同卷合计，未知卷保守合计                                                      | N4                                     |
| 第一次预检的字节数 | 运行中按当前文件统计                       | 复用存储页的 `usage::measure` 按根结果                                                  | 已合并，流式且限并发                   |
| 待办与台账         | 一个根                                     | 待办含 1–2 个 `DirMove`；台账按目录分节；阶段由当前解析结果推出                         | D-1；少一个状态字段                    |
| 提交               | 写 `root`                                  | 一次原子写两个字段；注册表与规范化放到提交后                                            | N6                                     |
| 嵌套               | 未涉及                                     | 计划排除嵌套的另一根；迁移不得产生新嵌套                                                | N5                                     |
| 成功后的进程       | 生成新进程后退出                           | 原进程重新解析、换锁后继续启动                                                          | N2                                     |
| 系统服务           | 阻止（因原目录会被删）                     | 三种形态都阻止，另有只迁数据时静默出错的证据                                            | N1                                     |
| 方式               | 对话框里选「带上现有数据 / 仅切换位置」    | 按目标内容自动确定（空 → 移动；有本应用文件 → 改用那里；其他 → 阻止）；去掉“从空白开始” | 少一个选择；“仅切换到空目录”等于丢配置 |
| 入口               | 「位置」卡片末尾一行「存储位置」+ 两个按钮 | 配置、数据两行各自的菜单 +「一起移动」`ItemAction` + 提示行                             | 按已合并页面的 Item 规则               |
| 查询               | `get_storage_location`                     | 新增 `get_storage_relocation`，`get_storage_locations` 不变                             | 路径查询保持立即返回                   |
| 基线               | `5da9b81be`                                | `3c5922b9c`                                                                             | 存储页已合并                           |

## 14. 测试

| 层                        | 内容                                                                                                                                                                                                                                        |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `nyanpasu-paths`          | 每个目录的五级来源组合（注入环境值、临时占位文件；注册表用独立子键）；§3.2 每一行；占位文件读写往返与原子替换；现有便携与 `AppDir` 测试不变                                                                                                 |
| `nyanpasu-migration`      | `evaluate` 每个检查项与两根之间的检查；按卷分组（同卷合计、不同卷分开、未知卷合计）；计划排除项与嵌套子树；三种形态 × §6.4 每个中断点；取消后目标只剩原有内容；提交规则表的每一行（含注册表与恢复默认）；阶段判定（未提交 / 已提交 / 过期） |
| `nyanpasu-crash-reporter` | 渲染测试：三种形态的进行中、切换中、清理、失败；中英文不溢出                                                                                                                                                                                |
| tauri                     | 子命令分派；`run_pending_relocation` 对无待办 / 成功（配置变与不变）/ 失败 / 无结果文件 / 清理续做（假子进程）；换锁顺序                                                                                                                    |
| `nyanpasu-core`           | 门面：各来源的可更改性；`schedule` 写出待办并再次检查；已装服务时阻止                                                                                                                                                                       |
| `nyanpasu-cli`            | 占位文件指定数据目录时找到端点                                                                                                                                                                                                              |
| 前端                      | 每种来源的行标签与菜单项；「一起移动」的显示条件；对话框三种形态与阻止建议；提示行                                                                                                                                                          |
| 手动                      | Windows、macOS、Linux：三种形态 × 同盘 / 跨盘；空间不足；取消；结束子进程模拟断电；清理被占用；恢复默认；旧版 `AppDir` 用户；附截图                                                                                                         |

## 15. 局限

- 只读调研，未构建、未运行；界面图是示意稿。
- `nyanpasu-utils/src/dirs.rs` 未在本检出复核（子模块未拉取）。
- Windows 卷序列号经 `GetVolumeInformationByHandleW` 取得是设计选择，未写原型验证；取不到时按同卷合计，结果只会更保守。
- 服务模式下退出是否停止内核仍未核实（M4 验收）。
- 只给 GUI 设的环境变量 CLI 看不到；CLI 可用显式端点参数。
