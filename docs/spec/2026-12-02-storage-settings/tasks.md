# 存储页：执行清单

**设计：** [design.md](design.md)（r3）。**基线：** `5da9b81be`。

**r3 相对 r2：** 按 keiko 的 UX 裁定（msg#3848）只改前端：新增 S5（`StorageBar` 组件族、分类色 token、gallery 示例）；S4 改为 `ItemSection` / `ItemGroup` / `Item*` 组合、卡片式备份行、行尾下拉菜单，并依赖 S5。S1–S3 不变。

**r2 相对 r1：** 删去 r1 的 S1（注册表 `StorageRoot`）与 S6–S8（更改位置），移到 topic#111；其余卡片重新编号：
S1 ← r1 S2，S2 ← r1 S3，S3 ← r1 S4，S4 ← r1 S5。

一张卡是一个 PR；每张卡结束时 `pnpm test:backend`（涉及后端）、`pnpm test:frontend` 与 `pnpm typecheck`（涉及前端）、`pnpm lint` 通过，生成的绑定、资源表与能力清单是最新的。
前端卡片（S4、S5）的交付附截图（channel/frontend）。

依赖：

```text
S1 ─ S3 ─┐
S2 ──────┼─ S4
S5 ──────┘
```

S1、S2、S5 可并行。

## S1 空间统计

| 项   | 内容                                                                                                                                                   |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 目标 | 一次遍历得到两个根的大小与 6 个分类                                                                                                                    |
| 内容 | `nyanpasu-paths/src/usage.rs`：`UsageCategory`、`RootUsage`、`StorageUsage`、`measure`；geodata 文件名表移入 `nyanpasu-paths`，`init_resources` 改用它 |
| 文件 | `nyanpasu-paths/src/{usage.rs, lib.rs, layout.rs}`（`layout` 只新增按路径找最长匹配行的查询）；`tauri/src/utils/init/mod.rs`（只改文件名表的来源）     |
| 依据 | design §4.1                                                                                                                                            |
| 验证 | 临时目录单测：分类之和 = 总量；配置根嵌在数据根内不重复；链接不跟随；不可读条目计数；根不存在为 `Unavailable`                                          |

## S2 备份列表、删除、打开

| 项   | 内容                                                                                                                                                                                                                                                                          |
| ---- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 目标 | 页面可列出、打开、删除备份                                                                                                                                                                                                                                                    |
| 内容 | `backup.rs`：`BackupName`、`BackupEntry`、`list_backups`、`delete_backup`，`Manifest` 可读；门面 `list_config_backups`、`delete_config_backup`、`config_backup_path`；命令 `list_config_backups`、`delete_config_backup`、`open_config_backup`；`query` 中 `useConfigBackups` |
| 文件 | `nyanpasu-migration/src/backup.rs`；`nyanpasu-core/src/client/mod.rs`；`tauri/src/ipc/settings/backup.rs`；`tauri/src/specta_export.rs`；生成文件；`frontend/query/src/ipc/use-config-backups.ts`                                                                             |
| 依据 | design §4.2、§4.4                                                                                                                                                                                                                                                             |
| 验证 | 单测：排序与时间回退链（manifest / 名称 / 文件时间）；`.partial` 不列出；`BackupName` 拒绝 `..`、`a/b`、`C:x`、`.partial`；删除链接时拒绝；`pruned_next` 与 `prune_backups` 一致                                                                                              |

## S3 位置与统计的门面和命令

| 项   | 内容                                                                                                                                                    |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 目标 | 页面拿到四个目录的路径与空间统计                                                                                                                        |
| 内容 | 门面 `storage_locations`、`measure_storage_usage`；`tauri/src/ipc/system/app_dirs.rs`：`get_storage_locations`、`measure_storage_usage`；`useAppDirs`   |
| 文件 | `nyanpasu-core/src/client/mod.rs`；`tauri/src/ipc/system/{mod.rs, app_dirs.rs}`；`specta_export.rs`；生成文件；`frontend/query/src/ipc/use-app-dirs.ts` |
| 依赖 | S1                                                                                                                                                      |
| 依据 | design §4.3、§4.4                                                                                                                                       |
| 验证 | 测试 `NyanpasuClient`：`storage_locations` 返回解析器的目录；`measure_storage_usage` 把内核可执行文件归入 `Binary`；资源表新鲜度测试                    |

## S5 `StorageBar` 组件族与分类色（r3 新增）

