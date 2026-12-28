# React Compiler (Oxc) Pilot & Bailout Reference

Baseline: `main` (`a80340105`), pilot: `build/react-compiler` (`75178f69b`),
`oxc-transform-react@0.164.0`, `@vitejs/plugin-react@6.4.0`, `react@19.3.1`,
`vite@8.4.6` / `rolldown@1.6.0`.

## Configuration

Enabled for `frontend/*/src` in `frontend/nyanpasu/vite.config.react.ts` using
`infer` mode with `validateNoImpureFunctionsInRender: true` (preventing impure
calls such as `Date.now()` from being frozen across renders).

## Compilation coverage

Across 1,020 tracked TS/TSX source files (excluding `.d.ts`), Oxc identified
1,878 React components and hooks: **1,780 compiled (94.78%)** and **98 bailed
out** conservatively (preserving original runtime semantics).

| Package    | Candidates |  Compiled | Memoized slots | Bailed out | Production build (compiled / candidates) |
| ---------- | ---------: | --------: | -------------: | ---------: | ---------------------------------------- |
| `nyanpasu` |      1,269 |     1,191 |          1,154 |         78 | 1,182 / 1,260                            |
| `ui`       |        372 |       364 |            330 |          8 | 364 / 372                                |
| `query`    |        139 |       132 |            118 |          7 | 132 / 139                                |
| `platform` |         12 |        11 |             10 |          1 | 11 / 12                                  |
| `hooks`    |          7 |         5 |              1 |          2 | 5 / 7                                    |
| `gallery`  |         79 |        77 |             76 |          2 | Separate entry                           |
| **Total**  |  **1,878** | **1,780** |      **1,689** |     **98** | **1,694 / 1,790**                        |

## Dependency compatibility boundaries

- **`@tanstack/react-virtual` (3.15.4) & `@tanstack/react-table` (9.3.8)**: all
  12 `useVirtualizer` call sites bail out automatically; components using them
  keep manual `useMemo` / `useCallback`.
- **`react-hook-form` (7.94.0)**: all 3 `form.watch` call sites bail out
  automatically due to mutable internal state.
- **`@tanstack/react-router` (1.171.0) & `@tanstack/react-query` (5.108.10)**:
  route splitting succeeds; `animated-outlet.tsx` bails out on ref access;
  `frontend/query` compiles 132/139 hooks (review manual memo dependencies such
  as `frontend/query/src/ipc/use-clash-proxies.ts:138` before removing them).
- **`@inlang/paraglide-js` (3.5.1)**: `getLocale()` may be memoized by the
  compiler; current locale switching reloads the page, so future live locale
  switching would need an explicit reactive input.

## Bailout breakdown (98 functions)

By primary reason: 33 unsupported syntax (`try`/`finally` without `catch`,
computed property in object destructuring, etc.), 30 ref access during render,
15 incompatible third-party library APIs (`useVirtualizer`, `form.watch`), 12
impure calls during render, 4 manual memo/dependency preservation, 2 mutability
issues, 1 dynamic hook, 1 internal compiler diagnostic.

Do **not** remove manual `useMemo` / `useCallback` from any function listed
below until the underlying bailout reason is resolved and verified.

