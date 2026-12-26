# 内核分发接入 manifest v2 · r7 实施与验收

2026-12-26。按[设计](design.md)的职责边界拆分可独立验证的草稿 PR。只合入准备能力不能视为具备发布条件。

## 依赖与发布

| 波次 | runtime        | 应用后端    | CI 与发布           | RPC 与前端   |
| ---- | -------------- | ----------- | ------------------- | ------------ |
| W0   | M0 双仓夹具    | S0 → M0     | 协议确认            | UX0          |
| W1   | R1、R2a、R2b   | A1+C1 → A2  | C3a                 | 等待 UX0     |
| W2   | R3 汇合        | A3、C3b     | K1 → K2             | 准备跨端用例 |
| W3   | 提供 v3 资产   | A6+C2 → C3c | 三平台联测          | A4 → A5      |
| W4   | 升级、卸载联测 | B1          | N 验收，后续 B2、C4 | 修复流程验收 |

两仓工作树、Cargo target 和前端输出独立。各仓同一时刻只由对应层生成 Cargo.lock。A6 独占 gitlink。影响 wire 的层由集成者统一重生权限、能力表和三份绑定，禁止分支各手改生成文件。C3a 推送后给 R3 同步原文路径、commit 与 SHA-256。

- 门禁一（Release N）要求 A1–A6、R3、K1、K2、C1–C3、B1 同时可用。构建链可先切换，受管生产入口须与服务和迁移联合发布。保留八项 externalBin、便携包与双向兼容范围。
- 门禁二（最早 Release N+1）先证明迁移和交集持续可用，再考虑 B2 与 C4。本轮不减包，不启用新硬下限。

## 可独立验收的任务

| 卡片与前置             | 改动面和目标                                                                                      | 验收判据                                                                           | 主要风险                   |
| ---------------------- | ------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- | -------------------------- |
| S0                     | 更新 design.md、tasks.md 的基线、决策与协议                                                       | r6 漂移已修订，标明 r5 审查范围                                                    | 旧审查不覆盖新协议         |
| M0 · S0                | 两仓锁定 94bef8d335abad4ebb0fda861fac2cefc47c047f，updater 与服务各自编入双公钥                   | f0ddf75 原文验签，改字节、空集、错键失败，核对 normal 闭包与 specta 实例           | 换行破坏签名，误带签发依赖 |
| UX0 · S0               | 变体、修复、升级阻断两套交互草图                                                                  | 负责人确认后实施相关 UI                                                            | 窄屏、远端与静默启动遗漏   |
| R1 · M0                | runtime metadata 清除分发镜像类型，定义哈希身份                                                   | 查外部消费者，独立编译和严格解码测试                                               | 公开 API 破坏              |
| R2a · M0               | service-runtime 私库、三来源、安装目录与句柄检查                                                  | Windows 与 Unix 祖先、链接、替换竞争、换件重批测试，未完整接入前不宣告能力         | 跨权限来源混淆             |
| R2b · M0               | IPC client 与 routing 新增 /v2/core/ingest                                                        | 大于 50 MB、短读、溢出、尾随、并发、超时、断连清理                                 | 误用 JSON 限额             |
| A1+C1 · M0             | paths 推导 core-bin，config 保护选择，contracts 验证记录与版本，runtime-values 承载受阻原因       | 六槽真实样本、边界、错误前缀、错哈希、损坏不回退，边界与架构门通过                 | 误认普通偏好为授权         |
| A2 · A1+C1             | updater/catalog 与可选 prepare-cli，共用验签、镜像、历史交集、滚动解析和解包                      | 假 HTTP 验错配重取、防回放、四级限额、错误分类、musl 构建与进度生命周期            | 错误变体或弱摘要回退       |
| C3a · C1               | 仓根 core-compat.json 与 scripts/src/release、updater 绑定目标包并签发声明                        | stable、beta、nightly、固定 WebView 与 SourceForge 校验，同包声明一致              | 错读主线策略或混用目标     |
| R3 · R1、R2a、R2b、C3a | manager_bridge、core-manager、IPC 去除旧 start，服务 3.0.0 内置同源策略并公布摘要                 | check 与 Reconcile 强制哈希，探测、预检、重启均重核，离线零验签，升级保库卸载清库  | 服务与应用版本错位         |
| A3 · A1+C1、A2         | contracts、os 实现 ManagedCoreStore 和原子事务，删除提权复制及组合根安装目录注入                  | 错拷贝、断电、占用、同程序复用、companion 交换恢复。生产切换留待联合接线           | v1 绝不能标 Migrated       |
| K1 · A2                | prepare/check.ts 先过滤再调用宿主工具，删除手写 parser 与 alpha 回退，更新测试套件、CI 分类和文档 | 九项强印记，arm64 交叉准备，fixed-webview 单项不编译，拒绝错签与弱摘要             | 误运行目标架构文件         |
| K2 · K1                | 删除 manifest.ts 抓取器，ops gen manifest 与 daily 单向投影                                       | 含 clash_premium，校验旧 URL，失败不覆盖，移除 dev 二次运行                        | 2.0.x 仍需滚动资产         |
| C3b · C3a              | Tauri app_update 验签验包，PreparedAppUpdate 和更新快照携带类型化状态                             | 错包、缺槽、缺声明、错目标与未知 schema 拒绝，策略变更失效旧身份                   | 误报最新版                 |
| A6+C2 · R3、A3         | 接入 gitlink、service/compat、actor_v2、reconciler 与 core_lifecycle，流式收录与两阶段确认        | 受阻零启动与预检，切换、恢复、接管、复用和停机均覆盖，断网清缓存可用               | 提交后失联须查实况         |
| C3c · A6+C2、C3b、UX0  | app_update 三路安装前串行复核，设置与活动中心共用交集引导                                         | 自动、手动、缓存、直接 RPC 拒绝时安装器零调用，换槽、重试和并发重算                | 旧放行决定被复用           |
| A4 · A2、A3、A6        | 删除 Rust v1，更新 facade、system RPC、specta_export、query 和进度桥                              | 查询只读、刷新桌面专用，HTTP、Local、CLI、LuCI 审计，重生绑定及权限后无差异        | 权限扩张或丢任务 ID        |
| A5 · A4、UX0           | core-manager 页面、首次运行与静默修复入口、六语消息                                               | 复用 UI 与 data-slot，无 JSX 嵌套三元，桌面和 WebUI 组件测试，交付宽窄明暗前后截图 | 混淆不支持与缺失           |
| B1 · A5、C3c           | 启动迁移受控随包非默认槽，核对身份和来源                                                          | 幂等、不覆盖、失败可修复，八项随包与三平台升级矩阵                                 | 错误授予服务权限           |

## 后续与排除范围

- B2 修改 tauri.conf.json、portable.ts 和默认准备集合，只保留 mihomo、nyanpasu-service、nyanpasu-cli。开发可显式拉齐六槽，安装器仍结束全部六核进程。
- C4 验证每个升级起点、平台和变体，持续监控八条历史滑出。无交集时旧入口锚定 N，新入口承载硬下限。2.0.x 退役后删除兼容投影。
- 构建期三项 geodata 已列入 K1。运行时 geodata 更新、未收录的辅助件改造、sing-box、DLL 扩展信任、本地导入和自定义来源不在本批。

每层按开发指南执行格式、Clippy、相关测试和边界检查。Rust 枚举由 strum 派生。用户可见变更同步中英文文档。所有分支保持草稿，双审通过前不发布。
