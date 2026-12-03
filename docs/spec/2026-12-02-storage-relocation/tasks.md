# 存储迁移：执行清单（r2）

**设计：** [design.md](design.md)。**基线：** `3c5922b9c`。

一张卡是一个 PR；每张卡结束时 `pnpm test:backend`（涉及后端）、`pnpm test:frontend` 与 `pnpm typecheck`（涉及前端）、`pnpm lint` 通过，生成的绑定、资源表与能力清单是最新的；改到包边界时运行 `pnpm run lint:backend-boundaries`。涉及界面的卡附截图（channel/frontend）。

依赖：

```text
M1 ─ M2 ─┬─ M4 ─┐
    M3 ──┘      ├─ M6
    M2 ── M5 ───┘
```

M1 与 M3 可并行。topic#110 已合并，M6 不再有外部前置。

## M1 每个目录的多来源解析

| 项   | 内容                                                                                                                                                                                                                                                                                                                                                                  |
| ---- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 目标 | `PathResolver` 对配置、数据**分别**按 便携 > 环境变量 > 占位文件字段 > 注册表（仅配置）> 默认 解析，给出来源、默认路径与被覆盖的来源；无效的显式来源报错                                                                                                                                                                                                              |
| 内容 | `DirSource`、`ResolvedDir`、`LocationFile { config, data }`、`StorageLocationError`；`location_file::{read, write}`（两个字段都为空时删除文件）；`HostInputs.environment: StorageEnvironment { config, data }`；环境变量名由 app 名推出；`DiscoverError::StorageLocation`；GUI 与 CLI 读两个变量传入；启动失败新增 `FailureKind::StorageLocation`（文案写明哪个目录） |
| 文件 | `nyanpasu-paths/src/{lib.rs, windows.rs, unix.rs, location.rs, error.rs}`、`nyanpasu-paths/Cargo.toml`（`yaml_serde`）；`tauri/src/{host_paths.rs, startup_failure.rs, lib.rs}`；`nyanpasu-cli/src/endpoint.rs`；`nyanpasu-crash-reporter`（启动失败文案）；locale                                                                                                    |
| 依赖 | —                                                                                                                                                                                                                                                                                                                                                                     |
| 依据 | design §3                                                                                                                                                                                                                                                                                                                                                             |
| 验收 | 单测覆盖 §3.2 每一行与两个目录的来源组合（配置来自环境变量 + 数据来自占位文件等；注入环境值、临时占位文件；注册表用独立子键）；占位文件读写往返；CLI 测试：占位文件只指定数据目录时找到端点；现有便携与 `AppDir` 测试不变                                                                                                                                             |

## M2 迁移的领域逻辑

| 项   | 内容                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| ---- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 目标 | 请求检查、按卷空间、待办、计划、复制、校验、台账、提交、清理与阶段判定，在三种形态下都可在普通测试中验证                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| 内容 | `nyanpasu-migration/src/relocation/`：`RelocationRequest`、`Target`；`probe_target`（含 `VolumeKey`）+ 纯函数 `evaluate`（每目录检查 + 两根之间检查 + 方式 `Move`/`Adopt`）；`required_bytes` 与按卷分组的 `check_space`（`fs4`）；`RelocationIntent { moves: Vec<DirMove> }` 与按目录分节的清理台账；`plan`（`symlink_metadata`，排除嵌套的另一根）；`run(intent, progress, cancel)`（`fs_extra::file::copy_with_progress`）；`commit`（design §6.3 的字段与注册表规则）；`cleanup`；`stage(intent, current) -> Uncommitted / Committed / Stale`；MANIFEST 新增两行 Device |
| 文件 | `nyanpasu-migration/src/{relocation/*, lib.rs}`、`nyanpasu-migration/Cargo.toml`（`fs4.workspace = true`；Windows 下 `windows-sys 0.61`）；`nyanpasu-paths/src/layout.rs`                                                                                                                                                                                                                                                                                                                                                                                                   |
| 依赖 | M1                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| 依据 | design §4、§5、§6                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| 验收 | `evaluate` 每个检查项（含新嵌套、目标在源内、目标在程序目录内）；按卷：同卷合计、不同卷分开、未知卷合计；第二次检查用变大的文件重算；计划排除 Derived、待办、占位文件、`.partial`、嵌套子树；链接不跟随；三种形态 × design §6.4 每个中断点，断言下次两个目录同在原位或同在新位；取消后目标只剩原有内容；提交规则每一行；阶段判定三种结果                                                                                                                                                                                                                                    |

## M3 Slint 进度窗口

| 项   | 内容                                                                                                                                                                                   |
| ---- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 目标 | 独立的进度 / 失败窗口：按形态生成的步骤、「从 → 到」、字节进度、当前文件、取消（切换后禁用）、失败说明与「查看日志」「继续启动」                                                       |
| 内容 | `show_relocation(text, steps, events: Receiver<RelocationProgress>, cancel: Sender<()>)`；`ui/relocation.slint`；进度与步骤类型只属于本 crate                                          |
| 文件 | `nyanpasu-crash-reporter/src/{lib.rs, relocation.rs, relocation_render_tests.rs}`、`ui/relocation.slint`                                                                               |
| 依赖 | —                                                                                                                                                                                      |
| 依据 | design §2.3、§7.1                                                                                                                                                                      |
| 验收 | 渲染测试（同现有 `render_tests.rs` / `startup_failure_render_tests.rs`）：只迁配置、只迁数据、一起迁各自的进行中；切换中（取消禁用）；清理原位置；失败；中英文不溢出。附三种形态的截图 |

