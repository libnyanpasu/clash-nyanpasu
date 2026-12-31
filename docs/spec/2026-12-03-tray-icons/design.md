# 跨平台托盘图标体系、SVG 资产管线与左键交互设计（`docs/spec/2026-12-03-tray-icons/design.md`）

**日期：** 2026-12-03

**状态：** 设计稿 r1，已批准实施；七项产品/UX 裁定已定（D-1 ~ D-7，2026-12-03），§10 的 Q-1 ~ Q-4 均按推荐方案 A 确认（Q-3 色值 `#283593`，a632079 msg#3881，2026-12-03）。

**修订（2026-12-03，a632079）：** 实施后三处改判，原决定保留并标为「已被取代」：

- **Q-4 / D-2**（msg#4150）：不再删除 `enable_macos_colored_icons`，保留为不生效字段（无代码读取），注释注明为日后可能的模板图样式预留，因此无需迁移。见 §10 Q-4 与 §5.2 字段表。
- **托盘猫尺寸**（msg#4146）：原定内容高 `168 px`、上下留 `12 px` 使任务栏上的猫比旧版小 12.5%，改为填满画布高度，与旧版手工导出图一致。见 §3 构图拟合。
- **托盘图标清晰度**（msg#4172，依据 doc#43 调研）：Windows 改按任务栏实际槽位 `SM_CXSMICON`（16 × 缩放）出图，避免 Explorer 二次缩放；缩放核由 Lanczos3 改为整数倍 Box、其余 CatmullRom，保留 Alpha 预乘，不做锐化。见 §3 运行时 DPI 缓存阶段。

**基线：** `origin/main` @ `5da9b81be1cb6327d857cb9d7d1c4f8d34f30f4c`（只读分析，未修改仓库、未编译）。文中所有“现状”与 `file:line` 均指该提交；锁定依赖版本核对自 `backend/Cargo.lock`（`tauri 2.13.0`、`tray-icon 0.27.0`、`muda 0.22.0`、`ksni 0.3.8`、`objc2-app-kit 0.3.2`）。

**输入：**

- macOS 托盘能力调研报告（doc#41，msg#3841）
- UX 裁定（keiko msg#3847，经 a632079 msg#3850 确认为最终 UX 依据）
- 开发规范：[Architecture and ownership](../../development/architecture.md)、[Unified RPC](../../development/rpc.md)、[Repository scripts](../../development/scripts.md)、[TypeScript and React code style](../../development/typescript.md)、[Testing and review](../../development/testing.md)

**权威顺序：** 当前 `AGENTS.md` 与 `docs/development/` 指南 > 本 spec。

**执行清单：** [tasks.md](tasks.md)。

---

## 1. 现状、已定裁定与目标

### 1.1 代码现状（`5da9b81be`）

| 领域                      | 事实                                                                                                                                                                                                                                                                                                          | 位置                                                                                                                                                                                                              |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| macOS 托盘图标            | `attach()` 写死 `icon_templated(icons/tray/macos/template.png)`；`repaint_part()` 用 `#[cfg(any(windows, linux))]` 跳过 macOS 换图；启动 `resolve_setup()` 跳过 macOS `resize_images()`，但 `ScaleFactorChanged` 仍触发缓存缩放                                                                               | `backend/tauri/src/core/tray/mod.rs:355-367,458-471`；`utils/resolve.rs:10-16`；`lib.rs:503-508`                                                                                                                  |
| macOS 模板图缺陷          | `icons/tray/macos/template.png`（128×128）五官像素为不透明黑色（`A=255`）且零留白，模板模式下被 AppKit 渲染为无五官实心剪影                                                                                                                                                                                   | `backend/tauri/icons/tray/macos/template.png`；doc#41 §2                                                                                                                                                          |
| 默认猫图标可见性          | `cat/normal.png`（192×192）为纯白猫身 + 黑色五官；在浅色任务栏/菜单栏上猫身完全隐身，仅剩两点与嘴                                                                                                                                                                                                             | `backend/tauri/icons/tray/cat/normal.png`；`frontend/nyanpasu/src/assets/image/logo-white.svg`                                                                                                                    |
| 资产来源与脚本            | 无 SVG → PNG 生成脚本；`cat/*.png` 与 `mascot/*.png` 为手工导出提交（`mascot` 用 macOS `sips`）；`cat/normal.ico` 为历史遗留、运行时零引用；`backend/nyanpasu-widget/assets/` 另有 3 份重复的猫 SVG                                                                                                           | `backend/tauri/icons/tray/README.md:14-26`；`frontend/nyanpasu/src/assets/image/logo*.svg`；`backend/nyanpasu-widget/assets/logo*.svg`                                                                            |
| 状态枚举与 Linux 透明代理 | `TrayIcon` 仅有 `Normal / Tun / SystemProxy` 三态；`TrayPartDesired.transparent_proxy` 已投影（`mode != Disabled`）且驱动托盘菜单勾选框与 Tooltip，但换图分支未读取它                                                                                                                                         | `backend/nyanpasu-rpc-protocol/src/values.rs:11-59`；`backend/nyanpasu-core/src/client/effects/plan.rs:190-191,274`；`tray/mod.rs:447-454,458-471`                                                                |
| 托盘左键交互              | `attach()` 写死 `.show_menu_on_left_click(false)`；`on_system_tray_event()` 左键抬起固定打开 `MainWindow`，右键在 `Webview` 模式下弹出 `show_tray_menu_window`，`Native` 模式由系统接管右键菜单                                                                                                               | `backend/tauri/src/core/tray/mod.rs:373-378,567-599`                                                                                                                                                              |
| Linux `ksni` 限制         | 仓库启用 `tauri` feature `linux-ksni`；`tray-icon 0.27.0` 在 Linux 上将 `set_show_menu_on_left_click` / `set_show_menu_on_right_click` / `show_menu` 定义为无操作；`StatusNotifierTray` 仅发 `Left`（`activate`）与 `Middle`（`secondary_activate`），不发 `Right`，且 `ksni` 编译期写死 `ItemIsMenu = false` | `backend/tauri/Cargo.toml:212-219`；`tray-icon-0.27.0/src/lib.rs:687-726`；`platform_impl/ksni/mod.rs:197-243`；`ksni-0.3.8/src/dbus_interface.rs:268,382`                                                        |
| 托盘状态文字与流量        | `enable_tray_text`、`enable_tray_traffic` 已存在于 `NyanpasuAppConfig`、`ApplicationPreferencesPatch`、`TrayPartDesired`、`impact.rs`；仅 Linux 消费 `enable_tray_text` 写 `set_title`（传入多行 Tooltip），macOS 未消费，前端设置页无开关                                                                    | `backend/nyanpasu-config/src/application/mod.rs:321-329`；`tray/mod.rs:425,495-510`                                                                                                                               |
| 历史未接线配置            | `enable_macos_colored_icons: bool`（默认 `false`）已写入 config schema、sync scope 与测试，但生产代码零引用                                                                                                                                                                                                   | `backend/nyanpasu-config/src/application/mod.rs:334-342`；`sync/scope.rs:85`；`impact.rs:650`                                                                                                                     |
| 浅/深色系统检测           | 后端无任何任务栏/菜单栏明暗检测逻辑（`utils/color.rs` 仅读系统强调色）；`theme_mode` 仅控制应用内 UI 主题                                                                                                                                                                                                     | `backend/tauri/src/utils/color.rs:5-49`                                                                                                                                                                           |
| 前端托盘设置页与预设      | `tray/index.tsx` 对 macOS 隐藏 `<TrayIconConfig />`；`tray-icon-config.tsx` 仅在 Windows 开启 `presets: true`（Linux 退化为旧列表）；预设应用通过逐个上传 PNG 到 `$config_dir/icons/*.png` 并以 Canvas 像素比对判定当前预设；Widget 图标页通过 `IconSetStore` 复用同一编辑器                                  | `frontend/nyanpasu/src/pages/(main)/main/settings/nyanpasu/tray/index.tsx:36-38`；`_modules/tray-icon-config.tsx:47-54,120-151,417-436,605-622`；`widget/_modules/network-statistic-widget-icon-config.tsx:13-35` |

