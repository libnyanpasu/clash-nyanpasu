# 设置 › 集成页任务清单（`docs/spec/2026-12-03-integrations-page/tasks.md`）

[设计](design.md) r1 的执行清单。UX 定稿：doc#46 v3；裁定 D-1 ~ D-11 已定（2026-12-03），动工前没有待确认项。

## 执行约定

- **原子提交**：一张卡一个可独立构建、独立通过测试的提交 / PR，按 `docs/development/workflow.md#git-commits`。
- **架构护栏**：不改 `nyanpasu-core` 与 `nyanpasu-rpc-protocol` 的依赖；新命令留在 GUI crate 的桌面适配器；不新增全局状态；生成文件（资源表、能力清单、权限基线、三份绑定、data-slots、路由树）用脚本重新生成，不手改。
- **前端验收（`channel/frontend`）**：T1、T8、T9 交付时附浅色 / 深色、桌面 / 360px 的变更前后截图。
- **测试不碰真实目录**：CLI 测试用注入的临时 home，不读写真实 `~/.claude`、`~/.codex`、`~/.agents`，不读真实注册表。
- **工作树**：动工前按 `docs/development/workflow.md#worktrees-and-resource-reuse` 评估。

## 依赖拓扑

```text
T1 集成页骨架 + 本地套接字开关 + 搬迁 CLI 卡片 + HTTP 区（纯前端，可先发）
T2 CLI 路径去 \\?\（G-4）
 └─▶ T3 CLI 技能放置：联接、副本标记与刷新、skill install --json（G-3）
       └─▶ T4 CLI skill status --json（G-2）
T2 ─▶ T5 CLI install --check --json（G-1）
T3, T4, T5 ─▶ T6 技能文案修正（G-6）
T3, T4, T5 ─▶ T7 应用桌面命令 get_cli_integration / install_agent_skill + 绑定（G-5）
T1, T7 ─▶ T8 CLI 状态行、PATH 卡片与 AI 智能体区（含 Meow 并入、删除 Clash › AI）
T1 ─▶ T9 WebUI 命令卡
全部 ─▶ T10 回归、实机与截图验收
```

T1 不依赖后端改动，单独合入即可解除“默认连不上”的死锁。

---

### T1：集成页骨架、本地套接字开关、搬迁命令行工具卡片与 HTTP 区

- **目标**：新增“设置 › Nyanpasu › 集成”，先用现有后端能力交付：允许命令行连接开关（G-7）、现有的 CLI 安装卡片（macOS / AppImage）、常用命令卡、HTTP 区（服务、令牌、调用示例对话框、Clash 内核 API、公开接口说明）。
- **依赖**：无。
- **文件**：
  - `frontend/query/src/hooks/use-remote-access.ts`（`useLocalSocket`）
  - `frontend/nyanpasu/src/pages/(main)/main/settings/nyanpasu/integrations/index.tsx`
  - `…/integrations/_modules/{cli-section,local-socket-switch,cli-tool-item,cli-path-card,cli-quickstart-card,http-section,rpc-example-dialog}.tsx`
  - `…/settings/_modules/settings-navigate.tsx`
  - `…/settings/nyanpasu/remote-access/index.tsx`、`…/remote-access/_modules/command-line-tool.tsx`（`git mv` 后拆分）
  - `frontend/nyanpasu/messages/*.json`（六种语言）
  - `frontend/nyanpasu/tests/command-line-tool.browser.test.tsx`、`settings-navigate.browser.test.tsx`、新增 `integrations-page.browser.test.tsx`
  - 生成：`route-tree.gen.ts`、`data-slots.gen.ts`
- **要点**：
  1. `useLocalSocket`：读 `getLocalSocketStatus`（2 秒轮询，与 HTTP 状态一致），写 `setRemoteAccess` 时只合并 `local_socket`。
  2. `LocalSocketSwitch`：`ItemSwitch`；说明行三态（开 / 关 / 故障，故障文案来自 `fault`）；`RequireCapability permission="remote:write"`。
  3. CLI 行暂沿用现有 `install_cli` 行为（macOS / AppImage 显示安装按钮，其他平台显示“随安装程序提供”），T8 换成状态驱动。
  4. HTTP 区按 design §5.2、§5.5；调用示例行只在服务运行时出现，对话框按 D-8。
  5. 导航项在“远程访问”之后；远程访问页去掉命令行工具卡片。
- **验收**：
  1. browser 测试：开关调用 `setRemoteAccess` 且 `http` 不变、`local_socket.enabled` 翻转；无 `remote:write` 时开关不渲染；对话框显示 `status.url` 拼出的 curl；导航含“集成”。
  2. `pnpm test:frontend`、`pnpm typecheck`、`pnpm lint` 通过。
  3. 截图：Windows 桌面浅色 / 深色、360px；本地套接字开 / 关两态；对话框。

### T2：CLI 输出路径去掉 `\\?\`（G-4）