| File & Line                                                                                                  | Reason                                                                                                                                |
| ------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------- |
| `frontend/gallery/src/sections/activity-center-page.tsx:189`                                                 | 渲染期间读写或传递 ref Cannot access refs during render                                                                               |
| `frontend/gallery/src/sections/components/inputs-page.tsx:159`                                               | 暂不支持解构中的计算属性 (BuildHIR::lowerAssignment) Handle computed properties in ObjectPattern                                      |
| `frontend/hooks/src/index.ts:92`                                                                             | 渲染期间读写或传递 ref Cannot access refs during render                                                                               |
| `frontend/hooks/src/index.ts:158`                                                                            | 暂不支持 try / finally `try`/`finally` without `catch` is not supported by React Compiler                                             |
| `frontend/nyanpasu/src/components/activity/activity-action.tsx:93`                                           | 暂不支持 try / finally `try`/`finally` without `catch` is not supported by React Compiler                                             |
| `frontend/nyanpasu/src/components/activity/activity-entry.tsx:35`                                            | 渲染时调用非纯函数 Cannot call impure function during render                                                                          |
| `frontend/nyanpasu/src/components/activity/activity-entry.tsx:63`                                            | 渲染时调用非纯函数 Cannot call impure function during render                                                                          |
| `frontend/nyanpasu/src/components/activity/activity-entry.tsx:87`                                            | 渲染时调用非纯函数 Cannot call impure function during render                                                                          |
| `frontend/nyanpasu/src/components/activity/activity-hydrator.tsx:26`                                         | 暂不支持 try / finally (BuildHIR::lowerStatement) Handle TryStatement with a finalizer ('finally') clause                             |
| `frontend/nyanpasu/src/components/activity/activity-panel.tsx:571`                                           | 渲染时调用非纯函数 Cannot call impure function during render                                                                          |
| `frontend/nyanpasu/src/components/activity/bridges/core-download.tsx:44`                                     | 暂不支持 try 内 throw (BuildHIR::lowerStatement) Support ThrowStatement inside of try/catch                                           |
| `frontend/nyanpasu/src/components/providers/context-menu-provider.tsx:55`                                    | 渲染期间读写或传递 ref Cannot access refs during render                                                                               |
| `frontend/nyanpasu/src/components/providers/context-menu-provider.tsx:141`                                   | 渲染期间读写或传递 ref Cannot access refs during render                                                                               |
| `frontend/nyanpasu/src/components/providers/context-menu-provider.tsx:180`                                   | 渲染期间读写或传递 ref Cannot access refs during render                                                                               |
| `frontend/nyanpasu/src/components/providers/system-back-handler.tsx:117`                                     | 渲染期间读写或传递 ref Cannot access refs during render                                                                               |
| `frontend/nyanpasu/src/components/providers/theme-provider.tsx:127`                                          | 渲染期间读写或传递 ref Cannot access refs during render                                                                               |
| `frontend/nyanpasu/src/components/proxies/node-inspector/proxy-node-inspector-content.tsx:105`               | 暂不支持 try / finally `try`/`finally` without `catch` is not supported by React Compiler                                             |
| `frontend/nyanpasu/src/components/router/animated-outlet.tsx:238`                                            | 渲染期间读写或传递 ref Cannot access refs during render                                                                               |
| `frontend/nyanpasu/src/components/router/animated-outlet.tsx:433`                                            | 渲染期间读写或传递 ref Cannot access refs during render                                                                               |
| `frontend/nyanpasu/src/components/ui/highlighted-code.tsx:35`                                                | 不能安全调整表达式顺序 (BuildHIR::node.lowerReorderableExpression) Expression type `ConditionalExpression` cannot be safely reordered |
| `frontend/nyanpasu/src/components/widgets/provider.tsx:48`                                                   | 渲染期间读写或传递 ref Cannot access refs during render                                                                               |
| `frontend/nyanpasu/src/components/widgets/widget-provider-updates.tsx:105`                                   | 渲染时调用非纯函数 Cannot call impure function during render                                                                          |
| `frontend/nyanpasu/src/components/widgets/widget-proxy-mode.tsx:119`                                         | 暂不支持 try / finally (BuildHIR::lowerStatement) Handle TryStatement with a finalizer ('finally') clause                             |
| `frontend/nyanpasu/src/components/widgets/widget-subscription-quota.tsx:114`                                 | 暂不支持 try / finally (BuildHIR::lowerStatement) Handle TryStatement with a finalizer ('finally') clause                             |
| `frontend/nyanpasu/src/components/widgets/widget-subscription-schedule.tsx:136`                              | 暂不支持 try / finally (BuildHIR::lowerStatement) Handle TryStatement with a finalizer ('finally') clause                             |
| `frontend/nyanpasu/src/hooks/use-deep-link-import.ts:28`                                                     | 渲染期间读写或传递 ref Cannot access refs during render                                                                               |
| `frontend/nyanpasu/src/pages/(editor)/editor/_modules/shortcuts.ts:76`                                       | 渲染期间读写或传递 ref Cannot access refs during render                                                                               |
| `frontend/nyanpasu/src/pages/(first-run)/first-run/index.tsx:43`                                             | 暂不支持 try / finally (BuildHIR::lowerStatement) Handle TryStatement with a finalizer ('finally') clause                             |
| `frontend/nyanpasu/src/pages/(main)/main/_modules/use-folder-collapsed.ts:21`                                | 编译器内部别名分析失败 [InferMutationAliasingEffects] Expected value kind to be initialized                                           |
| `frontend/nyanpasu/src/pages/(main)/main/connections/list/_modules/active-viewer.tsx:40`                     | 渲染期间读写或传递 ref Cannot access refs during render                                                                               |
| `frontend/nyanpasu/src/pages/(main)/main/connections/list/_modules/all-viewer.tsx:153`                       | 渲染期间读写或传递 ref Cannot access refs during render                                                                               |
| `frontend/nyanpasu/src/pages/(main)/main/connections/list/_modules/cells.tsx:115`                            | 渲染时调用非纯函数 Cannot call impure function during render                                                                          |
| `frontend/nyanpasu/src/pages/(main)/main/connections/list/_modules/connections-card-list.tsx:59`             | 库返回的值不能安全缓存 Use of incompatible library                                                                                    |
| `frontend/nyanpasu/src/pages/(main)/main/connections/list/_modules/connections-table.tsx:143`                | 库返回的值不能安全缓存 Use of incompatible library                                                                                    |
| `frontend/nyanpasu/src/pages/(main)/main/connections/list/_modules/use-connection-rows.ts:128`               | 渲染期间读写或传递 ref Cannot access refs during render                                                                               |
| `frontend/nyanpasu/src/pages/(main)/main/connections/list/_modules/use-connection-rows.ts:191`               | 渲染期间读写或传递 ref Cannot access refs during render                                                                               |
| `frontend/nyanpasu/src/pages/(main)/main/dashboard/index.tsx:116`                                            | 渲染期间读写或传递 ref Cannot access refs during render                                                                               |
| `frontend/nyanpasu/src/pages/(main)/main/logs/list/_modules/file-logs.tsx:363`                               | 库返回的值不能安全缓存 Use of incompatible library                                                                                    |
| `frontend/nyanpasu/src/pages/(main)/main/logs/list/index.tsx:137`                                            | 库返回的值不能安全缓存 Use of incompatible library                                                                                    |
| `frontend/nyanpasu/src/pages/(main)/main/profiles/$type/detail/$uid.tsx:77`                                  | 渲染期间读写或传递 ref Cannot access refs during render                                                                               |
| `frontend/nyanpasu/src/pages/(main)/main/profiles/_modules/profile-card-subscription.tsx:82`                 | 渲染时调用非纯函数 Cannot call impure function during render                                                                          |
| `frontend/nyanpasu/src/pages/(main)/main/profiles/_modules/profile-quick-import.tsx:21`                      | 库返回的值不能安全缓存 Use of incompatible library                                                                                    |
| `frontend/nyanpasu/src/pages/(main)/main/profiles/_modules/profile-sections.tsx:22`                          | 闭包改写外部变量 Cannot reassign variable after render completes                                                                      |
| `frontend/nyanpasu/src/pages/(main)/main/profiles/_modules/profiles-dnd-provider.tsx:32`                     | 渲染期间读写或传递 ref Cannot access refs during render                                                                               |
| `frontend/nyanpasu/src/pages/(main)/main/profiles/_modules/profiles-layout-provider.tsx:58`                  | 渲染期间读写或传递 ref Cannot access refs during render                                                                               |
| `frontend/nyanpasu/src/pages/(main)/main/profiles/_modules/use-transform-chain-draft.ts:22`                  | 暂不支持 try / finally `try`/`finally` without `catch` is not supported by React Compiler                                             |
| `frontend/nyanpasu/src/pages/(main)/main/profiles/inspect/_modules/diff-viewer.tsx:160`                      | 库返回的值不能安全缓存 Use of incompatible library                                                                                    |
| `frontend/nyanpasu/src/pages/(main)/main/profiles/inspect/_modules/step-detail.tsx:43`                       | 无法保留手工缓存语义 Existing memoization could not be preserved                                                                      |
| `frontend/nyanpasu/src/pages/(main)/main/profiles/inspect/_modules/yaml-viewer.tsx:40`                       | 库返回的值不能安全缓存 Use of incompatible library                                                                                    |
| `frontend/nyanpasu/src/pages/(main)/main/providers/index.tsx:79`                                             | 渲染时调用非纯函数 Cannot call impure function during render                                                                          |
| `frontend/nyanpasu/src/pages/(main)/main/providers/proxies/_modules/info-card.tsx:14`                        | 渲染时调用非纯函数 Cannot call impure function during render                                                                          |
| `frontend/nyanpasu/src/pages/(main)/main/providers/proxies/_modules/subscription-card.tsx:13`                | 渲染时调用非纯函数 Cannot call impure function during render                                                                          |
| `frontend/nyanpasu/src/pages/(main)/main/providers/rules/_modules/info-card.tsx:45`                          | 渲染时调用非纯函数 Cannot call impure function during render                                                                          |
| `frontend/nyanpasu/src/pages/(main)/main/providers/rules/_modules/provider-rules-section.tsx:304`            | 库返回的值不能安全缓存 Use of incompatible library                                                                                    |
| `frontend/nyanpasu/src/pages/(main)/main/proxies/_modules/proxies-dnd-provider.tsx:35`                       | 渲染期间读写或传递 ref Cannot access refs during render                                                                               |
| `frontend/nyanpasu/src/pages/(main)/main/proxies/_modules/proxies-layout-provider.tsx:62`                    | 渲染期间读写或传递 ref Cannot access refs during render                                                                               |
| `frontend/nyanpasu/src/pages/(main)/main/proxies/group/$name.tsx:90`                                         | 库返回的值不能安全缓存 Use of incompatible library                                                                                    |
| `frontend/nyanpasu/src/pages/(main)/main/rules/list/index.tsx:98`                                            | 库返回的值不能安全缓存 Use of incompatible library                                                                                    |
| `frontend/nyanpasu/src/pages/(main)/main/settings/about/credits/_modules/credit-list.tsx:121`                | 库返回的值不能安全缓存 Use of incompatible library                                                                                    |
| `frontend/nyanpasu/src/pages/(main)/main/settings/about/updates/_modules/update-source-selector.tsx:177`     | 暂不支持 try / finally (BuildHIR::lowerStatement) Handle TryStatement with a finalizer ('finally') clause                             |
| `frontend/nyanpasu/src/pages/(main)/main/settings/clash/control/_modules/web-ui.tsx:120`                     | 库返回的值不能安全缓存 Use of incompatible library                                                                                    |
| `frontend/nyanpasu/src/pages/(main)/main/settings/clash/dns/tools/_modules/dns-tools.tsx:32`                 | 暂不支持 try / finally (BuildHIR::lowerStatement) Handle TryStatement with a finalizer ('finally') clause                             |
| `frontend/nyanpasu/src/pages/(main)/main/settings/clash/network/_modules/proxy-port-config.tsx:120`          | 库返回的值不能安全缓存 Use of incompatible library                                                                                    |
| `frontend/nyanpasu/src/pages/(main)/main/settings/clash/network/_modules/transparent-proxy-config.tsx:63`    | 暂不支持 try / finally (BuildHIR::lowerStatement) Handle TryStatement with a finalizer ('finally') clause                             |
| `frontend/nyanpasu/src/pages/(main)/main/settings/nyanpasu/_modules/tray-icon-config.tsx:109`                | 动态调用 Hook Hooks must be the same function on every render, but this value may change over time                                    |
| `frontend/nyanpasu/src/pages/(main)/main/settings/nyanpasu/_modules/tray-icon-config.tsx:278`                | 暂不支持 try / finally (BuildHIR::lowerStatement) Handle TryStatement with a finalizer ('finally') clause                             |
| `frontend/nyanpasu/src/pages/(main)/main/settings/nyanpasu/interface/_modules/custom-css-name-dialog.tsx:9`  | 暂不支持 try / finally (BuildHIR::lowerStatement) Handle TryStatement with a finalizer ('finally') clause                             |
| `frontend/nyanpasu/src/pages/(main)/main/settings/nyanpasu/interface/theme/index.tsx:49`                     | 暂不支持 try / finally (BuildHIR::lowerStatement) Handle TryStatement with a finalizer ('finally') clause                             |
| `frontend/nyanpasu/src/pages/(main)/main/settings/nyanpasu/remote-access/_modules/open-router-web-ui.tsx:13` | 暂不支持 try 内 throw (BuildHIR::lowerStatement) Support ThrowStatement inside of try/catch                                           |
| `frontend/nyanpasu/src/pages/(main)/main/settings/nyanpasu/remote-access/_modules/permission-grid.tsx:39`    | 暂不支持解构中的计算属性 (BuildHIR::lowerAssignment) Handle computed properties in ObjectPattern                                      |
| `frontend/nyanpasu/src/pages/(main)/main/settings/nyanpasu/remote-access/_modules/port-settings.tsx:21`      | 暂不支持 try / finally (BuildHIR::lowerStatement) Handle TryStatement with a finalizer ('finally') clause                             |
| `frontend/nyanpasu/src/pages/(main)/main/settings/nyanpasu/shortcuts/_modules/hotkey-field.tsx:44`           | 暂不支持 try / finally (BuildHIR::lowerStatement) Handle TryStatement with a finalizer ('finally') clause                             |
| `frontend/nyanpasu/src/pages/(main)/main/settings/system/service/_modules/service-operation-context.tsx:41`  | 暂不支持 try / finally (BuildHIR::lowerStatement) Handle TryStatement with a finalizer ('finally') clause                             |
| `frontend/nyanpasu/src/pages/(main)/main/topology/$dimension/_modules/usage-list.tsx:96`                     | 库返回的值不能安全缓存 Use of incompatible library                                                                                    |
| `frontend/nyanpasu/src/pages/(main)/main/topology/_modules/traffic-layout.tsx:206`                           | 无法保留手工缓存语义 Existing memoization could not be preserved                                                                      |
| `frontend/nyanpasu/src/pages/(main)/main/topology/meow/_modules/meow-traffic.tsx:102`                        | 渲染时调用非纯函数 Cannot call impure function during render                                                                          |
| `frontend/nyanpasu/src/pages/(main)/route.tsx:40`                                                            | 渲染期间读写或传递 ref Cannot access refs during render                                                                               |
| `frontend/nyanpasu/src/pages/(tray-menu)/tray-menu/_modules/hooks.ts:12`                                     | 暂不支持 try / finally `try`/`finally` without `catch` is not supported by React Compiler                                             |
| `frontend/nyanpasu/src/pages/(tray-menu)/tray-menu/proxies/group/$name.tsx:105`                              | 暂不支持 try / finally (BuildHIR::lowerStatement) Handle TryStatement with a finalizer ('finally') clause                             |
| `frontend/nyanpasu/src/pages/(tray-menu)/tray-menu/proxies/group/$name.tsx:157`                              | 暂不支持 try / finally `try`/`finally` without `catch` is not supported by React Compiler                                             |
| `frontend/nyanpasu/src/pages/(tray-menu)/tray-menu/proxies/group/$name.tsx:317`                              | 库返回的值不能安全缓存 Use of incompatible library                                                                                    |
| `frontend/nyanpasu/src/pages/__root.tsx:299`                                                                 | 修改不可变值 This value cannot be modified                                                                                            |
| `frontend/platform/src/react.tsx:47`                                                                         | useMemo 未传内联函数 Expected the first argument to be an inline function expression                                                  |
| `frontend/query/src/hooks/use-kv-storage.ts:57`                                                              | 渲染期间读写或传递 ref Cannot access refs during render                                                                               |
| `frontend/query/src/ipc/use-app-dirs.ts:14`                                                                  | 暂不支持 try / finally `try`/`finally` without `catch` is not supported by React Compiler                                             |
| `frontend/query/src/ipc/use-clash-connections.ts:11`                                                         | 暂不支持 try / finally (BuildHIR::lowerStatement) Handle TryStatement with a finalizer ('finally') clause                             |
| `frontend/query/src/ipc/use-clash-logs.ts:50`                                                                | 暂不支持 try / finally (BuildHIR::lowerStatement) Handle TryStatement with a finalizer ('finally') clause                             |
| `frontend/query/src/ipc/use-clash-proxies.ts:98`                                                             | 手工缓存缺依赖 Found missing memoization dependencies                                                                                 |
| `frontend/query/src/ipc/use-file-logs.ts:44`                                                                 | 暂不支持 try / finally (BuildHIR::lowerStatement) Handle TryStatement with a finalizer ('finally') clause                             |
| `frontend/query/src/provider/clash-ws-provider.tsx:114`                                                      | 暂不支持 try / finally (BuildHIR::lowerStatement) Handle TryStatement with a finalizer ('finally') clause                             |
| `frontend/ui/src/code-block.tsx:160`                                                                         | 动态 import (BuildHIR::lowerExpression) Handle Import expressions                                                                     |
| `frontend/ui/src/dnd-grid/dnd-grid-item.tsx:126`                                                             | 渲染期间读写或传递 ref Cannot access refs during render                                                                               |
| `frontend/ui/src/dnd-grid/dnd-grid.tsx:54`                                                                   | 渲染期间读写或传递 ref Cannot access refs during render                                                                               |
| `frontend/ui/src/dnd-grid/use-grid-layout.ts:5`                                                              | 渲染期间读写或传递 ref Cannot access refs during render                                                                               |
| `frontend/ui/src/drawer.tsx:165`                                                                             | 渲染期间读写或传递 ref Cannot access refs during render                                                                               |
| `frontend/ui/src/drawer.tsx:229`                                                                             | 渲染期间读写或传递 ref Cannot access refs during render                                                                               |
| `frontend/ui/src/file-drop-zone.tsx:141`                                                                     | 暂不支持 try / finally (BuildHIR::lowerStatement) Handle TryStatement with a finalizer ('finally') clause                             |
| `frontend/ui/src/shared-tooltip.tsx:62`                                                                      | 渲染期间读写或传递 ref Cannot access refs during render                                                                               |