### 1.2 已定裁定（D-1 ~ D-7，裁定日期：2026-12-03）

以下七条源自 keiko `msg#3847`，经 a632079 `msg#3850` 确认为本次设计与实现的硬约束：

| 编号    | 裁定内容                                                                                                                                   | 对应 doc#41 | 设计落地摘要                                                                                                                                                                                        |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------ | ----------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **D-1** | macOS 默认使用彩色托盘图标，且提供与 Windows 对齐的预设/自定义选项                                                                         | Q-1         | 移除 macOS 特殊分支与前端隐藏门控；三端统一提供预设卡 + 自定义拖拽编辑器                                                                                                                            |
| **D-2** | 不再需要 macOS 模板图（Template Image）                                                                                                    | Q-2         | 删除 `icon_templated` 调用与 `icons/tray/macos/template.png`；~~建议同步清理死字段 `enable_macos_colored_icons`（Q-4）~~ **已修订（2026-12-03，msg#4150）**：保留该字段，不生效，见 Q-4             |
| **D-3** | 默认图标集须在深色与浅色菜单栏/任务栏上均清晰可见                                                                                          | Q-3         | 由 D-6 的白猫/黑猫双变体与高对比度彩色态共同保障；macOS 统一加 HIG 留白防裁切过大                                                                                                                   |
| **D-4** | `set_title` 状态显示可预留，若实现简单可直接顺手完成                                                                                       | Q-4         | **简单部分直接做**：macOS 复用已有 `enable_tray_text` 调原生 `set_title` 显示短状态词（`TUN` / `SYS`），前端补开关；**复杂部分预留**：实时网速 `enable_tray_traffic`（含 `objc2` 双行）拆作扩展 E-1 |
| **D-5** | 提供用户可选的左键点击行为（展开菜单 / 打开软件），右键始终展开菜单                                                                        | Q-5         | 新增配置字段 `tray_left_click_action`（`open_app \| open_menu`），完整适配 Windows/macOS（Native + WebView）与 Linux 协议边界                                                                       |
| **D-6** | 新增黑色猫身 Tray SVG 预设，默认图标集提供黑猫用于浅色背景，Windows / macOS / Linux 全平台同步；Tray 图标资源直接从前端 assets 的 SVG 生成 | 补充需求 6  | 新增 `frontend/nyanpasu/src/assets/image/logo-black.svg`；引入 `pnpm run generate:tray-icons`（`@resvg/resvg-js`）生成并提交 192×192 PNG，CI `--check` 防漂移；浅色自动切换 vs 手动锁定见 Q-1       |
| **D-7** | Linux 额外提供藏青色托盘图标表示 TProxy（透明代理）模式，生成方式同 D-6                                                                    | 补充需求 7  | 新增 `logo-navy.svg` 与 `TrayIcon::TransparentProxy` 变体，生成 `cat/transparent-proxy.png`；Linux 托盘换图与设置页扩展为 4 态（`Redir` 是否同享见 Q-3）                                            |

### 1.3 目标、非目标与成功判据

**目标：**

1. 消除 macOS 模板图路径，三端（Windows / macOS / Linux）统一到一套彩色托盘图标加载、DPI 缩放缓存、预设与自定义体系。
2. 建立单一真源的 SVG → PNG 生成脚本 `scripts/src/generate/generate-tray-icons.ts`（`pnpm run generate:tray-icons` 及 `--check`），所有简约小猫 PNG 由 `frontend/nyanpasu/src/assets/image/logo-*.svg` 确定性生成。
3. 解决浅色背景“白猫隐身”问题（提供黑猫变体，并在 Q-1 拍板后落地自动适配或显式预设），同时保持三端设置体验一致。
4. Linux 支持透明代理（TProxy）藏青色状态图标，状态优先级与托盘菜单/Tooltip 一致。
5. 支持用户配置左键点击行为（打开应用 / 展开菜单），右键始终展开菜单；诚实处理并向用户说明 Linux `ksni` 的协议边界。
6. 消费既有 `enable_tray_text` 在 macOS 上提供轻量 `set_title` 短状态词，并为 `enable_tray_traffic` 保持清晰扩展接缝。

**非目标：**

- 不在本次主线实现 macOS/Linux 实时网速托盘文字（`enable_tray_traffic` / `objc2` 双行 `attributedTitle` / 自绘折线图）——归入扩展 E-1。
- 不手绘第 4 张看板娘（Mascot）原画——Linux 透明代理态在看板娘预设下先回退 `mascot/tun.png`（归入扩展 E-2）。
- 不改动应用安装包图标（`backend/tauri/icons/icon.{ico,icns,png}`）及窗口标题栏图标。
- 不 fork `tray-icon` 或 `ksni` 去绕过 Linux D-Bus StatusNotifierItem 协议限制。
- 不将 Tauri 类型或图标光栅化逻辑引入 `nyanpasu-core`（严格遵守核心/GUI 分离）。

**成功判据：**

1. 仓库内不再引用 `macos/template.png`、`icon_templated` 或 `cat/normal.ico`；`pnpm run generate:tray-icons --check` 在 Windows/Linux/macOS CI 下确定性通过。
2. Windows、macOS、Linux 三端在浅色与深色系统栏下，`Normal` / `SystemProxy` / `TUN`（以及 Linux `TransparentProxy`）图标均可清晰辨识，macOS 菜单栏图标视觉高度符合 17–18pt 比例。
3. `tray_left_click_action` 在 Windows/macOS 的 Native 与 WebView 菜单模式下均满足“左键按配置、右键始终开菜单”，且切换时无须重建托盘图标；Linux 行为与设置页说明一致且不触发误开主窗口。
4. `nyanpasu-core` 无新增 Tauri 依赖；`pnpm run lint:architecture-ledger`、`pnpm run lint:backend-boundaries`、`pnpm run lint:frontend-boundaries`、`cargo test` 与 Vitest browser tests 全部通过。
5. 前端托盘设置页与三端托盘实机/模拟截图（浅/深色、变更前后）随实现 PR 一并交付验收。

---

## 2. 图标体系矩阵：图标集 × 状态 × 平台

### 2.1 状态优先级与枚举

将 `nyanpasu_rpc_protocol::values::TrayIcon` 扩展为 4 个跨平台统一变体（序列化名统一 `snake_case`，保证 Specta TypeScript 绑定与便携配置跨端一致）：

