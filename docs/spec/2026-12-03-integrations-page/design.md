# 设置 › 集成页：命令行、AI 智能体与 HTTP 接口设计（`docs/spec/2026-12-03-integrations-page/design.md`）

r1 · 2026-12-03 · 代码基准 origin/main `3e4f88662`（v2.0.1）· UX 定稿：doc#46 v3（topic#125）

本设计把 UX 定稿落到代码：CLI 新增两个只读状态命令并改进技能放置，应用新增两个仅桌面的命令，前端新增“设置 › Nyanpasu › 集成”页，并把“Clash › AI”与“远程访问 › 命令行工具”并入。执行清单见 [tasks.md](tasks.md)。

## 1. 现状、已定裁定与目标

### 1.1 代码现状（`3e4f88662`）

| 事实                                                                                                                                                                | 证据                                                                                                                                                                                                            |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 本地套接字默认关闭，前端没有开关：`useRemoteAccess` 只合并 `http`；`nyanpasu-cli remote socket on` 只能经本地套接字调用，默认安装下 CLI 一律退出码 3                | `backend/nyanpasu-config/src/application/remote_access.rs:111-114, 211`；`frontend/query/src/hooks/use-remote-access.ts:43`；`backend/nyanpasu-cli/src/cli.rs:277-279`；`backend/nyanpasu-cli/src/remote.rs:41` |
| 后端命令已齐：`set_remote_access`（`remote:write`，Desktop + Local）、`get_local_socket_status`（`remote:read`，Desktop + Local）                                   | `backend/nyanpasu-rpc/src/commands/remote/settings.rs:13-63`；`nyanpasu-rpc-protocol/src/permission/generated.rs`                                                                                               |
| 技能随应用打包，`skill install` 建链接；Windows 被拒时整目录复制，副本不随更新；再次安装遇到已有真实目录即拒绝，无法重装自己的副本；`skill install` 不支持 `--json` | `backend/nyanpasu-cli/src/skill.rs:27-36, 105-125`；`placement.rs:28-35, 64-99`；`app.rs:489-541`                                                                                                               |
| `skill path` 在 Windows 上输出 `\\?\G:\…`（`canonicalize`）                                                                                                         | `skill.rs:52, 68`；实测调试版 `nyanpasu-cli.exe skill path`                                                                                                                                                     |
| `install` 只在 macOS / AppImage 可用；Windows 由 NSIS 可选框决定是否加入 PATH，应用无法得知                                                                         | `app.rs:420-425`；`backend/tauri/src/adapters/cli_install.rs:57-66`；`backend/tauri/templates/installer.nsi:100, 460-473`                                                                                       |
| 应用运行 sidecar 的现成方式：`install_cli`（`system.os`，`system:write`，Desktop，`os_integration`）                                                                | `backend/tauri/src/ipc/system/os.rs:194-200`；`adapters/cli_install.rs:68-96`                                                                                                                                   |
| 参考文件权限名过时：`commands.md` 写 `read`、`proxy`、`system`、`sensitive_read`，CLI 实际检查 `system:read`、`settings:read`、`proxy:write`、`profile:read` 等     | `skills/nyanpasu-cli/references/commands.md:6-36`；`backend/nyanpasu-cli/src/commands.rs:191-416`                                                                                                               |
| MCP：CLI 内置 stdio MCP 已移除，计划由应用以 Streamable HTTP 提供                                                                                                   | `backend/nyanpasu-cli/src/lib.rs:21-24`                                                                                                                                                                         |
| “Clash › AI”页只在当前内核带技能时出现；“远程访问 › 命令行工具”只在 macOS / AppImage 渲染                                                                           | `settings/_modules/settings-navigate.tsx:107, 196`；`settings/nyanpasu/remote-access/_modules/command-line-tool.tsx:46`                                                                                         |

### 1.2 已定裁定（D-1 ~ D-11，2026-12-03，keiko msg#4422）