- **目标**：所有面向用户与 JSON 的路径经 `dunce::simplified`。
- **依赖**：无。
- **文件**：`backend/nyanpasu-cli/Cargo.toml`（`dunce`）、`src/skill.rs`、`src/app.rs`。
- **验收**：Windows 下 `skill path` 与 `--json skill path` 无 `\\?\`（单元测试：模拟 `\\?\C:\…` 输入）；`cargo test -p nyanpasu-cli` 通过。

### T3：技能放置：目录联接、副本标记与刷新、`skill install --json`（G-3）

- **目标**：Windows 先建联接，失败才复制；副本写 `.nyanpasu-cli-skill.json`（内容摘要）；同一命令能刷新自己的副本；`--json` 输出 `{agent, directory, outcome}`。
- **依赖**：T2。
- **文件**：`backend/nyanpasu-cli/Cargo.toml`（`sha2 0.10`；`cfg(windows)` 下 `junction`）、`src/skill.rs`（`COPY_MARKER`、`CopyMarker`、`digest`、`install`）、`src/placement.rs`（Windows 联接；识别联接为链接）、`src/app.rs`（`skill_command` 的 JSON 输出与文案）。
- **要点**：按 design §3.2、§3.3 的放置表；带标记的目录可删除重建，无标记的目录永不覆盖（`--force` 只作用于链接）。
- **验收**：
  1. 单元测试覆盖放置表每一行；`digest` 稳定性测试；`cfg(windows)` 测试：联接被创建、`read_link` 指回源目录、再次安装得到 `already_linked`。
  2. 进程测试：`--json skill install --agent claude` 输出可解析的 JSON。
  3. `cargo test -p nyanpasu-cli`、`pnpm run lint:clippy` 通过。

### T4：`skill status --json`（G-2）

- **目标**：报告三个智能体各自的七种状态之一，以及技能路径与摘要。
- **依赖**：T3。
- **文件**：`backend/nyanpasu-cli/src/cli.rs`（`SkillCommand::Status`）、`src/skill.rs`（`status`、`AgentSkillState`、`SkillReport`）、`src/app.rs`。
- **要点**：判定顺序按 design §3.5；AppImage 先刷新稳定副本；`Agent` 序列化为 `claude` / `codex` / `agents`；非 JSON 输出为每行“agent 状态 路径”。
- **验收**：七种状态各一个单元测试（临时 home）；进程测试锁定 JSON 字段名；`cargo test -p nyanpasu-cli` 通过。

### T5：`install --check --json`（G-1）

- **目标**：只读报告 CLI 是否可调用及补救命令，所有平台可用。
- **依赖**：T2。
- **文件**：`backend/nyanpasu-cli/Cargo.toml`（`windows-sys` 增 `Win32_System_Registry`）、`src/cli.rs`（`InstallArgs::check`）、`src/install.rs`（`check`、`CliPathState`、`CliPathReport`、Windows PATH 读取与 PowerShell 命令）、`src/app.rs`。
- **要点**：design §3.4；PATH 比较函数接收注入的 PATH 字符串，注册表读取放在薄封装里；`--check` 不受 Windows Unsupported 限制，`install` 本身在 Windows 仍不支持（D-5）。
- **验收**：单元测试：Windows PATH 匹配（大小写、末尾 `\`、`%VAR%` 展开）、PowerShell 引号转义、Unix 链接四态、AppImage 副本摘要比较；进程测试锁定 JSON；`cargo test -p nyanpasu-cli` 通过。

### T6：技能文案修正（G-6）

- **目标**：参考文件与实际权限一致，指向集成页，列出新命令。
- **依赖**：T3、T4、T5（命令已存在，现有测试会解析文档中的每条命令）。
- **文件**：`skills/nyanpasu-cli/references/commands.md`、`references/troubleshooting.md`、`SKILL.md`（如需提到集成页）、`backend/nyanpasu-cli/src/skill.rs`（新增一致性测试）。
- **要点**：权限列改为 `resource:access`（如 `status` → `system:read`，`mode get` → `settings:read`，`mode set` → `proxy:write`，`profile show` → `profile:read`，`logs tail` → `logs:read`，`conn list` → `traffic:read`）；补 `skill status`、`install --check`；排障里的“到设置里打开开关”“Remote access, Command-line tool”改为“设置 › 集成”。
- **验收**：新测试：`commands.md` 每行的权限等于 `commands.rs` 中对应命令的 `Permission`；现有技能测试通过；`pnpm lint`（prettier 检查 md）通过。

### T7：应用桌面命令 `get_cli_integration` / `install_agent_skill`（G-5）

- **目标**：页面的数据来源；运行 T3–T5 的 CLI 命令。
- **依赖**：T3、T4、T5。
- **文件**：`backend/tauri/src/adapters/cli_install.rs`（泛化 `run`、镜像类型、两个函数、macOS `on_path = None`）、`backend/tauri/src/ipc/system/os.rs`（两个命令）、`backend/tauri/src/specta_export.rs`（query / mutation 登记）、生成文件：`nyanpasu-rpc-protocol/src/permission/generated.rs`、能力清单、`nyanpasu-rpc/tests/fixtures/permission-baseline.txt`、`frontend/rpc/src/{tauri,rpc}-bindings.ts`、`frontend/query/src/query-bindings.ts`。
- **要点**：design §4；查询标 `sensitive`（含本机路径）；目标仅 Desktop。
- **验收**：
  1. fake sidecar 测试锁定 JSON 镜像与错误透传（Unix 测试沿用 `fake_cli`）。
  2. `rpc_resource_table_is_fresh`、能力清单、权限基线只多两行；三份绑定由导出测试生成。
  3. `cargo test -p clash-nyanpasu`、`pnpm run lint:backend-boundaries`、`pnpm run lint:architecture-ledger` 通过；`nyanpasu-core` 无新依赖。

### T8：CLI 状态行、PATH 卡片与 AI 智能体区（含 Meow 并入）

- **目标**：完成桌面版集成页：CLI 行按 `CliPathState` 显示；Windows“加入 PATH”卡片（D-5）；三个智能体行（§3.6）；提示语卡片；Meow 内核技能卡片；MCP“规划中”行（D-9）；连接关闭提示（D-2）；删除“Clash › AI”（D-1）。
- **依赖**：T1、T7。
- **文件**：
  - `frontend/query/src/hooks/use-cli-integration.ts`（新）、`use-install-cli.ts`（成功后失效集成状态）
  - `…/integrations/_modules/{cli-tool-item,cli-path-card,agent-section,agent-skill-item,agent-prompt-card,core-agent-skill-card}.tsx`
  - 删除 `…/settings/clash/ai/`（`core-agent-skill-card.tsx` 以 `git mv` 迁入）
  - `…/settings/_modules/settings-navigate.tsx`（删 AI 项与 `useCoreAgentSkillsSummary`）
  - `frontend/nyanpasu/messages/*.json`（`settings_ai_*` → `settings_integrations_core_skill_*`；`settings_remote_access_cli_*` → `settings_integrations_cli_*`）
  - 测试：`core-agent-skill-card.browser.test.tsx`、`core-agent-skills-page.browser.test.tsx`（改为集成页内的卡片测试）、`integrations-page.browser.test.tsx`
  - 生成：路由树、data-slots
- **要点**：每个状态一个早返回分支，不嵌套三元；按钮只在 `system:write` 时可用；失败信息留在行说明里，成功用 `message` 通知；提示语里的路径来自 `skill.skill`。
- **验收**：
  1. browser 测试：七种 `AgentSkillState` 与五种 `CliPathState` 各自的说明与按钮；点击调用 `installAgentSkill` 的参数（`LinkedElsewhere` 时 `force: true`）；Meow 卡片只在内核带技能时出现；`/main/settings/clash/ai` 路由不存在。
  2. `pnpm test:frontend`、`pnpm typecheck`、`pnpm lint` 通过。
  3. 截图：Windows（已在 PATH / 未加入 PATH）、macOS（未安装 / 已链接）、过期副本、冲突、连接关闭提示；浅色 / 深色、360px。

### T9：WebUI 命令卡（D-10）

- **目标**：浏览器访问时显示“从这台设备连接”“手动安装技能”与 MCP 行，隐藏所有写宿主机的控件；HTTP 区隐藏令牌行。
- **依赖**：T1（T8 之后合入可复用其 MCP 行）。
- **文件**：`…/integrations/_modules/{remote-connect-section,manual-skill-section}.tsx`、`integrations/index.tsx`、`messages/*.json`、`integrations-page.browser.test.tsx`。
- **要点**：地址取 `window.location.origin`；HTTPS 时附 `--fingerprint <status.tls 指纹>`；令牌只经 `--token-stdin`。
- **验收**：browser 测试以 WebUI 平台渲染：无开关、无安装按钮、两张命令卡内容正确；截图 360px 浅色 / 深色。

### T10：回归、实机与截图验收

- **目标**：验证 design §1.3 的成功判据。
- **依赖**：T1–T9。
- **内容**：
  1. 全新配置启动桌面应用：打开开关后 `nyanpasu-cli --json status` 返回 0。
  2. Windows 普通用户（无开发者模式）：安装技能 → 联接；升级应用后内容更新；人为制造过期副本 → 页面“刷新” → 对勾；同名真实文件夹 → 冲突且不变。
  3. macOS 与 AppImage：CLI 安装、`~/.local/bin` 不在 PATH 时的提示。
  4. curl 示例在仅本机 HTTP 与 HTTPS（LAN）下实测，记录 Host / Origin 校验结果；若被拒，调整示例而不是放宽校验。
  5. 汇总截图交付验收。
- **验收**：每条附结果与截图；`pnpm test:frontend`、`pnpm test:backend` 全绿。

---

## 扩展（不在本期）

- E-1 公开 HTTP 接口：稳定方法集、版本、参数结构或生成文档；落地后替换 HTTP 区的“尚未提供”说明。
- E-2 应用侧 Streamable HTTP MCP（`nyanpasu-cli/src/lib.rs:21-24`，权限命名空间 spec E-2 / E-4）；落地后替换 MCP 行。
- E-3 技能卸载与行内下拉菜单（需 CLI `skill uninstall`）。
- E-4 应用写入 Windows 用户 PATH。