```rust
// backend/nyanpasu-rpc-protocol/src/values.rs
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Hash, Deserialize, Serialize, Type)]
#[serde(rename_all = "snake_case")]
pub enum TrayIcon {
    #[default]
    Normal,
    Tun,
    SystemProxy,
    TransparentProxy,
}
```

状态判定优先级（`backend/tauri/src/core/tray/mod.rs`）：

```text
1. view.part.tun == true                             -> TrayIcon::Tun              (蓝色 #1867C0)
2. cfg!(linux) && view.part.transparent_proxy        -> TrayIcon::TransparentProxy (藏青 #283593)
3. view.part.system_proxy == true                    -> TrayIcon::SystemProxy      (粉色 #E91E63)
4. 其余情况                                           -> TrayIcon::Normal           (白猫 / 黑猫)
```

> 说明：`tun` 与 `transparent_proxy` 在配置校验层已互斥（`backend/nyanpasu-config/src/clash/config/mod.rs:240,266`），两者均属于网络层流量接管，因此优先级均高于应用层的 `system_proxy`。

### 2.2 图标集 × 状态 × 平台完整矩阵

| 图标集（Preset）                                  | `Normal`（无代理）                                                                                               | `SystemProxy`（系统代理）                         | `Tun`（TUN 模式）                        | `TransparentProxy`（仅 Linux）                           | 适用平台            |
| ------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- | ------------------------------------------------- | ---------------------------------------- | -------------------------------------------------------- | ------------------- |
| **简约小猫（默认 / 自动明暗）** `cat` _(按 Q-1A)_ | 深色栏：`cat/normal.png`（白猫 `#FFFFFF` + 黑五官）<br/>浅色栏：`cat/normal-dark.png`（黑猫 `#141414` + 白五官） | `cat/system-proxy.png`（粉猫 `#E91E63` + 白五官） | `cat/tun.png`（蓝猫 `#1867C0` + 白五官） | `cat/transparent-proxy.png`（藏青猫 `#283593` + 白五官） | Win / macOS / Linux |
| **简约白猫** `cat_light` _(显式锁定)_             | `cat/normal.png`（始终白猫，适合固定深色任务栏/面板）                                                            | 同上                                              | 同上                                     | 同上                                                     | Win / macOS / Linux |
| **简约黑猫** `cat_dark` _(新增，D-6)_             | `cat/normal-dark.png`（始终黑猫，适合浅色任务栏/菜单栏/面板）                                                    | 同上                                              | 同上                                     | 同上                                                     | Win / macOS / Linux |
| **看板娘** `mascot`                               | `mascot/normal.png`（白圆底看板娘）                                                                              | `mascot/system-proxy.png`（粉底+粉蝴蝶结）        | `mascot/tun.png`（蓝底+蓝蝴蝶结）        | 回退 `mascot/tun.png`（待 E-2 补原画；自定义槽可覆写）   | Win / macOS / Linux |
| **自定义** `custom`                               | 任意内置图库拖入或本地 PNG/JPG/BMP/ICO 上传                                                                      | 同上                                              | 同上                                     | 同上（Linux 显示第 4 槽）                                | Win / macOS / Linux |

> **若 Q-1 选方案 B（不做自动检测）**：`cat` 即固定为「简约白猫」，与「简约黑猫」「看板娘」「自定义」构成 4 张并列预设卡；或将默认 `cat/normal.png` 改为基于 `logo.svg` 的黑描边白猫以在浅/深底均可见，同时保留白猫与黑猫两张预设。详见 §10 Q-1。

### 2.3 色彩规范（从 `logo-*.svg` 派生的 5 只猫）

| SVG 源文件（`frontend/nyanpasu/src/assets/image/`） | 状态            | 身体/轮廓色（`#border` & `#bg`） | 五官色（`#element`） | 输出 PNG（`backend/tauri/icons/tray/cat/`） | 浅底（`#E8ECF2`）辨识度 | 深底（`#1E222A`）辨识度      |
| --------------------------------------------------- | --------------- | -------------------------------- | -------------------- | ------------------------------------------- | ----------------------- | ---------------------------- |
| `logo-white.svg`                                    | 已有            | `#FFFFFF`                        | `#000000`            | `normal.png`                                | 差（须切黑猫）          | 极佳（15.8:1）               |
| `logo-black.svg`                                    | **新增（D-6）** | `#141414`                        | `#FFFFFF`            | `normal-dark.png`                           | 极佳（15.4:1）          | 差（仅用于浅底）             |
| `logo-pink.svg`                                     | 已有            | `#E91E63`                        | `#FFFFFF`            | `system-proxy.png`                          | 佳（3.9:1）             | 佳（4.2:1）                  |
| `logo-blue.svg`                                     | 已有            | `#1867C0`                        | `#FFFFFF`            | `tun.png`                                   | 极佳（5.0:1）           | 佳（3.3:1）                  |
| `logo-navy.svg`                                     | **新增（D-7）** | `#283593`                        | `#FFFFFF`            | `transparent-proxy.png`                     | 极佳（8.7:1）           | 中上（1.9:1 + 白五官强锚点） |

> 选色说明：藏青色选用 `#283593`（Material Indigo 800）而非接近纯黑的 `#0A1633`，原因在于 Linux 常见深色面板（GNOME `#1D1D1D`、KDE Breeze Dark `#232629`）下过暗的藏青会融入背景；`#283593` 在色相（232° 靛青 vs TUN 212° 亮钴蓝）与明度（L=37% vs TUN L=42%）上都能与 TUN 明显区分，且在浅/深双底均清晰可辨。

---

## 3. SVG → PNG 资产管线与运行时尺寸规范

### 3.1 生成方式决策：离线脚本生成 + 提交 PNG + CI `--check` 门禁

遵循 `docs/development/scripts.md`，脚本位于 `scripts/src/generate/generate-tray-icons.ts`，在根 `package.json` 注册：

- `pnpm run generate:tray-icons`：从前端 SVG 重新生成全部 `backend/tauri/icons/tray/cat/*.png`。
- `pnpm run lint:tray-icons`（即 `node scripts/src/generate/generate-tray-icons.ts --check`）：内存光栅化并逐字节比对已提交 PNG，有漂移则非零退出（与现有 `pnpm run lint:credits` 模式完全一致）。

**为何选择「提交生成产物 + `--check` 校验」而非 `build.rs` 构建期生成？**

| 维度          | 方案 A：Node 脚本（`@resvg/resvg-js`）+ 提交 PNG + CI `--check`（**推荐**）               | 方案 B：Rust `build.rs` 编译期光栅化                                  | 方案 C：复用 `playwright` 截图光栅化                |
| ------------- | ----------------------------------------------------------------------------------------- | --------------------------------------------------------------------- | --------------------------------------------------- |
| 编译/开发体验 | 零 Rust 编译开销；`cargo check`、`tauri dev`、`vitest` 开箱即用（Vite 直接 import PNG）   | 每次 clean build 需编译 `resvg`/`usvg`/`tiny-skia` 等数十个 build-dep | 需下载 Chromium，启动慢                             |
| 跨平台确定性  | `@resvg/resvg-js` 底层为纯 Rust `resvg`，Win/macOS/Linux 输出像素完全一致，适合 `--check` | 确定性高，但前端 Vite import 无法拿到 `OUT_DIR`                       | 不同 OS Skia 抗锯齿存在微小字节差，`--check` 易误报 |
| 依赖增量      | `scripts/package.json` 仅增 1 个精确锁版本依赖 `@resvg/resvg-js`                          | `backend/tauri` build-dependencies 显著膨胀                           | 零新增依赖                                          |