| 编号 | 裁定                                                                                                  |
| ---- | ----------------------------------------------------------------------------------------------------- |
| D-1  | “Clash › AI”并入集成页 AI 区，只在当前内核带技能时出现；删除原页面与导航项                            |
| D-2  | 本地套接字保持默认关闭；开关在集成页“命令行工具”第二行；技能已装但连接关闭时在 AI 区下方提示          |
| D-3  | “远程访问 › 命令行工具”卡片搬到集成页，远程访问页不再保留                                             |
| D-4  | HTTP 区放“Clash 内核 API”跳转行，只跳转到 Clash › 控制                                                |
| D-5  | Windows 未加入 PATH：说明行写原因，卡片给可复制的 PowerShell 命令（写入用户 PATH）；应用自己不改 PATH |
| D-6  | 已安装（链接或最新副本）只显示对勾；不做卸载与下拉菜单；冲突只在说明行写明，不覆盖                    |
| D-7  | Windows 先用目录联接，失败才复制；副本带标记，可检测过期并一键刷新；不做 `skill show`                 |
| D-8  | `/bridge/rpc` 调用示例收进对话框，HTTP 区一行“调用示例（实验性）”+“查看”                              |
| D-9  | MCP 在 AI 区写一行“规划中”，无控件                                                                    |
| D-10 | WebUI 保留“从这台设备连接”和“手动安装技能”两张命令卡                                                  |
| D-11 | 修正技能文案（权限名、页面位置）；一键安装的智能体固定为 claude / codex / agents                      |

### 1.3 目标、非目标与成功判据

目标：

- 默认安装的用户能在一个页面里打开命令行连接、看到 CLI 是否可用、给 Claude Code / Codex / 通用目录一键装上技能，并找到 HTTP 接入入口。
- 技能在 Windows 无开发者模式时也随应用更新；万一只能复制，页面能看出副本过期并一键刷新。
- 判断逻辑只有一处：CLI。应用只运行 CLI 并展示结果。

非目标：公开 HTTP 接口（稳定方法集、版本、OpenAPI）；应用侧 MCP；技能卸载；应用写 Windows PATH；扩展智能体列表；改变本地套接字默认值。

成功判据：

1. 全新安装（本地套接字关闭）的桌面应用打开“集成”页，打开开关后，`nyanpasu-cli --json status` 返回 0。
2. Windows 普通用户（无开发者模式）点“安装”后，`~/.claude/skills/nyanpasu-cli` 是目录联接；升级应用后无需操作即读到新内容。
3. 人为制造的过期副本在页面上显示“副本已过期”，点“刷新”后显示对勾。
4. 同名真实文件夹显示冲突且内容不变。
5. “Clash › AI”路由与导航项不存在；Meow 内核技能卡片出现在集成页。
6. WebUI 中集成页不显示任何写宿主机的控件，显示两张命令卡。
7. 所有前端任务附浅色 / 深色、桌面 / 360px 截图（`channel/frontend`）。

## 2. 架构与依赖方向

```text
设置 › 集成页（frontend/nyanpasu）
  ├─ @nyanpasu/query：useLocalSocket · useCliIntegration · useInstallAgentSkill · useInstallCli（已有）
  │     └─ @nyanpasu/rpc 生成的绑定
  │           ├─ set_remote_access / get_local_socket_status（已有，nyanpasu-rpc，remote.settings）
  │           │     └─ NyanpasuClient → 远程访问 actor → LocalSocketControl 端口（已有）
  │           └─ get_cli_integration / install_agent_skill（新增，tauri crate ipc::system::os，仅 Desktop）
  │                 └─ adapters/cli_install.rs：运行随包 sidecar
  │                       └─ nyanpasu-cli --json install --check · skill status · skill install（新增 / 扩展）
  └─ get_http_server_status · list_remote_access_tokens · useCoreAgentSkills（已有）
```

依赖规则：

