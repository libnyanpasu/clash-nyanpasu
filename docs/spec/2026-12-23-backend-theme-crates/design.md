# 后端主题 crates：`nyanpasu-color` 与 `nyanpasu-theme`

**日期：** 2026-12-23
**状态：** r3（r2 按 Gemini Neon 评审修订：B1–B7、S1–S3；r3 记录实施中的调整），已实施。
**基线：** `main` @ `efd7a2b7e`。上游参照 `@material/material-color-utilities@0.4.0`（下称 MCU）。

## 1. 目标与非目标

目标：让颜色计算可以在后端完成，供应用主题和原生（Slint）窗口共用，并支持从图片提取种子色。

- 自行维护 MCU 0.4.0 中本项目需要部分的 Rust 移植，与 TS 实现逐位一致。
- 提供应用语义层：49 个角色的 light/dark 主题、语法高亮色、图片取种子色。
- 产出与前端现有 `Theme` 类型同形的数据，后续前端切换是直接替换。

本次不做（§8 说明接口如何预留）：

- RPC 命令、前端切换、系统壁纸读取。
- M3E Slint 组件库、gallery、形状/动效/排版 token（属于 UI crate，不属于颜色 crate）。
- MCU 的 `theme_utils`、`CorePalette`、旧版 `Scheme`/`SchemeAndroid`、自定义颜色、`watch` 平台、DOM 取图。
- 49 个角色用不到的部分：`KeyColor`、CAM16 除色相和彩度以外的量、CAM16-UCS 混色。

## 2. 现状中影响设计的事实

- 前端 `frontend/theme/src/index.ts` 是唯一的主题生成器；设置项 `theme_color`、`theme_variant`、`theme_contrast_level`、`theme_spec_version` 已在 `nyanpasu-config` 中。
- `frontend/gallery` 没有后端（不依赖 `@nyanpasu/rpc`），`hct-color-picker` 拖动时同步生成每通道约 100 个色标。两者继续需要 TS 实现。
- `active-gradient.tsx` 取 `Object.values(schemes.light)` 前 10 项，角色的序列化顺序影响画面。
- `theme_color` 可选（#7080）：未设置时跟随系统强调色；系统未提供时，前端回退到 `#1867C0`（`theme-provider.tsx`）。
- MCU 发布产物有 10 处相对导入缺 `.js` 后缀，Node 原生 ESM 无法加载它。

## 3. crate 划分

| crate                    | 内容                                                                                                                                                          | 依赖                                                              | 许可证                                                                                               |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `backend/nyanpasu-color` | MCU 的忠实移植：HCT、色调板、blend、contrast、dynamic color（2021 + 2025）、9 个变体、图像量化与打分；`Role`、`ColorScheme`、`Mode`、主题变体和 spec 版本枚举 | `libm`、`strum`；可选 `serde`、`specta`                           | `Apache-2.0`（在自己的 `Cargo.toml` 显式声明，不继承 workspace；附 LICENSE 与记录上游版本的 NOTICE） |
| `backend/nyanpasu-theme` | 应用语义：`ThemeOptions` → `Theme`、语法高亮色、默认种子、图片解码与取色                                                                                      | `nyanpasu-color`、`serde`；可选 `specta`、`image`（附带 `snafu`） | GPL-3.0                                                                                              |

两者 `default = []`；`specta = ["dep:specta", "nyanpasu-color/specta"]`。分两个 crate 的理由：移植代码有独立许可证和“对齐上游”的维护规则，应用语义按本项目需要演进。

依赖方向：两者都是纯计算的叶子。`nyanpasu-theme` 不依赖 `nyanpasu-config`，widget、crash reporter 等小进程不会连带配置模型。`core`、shell、Slint 进程可依赖它们。

**枚举归属**：`ThemeVariant`、`ThemeSpecVersion` 从 `nyanpasu-config` 移到 `nyanpasu-color`，config 依赖它并更新全部调用方，不留 re-export。这样不产生需要 `match` 转换的镜像枚举（`rust.md` §5.2、`backend-packages.md`）。类型名、serde 拼写（`tonal_spot`、`"2025"`）和默认值（`TonalSpot`、`V2025`）保持不变，验收条件是重新生成绑定后无差异。

**随 crate 一起登记**（`backend-packages.md` 要求同步更新）：