### 3.2 几何规范与三平台运行时缩放

前端 `logo-*.svg` 原始画布为 `420 × 490`（宽高比 6:7）。为保证跨平台缩放不裁耳、不偏心，统一采用以下两阶段规范：

1. **离线生成阶段（Master PNG，提交到仓库）**
   - 输出格式：8-bit RGBA PNG，尺寸固定 **`192 × 192`**（与现有 `cat/*.png`、`mascot/*.png` 一致，单文件约 6–9 KiB，远低于上传 RPC 1 MiB 上限）。
   - 构图拟合：~~将 `420 × 490` SVG 等比缩放至内容高度 `168 px`（宽 `144 px`），水平垂直居中放置于 `192 × 192` 透明画布中（上下各留 `12 px` / 6.25% 安全边距，左右各留 `24 px`）。~~
     **已修订（2026-12-03，msg#4146）**：SVG 等比缩放至填满画布高度 `192 px`（宽约 `164.6 px`），水平居中，上下不留白，与旧版 `cat/*.png`（猫占 `165 × 192`）同大。Windows/Linux 把整张图缩放进托盘格，任何留白都只会让猫变小；macOS 的 18pt/22pt 留白由 `resize_tray_image` 加。
   - 不再生成 `.ico`：确认 `cat/normal.ico` 全仓零代码引用，直接删除；Windows 托盘通过 `tray-icon` 从 RGBA 经 `CreateIcon` 直接构造 `HICON`（`tray-icon-0.27.0/src/platform_impl/windows/icon.rs:27-55`）。

2. **运行时 DPI 缓存阶段（`backend/tauri/src/utils/help.rs:160-199` `resize_tray_image`）**

| 平台               | 系统栏逻辑图标区                            | `tray-icon 0.27.0` 底层行为                                                                                                                   | `resize_tray_image()` 目标像素与留白策略                                                                                                                                                                                                  | 启动与 DPI 变更触发                                   |
| ------------------ | ------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| **Windows**        | `16–24 px` @1x<br/>`32–48 px` @2x           | `CreateIcon` 接收任意 RGBA，Explorer 按 `SM_CXSMICON` 缩放                                                                                    | ~~`size = (32.0 * scale_factor).round()`（1x→32, 1.5x→48, 2x→64），满画布 Lanczos3~~ **已修订**：`size` = 任务栏槽位 `GetSystemMetricsForDpi(SM_CXSMICON, 任务栏 DPI)`（100%→16, 125%→20, 150%→24, 200%→32），满画布                      | `resolve_setup()` + `ScaleFactorChanged`              |
| **macOS**          | 菜单栏高 `24pt`，HIG 推荐图标实体 `16–18pt` | `tauri::image::Image` 传 `scale_factor=1.0`，`to_nsimage()` 将高度钳制到 `MAX_ICON_HEIGHT = 22.0pt` 并保留原像素密度（`macos/icon.rs:57-67`） | 目标画布 `canvas = (22.0 * scale_factor.max(2.0)).round()`（2x→44px, 3x→66px），将源图缩放至 `inner = (18.0 * scale_factor.max(2.0)).round()`（36px / 54px）后透明居中！既保证 Retina 锐利，又让猫/看板娘/自定义图视觉高度精确落在 `18pt` | 移除 `resolve.rs:10-16` 的平台门控，与 Win/Linux 一致 |
| **Linux (`ksni`)** | 面板 22–24px @1x<br/>44–48px @2x            | `IconPixmap` 经 D-Bus 发送 ARGB32，面板端自行缩放到槽位                                                                                       | `size = (32.0 * scale_factor).round()`（32px / 64px），满画布 Lanczos3                                                                                                                                                                    | `resolve_setup()` + `ScaleFactorChanged`              |

**已修订（2026-12-03，a632079 msg#4172，依据 doc#43）：**

- **Windows 尺寸**：原 `32 × scale` 是通知区槽位的两倍，Explorer 会再缩一半而发糊（200% 下 64 → 32 px）。现按任务栏窗口 `Shell_TrayWnd` 自身 DPI 查询 `SM_CXSMICON`，图像正好填满槽位；查不到任务栏时退回 `GetSystemMetrics(SM_CXSMICON)`，再退回 `16 × scale`。主窗 `ScaleFactorChanged` 在 Windows 上只重新查询槽位，不再用副屏的缩放覆盖缓存。
- **缩放核**：上表各平台的 Lanczos3 改为：源图边长是目标的整数倍时用 Box（192 → 16/24/32/48/64），否则用 CatmullRom（20/36/40/54 及其他尺寸的上传图）。保留 `fast_image_resize` 默认的 Alpha 预乘（`mul_div_alpha`），不做锐化。
- macOS（18pt 内容置于 22pt 画布）与 Linux（`32 × scale`）的尺寸不变。

---

## 4. 浅/深色背景适配机制与架构解耦

### 4.1 现状与三平台系统栏明暗探测能力分析

目前 `clash-nyanpasu` 后端**不存在**任何系统明暗主题探测代码。三平台原生探测任务栏/菜单栏背景明暗的真实能力差异如下：

| 平台              | 探测方式                                                                                                                                                                                                                                                                                                | 仓库已有依赖                                                                                                                               | 准确度与局限                                                                                                                                                              |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Windows 10/11** | 读取注册表 `HKCU\Software\Microsoft\Windows\CurrentVersion\Themes\Personalize\SystemUsesLightTheme`（注意：不是 `AppsUseLightTheme`！）；监听窗口 `WM_SETTINGCHANGE`（`"ImmersiveColorSet"`）或托盘后台线程 `RegNotifyChangeKeyValue` 感知实时切换                                                      | `winreg 0.56`、`windows-registry 0.6.0`、`windows-sys 0.61`（`backend/tauri/Cargo.toml:267-279`）                                          | **高（~95%）**：准确区分“浅色应用 + 深色任务栏”的常见 Win10/11 组合；唯一例外是用户开启“在任务栏显示主题色”且选了极浅强调色                                               |
| **macOS**         | 经 `tray.with_inner_tray_icon` → `ns_status_item()` → `button.effectiveAppearance.bestMatchFromAppearancesWithNames:` 判定 `NSAppearanceNameDarkAqua` vs `NSAppearanceNameAqua`；并监听 `DistributedNotificationCenter` 的 `AppleInterfaceThemeChangedNotification` 或 KVO `button.effectiveAppearance` | `objc2-app-kit 0.3.1`、`objc2-foundation 0.3.1`（`Cargo.toml:249-260`；需补 `NSAppearance`、`NSStatusItem`、`NSStatusBarButton` features） | **中高**：比全局 `AppleInterfaceStyle` 更贴近主屏菜单栏真实明暗（含壁纸着色）；但双屏一明一暗壁纸时，单个 `NSStatusItem` 仍只能设置一张彩色位图                           |
| **Linux**         | `org.freedesktop.portal.Settings` `color-scheme` 仅反映应用主题偏好                                                                                                                                                                                                                                     | 需新增 `zbus` 或调用 portal                                                                                                                | **低（易反效果）**：GNOME Shell 默认顶栏即使在 Light 主题下也是纯黑 `#1D1D1D`；KDE/Waybar/Polybar 面板色由用户自由配置。自动切黑猫会导致 GNOME 浅色主题下“黑猫融进黑顶栏” |

