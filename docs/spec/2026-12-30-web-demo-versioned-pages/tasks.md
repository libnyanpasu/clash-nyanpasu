# Web Demo, Theme Studio & Multi-Version GitHub Pages Tasks (`docs/spec/2026-12-30-web-demo-versioned-pages/tasks.md`)

Execution plan for [design.md](design.md) r2 (Carbon-reviewed) on branch `feat/web-demo` (worktree `/home/keiko/Codes/clash-nyanpasu-web-demo`, base `origin/main` `a70e63492`).

## Execution Rules

- Worktree: `/home/keiko/Codes/clash-nyanpasu-web-demo` (`feat/web-demo` on Btrfs `/dev/nvme0n1p4`).
- One card = one atomic, buildable, verified commit (`workflow.md#git-commits`); stage explicit paths only (`git add <path>`).
- Regenerate generated artifacts (`pnpm run ops gen theme-wasm`, `pnpm run ops gen data-slots`, Paraglide compile, `gh actions-lock`) rather than hand-editing.
- Close [`libnyanpasu/libnyanpasu.github.io#1266`](https://github.com/libnyanpasu/libnyanpasu.github.io/pull/1266) (no website changes needed).

## Dependency Graph

```text
T1 @nyanpasu/mock core + shape test + boundary policy
  └─▶ T2 Demo world, scenarios, WASM theme RPC, full canCall table, moved generators & connectionDetails seam
        └─▶ T3 Runtime simulation, hasDesktopNativeBridge audit, createDemoHashHistory, storage isolation & Vite demo build
              ├─▶ T4 Multi-version catalog, DevTools API, hardened postMessage bridge & portaled DemoFloatingToolbar
              │     └─▶ T5 Theme Studio (/studio/) with version switcher, ConnectedButtonGroup, FloatingBoundary & WASM HCT
              └─▶ T6 ops check mock-free-dist (marker + .wasm) + ops release web-demo (snapshot/retention/assemble)
                    └─▶ T7 GitHub Pages workflow (refs/web-demo/snapshots) + ci.yml PR demo build + actions.lock + docs
```

---

### T1: `@nyanpasu/mock` package skeleton, shape test & boundary rules

- Create `frontend/mock/{package.json,tsconfig.json,src/index.ts}` (`private: true`, `"sideEffects": false`, exports `.`, `./generators`, `./protocol`), add project reference in root `tsconfig.json`.
- Implement `createMockBackend`, `MockHandlers` type inference from `RpcClient`, `toClientMethod`, demand-counted `createMockEventBus`, SVG data-URI `createMockIconTransport`, and `MOCK_BUILD_MARKER = '__nyanpasu_mock__'`.
- Add `@nyanpasu/mock` boundary rule to `scripts/src/frontend/policy.ts` and `scripts/src/frontend/frontend_boundaries_test.ts`.
- Add unit tests in `frontend/mock/tests/`: `shape.test.ts` (all generated `RpcClient` commands), `backend.test.ts` (unsupported + missing tracking, overrides, demand-stream start/stop with fake timers).
- **Verify**: `pnpm run ops gen theme-wasm && pnpm --filter @nyanpasu/mock typecheck && pnpm exec vitest run frontend/mock && pnpm run ops test frontend`.

### T2: Demo world, `default`/`empty`/`error` scenarios, WASM theme RPC, full `canCall` table & moved generators

- Move `mock-connections.ts` and `mock-traffic.ts` (and their tests) into `frontend/mock/src/generators/` and `frontend/mock/tests/` (keeping `./generators` 100% free of `MOCK_BUILD_MARKER` and `@nyanpasu/theme/wasm` imports); update all callers in `frontend/nyanpasu/` (`use-connection-rows.ts`, `usage-list.tsx`, `traffic-layout.tsx`, `perf/traffic.bench.test.tsx`, `tests/connections-*.browser.test.tsx` including `connections-split.browser.test.tsx`) with no re-export shims.
- Implement `DemoWorld` (seeding `config.language` from `initialLanguage`) and handlers across `meta` (`rpc_describe` with `host: 'generic'` and `HTTP_COMMANDS + DEMO_EXTRA_COMMANDS` covering Activity Center, Core Manager, Integrations, Storage/Backups, Meow logbook/traffic, STUN, `collect_logs`, while omitting `report_issue` and `open_candidate_config_window`; `get_usage_notice_required: false`), `theme` (`generate_themes`, `get_hct_color`, `get_colors_from_hct` via `@nyanpasu/theme/wasm`), `settings`, `storage`, `system`, `remote`, `native` (`get_detached_sections: []`), and `clash` (`core`, `profiles`, `proxies`, `rules`, `logs`, `traffic`, `ws`, `streams`).
- Add single optional `connectionDetails` seam on `RpcTransport` (`frontend/rpc/src/transport.ts` & `connection-details-transport.ts`) without extra provider prop threading.
- **Verify**: `pnpm typecheck && pnpm exec vitest run frontend/mock frontend/rpc frontend/query`.

### T3: Runtime simulation, `hasDesktopNativeBridge` audit, `createDemoHashHistory`, storage isolation & Vite demo build

- Add `src/demo/runtime.ts` (`simulatedRuntime` for `windows`, `macos`, `linux`, `mobile`, `browser`), `src/demo/history.ts` (`createDemoHashHistory` isolating hash search params from outer `?platform=` / `?embed=`), and `src/services/runtime.ts` (`getRuntime()`, `hasDesktopNativeBridge`).
- Update `createBrowserAdapter(runtime = detectRuntime())` in `frontend/platform/src/index.ts` and pass `getRuntime()` at all 6 call sites (`feedback-provider.tsx`, `editor/profile/index.tsx`, `header-help-action.tsx`, `help-links.ts`, `open-external.ts`, `open-editor.ts`).
- Gate native desktop RPC in `clipboard.ts`, `file-picker.ts`, `notification.ts`, and `__root.tsx` (`reportWindowReady`) on `hasDesktopNativeBridge(getRuntime())` (preserving Android `mobile + tauri` and LuCI `browser + luci`); handle mock `CollectLogItem` download; enable in-app editor navigation in `open-editor.ts` for mock builds.
- Isolate shared-origin `localStorage`: pass static mock `initialSnapshot` + no-op principal `reload` to `AuthBootstrapGate` in `__root.tsx`; seed `DemoWorld` `initialLanguage` from `getCachedLanguage()` / `navigator.languages`; skip writing FOUC `theme-cache` / `custom-css-cache` to `localStorage` under `?embed=studio`; set `networkMode: 'always'` for mock builds in `services/rpc.ts` and `LanguageProvider`.
- Configure `mode === 'demo'` in `frontend/nyanpasu/vite.config.ts` (`base: './'`, omit `experimental.renderBuiltUrl`, `outDir: 'dist-demo'`, `NYANPASU_DEMO_APP_ONLY`, `DEMO_VERSION_ID`, `optimizeDeps.entries`), `.env.demo`, `knip.config.ts`, ignore files, and `web:dev:demo` / `web:build:demo`.
- **Verify**: `pnpm typecheck && pnpm knip && pnpm run web:build:demo && pnpm exec vitest run frontend/platform frontend/nyanpasu/tests/demo-runtime.test.ts frontend/nyanpasu/tests/demo-history.test.ts`.

### T4: Multi-version catalog (`versions.json`), `window.nyanpasu`, hardened `postMessage` bridge & `<DemoFloatingToolbar />`

- Implement `frontend/mock/src/protocol.ts` (`DEMO_BRIDGE_CHANNEL`, capability-advertising `ready`, `event.source` verification on both client & server, pending-request cleanup on reload/`ready`) + `protocol.test.ts`.
- Implement `src/demo/versions.ts` (`resolveDemoSiteRoot`, `new URL` version URL builder, `loadDemoVersions` with `@root/package.json` fallback) + `demo-versions.test.ts`.
- Implement `src/demo/install.ts` (`window.nyanpasu` with `mock`, `scenario`, `theme`, `router` with same-pathname no-op, `versions`, promise-queued `writeCustomCss`, and `serveDemoBridge` when `embed=studio`).
- Implement lazy portaled `<DemoFloatingToolbar />` inside `AuthenticatedApp`'s `FloatingInsetProvider` tree (using `FloatingToolbar surface="glass"` + `useFloatingBottomInset('dock')` + `useFloatingObstacle`, hidden on `embed=studio|clean`, localized `demo_*` strings across all 6 locales).
- **Verify**: `pnpm typecheck && pnpm exec vitest run frontend/mock/tests/protocol.test.ts frontend/nyanpasu/tests/demo-versions.test.ts frontend/nyanpasu/tests/demo-install.browser.test.ts`.

### T5: Theme Studio (`studio/index.html` + `src/studio/`) with multi-version preview switcher

- Move `monaco-theme.ts` to `src/utils/monaco-theme.ts` and update callers.
- Build `studio/index.html` (`../src/assets/image/logo.ico` favicon) and `src/studio/` (`main.tsx` awaiting `loadThemeWasm()`, `studio-app.tsx` with `FloatingBoundaryProvider`, `studio-toolbar.tsx` with `Select variant="chip"` Version/Platform/Route + `ConnectedButtonGroup` Size/Mode + WASM `HctColorPicker` + `< 1100px` responsive wrap, `css-editor-pane.tsx`, `preview-pane.tsx`, `use-studio-state.ts`, `use-studio-theme.ts`).
- Add `studio_*` message keys to all 6 locale files (`en`, `zh-cn`, `zh-tw`, `ja`, `ko`, `ru`) and regenerate `src/generated/data-slots.gen.ts` (`pnpm run ops gen data-slots`).
- **Verify**: `pnpm typecheck && pnpm lint:oxlint && pnpm lint:styles && pnpm knip && pnpm run web:build:demo` + browser tests covering version switching and LESS replay.

### T6: `ops check mock-free-dist` (marker + `.wasm`) & `ops release web-demo` scripts

- Implement `scripts/src/frontend/mock-free-dist.ts` + `mock-free-dist_test.ts` with `defineCommand` (rejecting both `MOCK_BUILD_MARKER` in scripts and any `.wasm` file in `backend/tauri/tmp/dist`), register `check mock-free-dist` in `scripts/src/cli.ts`.
- Implement `scripts/src/release/web-demo.ts` + `web-demo_test.ts` (strict `--tag` regex validation `/^v\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/`, `snapshot` with SemVer sorting & 8-stable / 4-newer-prerelease retention pruning, `delete`, and `assemble` generating `_site/v/<tag>/`, `_site/versions.json`, `_site/.nojekyll`), register `release web-demo` in `scripts/src/cli.ts`, and document both in `scripts/README.md`.
- **Verify**: `pnpm run lint:ts:scripts && pnpm run ops test frontend && pnpm run ops test release/web-demo && pnpm run web:build && pnpm run ops check mock-free-dist`.

### T7: GitHub Pages workflow (`refs/web-demo/snapshots`), `ci.yml` PR build gate & developer docs

- Add `.github/workflows/deploy-web-demo.yml` (`[Release] Deploy Web Demo`: 3-part SemVer pinned actions, Plumber-compliant `env:` passing, job-level `concurrency`, `refs/web-demo/snapshots` parentless orphan storage, explicit `ref: main` checkout in `deploy_pages`, and `.build_type == "workflow"` Pages preflight).
- Update `.github/workflows/ci.yml` (`pnpm run web:build:demo` in `build_frontend`; `pnpm run ops check mock-free-dist` in `lint` on Ubuntu when `FRONTEND` or `BACKEND` is true) and regenerate `.github/workflows/actions.lock` via `gh actions-lock`.
- Update `README.md`, `docs/development/frontend-packages.md`, `docs/development/frontend-platform.md`, `docs/development/scripts.md`, and `docs/development/workflow.md`.
- **Verify**: `pnpm lint && pnpm typecheck && pnpm knip && pnpm run test:scripts && pnpm test:frontend`.