- `backend-boundaries.ts` 规则与 `backend-boundaries_test.ts`：禁 GUI；`allowedWorkspace` 分别为 `[color]`、`[theme, color]`。`color` 不进 `FOUNDATION` 列表，否则 config 会被禁止依赖它。
- `policy.ts` 的 `STATIC_GATE_PREFIXES`。
- `test-backend-musl.ts` 的 `-p` 列表和 `expectedTargets`。
- `docs/development/backend-packages.md` 表格。
- `credits/components.toml` 登记移植来源（生成器会跳过 workspace crate，不登记就漏掉 Google 的署名）。

## 4. 接口草案

```rust
// nyanpasu-color
pub struct Argb(pub u32);                 // serde/specta transparent；from_rgb, red/green/blue/alpha
pub struct Hct { .. }                     // 字段私有；Hct::new(h, c, t), Hct::from_argb
pub struct TonalPalette { .. }            // from_hue_chroma, tone
pub enum ThemeVariant { TonalSpot, Expressive, Fidelity, Content, Neutral,
                        Monochrome, Vibrant, Rainbow, FruitSalad }   // snake_case
pub enum ThemeSpecVersion { V2025, V2021 }                           // "2025" / "2021"
pub enum Role { Primary, OnPrimary, /* … 共 49，顺序与 TS THEME_COLOR_ROLES 一致 */ }
pub struct ColorScheme { pub primary: Argb, /* … 49 个字段 */ }    // get(Role)
pub enum Mode { Light, Dark }                                         // snake_case
pub struct DynamicScheme { .. }           // new(source: Hct, variant, mode, contrast, spec); argb(role)
pub mod blend;      // harmonize
pub mod contrast;   // ratio_of_tones
pub mod quantize;   // celebi(&[Argb], max_colors) -> 有序 (color, population)
pub mod score;      // score(&[(Argb, u32)], ScoreOptions { desired, fallback: Option<Argb>, filter })

// nyanpasu-theme
pub const DEFAULT_SOURCE: Argb = Argb(0xff18_67c0);
pub struct ThemeOptions { pub source: Argb, pub variant: ThemeVariant,
                          pub contrast_level: f64, pub spec_version: ThemeSpecVersion }
pub struct Schemes { pub light: ColorScheme, pub dark: ColorScheme } // for_mode(Mode)
pub struct Theme { pub source: Argb, pub schemes: Schemes }
pub struct SyntaxColors { /* 13 个 Argb 字段 */ }                     // camelCase
pub fn generate(options: &ThemeOptions) -> Theme;
pub fn syntax_colors(theme: &Theme, mode: Mode) -> SyntaxColors;

#[cfg(feature = "image")]
pub fn source_colors_from_image(bytes: &[u8]) -> Result<Vec<Argb>, ImageSourceError>;
```

- `Role` 与 `ColorScheme` 在 `nyanpasu-color` 由同一份声明宏生成，角色列表只写一次；`ColorScheme` 的 serde 名为 camelCase，按声明顺序序列化。`Theme` 的 JSON 与 TS `Theme` 同形（颜色为数字）。`SyntaxColors` 也用数字，TS 现有的 `#rrggbb` 字符串在前端适配层转换。
- `ThemeOptions::default()`：`DEFAULT_SOURCE`、`TonalSpot`、`0.0`、`V2025`（MCU 自己的默认 spec 是 2021，不沿用）。
- `contrast_level` 非有限值按 0 处理，其余原样传入（YAML 可以写出 `.nan`）。
- `DEFAULT_SOURCE` 与前端的回退色相同，用于跟随系统但系统没有强调色的情况。读取系统强调色由宿主负责，再经 `ThemeOptions::source` 传入。该值在 Rust 侧没有可对照的配置默认值，前端改用后端算色时应删掉它自己的常量。
- 空像素、`max_colors == 0`、总数为 0、非有限 `Hct::new` 参数、`hue == 360.0` 的索引边界都不得 panic。
- 小进程需要动态配色时，宿主只传 `ThemeOptions` 的四个值，子进程用同一 crate 计算，不传整张色表，也不需要生成静态 `.slint` 色表。

## 5. 移植约束

以下各项照“惯用 Rust”写会与上游不一致，评审和实现都按此检查。

**数值**