### 4.2 关键架构冲突：`set_tray_icon_from_bytes` 写盘覆盖与自动明暗的耦合

现状代码存在一处隐性耦合（`tray-icon-config.tsx:417-436`、`icon.rs:24-36`、`widget_logo.rs:98-120`）：

1. 目前点击任何预设（包括默认 `cat`）都会把 3 张 PNG 通过 `set_tray_icon_from_bytes` 写入 `$config_dir/icons/{normal,tun,system_proxy}.png`。
2. 后端 `icon::get_raw_icon()` 只要发现 `$config_dir/icons/normal.png` 存在，就无条件读取磁盘文件；于是**无法区分“用户只是点了默认猫预设”还是“用户锁定了白猫/上传了自定义图”**。
3. 前端 `useActivePreset` 通过在 Canvas 上逐像素比对（`isSamePixels`）判断当前激活预设；如果后端随浅/深色动态切换了白猫/黑猫，像素比对在浅色模式下会把默认自动猫误判为 `cat_dark` 或 `custom`。

### 4.3 解耦设计（按 Q-1A 推荐方案）

1. **清晰的图标解析优先级**：
   - 若 `$config_dir/icons/{mode}.png` 存在 → **用户显式覆写（含显式锁定的预设如 `cat_light` / `cat_dark` / `mascot` 或自定义上传）**，直接按磁盘文件渲染，永不被自动明暗篡改。
   - 若 `$config_dir/icons/{mode}.png` 不存在 → **使用内置默认图标集**：
     - `Normal` 态：当 `tray_icon_appearance == Auto`（默认）且平台支持可靠探测（Windows / macOS）时，按当前系统栏明暗返回 `cat/normal-dark.png`（浅栏黑猫）或 `cat/normal.png`（深栏白猫）；Linux 在 `Auto` 下默认返回 `cat/normal.png`（白猫），或当用户显式设为 `Dark`（黑猫）/ `Light`（白猫）时强制对应变体。
     - `SystemProxy` / `Tun` / `TransparentProxy` 态：分别返回 `cat/system-proxy.png`、`cat/tun.png`、`cat/transparent-proxy.png`。
2. **预设应用语义升级**：
   - 点击「简约小猫（自动）」：对全部支持状态调用 `set_tray_icon(mode, None)` 清除磁盘覆写（回到内置默认），并将 `tray_icon_appearance` 置为 `auto`。
   - 点击「简约白猫」或「简约黑猫」：清除磁盘覆写（或仅重置为内置），并将 `tray_icon_appearance` 置为 `light_icon`（白猫）/ `dark_icon`（黑猫）——**无需上传任何冗余 PNG 字节到 `$config_dir/icons/`**，且 `widget_logo.rs:104-106` 直接命中 `Logo::Builtin`，零磁盘浪费！
   - 点击「看板娘」或进入「自定义」拖拽/上传：仍通过 `set_tray_icon_from_bytes` / `set_tray_icon` 写入 `$config_dir/icons/{mode}.png`。
   - 磁盘上已有不属于任何预设的自定义图标时，选择预设（点击或方向键）先弹窗确认；取消则图标、选中项与焦点保持不变。
3. **缓存文件名隔离**：
   - `cache_dir/icons/` 中 `Normal` 态区分两个已缩放缓存文件：`tray_normal.png`（白猫/用户自定义）与 `tray_normal_dark.png`（内置黑猫，仅内置默认态使用），系统主题切换时零重新缩放开销，瞬间完成 `tray.set_icon()`。

> **若 Q-1 选方案 B（纯手动预设、不做系统探测）**：可省去 `tray_icon_appearance` 配置字段与平台主题监听模块，直接保留 4 张预设卡（简约白猫 / 简约黑猫 / 看板娘 / 自定义）；黑猫预设与其他预设一样通过内置像素或写入 `icons/normal.png` 生效。

---

## 5. 配置 Schema、Effect 管线与迁移设计

### 5.1 新增与变更类型（`backend/nyanpasu-config`）

```rust
// backend/nyanpasu-config/src/application/mod.rs

/// What left-clicking the system tray icon does. Right-click always opens the menu.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize, Type)]
#[serde(rename_all = "snake_case")]
pub enum TrayLeftClickAction {
    OpenApp,
    OpenMenu,
}

impl Default for TrayLeftClickAction {
    fn default() -> Self {
        // See Q-2: macOS defaults to OpenMenu (HIG), Windows/Linux to OpenApp.
        if cfg!(target_os = "macos") {
            Self::OpenMenu
        } else {
            Self::OpenApp
        }
    }
}

/// Optional (if Q-1A is adopted): how the bundled default `normal` cat icon
/// chooses between white cat (for dark bars) and black cat (for light bars).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Deserialize, Serialize, Type)]
#[serde(rename_all = "snake_case")]
pub enum TrayNormalIconTone {
    /// Follow taskbar/menu bar luminance on Windows & macOS; white cat on Linux.
    #[default]
    Auto,
    /// Always use the white cat (`logo-white.svg`, for dark bars).
    Light,
    /// Always use the black cat (`logo-black.svg`, for light bars).
    Dark,
}
```

### 5.2 `NyanpasuAppConfig` 与全链路清单

| 字段                         | 变更                                                                | 默认值                                     | `sync/scope.rs`    | `ApplicationPreferencesPatch` | `TrayView` 归属                     | 触发刷新级别                                                              |
| ---------------------------- | ------------------------------------------------------------------- | ------------------------------------------ | ------------------ | ----------------------------- | ----------------------------------- | ------------------------------------------------------------------------- |
| `tray_left_click_action`     | **新增（D-5）**                                                     | `TrayLeftClickAction::default()`（见 Q-2） | `Device`           | 普通偏好（`settings:write`）  | `TrayPartDesired.left_click_action` | `TrayRefresh::Part`（动态调 `set_show_menu_on_left_click`，无需重建托盘） |
| `tray_normal_icon_tone`      | **新增（按 Q-1A）**                                                 | `TrayNormalIconTone::Auto`                 | `Device`           | 普通偏好（`settings:write`）  | `TrayPartDesired.normal_icon_tone`  | `TrayRefresh::Part`（直接换图标，无需重建）                               |
| `enable_tray_text`           | **已有，macOS 接入（D-4）**                                         | `false`                                    | `Device`（不变）   | 已有（不变）                  | `TrayPartDesired.text`（已有）      | `TrayRefresh::Part`（已有）                                               |
| `enable_tray_traffic`        | **已有，预留（D-4 / E-1）**                                         | `false`                                    | `Portable`（不变） | 已有（不变）                  | `TrayPartDesired.traffic`（已有）   | 预留                                                                      |
| `enable_macos_colored_icons` | ~~建议移除（D-1/D-2，Q-4）~~ **保留，不生效（Q-4 修订，msg#4150）** | `false`（不变）                            | `Device`（不变）   | 普通偏好（不变）              | 未接入                              | —（无代码读取）                                                           |