- 不改 `nyanpasu-core`、`nyanpasu-rpc-protocol` 的依赖；新命令是 GUI crate 的桌面适配器，与 `install_cli` 同一先例（运行 sidecar 属于宿主集成，不属于应用领域）。
- 状态判断全部在 `nyanpasu-cli`；应用不重复实现路径、链接、摘要逻辑。唯一例外：macOS 上应用把 `on_path` 置为“未知”（§3.4），因为这是应用进程环境的事实。
- `nyanpasu-cli` 仍只依赖基础层 crate（`backend-packages.md`）；新增外部依赖：`sha2 0.10`、`dunce`（均已在 `Cargo.lock`），Windows 下 `junction`（新增，见 §3.3）。

## 3. CLI 设计（`backend/nyanpasu-cli`）

### 3.1 路径输出（G-4）

所有面向用户与 JSON 的路径经 `dunce::simplified` 输出，去掉 `\\?\`。`skill::locate` 仍可 `canonicalize` 用于比较，但返回给调用方前简化。`skill path`、`skill status`、`skill install --json`、`install --check` 一律适用。

### 3.2 技能摘要与副本标记

```rust
// skill.rs
/// The marker a copied skill folder carries, so that `install` recognises its own copy and
/// `status` can tell whether it still matches the bundled skill.
pub const COPY_MARKER: &str = ".nyanpasu-cli-skill.json";

#[derive(Debug, Serialize, Deserialize, PartialEq, Eq)]
pub struct CopyMarker {
    /// `sha256:<hex>` of the bundled folder the copy was made from.
    pub digest: String,
}

/// `sha256:<hex>` over every file below `folder` except the marker, in sorted relative-path
/// order: the path with `/` separators, a NUL, the bytes, a NUL.
pub fn digest(folder: &Path) -> io::Result<String>;
```

摘要只依赖内容，不依赖版本号或修改时间，所以同版本重新打包、不同版本内容相同都不会误报过期。

### 3.3 `skill install`（G-3）

```text
nyanpasu-cli [--json] skill install --agent <claude|codex|agents> [--force]
```

放置顺序：

| 平台    | 第一选择                       | 被拒时                   |
| ------- | ------------------------------ | ------------------------ |
| Unix    | 符号链接（不变）               | 报错（不变）             |
| Windows | 目录联接（`junction::create`） | 复制 + 写入 `CopyMarker` |

目标已存在时：

| 现有条目                             | 行为                                                 | `outcome`           |
| ------------------------------------ | ---------------------------------------------------- | ------------------- |
| 指向本技能的链接 / 联接              | 不动                                                 | `already_linked`    |
| 指向已不存在位置的链接               | 替换（现有行为，不需要 `--force`）                   | `linked`            |
| 指向别处的链接                       | 需要 `--force`，否则报错（现有行为）                 | `linked`            |
| 带 `CopyMarker` 的目录（自己的副本） | 删除后按放置顺序重来：能联接就改成联接，否则重新复制 | `linked` / `copied` |
| 其他文件或目录                       | 报错，永不覆盖（`--force` 也不覆盖）                 | —                   |

`--json` 输出一行：

```json
{
  "agent": "claude",
  "directory": "C:\\Users\\u\\.claude\\skills\\nyanpasu-cli",
  "outcome": "linked"
}
```

`outcome` 取 `linked`、`already_linked`、`copied`。非 JSON 文案保持现有句式，`copied` 改为说明“副本会在下次安装时刷新”。

`junction` crate：std 没有创建联接的 API。采用 crates.io 的 `junction`（只在 `cfg(windows)` 引入）。若评审不接受新依赖，改用 `windows-sys` 的 `DeviceIoControl(FSCTL_SET_REPARSE_POINT)` 自写约 60 行；行为不变。实现时用测试确认 std 的 `symlink_metadata().file_type().is_symlink()` 与 `read_link` 对联接成立（预期成立：联接是 name-surrogate 重解析点），否则 `place_link` 的“已链接”判断需补联接分支。

### 3.4 `install --check`（G-1）

```text
nyanpasu-cli --json install --check [--dir <DIR>]
```

只读，所有平台可用（今天的 `install` 在 Windows 直接返回 Unsupported，`--check` 不受此限）。输出：

```rust
#[derive(Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum CliPathState {
    /// The executable's own directory is on PATH (installer or package).
    OnPath,
    /// `<dir>/nyanpasu-cli` links to this executable (or, in an AppImage, to an up-to-date copy).
    Linked,
    /// The link or the AppImage copy belongs to an app that was moved or updated.
    Stale,
    /// Nothing is placed.
    NotInstalled,
    /// `<dir>/nyanpasu-cli` is a file or link this tool did not place.
    Conflict,
}