1. JS `Math.round` 是半数向正无穷，`f64::round` 是远离零。提供等价函数，且不能写成 `(x + 0.5).floor()`。
2. 超越函数统一走 `libm`，保证各平台结果相同。上游的 `Math.pow`、`sin`、`cos` 取决于宿主（Node 26 上 `pow` 与 glibc 一致，与 `libm` 有 1 ulp 差），所以对拍契约是 **ARGB 完全一致**，中间浮点值按 1e-9 比较。
3. `sanitizeDegreesDouble(-1e-17)` 会得到 `360.0`，数组索引前要考虑。
4. `ViewingConditions` 默认值写成 `const`（求解器内层循环要读），数值取上游实际算出的值，测试按 `make()` 复算并以 1e-12 比较。

**dynamic color**

5. 2025 只对 `tonalSpot`、`neutral`、`vibrant`、`expressive` 生效，其余变体回退 2021。
6. `ColorSpecDelegateImpl2025 extends 2021` 与 `extendSpecVersion` 改为按角色 `match spec_version`，不模拟类继承。`*Dim` 只在 `watch` 分支被引用，不移植。
7. 2021 和 2025 是两套 `ColorCalculationDelegate`，`getTone` 算法不同，分别移植。
8. **2021 走 `TonalPalette::tone`（黄色色相的 tone 99 取 98 与 100 的平均），2025 直接 `Hct::from(hue, chroma * multiplier, tone)`，绕过该特例。** 不能统一。
9. 2025 的 `*Fixed` 角色只把 scheme 的 `is_dark`、`contrast_level` 改掉再取 tone，**色调板仍是原（可能是暗色的）scheme 的**。不得用 `DynamicScheme::new(.., false, 0.0, ..)` 重建。
10. 区分原始 `tone(s)` 与解析后的 `getTone(s)`：2021 的 `on*Container` 在 Fidelity/Content 下用前者。
11. `findDesiredChromaByTone`（2021）与 `findBestToneForChroma`（2025）会多走一步并返回该值（可能是 -1/101），原样保留。

**temperature**

12. `hctsByHue` 是 0..=360 共 361 项，按 `round(hue)` 索引（`#ff008b` 会取到 360）。冷暖两端取稳定排序的首尾：`min_by` 取首个最小值，`max_by` 取末个最大值。`analogous` 只有 content 用到 `analogous(3, 6)[2]`，只移植这一项。

**quantize / score**

13. Wu 的累加值超过 `i32`，平方项超过 `i64`：全部用 `f64`，与 JS number 相同。
14. Wsmeans 的 `.sort()` 不带比较函数，对对象数组是空操作，之后按簇下标使用该矩阵。不得按距离排序。
15. Wsmeans 上游用 `Math.random()` 初始化，TS 输出本身不确定。改用 mulberry32（种子 `0x42688`，每次量化重置，输出 `next_u32 as f64 / 4294967296.0`），同一图片永远得到同一结果。
16. 量化结果和打分依赖 `Map` 插入顺序与稳定排序；用 `Vec` 保序，不遍历 `HashMap` 输出。

## 6. 图片取色

`source_colors_from_image` 的流程：

1. 按内容嗅探格式，**显式白名单** PNG、JPEG、WebP、BMP。不能靠关闭 `image` 特性来限制：`backend/tauri` 开了 `ico`，feature 合并后单 crate 与整个 workspace 的行为会不同。版本与 `backend/tauri` 一致（0.25）。
2. 解码前设 `image::Limits`：单边 16384，`max_alloc` 256 MiB（容得下 8K 和超宽壁纸）。WebP 解码器另有临时缓冲不受此限，峰值内存按约两倍估计。输入字节上限由传输层负责。动图取首帧。
3. 任一边超过 128 px 时，直接对解码出的 `DynamicImage` 调 `thumbnail(128, 128)`（没有负瓣振铃，也不为大图另分配全尺寸 RGBA8），之后才 `into_rgba8()`。
4. 按行优先取 alpha == 255 的像素，`celebi(128)` 量化，`score(desired = 4, fallback = None)`。
5. 返回按适合度排序的候选色；没有可用颜色（全透明、近灰度、缩放后无不透明像素）时返回空，由调用方提示，不静默换成 Google Blue。

不做的事：ICC 色彩空间转换（Display P3 壁纸按 sRGB 解释）、EXIF 旋转、HEIC/AVIF。接系统壁纸前需重新评估。