### 5.3 向后兼容与迁移

- **旧版 `application.yaml` 升级**：
  - `tray_left_click_action` 与 `tray_normal_icon_tone` 均标 `#[serde(default)]`，旧配置文件缺失字段时无缝取默认值，无需写专门的 `nyanpasu-migration` 升级脚本。
  - ~~删除 `enable_macos_colored_icons` 后，因为 `NyanpasuAppConfig` 未标注 `#[serde(deny_unknown_fields)]`，旧文件残留的该键会被 Serde 静默忽略，下次保存配置时自然清理。~~ **已修订（Q-4）**：字段保留且 schema 不变，旧文件原样加载，无需迁移。
- **用户已保存的自定义图标**：
  - `$config_dir/icons/{normal,tun,system_proxy}.png` 路径与格式不变，现有 Windows/Linux 用户的自定义图标 100% 保留。
  - Linux 新增 `$config_dir/icons/transparent_proxy.png`（未上传时回退内置 `cat/transparent-proxy.png`）。
- **RPC 与图标 URI 路由（`backend/nyanpasu-rpc/src/icons.rs:91-100`）**：
  - `/tray?mode=transparent_proxy` 与 `/widget?mode=transparent_proxy` 同步识别 `"transparent_proxy" => TrayIcon::TransparentProxy`。
  - `set_tray_icon` / `set_tray_icon_from_bytes` / `is_tray_icon_set` 自动通过 `TrayIcon` 枚举支持 `transparent_proxy`，无需新增 RPC 命令名，权限仍为派生 `system:read` / `system:write`（遵循 `docs/development/rpc.md`）。
  - 重新生成 Specta TypeScript 绑定（`frontend/rpc/src/rpc-bindings.ts`、`tauri-bindings.ts`），不手改。

### 5.4 模块架构与依赖边界

严格遵循 `docs/development/architecture.md` 与 `docs/development/backend-packages.md`：

```text
nyanpasu-config (新增 TrayLeftClickAction / TrayNormalIconTone；纯值与 serde)
        ▲
        │
nyanpasu-rpc-protocol (扩展 TrayIcon::TransparentProxy；无 GUI/Tauri 依赖)
        ▲
        │
nyanpasu-core (TrayPartDesired 增加 left_click_action / normal_icon_tone；纯规划，零 Tauri 依赖)
        ▲
        │
backend/tauri (桌面壳：唯一允许依赖 tauri / tray-icon / winreg / objc2-app-kit 的层)
  ├── core/tray/mod.rs        (attach / repaint_part / on_system_tray_event / macOS set_title)
  ├── core/tray/icon.rs       (内嵌 5 张猫 PNG、动态选白/黑猫、DPI 缓存)
  ├── core/tray/appearance.rs (新增：Win SystemUsesLightTheme / macOS effectiveAppearance 探测与监听)
  └── utils/help.rs           (resize_tray_image：macOS 18pt/22pt 留白适配)
```

---

## 6. 左键点击行为（D-5）与 macOS 状态文字（D-4）详细设计

### 6.1 三平台 × 双菜单模式交互矩阵

基于对 `tray-icon 0.27.0` 与 `ksni 0.3.8` 源码的逐行核查，左/右键行为在 6 种组合下的真实执行路径如下：

| 平台               | 菜单模式          | 设置 = `open_app`（左键开软件）                                   | 设置 = `open_menu`（左键开菜单）                                                                                                                                                                                                                                                                                                                             | 右键点击                                                                                                                  |
| ------------------ | ----------------- | ----------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------- |
| **Windows**        | `Native`          | `set_show_menu_on_left_click(false)`；`Left+Up` → 开 `MainWindow` | `set_show_menu_on_left_click(true)`；`tray-icon` 弹出 `HMENU`；`on_system_tray_event` 忽略 `Left+Up`（**关键**：Win32 仍会发事件，`windows/mod.rs:525-533`）                                                                                                                                                                                                 | 始终弹 `HMENU`                                                                                                            |
| **Windows**        | `Webview`（默认） | `menu=None`；`Left+Up` → 开 `MainWindow`                          | `menu=None`；`Left+Up` → `show_tray_menu_window(app, position)`                                                                                                                                                                                                                                                                                              | 始终弹 WebView 菜单                                                                                                       |
| **macOS**          | `Native`（默认）  | `set_show_menu_on_left_click(false)`；`Left+Up` → 开 `MainWindow` | `set_show_menu_on_left_click(true)`；`TaoTrayTarget` 在 `mouseDown` 弹出 `NSMenu`（`macos/mod.rs:382-404,547-560`）；`on_system_tray_event` 忽略 `Left+Up`                                                                                                                                                                                                   | 始终弹 `NSMenu`（含 Ctrl+左键）                                                                                           |
| **macOS**          | `Webview`         | `menu=None`；`Left+Up` → 开 `MainWindow`                          | `menu=None`；`Left+Up` → `show_tray_menu_window(app, position)`                                                                                                                                                                                                                                                                                              | 始终弹 WebView 菜单                                                                                                       |
| **Linux (`ksni`)** | `Native`（默认）  | `Activate(x, y)` → `Left+Up` → 开 `MainWindow`                    | **协议限制**：`tray-icon` 的 `set_show_menu_on_left_click` / `show_menu` 在 Linux 均为 no-op（`lib.rs:687-726`），`ksni` 写死 `ItemIsMenu=false` 且桌面面板全权接管 DBusMenu（GNOME AppIndicator 甚至忽略 `ItemIsMenu`）。**本模式无法由应用控制左键弹原生菜单**——设置页对 Linux+Native 隐藏/禁用并提示「原生菜单由桌面环境决定，切换 WebView 菜单可自定义」 | 由桌面面板经 `DBusMenu` 弹出（`ksni` 不回调 `Right`）                                                                     |
| **Linux (`ksni`)** | `Webview`         | `Activate(x, y)` → `Left+Up` → 开 `MainWindow`                    | `Activate(x, y)` → `Left+Up` → `show_tray_menu_window(app, position)`（注：Wayland 下部分合成器 `x,y=(0,0)`，由 `place_tray_menu_window` 回退主屏安全区）                                                                                                                                                                                                    | **已知限制**：`ksni` 不发 `Right` 点击事件（`dbus_interface.rs:268`），`Webview` 模式在 Linux 上右键无法触发 WebView 菜单 |

### 6.2 Rust 核心改动切片（`backend/tauri/src/core/tray/mod.rs`）

**1. `attach()` — 移除模板图分支、按配置初始化 `show_menu_on_left_click`：**

```rust
// 变更后：三端统一彩色图标初始化，不再区分 #[cfg(target_os = "macos")]
let initial_mode = resolve_icon_mode(&view.part);
let initial_icon = icon::get_icon(
    &app_handle.state::<nyanpasu_paths::PathResolver>(),
    initial_mode,
    view.part.normal_icon_tone,
);
builder = builder.icon(tauri::image::Image::from_bytes(&initial_icon)?);

let show_native_on_left =
    use_native_menu && view.part.left_click_action == TrayLeftClickAction::OpenMenu;
let tray = builder
    .on_tray_icon_event(|tray_icon, event| {
        Tray::on_system_tray_event(tray_icon, event);
    })
    .show_menu_on_left_click(show_native_on_left)
    .build(app_handle)?;
```