#[derive(Debug, Serialize)]
pub struct CliPathReport {
    pub executable: PathBuf,
    pub state: CliPathState,
    /// `<dir>/nyanpasu-cli`, on platforms that link.
    pub link: Option<PathBuf>,
    /// Whether the directory that makes it callable is on PATH as this process sees it.
    pub on_path: bool,
    /// A command the user can run to make it callable: on Windows the PowerShell line that
    /// appends the executable's directory to the user PATH; elsewhere the shell `export` line.
    pub path_command: Option<String>,
    /// Unix only: the elevated link for every user (the existing `system_command`).
    pub system_command: Option<String>,
}
```

判定：

- Windows：`OnPath` 当且仅当可执行文件目录出现在用户 PATH（`HKCU\Environment\Path`）、系统 PATH（`HKLM\SYSTEM\CurrentControlSet\Control\Session Manager\Environment\Path`，展开 `%VAR%`）或进程 PATH 中（不区分大小写，忽略末尾分隔符）；读注册表是为了不受应用启动后 PATH 变化的影响。否则 `NotInstalled`，`path_command` 为：

  ```powershell
  [Environment]::SetEnvironmentVariable('Path', [Environment]::GetEnvironmentVariable('Path', 'User') + ';C:\Program Files\Clash Nyanpasu', 'User')
  ```

  目录中的 `'` 写成 `''`。`windows-sys` 增加 `Win32_System_Registry` 特性。

- Linux deb / rpm：可执行文件在 `/usr/bin` 等 PATH 目录 → `OnPath`。
- macOS 与 AppImage：看 `<dir>/nyanpasu-cli`（默认 `~/.local/bin`）：链到本可执行文件（AppImage：链到稳定副本且副本摘要与当前可执行文件相同）→ `Linked`；链接悬空或 AppImage 副本内容不同 → `Stale`；不存在 → `NotInstalled`；其他 → `Conflict`。

应用适配器在 macOS 上把 `on_path` 改为 `null`：从访达启动的应用继承 launchd 的最小 PATH，不代表用户终端的 PATH。前端对 `null` 显示中性提示（“若终端提示找不到命令，把 ~/.local/bin 加入 PATH”）。

### 3.5 `skill status`（G-2）

```text
nyanpasu-cli --json skill status
```

```rust
#[derive(Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum AgentSkillState {
    NotInstalled,
    Linked,
    CopyCurrent,
    CopyStale,
    LinkedElsewhere,
    Dangling,
    Conflict,
}

#[derive(Debug, Serialize)]
pub struct AgentSkillReport {
    pub agent: Agent,             // serialised as "claude" | "codex" | "agents"
    pub directory: PathBuf,       // <agent dir>/nyanpasu-cli
    pub state: AgentSkillState,
}

#[derive(Debug, Serialize)]
pub struct SkillReport {
    pub skill: PathBuf,           // the folder agents link to
    pub digest: String,
    pub agents: Vec<AgentSkillReport>,  // always the three agents, in Agent order
}
```

判定顺序：不存在 → `NotInstalled`；链接（含联接）且指向 `skill` → `Linked`；链接但目标不存在 → `Dangling`；链接指向别处 → `LinkedElsewhere`；目录带 `CopyMarker` → 摘要相同 `CopyCurrent`，不同 `CopyStale`；其余 → `Conflict`。