| 项   | 内容                                                                                                                                                                                                                                                                                                   |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 目标 | `@nyanpasu/ui` 提供组合式占用条；`@nyanpasu/theme` 提供固定分类色                                                                                                                                                                                                                                      |
| 内容 | `StorageBar`、`StorageBarTrack`、`StorageBarSegment`、`StorageBarLegend`、`StorageBarLegendItem`、`StorageBarLegendLabel`、`StorageBarLegendValue`，`StorageBarTone`、`storageBar*Variants`；`--color-series-1…5`（浅色 `@theme`、深色 `.dark`）；gallery 示例：正常、统计中、单段、含 0 值段          |
| 文件 | `frontend/ui/src/storage-bar.tsx`；`frontend/ui/src/index.ts`；`frontend/ui/tests/storage-bar.browser.test.tsx`；`frontend/theme/src/styles/tokens.css`；`frontend/gallery/src/sections/components/surfaces-data-page.tsx`；`docs/development/design-language.md`（数据可视化例外一条补上 `series-*`） |
| 依赖 | —（Q-5 选 A；选 B 时去掉 token 与 design-language 改动，`storageBarToneVariants` 改映射到种子色角色）                                                                                                                                                                                                  |
| 依据 | design §4.6、§4.7；typescript.md「Compose components around their responsibilities」、cva 与 data-slot 规则；design-language.md「Permitted non-dynamic color exceptions」；frontend-packages.md（ui 不依赖 app）                                                                                       |
| 验证 | 浏览器测试：段宽与 `value` 成比例；`value = 0` 不渲染；track 为 `role="img"` 且带 `aria-label`；`aria-busy` 时有脉动类、`motion-reduce` 时没有；图例色块与段同 tone；`pnpm run lint:frontend-boundaries` 通过；截图：gallery 示例浅色与深色                                                            |

## S4 存储页三段

| 项   | 内容                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| ---- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 目标 | 空间占用、位置、备份三段可用，按 gallery「Asymmetric Grouped Settings」组合；WebUI 不再显示入口                                                                                                                                                                                                                                                                                                                                                                  |
| 内容 | `storage-usage-section`（`Card` + `StorageBar*` + 不可读 `Item` + 「重新统计」`ItemAction`）；`storage-usage-categories`；`storage-locations-section`（`Item` + 行尾 `DropdownMenu`：打开文件夹、复制路径）；`storage-backups-section` 与 `storage-backup-item`（操作 `ItemGroup`、卡片式备份 `Item`、类型标签、行尾 `DropdownMenu`：打开、删除…，`ModalAnchor` + 删除确认 `Modal`、折叠、空态）；删除 `storage-actions.tsx`；导航项 `PlatformDesktop`；6 种语言 |
| 文件 | `frontend/nyanpasu/src/pages/(main)/main/settings/nyanpasu/storage/**`；`settings/_modules/settings-navigate.tsx`；`frontend/nyanpasu/messages/*.json`；`frontend/nyanpasu/tests/**`（存储页测试）                                                                                                                                                                                                                                                               |
| 依赖 | S2、S3、S5                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| 依据 | design §2、§4.5；typescript.md「Compose modals」（`ModalAnchor`）、菜单项起始对齐、「Organize i18n messages」；channel/frontend（无嵌套三元、交付附截图）                                                                                                                                                                                                                                                                                                        |
| 验证 | 前端测试：加载 / 部分失败 / 根不可访问 / 无备份 / 7 个备份折叠；菜单：打开、复制路径、删除确认（删除中不可关闭）；WebUI 下导航项不渲染、路由显示兜底；评审：每个 `Item` 至多标题 + 说明两行，行内至多一个按钮，无表格式对齐、无 `Separator`；截图：桌面浅色、桌面深色、窄窗口（≤ 400px）、统计中、无备份，各一张                                                                                                                                                 |
| 备注 | 不放「更改位置」入口（design §2.1）；topic#111 交付时在「位置」组末尾加一个 `ItemAction`                                                                                                                                                                                                                                                                                                                                                                         |

## 扩展（不在本期）

| #   | 内容             | 前提                                 |
| --- | ---------------- | ------------------------------------ |
| E-1 | 从备份恢复       | 启动时执行的机制（topic#111 会建立） |
| E-2 | 清理日志与缓存   | S1 的分类                            |
| E-3 | 备份保留数可配置 | Q-4 选 B                             |
