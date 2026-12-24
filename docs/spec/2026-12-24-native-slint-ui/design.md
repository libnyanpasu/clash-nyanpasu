# 原生 Slint UI：组件库、悬浮窗、托盘菜单与独立窗口

**日期：** 2026-12-24
**状态：** r2，已按 Neon 评审修订（§11）。
**基线：** `main` @ `beddab478`（已含 `nyanpasu-color`、`nyanpasu-theme`，#7088）。
**设计稿：** 私有画布；本文 §3–§7 记录实施所需的全部尺寸和行为，不依赖画布。

## 1. 目标与非目标

目标：

- 新增本仓库内的 M3E Slint 组件库，只做用到的部分，带 gallery 和离屏渲染测试。
- 悬浮窗支持三种样式（A 数字、B 曲线、C 状态上色），各有大小两种尺寸，由用户选择；增加右键菜单与点击反馈；跟随应用主题。
- 托盘菜单新增第三种模式：独立进程的 Slint 菜单，子菜单层叠展开。现有系统原生菜单和 WebView 菜单保留，默认值不变。
- 快捷键结果 Toast；启动期“存储位置不可用”对话框改用同一套界面。
- 崩溃报告、启动失败、数据迁移三个窗口换成 M3E 外观。

非目标：

- 前端的主题生成迁移（分支 `feat/theme-backend-generation` 负责）。本文只消费 `nyanpasu_theme::ThemeOptions` 与 `generate`。
- 替换 WebView 托盘菜单、主窗口使用 Slint。
- Wayland 下的 Slint 托盘菜单、悬浮窗右键菜单和 Toast（§8）。
- 悬浮窗位置持久化（现状没有，另议）。

## 2. 用户已定的决策