AppImage：与 `skill path` 一样先把技能刷新到应用数据目录里的稳定副本（只写应用自己的目录，不写智能体目录），`skill` 指向稳定副本，因此已链接的智能体读到的总是当前版本。

### 3.6 状态到界面的映射

| `AgentSkillState`        | 说明行                                                | 右侧 | 点击后调用                                |
| ------------------------ | ----------------------------------------------------- | ---- | ----------------------------------------- |
| `NotInstalled`           | 未安装 · 将链接到 `~/.claude/skills`                  | 安装 | `install_agent_skill(agent, force=false)` |
| `Linked` / `CopyCurrent` | 已安装 · 随应用自动更新 / 已安装 · 副本与当前版本一致 | 对勾 | —                                         |
| `CopyStale`              | 副本已过期 · 来自旧版本应用                           | 刷新 | `install_agent_skill(agent, false)`       |
| `Dangling`               | 指向的应用位置已不存在                                | 修复 | `install_agent_skill(agent, false)`       |
| `LinkedElsewhere`        | 指向其他位置：`<target>`                              | 修复 | `install_agent_skill(agent, true)`        |
| `Conflict`               | 已存在同名文件夹，未改动                              | 无   | —                                         |

| `CliPathState`                      | 说明行                                     | 右侧 / 卡片                                                       |
| ----------------------------------- | ------------------------------------------ | ----------------------------------------------------------------- |
| `OnPath`                            | 已在 PATH · `<executable>`                 | 无                                                                |
| `Linked` + `on_path = true`         | 已链接到 `~/.local/bin`                    | 无                                                                |
| `Linked` + `on_path = false / null` | 已链接到 `~/.local/bin`                    | 卡片：PATH 提示（`path_command`）+ 全用户命令（`system_command`） |
| `NotInstalled`（macOS / AppImage）  | 未加入 PATH · 将链接到 `~/.local/bin`      | 安装（`install_cli`）                                             |
| `NotInstalled`（Windows）           | 未加入 PATH · 安装时未勾选该选项           | 卡片“加入 PATH”：`path_command`（D-5）                            |
| `Stale`                             | 链接来自旧版本应用                         | 重新安装（`install_cli`，强制替换由 CLI 现有规则处理）            |
| `Conflict`                          | `~/.local/bin/nyanpasu-cli` 已存在，未改动 | 无                                                                |

## 4. 应用侧（`backend/tauri`，仅桌面）

### 4.1 适配器 `adapters/cli_install.rs`

- 把私有 `run(cli)` 泛化为 `run<T: DeserializeOwned>(cli, args: &[&str]) -> Result<T, …>`，保留 ETXTBSY 重试与 stderr 处理；`install_cli` 改为调用它。
- 新增：

```rust
#[derive(Debug, Serialize, Deserialize, specta::Type)]
pub struct CliIntegration {
    pub cli: CliPathReport,      // mirror of the CLI JSON, Deserialize + specta::Type
    pub skill: SkillReport,
}

pub async fn cli_integration(paths: &PathResolver) -> Result<CliIntegration, InstallCliError>;
pub async fn install_agent_skill(
    paths: &PathResolver,
    agent: SkillAgent,
    force: bool,
) -> Result<AgentSkillInstallation, InstallCliError>;
```

- `cli_integration` 用 `tokio::join!` 同时运行 `--json install --check` 与 `--json skill status`；macOS 下把 `cli.on_path` 置为 `None`（字段类型 `Option<bool>`）。
- 镜像类型放在本模块，字段名与 CLI 的 JSON 一致，并用 fake sidecar 测试（沿用 `tests::fake_cli`）锁定格式；不在 GUI crate 依赖 `nyanpasu-cli` crate。
- 错误：`Refused { message }` 原样带出 CLI 的 stderr（如冲突路径）；前端显示在对应行的说明里。