**2. `repaint_part()` — 三端统一换图（含 Linux TProxy）+ 动态更新左键行为 + macOS `set_title`：**

```rust
// 1. 动态同步左键原生菜单开关（Windows/macOS 生效，Linux 为 no-op）
let show_native_on_left = view.menu.menu_mode == TrayMenuMode::Native
    && view.part.left_click_action == TrayLeftClickAction::OpenMenu;
let _ = tray.set_show_menu_on_left_click(show_native_on_left);

// 2. 三端统一解析并刷新彩色状态图标
let icon_mode = resolve_icon_mode(&view.part);
let icon_bytes = icon::get_icon(
    &app_handle.state::<nyanpasu_paths::PathResolver>(),
    icon_mode,
    view.part.normal_icon_tone,
);
let _ = tray.set_icon(Some(tauri::image::Image::from_bytes(&icon_bytes)?));

// 3. macOS 消费已有 enable_tray_text（D-4：简短单行状态词）
#[cfg(target_os = "macos")]
{
    let title = if enable_tray_text {
        match icon_mode {
            TrayIcon::Tun => Some("TUN"),
            TrayIcon::SystemProxy => Some("SYS"),
            _ => None,
        }
    } else {
        None
    };
    let _ = tray.set_title(title);
}
```

**3. `on_system_tray_event()` — 按 `left_click_action` × `menu_mode` 精确分流：**

```rust
pub fn on_system_tray_event(tray_icon: &TrayIcon, event: TrayIconEvent) {
    let Some(view) = tray_view(tray_icon.app_handle()) else {
        return;
    };
    match event {
        TrayIconEvent::Click {
            button: MouseButton::Left,
            button_state: MouseButtonState::Up,
            position,
            ..
        } => match (view.part.left_click_action, view.menu.menu_mode) {
            (TrayLeftClickAction::OpenApp, _) => {
                open_main_window(tray_icon.app_handle());
            }
            (TrayLeftClickAction::OpenMenu, TrayMenuMode::Webview) => {
                open_webview_tray_menu(tray_icon.app_handle(), position);
            }
            // Native 模式下 Windows/macOS 已由 tray-icon 弹出原生菜单，
            // 此处严禁再打开 MainWindow。
            (TrayLeftClickAction::OpenMenu, TrayMenuMode::Native) => {}
        },
        TrayIconEvent::Click {
            button: MouseButton::Right,
            button_state: MouseButtonState::Up,
            position,
            ..
        } if view.menu.menu_mode == TrayMenuMode::Webview => {
            open_webview_tray_menu(tray_icon.app_handle(), position);
        }
        _ => {}
    }
}
```

### 6.3 macOS `set_title` 状态文字（D-4）与实时网速预留接缝

- **本次实现（~15 行 Rust + 1 个前端 Switch）**：macOS 消费 `TrayPartDesired.text`（`enable_tray_text`），当开启时在菜单栏彩色图标右侧显示极简大写标签 `"TUN"` 或 `"SYS"`（`Normal` 时传入 `None` 回收宽度，绝不传多行 Tooltip）；Linux 维持现有 `mod.rs:503-509` 逻辑不变。
- **预留接缝（扩展 E-1）**：`TrayPartDesired.traffic` 保留在 `TrayView` 中，未来接入实时网速时可在 `backend/tauri/src/core/tray/` 下新增独立 `traffic.rs` 订阅任务，按 `view.part.traffic` 启停并覆写 `set_title`（或 `objc2` `attributedTitle`），与本期的静态 `text` 互不冲突（优先级：`traffic > text > None`）。

---

## 7. 前端托盘设置页 UX 设计

严格遵守 `docs/development/typescript.md`、`channel/frontend`（禁止 JSX 嵌套三元运算，拆分子组件 + 提前返回）及现有 `SettingsGroup` / `SettingsCard` / `ModeCard` / `TrayIconEditor` 组件语言：

1. **交互配置区（`SettingsGroup`）**
   - **托盘菜单模式**（`TrayMenuModeSelector`，已有）
   - **代理节点选择**（`TrayProxiesSelector`，已有，仅 `native` 显示）
   - **左键点击托盘图标**（**新增** `TrayLeftClickSelector`）：下拉/选项为「打开应用（`open_app`）」「展开菜单（`open_menu`）」，副标题注明「右键始终展开菜单」。当 `clientOs === 'linux' && trayMenuMode === 'native'` 时，禁用并显示提示「Linux 原生菜单的左键行为由桌面环境控制；切换为 WebView 菜单后可自定义」。
   - **托盘状态文字**（**新增** `TrayTextSwitch`，D-4）：仅在 `<Platform when={['macos', 'linux']}>` 显示，绑定 `useSetting('enable_tray_text')`；macOS 副标题说明「在菜单栏图标旁显示 TUN / SYS 状态标识」。
2. **托盘图标区（`<TrayIconConfig />`，全平台统一展示）**
   - **移除 macOS 隐藏门控**：`tray/index.tsx:36-38` 去掉 `<Platform when={['windows', 'linux']}>`，改为 `<Platform when={['windows', 'macos', 'linux']}>`（即全部桌面端显示，Web/移动端仍不显示）。
   - **统一预设模式**：`tray-icon-config.tsx:607-614` 去掉仅限 Windows 的 `presets: windows` 判断，三端桌面统一 `presets: true`，废弃旧版平铺 `TrayIconItem` 列表分支（仅保留兼容或清理——先确认无其他消费者）。
   - **预设卡片区（`radiogroup`，4 卡片自适应 2×2 / 4 列）**：
     - `简约小猫（自动）`（若 Q-1A）或 `简约白猫`（若 Q-1B）：预览底衬在白猫/黑猫处使用**斜切深/浅双色棋盘格或对比色容器**，避免白猫在浅色设置页卡片上“看不见”！
     - `简约黑猫`（D-6）：Normal 为黑猫，其余状态为粉/蓝/（Linux 藏青）。
     - `看板娘`（`mascot`）。
     - `自定义`（`custom`）：展开状态槽位与内置图库拖拽区。
   - **状态槽位与内置图库（`TrayIconEditor`）**：
     - 通过 `IconSetStore.modes` 参数化槽位数组：Windows / macOS / Widget 传入 `['normal', 'system_proxy', 'tun']`（3 槽），Linux Tray 传入 `['normal', 'system_proxy', 'tun', 'transparent_proxy']`（4 槽），网格自适应 `grid-cols-2 sm:grid-cols-4`。
     - 内置图库包含全套简约猫（白猫、黑猫、粉猫、蓝猫、藏青猫）+ 看板娘 3 态，并在深/浅色中性底衬上清晰展示。
   - **i18n**：同步更新全部 6 个语言文件（`en.json`、`zh-cn.json`、`zh-tw.json`、`ja.json`、`ko.json`、`ru.json`）。

---

## 8. 不采纳的做法