## M4 启动时执行、换锁与旧迁移删除

| 项   | 内容                                                                                                                                                                                                                                                                                                                                                                         |
| ---- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 目标 | 有待办或清理台账时，下次启动在打开存储之前完成并显示进度；成功后原进程继续启动（配置目录变了先换锁）；旧的提权迁移整条删除                                                                                                                                                                                                                                                   |
| 内容 | 子命令 `relocate-storage --result-file`（工作线程跑 M2，主线程跑 M3）；`init::run_pending_relocation`（单实例之后、版本迁移之前，仅 Primary）；成功后重新 `discover`，配置目录变了则 `acquire` 新目录后释放旧锁；删除 `MigrateHomeDir`、`migrate_home_dir_handler`、`do_config_migration`、`set_custom_app_dir`、`get_custom_app_dir` 与文案 `dialog.custom_app_dir_migrate` |
| 文件 | `tauri/src/{lib.rs, cmds/mod.rs, cmds/relocate.rs, cmds/migrate.rs, utils/init/mod.rs, ipc/system/os.rs, specta_export.rs, unified_rpc/audit_tests.rs}`；生成文件；locale                                                                                                                                                                                                    |
| 依赖 | M2、M3                                                                                                                                                                                                                                                                                                                                                                       |
| 依据 | design §6.4、§7                                                                                                                                                                                                                                                                                                                                                              |
| 验收 | 子命令分派测试；`run_pending_relocation` 对无待办 / 成功且配置不变 / 成功且配置改变（换锁顺序：先取新锁再放旧锁）/ 新锁 `HandedOff` / 失败 / 无结果文件 / 清理续做（假子进程）；确认服务模式下退出会停止内核（design §8）                                                                                                                                                    |

## M5 门面与命令

| 项   | 内容                                                                                                                                                                                                                                                      |
| ---- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 目标 | 前端读出两个目录的来源与可否更改，按请求检查、安排迁移、重试清理                                                                                                                                                                                          |
| 内容 | 门面 `storage_relocation`、`check_storage_relocation`、`schedule_storage_relocation`（命令随后 `restart_application`）、`retry_storage_cleanup`、`dismiss_storage_notice`；已装服务时检查阻止；命令 + `open_native_folder_dialog`；`useStorageRelocation` |
| 文件 | `nyanpasu-core/src/client/{storage.rs, mod.rs}`；`tauri/src/ipc/system/{app_dirs.rs, os.rs}`；`specta_export.rs`；生成文件；`frontend/query/src/ipc/use-storage-relocation.ts`                                                                            |
| 依赖 | M2                                                                                                                                                                                                                                                        |
| 依据 | design §9                                                                                                                                                                                                                                                 |
| 验收 | 测试 `NyanpasuClient`：各来源组合的可更改性；三种请求形态 `schedule` 写出的待办；再次检查；已装服务时三种形态都被阻止；资源表与能力清单新鲜度                                                                                                             |

## M6 存储页入口、对话框与验收

| 项   | 内容                                                                                                                                                                                                                                                                                                                                                                     |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 目标 | 用户在存储页分别或一起更改配置、数据位置，恢复默认，看到失败与清理遗留                                                                                                                                                                                                                                                                                                   |
| 内容 | 配置、数据两行：标题旁来源标签；菜单增加分隔线后的「更改位置…」「恢复默认位置…」（不可更改时禁用并写原因）；组末尾 `ItemAction`「一起移动配置和数据…」（两者都可更改时）；提示行（一个菜单）；`storage-relocation-dialog`（`ModalContent` + `Card`，同备份删除对话框；提交中不可关闭；三种形态与恢复默认共用）；卸载页“删除应用数据”说明自定义位置不会被删除             |
| 文件 | `frontend/nyanpasu/src/pages/(main)/main/settings/nyanpasu/storage/_modules/{storage-locations-section.tsx, storage-relocation-dialog.tsx, storage-relocation-notice.tsx}`；`frontend/nyanpasu/messages/*.json`；`tauri/templates/installer.nsi`（文案）                                                                                                                 |
| 依赖 | M4、M5                                                                                                                                                                                                                                                                                                                                                                   |
| 依据 | design §2；typescript.md「Compose modals」；channel/frontend（无嵌套三元、截图）                                                                                                                                                                                                                                                                                         |
| 验收 | 前端测试：每种来源的标签与菜单项状态；「一起移动」的显示条件；对话框三种形态、方式自动判定、阻止与建议、按卷空间行；提示行。手动验收（Windows、macOS、Linux）：三种形态 × 同盘 / 跨盘；空间不足；取消；结束子进程模拟断电；清理被占用；恢复默认；旧版 `AppDir` 用户。截图：位置组（默认 / 自定义 / 环境变量 / 便携）、行菜单、三种对话框、阻止状态、提示行、三种进度窗口 |

## 扩展（不在本期）

| #   | 内容                                     | 前提          |
| --- | ---------------------------------------- | ------------- |
| E-1 | 同卷时用改名代替复制（更快，峰值不翻倍） | M2            |
| E-2 | 目标在可移动磁盘时警告                   | M2 的检查     |
| E-3 | 从备份恢复：在同一启动钩子中替换文件     | M4            |
| E-4 | 日志目录单独指定                         | M1 的来源模型 |