同步且 CPU 密集，异步调用方放进 `spawn_blocking`。解码放在 `nyanpasu-theme` 的 `image` feature 中，而不是另设实现 crate 加端口：它是无 IO 的纯变换，只有一个实现。读文件或读壁纸仍由调用方完成。与上游的一致性边界在像素数组，解码和缩放不与 TS 对拍。

## 7. 一致性测试

生成器与防漂移是同一个前端 node 单元测试 `frontend/theme/tests/color-vectors.test.ts`，用 `toMatchFileSnapshot` 写文件：本地 `vitest -u` 重新生成，CI 只比对。Renovate 升级 MCU 时若输出变化，该测试失败，提示同步移植。

配套改动：

- `vitest.config.ts` 的 `unit` 项目加 `server.deps.inline: [/material-color-utilities/]`（已实测可加载）。
- 快照传入自行拼好的文本（每行一个用例，`.txt`），不传对象。
- 文件按所属 crate 放置：`backend/nyanpasu-color/tests/fixtures/`（`hct`、`scheme`、`primitives`、`quantize`）和 `backend/nyanpasu-theme/tests/fixtures/`（`syntax`）。Rust 侧用 `include_str!`：musl 验收容器不挂载源码。
- 两个目录在 `.gitattributes` 固定 `eol=lf`（Prettier 不处理 `.txt`，不需要忽略规则）。
- `changed-parts.ts` 在 `backend/**` 之前加一条规则，fixtures 变化同时跑 `frontend` 和 `backend`。

向量内容：

- `scheme`：种子覆盖默认、灰、黑、白、高饱和，以及黄 [105,125)、青 [170,207)、dislike [90,111]、hue ≥ 359.5（`#ff008b`），默认种子本身落在蓝 [250,270)；× 9 变体 × 2 模式，每行 49 色。spec 2025 对全部变体生成（回退变体借此验证回退），spec 2021 只对支持 2025 的 4 个变体生成。全部种子取对比度 0；{-1, -0.5, 0.25, 0.5, 0.75, 1} 只取默认、黄、`#ff008b` 三个种子，因为对比度曲线主要取决于变体而非种子。
- `hct`：色相/彩度/色调网格的正解与 `Argb` 反解。
- `primitives`：`TonalPalette::tone`（含黄色 tone 99，`scheme` 向量覆盖不到它）、`harmonize`（含 180° 与跨 0°）、`ratio_of_tones`（含越界）。
- `quantize`/`score`：合成像素数组，运行时以 §5.15 的 PRNG 替换 `Math.random`。须含唯一色数超过 `max_colors`、`filter` 开和关、色相间隔从 90° 退到 15° 的用例。
- `syntax`：`getSyntaxColors` 输出。

要求 ARGB 零误差。若个别向量无法一致，记录具体用例和原因后再决定，不放宽为通用容差。另在 `nyanpasu-theme` 测试图片解码、格式拒绝、超限拒绝、透明与灰度返回空。

## 8. 后续接入（本次不实施，仅确认接口够用）

- `NyanpasuClient` 增加纯查询（批量 `ThemeOptions` → `Theme` + 语法色，设置页色板一次取齐），RPC 命令是薄适配层，需对 HTTP 开放，否则 WebUI 失去主题。种子色在请求里的表示（字符串或数字）到时再定。
- 前端保留 CSS 变量拼接与 localStorage 缓存，只把算色换成 RPC；gallery 与 HCT 取色器继续用 TS MCU，由 §7 保证两边一致。
- 图片取色：RPC 传字节；系统壁纸路径由 `nyanpasu-os` 另行提供。
- M3E Slint crate 依赖 `nyanpasu-theme`，在自己的适配层把 `ColorScheme` 转为 `slint::Color`。

## 9. 提交顺序

每步可独立构建和测试。

1. `nyanpasu-color`：utils、HCT、色调板、blend、contrast；向量测试及其 CI/vitest 配套；§3 的全部登记项。
2. dislike、temperature、dynamic color 2021 + 2025、变体；`scheme` 向量。
3. 量化与打分；对应向量。
4. `nyanpasu-config` 改用 `nyanpasu-color` 的主题枚举；确认绑定无差异。
5. `nyanpasu-theme`：`generate`、语法色；该 crate 的登记项。
6. `image` feature 与取色测试。