### 4.2 命令 `ipc/system/os.rs`

```rust
/// What the bundled CLI reports about itself and the agent skill. The paths are on this
/// computer, so only the desktop asks.
#[nyanpasu_rpc::rpc(query, capabilities(os_integration), expose = [], sensitive)]
#[tauri::command]
#[specta::specta]
pub async fn get_cli_integration(paths: State<'_, PathResolver>) -> Result<CliIntegration> {
    cli_install::cli_integration(&paths).await.map_err(IpcError::unknown)
}

/// Links (or, where links are refused, copies) the agent skill into one agent's folder.
#[nyanpasu_rpc::rpc(capabilities(os_integration), expose = [])]
#[tauri::command]
#[specta::specta]
pub async fn install_agent_skill(
    paths: State<'_, PathResolver>,
    agent: SkillAgent,
    force: bool,
) -> Result<AgentSkillInstallation> {
    cli_install::install_agent_skill(&paths, agent, force)
        .await
        .map_err(IpcError::unknown)
}
```

- 两者位于 `system.os` 命名空间：查询为 `system:read`，变更为 `system:write`，目标仅 Desktop，与 `install_cli` 一致。
- 在 `specta_export.rs` 中 `get_cli_integration` 登记为 query、`install_agent_skill` 登记为 mutation。
- 重新生成：资源表（`export_rpc_resource_table`）、能力清单（`export_capability_inventory`）、权限基线（新增两行，属于预期变化）、三份前端绑定（`export_typescript_bindings`）。

## 5. 前端设计（`frontend/`）

### 5.1 路由、导航与搬迁

- 新路由 `frontend/nyanpasu/src/pages/(main)/main/settings/nyanpasu/integrations/index.tsx`，crumb 标题 `m.settings_label_integrations()`。
- `settings-navigate.tsx`：在“远程访问”之后加“集成”（图标 `material-symbols/hub-rounded`，颜色 `blue`，说明“命令行、AI 智能体与 HTTP 接口”），不加权限门（WebUI 也显示，见 §5.5）；删除 AI 导航项及其 `useCoreAgentSkillsSummary` 调用。
- 删除 `settings/clash/ai/`；`core-agent-skill-card.tsx` 用 `git mv` 移到 `integrations/_modules/`。
- `remote-access/_modules/command-line-tool.tsx` 移到 `integrations/_modules/`，拆成 `cli-tool-item.tsx`（行）与 `cli-path-card.tsx`（PATH / 全用户命令卡片），`remote-access/index.tsx` 去掉引用。
- 迁移测试：`core-agent-skill-card.browser.test.tsx`、`core-agent-skills-page.browser.test.tsx`、`command-line-tool.browser.test.tsx`、`settings-navigate.browser.test.tsx` 随之更新。
- 运行 `pnpm generate:data-slots`，路由树由 TanStack 生成器更新。

### 5.2 页面组成

```tsx
// integrations/index.tsx（示意）
export const Route = createFileRoute(
  '/(main)/main/settings/nyanpasu/integrations/',
)({
  component: RouteComponent,
  staticData: { crumb: { title: () => m.settings_label_integrations() } },
})

function RouteComponent() {
  const isDesktop = useMatchesPlatform({ surface: 'desktop' })

  return (
    <>
      <PageTitle />
      <div className="space-y-4 px-4 pb-4">
        {isDesktop ? <CliSection /> : <RemoteConnectSection />}
        {isDesktop ? <AgentSection /> : <ManualSkillSection />}
        <HttpSection />
      </div>
    </>
  )
}
```