| 编号 | 决策                                                                                            |
| ---- | ----------------------------------------------------------------------------------------------- |
| D-1  | 三种悬浮窗样式都做，用户可选                                                                    |
| D-2  | 托盘菜单进程常驻还是用完退出由用户选，方式与 WebView 窗口相同                                   |
| D-3  | 暂不替换 WebView 托盘菜单                                                                       |
| D-4  | 组件库放在 [nyanpasu-slint](https://github.com/libnyanpasu/nyanpasu-slint) 仓库，供其他项目共用 |
| D-5  | 子菜单按原生菜单的方式层叠展开，不做页面切换和返回按钮                                          |

D-2 的落地：现有设置 `window_close.tray_menu`（`inherit` / `destroy` / `hide`）已经表达“托盘菜单关闭后销毁还是保留”。Slint 模式沿用它，不加新设置：`destroy` 时菜单关闭后进程退出，`hide` 时进程保留、下次直接显示。和 WebView 一样，`hide` 只在第一次打开后生效，启动时不预热。

## 3. crate 划分

| crate                                      | 内容                                                                                                              | 依赖规则                                                 |
| ------------------------------------------ | ----------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------- |
| `nyanpasu-material`（nyanpasu-slint 仓库） | `.slint` 组件库（主题 token、组件、菜单窗口）、平台选择、CJK 字体回退、主题到 token 的转换、弹出位置计算、gallery | 只可依赖 `nyanpasu-theme`、`nyanpasu-color`              |
| `backend/nyanpasu-shell-ui`（新）          | 托盘菜单与 Toast 的进程、对话框窗口，及其 IPC 消息（`protocol` 模块）                                             | 可依赖 `nyanpasu-material`、`local-channel`、theme/color |
| `backend/nyanpasu-widget`                  | 悬浮窗进程，改用 `nyanpasu-material`                                                                              | 同上，加 `widget-protocol`                               |
| `backend/nyanpasu-widget-protocol`         | 新增样式、主题、状态与反向消息；仍然不含渲染                                                                      | `ipc` feature 下新增 `nyanpasu-theme`                    |
| `backend/nyanpasu-crash-reporter`          | 三个窗口换用 `nyanpasu-material`                                                                                  | 新增 `nyanpasu-material`                                 |

- `nyanpasu-shell-ui` 加入 `backend-boundaries.ts` 的 `GUI` 列表，中立 crate 不得依赖，它的依赖规则也写成对应的 `DEPENDENCY_RULES`；`nyanpasu-material` 依赖 `slint`，已被 `GUI` 列表拦下。`nyanpasu-config` 只用 `widget-protocol` 的默认 feature，因此其依赖闭包不增加 `nyanpasu-theme`。`shell-ui` 的协议没有中立消费者，所以不拆协议 crate。
- `.slint` 库按 `nyanpasu-slint` 的做法用 `links` 元数据导出项目文件，消费方以 `@nyanpasu-material` 导入。每个消费方各自编译所用组件。
- Slint 与 `i-slint-backend-winit` 固定 `=1.19.0`，直接使用 winit 后端，理由同悬浮窗的 `DESIGN.md`。

### 3.1 主题

宿主只传 `nyanpasu_theme::Appearance`：`ThemeOptions`（四个值）加 `AppearanceMode`（system/light/dark），子进程用 `nyanpasu_theme::generate` 算出 light/dark 两套颜色写入 Slint 的 `Theme` global。`system` 时由子进程按 `Palette.color-scheme` 选择，系统切换深浅色不经过宿主。

- `theme_color` 为空时宿主读取系统强调色，读不到用 `DEFAULT_SOURCE`；与前端规则相同。强调色在进程启动和主题设置变化时读取；悬浮窗跟随强调色时，宿主每 5 秒重读一次，与前端相同。
- 三个错误窗口可能在设置不可读时出现，使用 `ThemeOptions::default()`，不尝试读取设置。
- token：`surface`（`surface-container-high`）、`on-surface`、`on-surface-variant`、`outline-variant`、`primary`、`on-primary`、`primary-container`、`on-primary-container`、`secondary-container`、`on-secondary-container`、`tertiary`、`on-tertiary`、`error`、`on-error`、`error-container`、`on-error-container`、`inverse-surface`、`inverse-on-surface`。悬浮窗表面：深色 `surface-container`，浅色 `surface-container-lowest`，与卡片一致。
- 不使用阴影和模糊：层级用色阶加 1px `outline-variant` 描边表达，软件渲染成本低。

### 3.2 组件

`Theme`、`Button`（filled / tonal / text / error）、`IconButton`、`Segmented`、`ToggleTile`、`MenuPanel`、`MenuRow`、`Progress`、`StepMark`、`StatusShape`、`Toast`、`Icon`。`LogView` 继续用 `nyanpasu-slint` 的，卡片外观由外层提供。

共同要求：正文不小于 10px；数字与单位分开排版；每个可点击组件有 `accessible-role`、`accessible-label` 和默认动作，键盘焦点可见；悬停 8%、按下 12% 状态层；动画遵守系统的减少动态设置（Slint 1.19 只在 Windows 读取）。不启用 winit 后端的 `accessibility` feature：它会在 Windows 拉起 UIA 线程，与悬浮窗的资源目标冲突；语义属性仍然写全，以便日后启用。

## 4. 悬浮窗

### 4.1 设置

- `network_statistic_widget` 的存储格式不变。
- 新增 `network_statistic_widget_style: numbers | curve | tinted`，`#[serde(default)]`，默认 `numbers`。它是普通偏好项，进入 `ApplicationPreferencesPatch`。
- 设置页在尺寸选择下方显示样式选择，仅在启用时显示。

尺寸和样式都通过消息在进程内切换，不重启进程，窗口保持原位置。因此副作用的期望值从 `NetworkStatisticWidgetConfig` 变为 `WidgetDesired::{ Disabled, Enabled { variant, style } }`，因此关闭时改样式不触发副作用；进程已运行时控制器发送 `UpdateLayout`，发送失败则重新启动进程。

### 4.2 尺寸（逻辑像素）

| 样式 | 大                                                                                                                                                                                | 小                                        |
| ---- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------- |
| A    | 236×60，圆角 16；猫高 34；两列各宽 80：箭头 12、速度 17px/600、单位 10px，下方总量 10px                                                                                           | 104×36，圆角 12；猫高 22；上下行两行 11px |
| B    | 212×92，圆角 20；下载 24px，第二行上传 12px 与下载总量 10px；猫高 38 在右上；底部 28px 填充平滑曲线                                                                               | 116×38，圆角 12；只显示下载与迷你曲线     |
| C    | 220×64，圆角 20；两行，速度 15px、总量 10px；猫高 56，从右下角露出。未代理时为中性表面，系统代理开启为 `primary` 实色，TUN 开启为 `tertiary` 实色，两者都开时按 TUN（与托盘一致） | 182×28 胶囊；猫高 18；上下行同一行        |

- 速度和总量显示三位有效数字（`345.68 kB/s` → `346 kB/s`，`12.3 MB/s`，`1.23 GB`），最宽值必须能完整显示，由渲染测试保证。
- B 的曲线：进程保存最近 60 个下载采样，归一化到窗口内最大值（下限 64 kB/s，避免空闲噪声放大），用 `Path` 绘制。曲线不含任何文字信息，数值已在上方给出。
- 猫为没有底盘的剪影，按 §3.1 的明暗选择白色或深色脸；系统代理与 TUN 时按现有 `follow_state` 设置换色。自定义图片裁成圆形。在 C 的实色表面上，内置猫使用 `on-primary` / `on-tertiary` 对应的单色剪影，保证对比度。

### 4.3 交互

- 左键单击：打开主窗口。按下后移动超过阈值即为拖动窗口，不触发单击。
- 右键：打开右键菜单（宽 196，按语言加宽，最多 300；圆角 20，行高 36）：
  1. 打开主界面
  2. 系统代理 ✓、TUN 模式 ✓、模式分段（规则 / 全局 / 直连）
  3. 切换为简洁 / 切换为详细、悬浮窗设置、隐藏悬浮窗
- 反馈：悬停状态层；按下时从指针位置扩散 M3E 涟漪（`nyanpasu-material` 的 `ripple` feature）、圆角 20→14、猫下沉 7px 后弹回；开启成功时从猫的位置填充一次主色后褪去；关闭时淡出；失败时文字变 `error` 显示 4 s，并提示“点击查看原因”，此时单击打开主窗口。
- 菜单命令发出后立即关闭菜单；开关和模式保持菜单打开，等待宿主回传的新状态，不乐观更新。

### 4.4 协议

应用 → 悬浮窗：`Stop`、`UpdateStatistic`、`UpdateLogo`（保持原有编号），追加 `Init(WidgetInit { layout, appearance, state, text, logo })`、`UpdateLayout`、`UpdateAppearance`、`UpdateState(WidgetProxyState)`、`UpdateText(WidgetText)`、`ActionFailed(String)`。

悬浮窗 → 应用：`WidgetEvent::{ OpenMainWindow, OpenWidgetSettings, Hide, SetVariant(variant), ToggleSystemProxy, ToggleTunMode, SetMode(mode) }`。

- `Init` 是握手后的第一条消息，一次给全；窗口收到它才显示，事件循环用 `run_event_loop_until_quit`，因此不会先闪默认样式。
- 界面文字由宿主按应用语言翻译后发送，子进程没有自己的语言包；切换语言时发送 `UpdateText`。
- 子进程的 Slint 回调只写入进程内队列，由独立线程阻塞发送，界面线程不等管道。
- 宿主为每个实例启动一个读取反向事件的任务，随该实例停止而结束，旧实例的事件不会作用到新实例。
- `ProxyState` 不受 `follow_state` 影响：样式 C 和右键菜单总要知道真实状态，图标换色仍按 `follow_state`。

## 5. 托盘菜单

### 5.1 模式

`TrayMenuMode` 增加 `slint`。点击托盘的行为与 `webview` 相同：右键打开菜单，左键按 `tray_left_click_action`。`Slint` 在 Wayland 会话下按 `native` 处理（§8），判断只在托盘适配器一处做，设置值不改写。

降级说明：旧版本读不懂 `slint`，从选了该模式的新版本降级会遇到配置错误。这与本仓库此前新增枚举值的情况相同，不做兼容。

### 5.2 结构

- 根菜单宽 272、圆角 20、行高 36。子菜单宽 224，短列表 176。标签更长的语言按估算的文字宽度加宽，最多 384。
- 根菜单顶部：系统代理、TUN 两个开关磁贴（Linux 且内核支持时，下面另有一行透明代理开关），模式分段控件。
- 行：选择代理（右侧显示当前节点）› ｜ 复制环境变量 ›、打开目录 ›、重启 › ｜ 显示 Clash Nyanpasu、退出。
- 选择代理 → 代理组（当前节点、固定标记）→ 节点列表。节点列表顶部是“延迟测试”和“恢复自动”（仅可用时），之后每行有选中标记、名称、延迟。延迟颜色：≤100 正常、≤300 警告、其余 `error`；失败显示“超时”；未测试显示闪电图标。
- 组的范围、排序和隐藏规则复用托盘现有的 `to_tray_proxies`，与系统原生菜单一致（全局模式为 GLOBAL 加其他组）。直连模式显示说明文字。节点延迟按 `group.delay_key` 从代理快照读取。
- 复制环境变量列出 Shell / Cmd / Pwsh，三项在所有平台都可用，与 WebView 菜单一致。

### 5.3 层叠行为

每一级是单独的无边框置顶窗口（winit 后端的 Slint 弹出层会被裁剪在窗口内）。规则写成不含 Slint 的纯状态机 `cascade`，输入指针、按键和计时，输出打开、关闭、激活：

1. 悬停可展开行 200 ms 后展开；单击立即展开；展开期间父级行保持高亮。
2. 指针斜向移向已展开的子菜单时，经过其他行不切换，宽限 260 ms；到期仍停在其他行则切换。
3. ↑↓ 移动，跳过分隔线和禁用行；→ 或 Enter 进入；← 或 Esc 关闭当前级；在根级按 Esc 关闭菜单。
4. 执行命令、选中节点后关闭整个菜单；开关、模式、延迟测试保持打开。
5. 子菜单顶部与父级行对齐；右侧放不下翻到左侧；下方放不下向上移；高度超过工作区时滚动，打开时滚到当前节点。
6. 任何一级窗口的按键都转交同一个状态机，由高亮决定作用在哪一级，与系统焦点在哪个窗口无关。关闭子级之前先激活父级。
7. 收到过一次获得焦点之后，本进程的菜单窗口全部失焦超过 50 ms 即关闭菜单（X11 会把失焦和聚焦分开送达）。从未获得焦点时，指针离开菜单 2 s 后关闭，避免菜单卡在屏幕上。
8. 失败不弹窗：在出错的那一级底部显示一行 `error` 文字。

根菜单位置沿用 WebView 菜单的规则（光标处、工作区内、8px 边距）。计算函数在 `nyanpasu_material::placement`，两处共用同一算法的测试用例，但不改动 WebView 的实现。

### 5.4 进程与所有权

新增子命令 `shell-ui`，托盘菜单和 Toast 共用一个进程。宿主侧 `backend/tauri/src/desktop/shell_ui/`：

- `ShellUiActor`（ractor）唯一拥有进程和通道；`ShellUiClient` 提供 `show_tray_menu(anchor)`、`show_toast(toast)`。进程意外退出后，下一次显示会重新启动它。
- 依赖经端口注入：`ShellUiHost`（启动进程与握手）、`TrayMenuSource`（菜单内容）、`TrayMenuCommands`（执行命令）。测试使用假实现。
- 菜单内容是 `nyanpasu-material` 的通用 `MenuPage`（行、磁贴、分段、子菜单，各带一个宿主定义的 id），由宿主的纯函数从 `TrayView`、代理快照、排序和文字构建；子进程只回传被选中的 id，不理解业务。显示期间内容变化时发送整份新模型，子进程按 id 保留已展开的层级；关闭时不推送。
- 光标位置、所在显示器的工作区和缩放由宿主用 Tauri 查询，随显示消息传入：winit 没有工作区接口。悬浮窗右键菜单在 Windows 用 `GetMonitorInfoW`，其他平台用整个显示器。
- `TrayMenuCommands` 是返回 `Result` 的领域动作，直接调用 `NyanpasuClient`，不复用吞掉错误的 `on_menu_item_event`。命令在受跟踪的后台任务里执行，结果以消息送回 actor，邮箱从不等待命令。
- 每次显示带递增的编号，`Hidden(编号)` 只在编号匹配当前显示时生效。只有宿主决定何时发 `Stop`，子进程不自行退出，因此不会有消息写进即将退出的进程。
- 启动加握手有 10 s 上限。启动失败时记录错误并以系统通知告知用户；系统原生菜单要在点击前挂好，不能临时代替。进程退出由监视任务报告给 actor。
- 焦点：Windows 要求前台进程授权，宿主拿到 PID 后立即 `AllowSetForegroundWindow`，每次显示前再授权一次；子进程直接调用 `SetForegroundWindow`，因为 winit 的 `focus_window` 会注入 Alt 按键。macOS 关闭“启动即激活”，只在显示菜单时激活。
- 生命周期：`destroy` 时，菜单和 Toast 都隐藏 5 s 后停止进程，连续的快捷键不必每次冷启动；`hide` 时保留；设置从 `hide` 改为 `destroy` 时，空闲进程同样停止。应用退出时先发 `Stop`，超时后结束进程，规则与 `WidgetManager` 相同。

启动耗时：按悬浮窗实测，Windows 从启动到握手约 385 ms。`destroy` 模式每次打开都有这段等待，设置页的说明文字要写明这个取舍。

## 6. Toast

快捷键触发且主窗口不在前台时，在光标所在显示器底部居中显示高 56 的胶囊，2 s 后消失，连续触发时原地更新。内容是实际结果：系统代理、TUN、透明代理已开启 / 已关闭，切换到某模式，或失败原因。读取提交后的状态，不从动作推断；副作用降级时（设置已保存但系统代理或 TUN 没有生效）显示与菜单相同的一句失败说明，技术原因写入日志。

新增设置 `hotkey_toast: bool`，缺省为 `true`（具名默认函数），属于普通偏好项，位于快捷键设置页。打开或关闭主窗口的快捷键没有 Toast。Toast 窗口不抢焦点（Windows 加 `WS_EX_NOACTIVATE`，macOS 不激活进程）；托盘菜单打开时不显示 Toast。不做指针穿透：winit 在 Windows 的实现会让 softbuffer 的窗口不可见。

## 7. 对话框与错误窗口

- 对话框宽 400，用系统标题栏的普通窗口并留在任务栏：它出现时应用还没有别的窗口，无边框窗口容易被盖住后找不回来。目前只有一个：存储位置不可用（退出 / 重试）。（“授予内核权限”只剩未使用的翻译，没有这个对话框。）以子命令 `native-dialog` 运行，它必须在 `lib::run()` 探测存储路径之前分发，否则子进程会再次遇到同一个错误并无限启动自己。stdin 收 JSON，stdout 回 JSON：`"confirmed"` 或 `"dismissed"`，关闭窗口等于后者。启动、解析或回传失败时回退到现有的 `rfd`，因此最坏情况等于现状。
- 崩溃报告 720×620、启动失败 760×620、数据迁移 600×520：只换外观与控件，不改 `lib.rs` 的公开接口、动作、键盘行为和字体回退。

## 8. 平台边界

| 平台           | 悬浮窗右键菜单 | Slint 托盘菜单     | Toast  |
| -------------- | -------------- | ------------------ | ------ |
| Windows、macOS | 有             | 有                 | 有     |
| Linux X11      | 有             | 有                 | 有     |
| Linux Wayland  | 无             | 回退到系统原生菜单 | 不显示 |

Wayland 的 `xdg_toplevel` 不能自定位也不能置顶，菜单会出现在合成器决定的位置。设置页在 Linux 上说明这一点。X11 需要合成器才有透明圆角，与现有悬浮窗相同。Linux 托盘使用 `linux-ksni`，它不产生右键事件，打开菜单的方式与 WebView 模式相同，受同样的限制。

## 9. 测试

- 纯逻辑：`cascade`、`placement`、格式化、曲线归一化、`MenuModel` 构建、主题转换，用普通值测试。
- 渲染：每个窗口用软件渲染器离屏渲染 light/dark × 100/150/200%，断言角落透明、文字完整、颜色取自主题；菜单和对话框另外覆盖中日韩文字。
- 协议：消息的 postcard 布局、原有编号不变、旧配置缺少新字段时可以解码。
- 所有权：用假 `ShellUiHost` 测试启动失败、意外退出后重启、`destroy` / `hide`、退出时回收。
- 开发机没有图形会话，也没有 Xvfb。真实窗口的焦点、透明、动画手感，以及 Windows 和 macOS 行为无法在此验证，交付时列为待人工验证项，不写成已验证。

## 10. 文档

更新 `backend-packages.md`、`design-language.md`（原生窗口一节）、悬浮窗 `DESIGN.md`。文档站受影响的页面：`integrations/desktop-efficiency` 与 `integrations/theme-and-css` 的中英文版。

## 11. 评审记录

r1 由 Gemini Neon 评审，提出 9 个阻塞问题和 4 条建议，逐条核对源码后全部采纳，仅两处取舍不同：

- 子菜单不强制“根窗口独占焦点”，改为所有层级把按键交给同一状态机，效果相同而不需要各平台的非激活窗口代码。
- 悬浮窗的点击动画按设计稿保留；它们只在交互时运行，空闲时没有重绘。

整体评审（Neon 与 Carbon，全部阶段完成后）确认并修正：

- Slint 在 `show()` 之后才让 winit 创建窗口，因此激活、禁止激活和映射后重新定位改为在窗口收到第一个事件时执行。这部分只在真实窗口上起作用，离屏测试覆盖不到。
- 指针移动不再比较和复制整个菜单；页面用 `Rc` 共享，位置没变就不再请求系统移动窗口。
- 指针离开一行即取消该行等待中的展开；已有下级展开时按 → 不再跳到下一行；方向键跳过禁用的磁贴。
- 标签较长的语言按估算宽度加宽菜单；图片图标在首次得知缩放后重新绘制；独立窗口按界面语言选择汉字字形。
- 未采纳：数据迁移窗口按 Esc 取消（§7 不改键盘行为，误触会中断搬迁）；内核停止时开启 TUN 仍提示“已开启”，与应用内开关显示的设置状态一致。