1. **不采纳「保留 macOS 模板图并做模板/彩色双轨切换」**：D-2 已明确不再需要模板图；保留双轨徒增 3 套模板图资产、设置开关与测试矩阵复杂度。
2. **不采纳「在 `backend/tauri/build.rs` 里用 Rust `resvg` 编译期生成 PNG」**：增加数十个构建依赖并拖慢每次增量/干净编译，且前端 Vite 无法直接静态 import `OUT_DIR` 下的文件。
3. **不采纳「Linux 下读取 `xdg-desktop-portal` `color-scheme` 自动切换黑猫」**：GNOME Shell 在浅色应用主题下顶栏仍为深色，自动切黑猫会直接导致图标隐身，得不偿失。
4. **不采纳「fork `tray-icon` / `ksni` 强改 Linux DBusMenu 左键弹出」**：既引入长期上游同步负担，又无法在忽略 `ItemIsMenu` 的 GNOME AppIndicator 扩展上生效。
5. **不采纳「本次主线顺带实现 `objc2` 双行实时网速（C3c）」**：涉及流量 WebSocket 订阅节流、CoreText `NSAttributedString`、`statusItem.setLength` 与 `TaoTrayTarget` 命中区同步，工作量达 M（3–5 天）且需多机型真机回归，不符合 D-4 “简单才顺手做”的原则，拆入 E-1。

---

## 9. 测试与验证策略

1. **资产生成脚本测试（`scripts/src/generate/generate-tray-icons_test.ts`，`node:test`）**：
   - 验证 5 份 SVG 生成的 PNG 均为 `192×192` RGBA、合法 PNG 头、大小 < 1 MiB、透明留白符合规范，且 `--check` 在匹配时通过、任意 1 字节漂移时失败。
2. **Rust 单元测试（`cargo test`）**：
   - `nyanpasu-config`：`TrayLeftClickAction` / `TrayNormalIconTone` 序列化往返、缺失字段默认值、~~旧 YAML 含 `enable_macos_colored_icons` 容错~~ 缺失 `enable_macos_colored_icons` 时取默认值（Q-4 修订）、偏好 patch 分类与 `sync/scope.rs` 全字段覆盖。
   - `nyanpasu-rpc-protocol` & `nyanpasu-rpc`：`TrayIcon::TransparentProxy` 枚举与 `/tray?mode=transparent_proxy` 路由解析。
   - `nyanpasu-core`：`plan.rs` 中 `tray_left_click_action` / `tray_normal_icon_tone` 变更触发 `TrayRefresh::Part`（而非 `Full`）；`impact.rs` 全字段分类通过。
   - `backend/tauri`：`resolve_icon_mode` 优先级表驱动测试（含 Linux `transparent_proxy`）；`icon::check_icon` 校验 5 张内置 PNG；`resize_tray_image` 验证 macOS 2x/3x 输出尺寸（44×44 / 66×66）与外圈透明留白像素；`on_system_tray_event` 分流纯函数单元测试。
3. **前端测试（Vitest browser tests）**：
   - 更新 `frontend/nyanpasu/tests/tray-icon-presets.browser.test.tsx`：覆盖 Windows / macOS / Linux 三平台预设渲染、黑猫预设切换、Linux 4 态槽位（含 `transparent_proxy`）、拖拽赋值、左键行为选择器（含 Linux+Native 提示态）与状态文字开关。
4. **结构与契约门禁**：
   - `pnpm run lint:tray-icons`、`pnpm run lint:architecture-ledger`、`pnpm run lint:backend-boundaries`、`pnpm run lint:frontend-boundaries`、`pnpm run lint:ts`、`pnpm run lint:clippy`、`pnpm run lint:prettier`。
5. **人工实机截图验收（遵循 `channel/frontend`）**：
   - 三个平台各自捕获浅色与深色系统栏下的 Normal / SystemProxy / TUN（及 Linux TProxy）托盘截图，以及重构后的托盘设置页（浅色 + 深色）截图随 PR 交付。

---

## 10. 待确认决策（Q-1 ~ Q-4）

| 编号    | 待决策问题                                                                                | 选项                                                                                                                                                                                                                                                                                                                                                                                                            | 推荐                                                                                                                                                     |
| ------- | ----------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Q-1** | 默认图标集「浅色背景显示黑猫」是**自动检测系统栏明暗**，还是**纯手动切换白猫/黑猫预设**？ | **A**：默认自动适配（Win 读 `SystemUsesLightTheme` + 监听 `WM_SETTINGCHANGE`；macOS 读 `NSStatusBarButton.effectiveAppearance`；Linux 默认白猫）+ 同时提供显式「白猫 / 黑猫」预设供一键锁定。<br/>**B**：零系统探测，三端提供「简约白猫 / 简约黑猫 / 看板娘 / 自定义」手动切换（出厂初始可用 `logo.svg` 黑描边白猫兼顾双底）。<br/>**C**：三端全自动（Linux 读 portal，GNOME 浅色主题黑顶栏会反效果，不推荐）。 | **推荐 A**（Win/macOS 开箱即用无感适配，Linux 避坑且可一键切黑猫）；若希望本轮最小改动，可选 **B**。                                                     |
| **Q-2** | macOS 上「左键点击托盘图标」的出厂默认值？                                                | **A**：macOS 默认 `open_menu`（贴合 macOS 菜单栏惯例，参考 `TrayMenuMode` 平台默认先例），Win/Linux 默认 `open_app`。<br/>**B**：全平台统一默认 `open_app`（与 `5da9b81be` 现状完全向后兼容）。                                                                                                                                                                                                                 | **推荐 A**（符合 macOS 用户直觉，且在设置页可一键改回 `open_app`）。                                                                                     |
| **Q-3** | Linux 藏青色图标是否同时覆盖 `Redir` 与 `Tproxy`，以及色值确认？                          | **A**：`Redir` 与 `Tproxy` 两种透明代理均显示藏青色（与现有菜单勾选框、Tooltip 及 `TrayPartDesired.transparent_proxy` 一致）。<br/>**B**：仅 `TransparentProxyMode::Tproxy` 显示藏青色，`Redir` 另行区分。<br/>**色值候选**：`#283593`（推荐，深靛藏青、双底辨识度更佳）vs `#1E3A8A`（经典深藏青）。                                                                                                            | **推荐 A + `#283593`**。                                                                                                                                 |
| **Q-4** | 是否顺带删除从未接线的死配置字段 `enable_macos_colored_icons`？                           | **A**：本次移除（因无 `deny_unknown_fields`，旧 `application.yaml` 自动兼容忽略）。<br/>**B**：暂时保留不动。                                                                                                                                                                                                                                                                                                   | ~~**推荐 A**（清理无意义契约噪音）。~~<br/>**已修订（a632079，2026-12-03，msg#4150）**：保留字段但不生效，注释注明为日后可能的模板图样式预留，无需迁移。 |

---

## 11. 局限与未验证项

- 本次在 Windows 环境进行只读源码分析，未执行 `cargo build`、`pnpm` 命令，也未在 macOS / Linux 真机实测 `NSStatusBarButton.effectiveAppearance` 或 Wayland `ksni` 坐标行为。
- 报告中的系统栏与设置页视觉图均为依据源码与真实 SVG 路径绘制的示意 Mockup；真机最终效果须在对应任务卡（T5 / T6 / T8）中以实机截图验收。