| 文件（`integrations/_modules/`） | 内容                                                                                                                                                     |
| -------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `cli-section.tsx`                | `ItemSection` “命令行工具”：`ItemGroup`（`CliToolItem`、`LocalSocketSwitch`）+ `CliPathCard` + `CliQuickstartCard`                                       |
| `cli-tool-item.tsx`              | nyanpasu-cli 行；按 `CliPathState` 早返回各状态，右侧最多一个按钮                                                                                        |
| `cli-path-card.tsx`              | Windows 的“加入 PATH”卡片，或 Unix 的 PATH 提示 + 全用户命令                                                                                             |
| `local-socket-switch.tsx`        | `ItemSwitch`；`RequireCapability permission="remote:write"`；说明行按开 / 关 / 故障                                                                      |
| `cli-quickstart-card.tsx`        | 常用命令卡片 + 复制                                                                                                                                      |
| `agent-section.tsx`              | `ItemSection` “AI 智能体”：说明、`ItemGroup`（三个 `AgentSkillItem`）、`AgentPromptCard`、`CoreAgentSkillCard`（当前内核带技能时）、MCP 行、连接关闭提示 |
| `agent-skill-item.tsx`           | 一行一个智能体；`AgentSkillState` → 说明 / 按钮，按 §3.6 早返回                                                                                          |
| `agent-prompt-card.tsx`          | 提示语（含 `skill` 路径）+ 复制                                                                                                                          |
| `http-section.tsx`               | `ItemSection` “HTTP 接口”：HTTP 服务、访问令牌（仅桌面）、调用示例（服务运行时）、Clash 内核 API；下方“公开接口尚未提供”说明                             |
| `rpc-example-dialog.tsx`         | D-8 对话框：curl 调用 `rpc_describe`，地址取 `status.url`；HTTPS 时附 `--cacert` 说明                                                                    |
| `remote-connect-section.tsx`     | WebUI：“从这台设备连接”命令卡（`context add`，地址取 `window.location.origin`，指纹取 `status.tls`）                                                     |
| `manual-skill-section.tsx`       | WebUI：“手动安装技能”命令卡 + MCP 行                                                                                                                     |

规则（`typescript.md`、gallery 规范）：每个 `Item` 一行标题 + 一行说明；`ItemGroup` 不用分隔线；多行内容用卡片；JSX 不嵌套三元，状态分支拆子组件并早返回；复制按钮复用现有 `writeClipboardText` + `message` 模式，先在 `@nyanpasu/ui` 查找可复用的复制控件。

### 5.3 查询层（`frontend/query/src`）

- `hooks/use-remote-access.ts` 增加：

```ts
/** The local socket's status and its switch. The command replaces the whole section, so the
 *  switch is merged into the committed one, like the HTTP patch above. */
export function useLocalSocket() {
  // status: api.queries.getLocalSocketStatus(), refetchInterval 2000 like the HTTP status
  // setEnabled: invokeMutation(api.mutations.setRemoteAccess(),
  //   { config: { ...current, local_socket: { enabled } } })
  // onSuccess: invalidate local socket status, getAppSettings, getAppConfig
}
```

- 新文件 `hooks/use-cli-integration.ts`：`useCliIntegration({ enabled })`（`getCliIntegration`，窗口重新聚焦时刷新）；`useInstallAgentSkill()`（成功后失效 `getCliIntegration`）。`useInstallCli` 成功后同样失效 `getCliIntegration`。

### 5.4 i18n

- 新键前缀 `settings_integrations_*`，六个语言文件（en、ja、ko、ru、zh-cn、zh-tw）同步；`settings_ai_*` 改名为 `settings_integrations_core_skill_*`，`settings_remote_access_cli_*` 改名为 `settings_integrations_cli_*`，删除不再使用的键。
- 中文文案以 doc#46 v3 的模拟为准。

### 5.5 权限与 WebUI

| 内容                                | 条件                                                     |
| ----------------------------------- | -------------------------------------------------------- |
| CLI 行、PATH 卡片、智能体行、提示语 | 桌面 + `system:read`；按钮需要 `system:write`            |
| 本地套接字开关                      | 桌面 + `remote:write`                                    |
| Meow 内核技能卡片                   | 桌面 + `system:read` + 当前内核带技能                    |
| HTTP 服务行、调用示例               | `system:read`（`get_http_server_status` 在 HTTP 上可用） |
| 访问令牌行                          | 桌面 + `remote:read`（该命令不经 HTTP 提供）             |
| Clash 内核 API 行                   | `settings:read`（与 Clash › 控制页一致）                 |
| WebUI 命令卡                        | 非桌面                                                   |

## 6. 行为变化

- 新增设置页“集成”；“Clash › AI”页与“远程访问 › 命令行工具”卡片消失（内容在集成页）。
- `skill path` 等输出不再带 `\\?\`。
- Windows `skill install` 默认建目录联接；副本带 `.nyanpasu-cli-skill.json`，可被同一命令刷新。
- 新增 `install --check`、`skill status`、`skill install --json`。
- 技能参考文件权限名改为新写法；`troubleshooting.md` 指向集成页。
- 本地套接字默认值不变。

## 7. 测试

| 层         | 测试                                                                                                                                                                                                                                                                                                                                       |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| CLI 单元   | `digest` 对顺序与分隔符稳定、忽略标记；`status` 七种状态（临时目录 + 链接 / 目录 / 标记构造）；`install` 的放置表（含“自己的副本被刷新”“他人目录永不覆盖”）；Windows 联接创建与识别（`cfg(windows)`）；`install --check` 的 Windows PATH 匹配（注入 PATH 字符串，不读真实注册表）、Unix 链接判定；路径无 `\\?\`；PowerShell 命令的引号转义 |
| CLI 进程   | `tests/process.rs` 风格：`--json skill status`、`--json skill install`、`--json install --check` 的输出格式                                                                                                                                                                                                                                |
| 技能文案   | 现有 `skill.rs` 测试（每条命令可被 clap 解析）继续通过；新增：`commands.md` 每行的权限与 `commands.rs` 的 `Permission` 一致                                                                                                                                                                                                                |
| 应用适配器 | fake sidecar 锁定 JSON 镜像；macOS `on_path` 置空                                                                                                                                                                                                                                                                                          |
| RPC        | 资源表新鲜度、能力清单、权限基线（只新增两行）、绑定导出                                                                                                                                                                                                                                                                                   |
| 前端       | browser 测试：开关调用 `setRemoteAccess` 且只改 `local_socket`；每种 `AgentSkillState` / `CliPathState` 的说明与按钮；对话框内容；WebUI 隐藏写操作；导航不含 AI 项                                                                                                                                                                         |
| 人工       | 截图（§1.3 第 7 条）；Windows 无开发者模式实机安装与升级；curl 示例实测（含 Host / Origin 校验）                                                                                                                                                                                                                                           |

不读写真实 `~/.claude`、`~/.codex`、`~/.agents`：测试一律用 `Services` 注入的临时 home。

## 8. 不采纳的做法

| 做法                                  | 原因                                                      |
| ------------------------------------- | --------------------------------------------------------- |
| 应用内直接实现链接 / 摘要 / PATH 检查 | 与 CLI 重复两份逻辑，且 CLI 单独使用时也需要              |
| `skill status` 放进 `nyanpasu-core`   | 这是宿主文件系统集成，不是应用领域；core 不应运行 sidecar |
| 用版本号判断副本过期                  | 同版本重新打包或内容不变时误报；摘要更准                  |
| Windows 写 PATH 的按钮                | D-5                                                       |
| 卸载、下拉菜单                        | D-6                                                       |
| `skill show` 指路条                   | D-7                                                       |
| 保留“Clash › AI”页                    | D-1                                                       |

## 9. 局限与未验证项

- 未构建、未运行应用；联接在 std 中被视为链接的结论需在 T3 用测试确认。
- macOS 应用进程 PATH 的结论是通行行为，未在本机 macOS 核对。
- curl 示例与 Host / Origin 校验未实测，留给 T10。
- `junction` crate 是新依赖，评审可改为自写（§3.3）。
