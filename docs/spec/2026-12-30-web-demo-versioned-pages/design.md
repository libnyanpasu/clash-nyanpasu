# Web Demo, Theme Studio & Multi-Version GitHub Pages Design (`docs/spec/2026-12-30-web-demo-versioned-pages/design.md`)

r2 (Carbon-reviewed) · 2026-12-30 · Base `origin/main` `a70e63492` · Supersedes [#6855](https://github.com/libnyanpasu/clash-nyanpasu/pull/6855) and [`libnyanpasu.github.io#1266`](https://github.com/libnyanpasu/libnyanpasu.github.io/pull/1266)

Packages the Clash Nyanpasu frontend as a pure static Web Demo backed by an in-page mock RPC backend (`@nyanpasu/mock`), paired with a live Monaco-based **Theme Studio** (`/studio/`), a DevTools/agent API (`window.nyanpasu`), and **multi-version switching** deployed directly from `libnyanpasu/clash-nyanpasu` to **`https://nyanpasu.org/clash-nyanpasu/`** via GitHub Pages — with **zero changes** to `libnyanpasu/libnyanpasu.github.io`.

See [tasks.md](tasks.md) for the atomic commit and verification plan.

---

## 1. Motivation, Simplification & `origin/main` Baseline

### 1.1 Why PR #6855 + `libnyanpasu.github.io` PR #1266 are replaced

In the previous attempt:

1. `clash-nyanpasu` (#6855) force-pushed `dist-demo` to an orphan `web-demo` branch on every `main` push, minted a cross-repo GitHub App token (`RELEASE_APP_ID` / `RELEASE_APP_PRIVATE_KEY`), and sent `repository_dispatch` (`clash-nyanpasu-web-demo`) to `libnyanpasu/libnyanpasu.github.io`.
2. `libnyanpasu.github.io` (#1266) checked out `clash-nyanpasu@web-demo` during its Astro + 16-job Playwright video-capture pipeline and copied it into `dist/app/` (`nyanpasu.org/app`).

**Why this was unnecessary:**

- `libnyanpasu/libnyanpasu.github.io` is the organization Pages site with custom domain `nyanpasu.org` (`build_type: "workflow"`, HTTPS enforced).
- Under GitHub Pages organization domain routing, enabling GitHub Pages on `libnyanpasu/clash-nyanpasu` **automatically serves the repository at `https://nyanpasu.org/clash-nyanpasu/`** under the existing `nyanpasu.org` TLS certificate.
- **`libnyanpasu.github.io` requires zero workflow or config edits** (PR #1266 can be closed directly), no cross-repo `RELEASE_APP_*` secrets are needed, and `clash-nyanpasu` deploys independently in ~2 minutes without triggering website builds.

### 1.2 New requirement: Multi-version switching ("可以切换版本看效果")

Users and theme authors visiting `https://nyanpasu.org/clash-nyanpasu/` or `https://nyanpasu.org/clash-nyanpasu/studio/` need to switch between versions (for example `Nightly (main)` vs `v2.0.2`, `v2.0.3`, `v2.1.0-beta.1`) to:

1. Preview UI/UX behavior across `nightly` and released versions directly in the browser.
2. Author custom LESS/CSS themes in Theme Studio once and switch the previewed app version on the fly to verify `data-slot` selector compatibility and M3E tonal styling across versions without losing editor state.

### 1.3 Drift on `origin/main` since PR #6855 (+320 commits, `1623f826e` -> `a70e63492`)

Rebasing #6855 verbatim onto `origin/main` would fail compilation and break runtime behavior due to upstream changes incorporated natively here:

| Upstream change on `origin/main`                                                                                     | Impact on Web Demo & Theme Studio                                                                                                                                                                                                                                       |
| -------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Rust/WASM theme engine (`@nyanpasu/theme/wasm`)**                                                                  | TypeScript no longer computes palettes (`createTheme` was removed); the app queries `generate_themes`, `get_hct_color`, and `get_colors_from_hct` over RPC, and `HctColorPicker` requires `engine: HctColorEngine`. Both `@nyanpasu/mock` and Studio use `./wasm`.      |
| **`ThemeVariant` unified to `snake_case`**                                                                           | `@nyanpasu/theme` and `@nyanpasu/rpc` both use `'tonal_spot' \| 'expressive' \| ...`; PR #6855's `theme-variant.ts` converter is obsolete and omitted.                                                                                                                  |
| **First-class `Surface = 'mobile'` (Android Tauri) and `Bridge = 'luci'`**                                           | `?platform=mobile` simulates `{ surface: 'mobile', clientOs: 'unknown' }, bridge: 'none'`. Native desktop RPC gates use `hasDesktopNativeBridge(runtime)` (`bridge === 'tauri' && surface === 'desktop'`) so real Android Tauri (`mobile + tauri`) is never regressed.  |
| **`FirstRunGate` (`get_usage_notice_required`) & `SectionWindowsProvider` (`get_detached_sections`)**                | `@nyanpasu/mock` answers `getUsageNoticeRequired: () => false`, `getDetachedSections: () => []`, `section_open` in `NyanpasuAppConfig`, and `server.host: 'generic'` in `rpc_describe` so startup gates never stall.                                                    |
| **`vite.config.ts` `experimental.renderBuiltUrl` & React Compiler**                                                  | Demo mode (`mode === 'demo'`) omits `experimental.renderBuiltUrl` alongside `base: './'` so `/clash-nyanpasu/`, `/studio/`, and `/v/<tag>/` resolve assets/workers/WASM relatively. New TSX code relies on React Compiler without manual `useMemo`/`useCallback` churn. |
| **Unified `pnpm run ops` CLI (`scripts/src/cli.ts`), `ToastProvider` / `FeedbackProvider` & `ConnectedButtonGroup`** | New check/release scripts use `defineCommand` and register in `OPS_GROUPS` (`scripts.md`). Studio uses M3E `ConnectedButtonGroup` (`button-group.tsx`) and `FloatingBoundaryProvider`; feedback tests target `FeedbackProvider` + `ToastProvider`.                      |

---

## 2. Multi-Version Site Layout & GitHub Pages Architecture

### 2.1 Deployed static directory topology

The GitHub Pages artifact (`_site/`, served at `https://nyanpasu.org/clash-nyanpasu/`) has the following structure:

```text
/clash-nyanpasu/
├── .nojekyll
├── versions.json            # Generated catalog of deployed versions
├── index.html               # Latest `main` ("Nightly") standalone Web Demo
├── assets/                  # Shared Vite JS/CSS/WASM/worker/font chunks for root Demo + Studio
├── studio/
│   └── index.html           # Latest Theme Studio from `main` (shares `../assets/*` with root)
└── v/
    ├── v2.0.3/              # Immutable release snapshot (app-only: index.html + assets/*)
    │   ├── index.html
    │   └── assets/
    └── v2.0.2/
        ├── index.html
        └── assets/
```

Key properties of this layout:

1. **Zero asset duplication between `nightly` Demo and Theme Studio**: `index.html` and `studio/index.html` are built together in one multi-page Vite build on `main` and share `assets/*` (Monaco workers, fonts, WASM, React, UI primitives).
2. **Single evergreen Theme Studio at `/clash-nyanpasu/studio/`**: Studio itself is always served from `main`. Switching the previewed version inside Studio changes only the `<iframe src>` between `../` (`nightly`) and `../v/<tag>/`, keeping Studio's latest features, LESS compiler, and unsaved editor buffer intact.
3. **Lean archived release snapshots (`NYANPASU_DEMO_APP_ONLY=true`)**: Archived releases under `v/<tag>/` omit the `studio/index.html` entrypoint at Vite build time so Studio-only code is never duplicated across historical snapshots.

### 2.2 `versions.json` schema

```ts
export type DemoChannel = 'nightly' | 'stable' | 'prerelease'

export interface DemoVersionEntry {
  /** Stable URL/query identifier, e.g. `'nightly'`, `'v2.0.2'`, `'v2.1.0-beta.1'`. */
  id: string
  /** Human-readable display label, e.g. `'Nightly'`, `'v2.0.2'`. */
  label: string
  channel: DemoChannel
  /** Package semantic version string, e.g. `'2.0.2'`. */
  version: string
  /** 7-character git commit SHA. */
  commit: string
  /** ISO-8601 UTC build/publish timestamp. */
  publishedAt: string
  /** Directory path relative to `/clash-nyanpasu/`: `'.'` for nightly, `'v/<tag>'` for releases. */
  path: string
}

export interface DemoVersionsCatalog {
  /** Initial version ID when `?version=` is not specified (`'nightly'`). */
  defaultVersion: string
  /** Ordered `[nightly, ...releases sorted by semver descending]`. */
  versions: DemoVersionEntry[]
}
```

### 2.3 Stateless Pages deployment + zero-clone-bloat `refs/web-demo/snapshots`

GitHub Actions Pages deployments (`actions/upload-pages-artifact` + `actions/deploy-pages`) replace the entire deployed site on each run, and workflow artifacts expire (`retention-days: 1`). Rebuilding every historical tag on every `main` commit would be slow and fragile, while storing compiled bundles on a `refs/heads/*` branch would force default `git clone` and post-release `git fetch` (`+refs/heads/*:refs/remotes/origin/*`) to download compiled JS/WASM archives into every developer's checkout.

To keep `main` pushes fast and **incur zero bytes of `git clone` / `git fetch` overhead for contributors**:

1. **Custom Git ref `refs/web-demo/snapshots` (outside `refs/heads/*` and `refs/tags/*`) stores ONLY tagged release snapshots** (`versions/<tag>/` + `snapshots.json`), **never `main` push builds**:
   - Default `git clone` and `git fetch` ignore `refs/web-demo/*` completely (0 bytes fetched by developers). CI fetches it explicitly with `git fetch --depth=1 origin +refs/web-demo/snapshots:refs/web-demo/snapshots`.
   - **`push` to `main`**: Runs with `contents: read` (plus `pages: write`, `id-token: write`). It builds `HEAD` (`nightly` + `studio`), fetches `refs/web-demo/snapshots` (`--depth=1`) read-only if the ref exists on `origin`, assembles `_site/`, and deploys directly to GitHub Pages.
   - **`release: types: [published]`** (for `v*` tags; skips the rolling `pre-release` nightly tag because `nightly` already tracks `main`) **or `workflow_dispatch` (`snapshot_tag` / `delete_tag`)**:
     - Keeps `main` checked out at `.` (so `pnpm run ops release web-demo` always executes `main`'s latest retention & validation logic), checks out `<tag>` into `_tag/`, builds `_tag` with `NYANPASU_DEMO_APP_ONLY=true`, updates `_archive/versions/<tag>/` and `_archive/snapshots.json`, applies the retention policy, creates a **single parentless orphan commit**, pushes `HEAD:refs/web-demo/snapshots --force` (with a fetch-reapply-push retry loop in case two releases run back-to-back), and runs the Pages assemble + deploy job.
2. **Bounded retention policy & strict tag validation (`scripts/src/release/web-demo.ts`)**:
   - Validate `--tag` strictly against `/^v\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/` (rejecting `/` and `..` so path traversal is impossible and `/v/<tag>/` is guaranteed to be a single path segment).
   - Retain up to **8 latest stable releases** (`vX.Y.Z`, sorted by SemVer descending).
   - Retain up to **4 prereleases** (`vX.Y.Z-beta.N` / `rc.N`) **only while they are newer than the latest retained stable release** (once `v2.1.0` ships, `v2.1.0-beta.*` and `v2.1.0-rc.*` are automatically pruned).
   - Total uncompressed site size stays bounded well below GitHub Pages' 1 GB artifact limit.
3. **Historical tag boundary**:
   - Tags published prior to this feature (`<= v2.0.1`) do not contain `@nyanpasu/mock`, `mode === 'demo'`, or hash-history routing, so they cannot be built unmodified as static in-page mock demos.
   - Multi-version snapshots start from this merge onward: `Nightly` (`main`) is live immediately on Day 1, and every subsequent `v*` release (or any post-merge `v*` tag passed via `workflow_dispatch` `snapshot_tag`) automatically populates the version switcher.
4. **Clean `build_type == "workflow"` preflight before Settings → Pages is enabled**:
   - `libnyanpasu/clash-nyanpasu` currently returns HTTP 404 on `GET /repos/libnyanpasu/clash-nyanpasu/pages` until a maintainer selects **Settings → Pages → Build and deployment → Source: GitHub Actions** once (and if configured as `"legacy"` branch mode, `actions/deploy-pages` would error).
   - `deploy-web-demo.yml` queries `gh api "repos/${GITHUB_REPOSITORY}/pages"` and checks `jq -e '.build_type == "workflow"'`: until workflow Pages is enabled, `assemble` still builds and validates `_site/`, writes a workflow summary notice with the one-time setup instruction, and skips `configure-pages` / `deploy-pages` with exit status 0 so `main` never turns red (`workflow.md#scope-and-verification`).

---

## 3. Version Switching UX, Same-Origin Isolation & Cross-Version Compatibility

### 3.1 Site-root and version URL resolution (`src/demo/versions.ts`)

Because the same static bundle can run at `/clash-nyanpasu/`, `/clash-nyanpasu/studio/`, `/clash-nyanpasu/v/v2.0.2/`, or `http://localhost:3000/` in local dev, `resolveDemoSiteRoot(locationHref)` derives the Pages root purely from the current URL:

1. Normalize pathname by stripping a trailing `/index.html` and ensuring a trailing `/`.
2. If pathname ends with `/studio/`, resolve `new URL('..', dirUrl)` -> `<root>/`.
3. If pathname matches `/\/v\/[^/]+\/$/`, resolve `new URL('../..', dirUrl)` -> `<root>/`.
4. Otherwise use `dirUrl` -> `<root>/`.

Target version directory URLs resolve via `new URL(entry.path === '.' ? './' : `${entry.path.replace(/\/+$/, '')}/`, rootUrl)` (never raw string concatenation, avoiding double slashes on `'.'`).

`loadDemoVersions(locationHref)` fetches `new URL('versions.json', rootUrl)` (`cache: 'no-cache'`). When `versions.json` is absent or non-JSON (such as during `pnpm run web:dev:demo`), it synthesizes a single fallback entry `{ id: DEMO_VERSION_ID, label: DEMO_VERSION_ID, channel: 'nightly', version: packageJson.version, commit: 'local', publishedAt: '', path: '.' }` (reading `packageJson.version` from `@root/package.json`).

### 3.2 Same-origin `localStorage` isolation across versions, tabs, and Studio (`https://nyanpasu.org`)

Auditing `libnyanpasu.github.io` confirmed the docs site registers no ServiceWorker or IndexedDB and uses disjoint `localStorage` keys (`starlight-*`, `nyanpasu-docs-*`). However, `/clash-nyanpasu/`, `/clash-nyanpasu/studio/`, and `/clash-nyanpasu/v/<tag>/` share `window.localStorage` on `https://nyanpasu.org`, creating three concrete hazards solved as follows:

1. **Prevent cross-version `AuthBootstrapGate` `StorageEvent` reload loops**:
   - In production WebUI, `AuthBootstrapGate` writes `nyanpasu-principal-marker` (containing serialized permissions) to `localStorage` and calls `window.location.reload()` whenever another tab changes that key. If `Nightly` adds a new permission `Resource` relative to `v2.0.2`, opening `Nightly` and `v2.0.2` side by side would ping-pong `StorageEvent`s and infinitely reload both tabs.
   - In mock builds (`demoBackend !== null`), `__root.tsx` passes the static mock `RpcDescribeSnapshot` as `initialSnapshot` to `AuthBootstrapGate` (which skips `reconcilePrincipalMarker` on mount) and passes a no-op `reload` prop (or disables principal `StorageEvent` reload when `initialSnapshot` is static mock data), eliminating cross-version reload storms and `localStorage` wipes.
2. **Convergent locale switching across reloads and versions (`LanguageProvider`)**:
   - `LanguageProvider.setLanguage(locale)` updates backend settings, writes Paraglide's `localStorage` cache, and reloads the page; on reload, if `DemoWorld` hardcodes `language: 'en'`, `LanguageProvider` sees `persisted ('en') !== getLocale()` and reloads a second time back to English.
   - `DemoWorld` seeds `config.language` from `getCachedLanguage()` (falling back to normalized `navigator.languages`, then `'en'`), so switching languages in any demo version converges in a single reload and stays consistent across versions.
3. **Isolate `?embed=studio` preview FOUC caches from Standalone Demo**:
   - When `embed=studio` is present in `window.location.search`, `theme-cache.ts` and `custom-css-cache.ts` skip writing Studio's transient preview styles (`custom-css-active`, `theme-v3`, `theme-mode`) to shared `localStorage` (or namespace them to `sessionStorage`), so editing a bright-red test rule in Theme Studio never flashes on first paint when opening Standalone Demo in another tab.

### 3.3 Dedicated `createDemoHashHistory()` (fixing `@tanstack/history` search corruption)

`@tanstack/history`'s built-in `createHashHistory()` concatenates `win.location.search` into the hash route inside `parseLocation`:

```ts
// Upstream @tanstack/history bug when both outer query and hash query exist:
;`${hash.slice(1, hashIndex)}${win.location.search}${hash.slice(hashIndex)}`
// URL `/?platform=windows&embed=studio#/editor/profile?uid=p1` -> `/editor/profile?uid=p1?platform=windows&embed=studio`
```

This corrupts `uid` (`"p1?platform=windows"`) in in-app editors and breaks search filters on `connections/list`, `logs/list`, `rules/list`, and `topology/*`.

Instead, `src/demo/history.ts` defines `createDemoHashHistory()` over `createBrowserHistory`:

- `parseLocation`: parses **only** `win.location.hash` (`parseHref(hash ? hash.slice(1) : '/', win.history.state)`), keeping outer `?platform=` / `?embed=` completely separate from TanStack Router's route search state.
- `createHref`: `${win.location.pathname}${win.location.search}#${href.startsWith('/') ? href : `/${href}`}`.
- Wired into `createRouter` in `src/main.tsx` when `import.meta.env.VITE_NYANPASU_BACKEND === 'mock'`.

### 3.4 Version switching & hardened `postMessage` bridge in Theme Studio (`/clash-nyanpasu/studio/`)

1. **Toolbar control**: `StudioToolbar` renders a chip `Select` (`variant="chip"`, `data-slot="studio-version"`) at the leading edge before the Platform `Select`:
   - Displays each entry's label (plus short commit SHA for `nightly`, e.g. `Nightly (a70e634)`).
   - Disabled when `versions.length <= 1` while still showing the active version in `SelectValue` (`typescript.md#choose-the-control-for-a-setting-value`).
2. **Deep-linkable `?version=` parameter**:
   - Studio reads initial `version` from `?version=<id>` in `window.location.search` (validated against `catalog.versions`, falling back to `catalog.defaultVersion`) and syncs changes back via `history.replaceState`. A pruned historical version never strands a returning visitor on a 404 iframe.
3. **Iframe swap, source verification & serialized replay**:
   - Changing `version` (or `platform`) updates `frameSrc` to `<versionDirUrl>?platform=<platform>&embed=studio#<route>`. Studio itself does **not** reload.
   - **Strict `event.source` verification**: `createDemoBridgeClient` verifies `event.origin === demoOrigin && event.source === frame()`; `serveDemoBridge` verifies `allowedOrigins.includes(event.origin) && event.source === parent`. Messages from unloading iframes or sibling tabs on `https://nyanpasu.org` are ignored.
   - **Pending call cleanup**: Whenever `frameSrc` changes or a new `ready` message arrives, `createDemoBridgeClient` rejects/clears stale in-flight pending promises from the previous iframe lifecycle.
   - **Serialized CSS + preset writes**: `install.ts` serializes `theme.setCss` and `theme.setPresets` writes to `custom-css-items` through a promise queue so concurrent replay on `ready` never suffers a read-modify-write clobber.
   - **No duplicate history entries**: `router.navigate(to)` no-ops when `router.state.location.pathname === to`, avoiding duplicate history entries when `frameSrc` already booted at `#<route>`.
4. **Forward/backward bridge compatibility across versions**:
   - `DemoBridgeMessage` (`ready`) advertises `capabilities: readonly DemoBridgePath[]`. When previewing an older archived snapshot that predates a newer optional bridge path, Studio checks `capabilities` and treats unsupported calls as non-fatal warnings.

### 3.5 Portal-integrated `<DemoFloatingToolbar />` in Standalone Web Demo

Visitors opening `https://nyanpasu.org/clash-nyanpasu/` directly (outside Theme Studio) get a compact switcher for Version, simulated Platform, and opening Theme Studio:

- Rendered as a lazy child **inside `AuthenticatedApp`'s `FloatingInsetProvider` context tree** (gated by `import.meta.env.VITE_NYANPASU_BACKEND === 'mock'` and `embed !== 'studio' && embed !== 'clean'`, which dead-code-eliminates to 0 bytes in production builds) and portaled to `document.body` via `createPortal` (matching `WindowControl` and `ToastProvider`).
- Keeps `#root` DOM children untouched while integrating with `FloatingToolbar` (`surface="glass"`), `useFloatingBottomInset('dock')`, and `useFloatingObstacle` (`design-language.md#floating-layer-stacking-and-automatic-bottom-clearance`), so it automatically clears `MobileNavbarDock` on `< 900px` / `?platform=mobile` viewports instead of overlapping bottom navigation tabs.
- Collapsible into a small pill chip (`Demo · <version>`), with Version `Select` (`variant="chip"`), Platform `Select` (`variant="chip"`), and an **Open Theme Studio** action carrying `?version=`, `platform`, and `route`.
- Also exposed programmatically on `window.nyanpasu.versions` (`current()`, `list()`, `urlFor(id)`).

---

## 4. `@nyanpasu/mock` Package Design (`frontend/mock/`)

### 4.1 Package boundaries

| Property        | Specification                                                                                                                                                                  |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Name & path     | `@nyanpasu/mock` at `frontend/mock/` (`private: true`, `"sideEffects": false`, `noEmit` typecheck)                                                                             |
| Exports         | `.` (`createMockBackend`, `createDemoBackend`, `MOCK_BUILD_MARKER`), `./generators` (`mockActiveConnections`, `mockClosedConnections`, `mockTrafficReport`, ...), `./protocol` |
| `./generators`  | Pure deterministic data generators imported by dev/test views; **must have zero imports** from `backend.ts` (`MOCK_BUILD_MARKER`) or `@nyanpasu/theme/wasm`                    |
| Dependencies    | `@nyanpasu/rpc` (`workspace:^`), `@nyanpasu/theme` (`workspace:^`, for `./wasm`), `es-toolkit` (`1.54.0`)                                                                      |
| Blocked imports | `react`, `react-dom`, `@tanstack/react-query`, `@nyanpasu/query`, `@nyanpasu/platform`, `@nyanpasu/hooks`, `@nyanpasu/ui`, `@nyanpasu/nyanpasu`, `@tauri-apps/*` (`policy.ts`) |

### 4.2 Type-safe handler dispatch without touching `specta_export.rs`

- `toClientMethod(snake)` maps `snake_case` wire names to `camelCase` `RpcClient` method names (`get_ipsb_asn` -> `getIpsbAsn`), and `Object.values(params ?? {})` recovers positional arguments.
- `MockHandlers<W>` derives parameter and return types directly from `RpcClient`, so any backend DTO change fails `pnpm typecheck` immediately.
- `frontend/mock/tests/shape.test.ts` invokes every method on `createRpcClient` with sentinel arguments `arg_0, arg_1, ...` and asserts both `snake -> camel` mapping and positional argument order across all generated commands.
- Unimplemented commands record into `missing()` (warning once per command) and reject with `new RpcFailure(method, { kind: 'unsupported', message: ... })`.

### 4.3 `DemoWorld`, scenarios, full `canCall` capability table, and WASM theme handlers

`createMockBackend` owns an isolated `DemoWorld` per instance (zero module-level mutable singletons):

- **Scenarios**: `default` (populated proxies, 3–4 groups, ~30 nodes, profiles, rules, logs, backups, activity notices, Meow statistics/logbook, running core, seeded PRNG `seed = 233`), `empty` (no profiles, stopped core, zero connections), and `error` (failed core startup and degraded subscription sync). Switching scenarios replaces `world` and triggers `bus.resync()`.
- **Theme WASM handlers (`demo/app/theme.ts`)**: Memoizes `loadThemeWasm()` from `@nyanpasu/theme/wasm` (supporting pre-initialized `loadThemeWasmSync` in Node unit tests) and implements `generateThemes`, `getHctColor`, and `getColorsFromHct`.
- **Complete `rpcDescribe` command capability set (`demo/app/meta.ts`)**:
  - Returns `owner` role, all resource permissions `write`, and `server: { kind: 'desktop', version: DEMO_APP_VERSION, host: 'generic' }`.
  - Combines `HTTP_COMMANDS` with `DEMO_EXTRA_COMMANDS` (covering desktop-only commands mocked in the demo that `useCapabilities().canCall(...)` gates in the UI: `get_activity`, `mark_activity_read`, `dismiss_notice`, `clear_activity_history`, `restore_activity_history`, `cancel_task`, `retry_task`, `update_core`, `set_remote_access`, `list_config_backups`, `query_meow_logbook`, `get_meow_statistics`, `query_meow_traffic_ledger`, `test_stun_server`, `collect_logs`, etc.).
  - Deliberately leaves `report_issue` and `open_candidate_config_window` out of `allowed: true` so `IssuesItem` cleanly falls back to `openRepositoryIssues` via `BrowserAdapter.openExternal`.
  - Answers `getUsageNoticeRequired: () => false`, `getDetachedSections: () => []`, `openSectionWindow`, `openSectionInMainWindow`, and full `NyanpasuAppConfig_Serialize` (including `section_open`, with `language` seeded from `options.initialLanguage`).
- **Single `connectionDetails` seam (`@nyanpasu/rpc` only)**:
  - Adds optional `connectionDetails?: ConnectionDetailsTransport<unknown>` on `RpcTransport`, returned automatically by `createConnectionDetailsTransport` (or `rpc`) when present — **no duplicate prop threading** across `NyanpasuQueryProvider`.
- **Existing mock generators**: `mock-connections.ts` and `mock-traffic.ts` move into `@nyanpasu/mock/generators`, updating all callers (`use-connection-rows.ts`, `usage-list.tsx`, `traffic-layout.tsx`, `perf/traffic.bench.test.tsx`, and all `connections-*.browser.test.tsx` suites including `connections-split.browser.test.tsx`) with zero re-export shims.

---

## 5. Application Composition, Native Desktop Bridge Audit & Vite Config

### 5.1 Single runtime snapshot entrypoint (`src/services/runtime.ts`) & `hasDesktopNativeBridge`

`getRuntime(): RuntimeInfo` wraps `detectRuntime()`:

- Standard builds (`VITE_NYANPASU_BACKEND !== 'mock'`): calls `detectRuntime()` on every invocation.
- Demo builds (`VITE_NYANPASU_BACKEND === 'mock'`): maps `?platform=` via `simulatedRuntime(window.location.search)`:

| `?platform=`                  | `platform.surface` | `platform.clientOs`                 | `bridge` |
| ----------------------------- | ------------------ | ----------------------------------- | -------- |
| `windows` / `macos` / `linux` | `'desktop'`        | `'windows'` / `'macos'` / `'linux'` | `'none'` |
| `mobile`                      | `'mobile'`         | `'unknown'`                         | `'none'` |
| `browser` (default / unknown) | `'browser'`        | `getClientOs(userAgent)`            | `'none'` |

To distinguish **real desktop Tauri** from **real Android mobile Tauri (`mobile + tauri`)**, **LuCI (`browser + luci`)**, **HTTP WebUI (`browser + none`)**, and **simulated Web Demo surfaces (`desktop/mobile/browser + none`)**:

```ts
export const hasDesktopNativeBridge = (runtime: RuntimeInfo): boolean =>
  runtime.bridge === 'tauri' && runtime.platform.surface === 'desktop'
```

### 5.2 Native capability gates without regressing Android (`mobile + tauri`) or LuCI (`browser + luci`)

1. **`createBrowserAdapter(runtime: RuntimeInfo = detectRuntime())` (`frontend/platform/src/index.ts`)**:
   - Returns a `BrowserAdapter` whenever `typeof window !== 'undefined' && runtime.platform.surface !== 'unknown' && !hasDesktopNativeBridge(runtime)`.
   - All six app call sites (`feedback-provider.tsx`, `editor/profile/index.tsx`, `header-help-action.tsx`, `help-links.ts`, `open-external.ts`, `open-editor.ts`) pass `getRuntime()` (`createBrowserAdapter(getRuntime())`).
2. **`clipboard.ts`, `file-picker.ts`, `notification.ts`**:
   - Use native desktop RPC (`readClipboardText`, `writeClipboardText`, `openNativeFileDialog`, `askNativeDialog`, `candidate` snapshot actions) **only** when `hasDesktopNativeBridge(getRuntime())` is `true`.
   - Otherwise, whenever `runtime.platform.surface !== 'unknown'`, use Web APIs (preserving `copyWithSelection` plain-HTTP fallback in `clipboard.ts`, `canFilterFileInput(runtime.platform)` Android guard in `file-picker.ts`, and `requestBrowserAsk` in `notification.ts`).
3. **`reportWindowReady` (`__root.tsx`) & `CollectLogItem` (`header-help-action.tsx`)**:
   - `reportWindowReady` runs only when `hasDesktopNativeBridge(getRuntime())` is `true`, so simulated `?platform=windows|macos|linux` never calls `report_window_ready`.
   - `CollectLogItem` checks `import.meta.env.VITE_NYANPASU_BACKEND === 'mock'` (synthesizing a downloadable mock diagnostic text/JSON file via Blob URL instead of hitting `/bridge/logs/archive` 404 on `?platform=browser`).
4. **In-app Monaco editors (`src/utils/open-editor.ts`)**:
   - `hasSingleWindow()` returns `true` when `getRuntime().bridge === 'luci' || import.meta.env.VITE_NYANPASU_BACKEND === 'mock'`, navigating in-app via `getInAppNavigator()` + `createDemoHashHistory()` (`#/editor/profile?uid=...`) against the same in-memory `DemoWorld`.
5. **Offline-safe `QueryClient` (`services/rpc.ts` & `LanguageProvider`)**:
   - Sets `networkMode: isMock || getRuntime().bridge === 'tauri' ? 'always' : 'online'` so in-memory mock queries and mutations never pause when the visitor's browser is offline.
6. **`useAppDirs` (`frontend/query/src/ipc/use-app-dirs.ts`) & `__root.tsx` root redirect**:
   - `useAppDirs` constructs `new Channel()` only when `runtime.bridge === 'tauri'`.
   - `__root.tsx` redirects `/` -> `/main/dashboard` whenever `runtime.bridge !== 'tauri'`.

### 5.3 Tree-shaking & zero-mock / zero-WASM production gate

- `services/rpc.ts` branches on `import.meta.env.VITE_NYANPASU_BACKEND === 'mock'`. With `"sideEffects": false` in `frontend/mock/package.json`, Rolldown/Vite dead-code-eliminates `@nyanpasu/mock` and `@nyanpasu/theme/wasm` completely from `pnpm run web:build`.
- `scripts/src/frontend/mock-free-dist.ts` (`pnpm run ops check mock-free-dist`) verifies **both**:
  1. Zero `.js` / `.mjs` files in `backend/tauri/tmp/dist` contain `MOCK_BUILD_MARKER = '__nyanpasu_mock__'`.
  2. Zero `.wasm` files exist in `backend/tauri/tmp/dist` (ensuring `nyanpasu_theme_wasm_bg.wasm` never leaks into desktop Tauri or OpenWrt WebUI bundles).

### 5.4 Vite & Knip configuration (`frontend/nyanpasu/vite.config.ts`, `knip.config.ts`)

When `mode === 'demo'` (`isDemo === true`, `.env.demo` sets `VITE_NYANPASU_BACKEND=mock`):

- `base: './'` and `experimental: undefined` (omitting `renderBuiltUrl`'s `/assets/...` override).
- `build.outDir: 'dist-demo'`.
- `build.rolldownOptions.input`: `{ main: path.resolve('index.html'), ...(process.env.NYANPASU_DEMO_APP_ONLY === 'true' ? {} : { studio: path.resolve('studio/index.html') }) }`.
- `optimizeDeps.entries`: includes `'./src/studio/main.tsx'` alongside `'./src/main.tsx'` when `isDemo` is true; `knip.config.ts` registers `'frontend/nyanpasu/src/studio/main.tsx'` as an entry so `pnpm knip` passes cleanly.
- `define.DEMO_VERSION_ID`: `JSON.stringify(process.env.NYANPASU_DEMO_VERSION_ID || 'nightly')`.
- `studio/index.html` links favicon via `../src/assets/image/logo.ico` so Vite emits and hashes the icon asset cleanly.

---

## 6. Theme Studio (`frontend/nyanpasu/studio/index.html` + `src/studio/`)

### 6.1 Layout & M3E / A17 design-language compliance

- **WASM bootstrap (`src/studio/main.tsx`)**: Calls `await loadThemeWasm()` before mounting `<StudioApp />` (mirroring `frontend/gallery/src/main.tsx`), eliminating async palette/HCT races on first render.
- **Top toolbar (`StudioToolbar`, `data-slot="studio-toolbar"`)**:
  - Uses `bg-secondary-container text-on-secondary-container` from the A17 tonal surface ladder (`design-language.md#standardized-a17-tonal-surface-ladder`), without hairline borders or raw neutral literals.
  - Heading uses `m-0! text-base!` with a comment explaining the unlayered `normalize.css` `:where(h1)` cascade override (`typescript.md#account-for-unlayered-normalizecss-rules`).
  - Controls:
    - **Version** (`Select variant="chip"`), **Platform** (`Select variant="chip"`), and **Page Route** (`Select variant="chip"`).
    - **Viewport Size** (fit / 1280×800 / 960×640 / 390×844) and **Theme Mode** (light / dark / system) built with M3E **`ConnectedButtonGroup`** (`@nyanpasu/ui/button-group`) rather than legacy `SegmentedButton`.
    - **Palette Popover** (`HctColorPicker` backed by WASM `HctColorEngine` + variant `Select variant="outlined"` + contrast `Slider`), **Presets Popover** (`CUSTOM_CSS_PRESETS` switches), and trailing icon actions (**Copy CSS**, **Download `.less`**, **Open Demo in new tab**, **Reset**).
    - **Responsive layout**: Wraps cleanly across two compact toolbar rows below `1100px` without horizontal clipping.
- **Floating boundary (`FloatingBoundaryProvider`)**:
  - Wraps the `<main>` workspace region below `StudioToolbar` in `<FloatingBoundaryProvider>` (`@nyanpasu/ui/floating-boundary`, `typescript.md#keep-floating-overlays-clear-of-window-chrome`) so popovers, selects, and tooltips stay clear of top chrome.
- **Left editor pane (`CssEditorPane`, `data-slot="studio-editor"`)**:
  - Lazy-loaded Monaco editor (`language="less"`, `bg-surface-container-lowest`), reusing `registerCssDataSlotCompletion`, `compileCustomCss`, and `createMonacoTheme` (`src/utils/monaco-theme.ts`).
  - 300 ms debounced compile: syntax/LESS errors set Monaco markers on the offending line and preserve the preview's last valid styles.
- **Right preview pane (`PreviewPane`, `data-slot="studio-preview"`)**:
  - `bg-surface-container-low` canvas scaling fixed device frames proportionally via `ResizeObserver` (`rounded-extra-extra-large` for mobile `390×844`, `rounded-medium` for desktop frames).
- **Localization**: All Studio and standalone demo toolbar strings live under `studio_*` and `demo_*` across all six locale files (`en`, `zh-cn`, `zh-tw`, `ja`, `ko`, `ru`).

---

## 7. Repository Tooling, CI Gates & GitHub Actions Workflow

### 7.1 `pnpm run ops` commands (`scripts.md`)

1. **`pnpm run ops check mock-free-dist` (`scripts/src/frontend/mock-free-dist.ts`)**:
   - Defined with `defineCommand` (`scripts/src/shared/cli.ts`), registered in `OPS_GROUPS` (`check` group), co-located unit test `mock-free-dist_test.ts` testing both `MOCK_BUILD_MARKER` detection and `.wasm` leakage rejection.
2. **`pnpm run ops release web-demo` (`scripts/src/release/web-demo.ts`)**:
   - Defined with `defineCommand`, registered in `OPS_GROUPS` (`release` group), co-located unit test `web-demo_test.ts`.
   - Modes:
     - `--mode snapshot --dist <dir> --archive <dir> --tag <tag> --version <ver> --commit <sha> [--prerelease] [--published-at <iso>]`: validates `--tag` regex, copies app-only build into `<archive>/versions/<tag>/`, updates `<archive>/snapshots.json`, and prunes superseded prereleases / excess older stable snapshots (max 8 stable + max 4 newer prereleases).
     - `--mode delete --archive <dir> --tag <tag>`: validates `--tag` and removes a snapshot entry and directory.
     - `--mode assemble --dist <dir> --out <dir> [--archive <dir>] --version <ver> --commit <sha> [--published-at <iso>]`: populates `<out>/` from `<dist>` (`nightly` + `studio/`), copies retained `<archive>/versions/<tag>` into `<out>/v/<tag>`, writes `<out>/versions.json` and `<out>/.nojekyll`.

### 7.2 PR verification in `.github/workflows/ci.yml`

- In `build_frontend` (`ci.yml`), run `pnpm run web:build:demo` after `pnpm -r build` so every frontend PR compiles both `index.html` (mock mode) and `studio/index.html` before merge (`dist-demo` is not uploaded to `frontend-dist`).
- In `lint` (`ci.yml`), run `pnpm run ops check mock-free-dist` on `startsWith(matrix.targets.os, 'ubuntu-') && (env.FRONTEND == 'true' || env.BACKEND == 'true')` after downloading `frontend-dist`.

### 7.3 `.github/workflows/deploy-web-demo.yml` (`[Release] Deploy Web Demo`)

- **Plumber & security compliance**:
  - Top-level `permissions: {}`; all third-party/GitHub actions pinned to full 3-part SemVer tags (`@vX.Y.Z`) and locked via `gh actions-lock`; `persist-credentials: false` on every `actions/checkout`; zero `${{ inputs.* }}` or `${{ github.event.* }}` interpolation inside `run:` blocks (passed strictly via `env:`); fork guard `if: github.repository == 'libnyanpasu/clash-nyanpasu'`.
- **Job-level `concurrency` (preventing `main` pushes from cancelling queued release snapshots)**:
  - No workflow-level concurrency group (which would allow two rapid `main` pushes to cancel a pending `release` run in the single pending slot).
  - Job 1 **`snapshot`**:
    - `if: github.repository == 'libnyanpasu/clash-nyanpasu' && ((github.event_name == 'release' && github.event.release.tag_name != 'pre-release') || inputs.snapshot_tag != '' || inputs.delete_tag != '')`
    - `concurrency: { group: web-demo-snapshots, cancel-in-progress: false }`
    - `permissions: { contents: write }`
    - Checks out `main` at `.` (so `ops release web-demo` runs `main`'s latest script). When snapshotting a tag, checks out `refs/tags/$TARGET_TAG` (with `submodules: recursive`) into `_tag/`, sets up minimal Rust (`wasm32-unknown-unknown`) + `Swatinem/rust-cache` (`cache-directories: node_modules/.cache/wasm-bindgen`) + `cargo fetch` retry + Node + pnpm, builds `NYANPASU_DEMO_APP_ONLY=true NYANPASU_DEMO_VERSION_ID=$TARGET_TAG pnpm --dir _tag run web:build:demo`.
    - Fetches `refs/web-demo/snapshots` into `_archive/` (if present), runs `pnpm run ops release web-demo --mode snapshot|delete`, creates a parentless orphan commit, and pushes `HEAD:refs/web-demo/snapshots --force` (using `oleksiyrudenko/gha-git-credentials@v2.1.2` + a bounded fetch/reapply retry loop if a concurrent release updated the ref).
  - Job 2 **`deploy_pages`**:
    - `needs: [snapshot]`
    - `if: always() && github.repository == 'libnyanpasu/clash-nyanpasu' && (needs.snapshot.result == 'success' || needs.snapshot.result == 'skipped')`
    - `concurrency: { group: web-demo-pages, cancel-in-progress: false }`
    - `permissions: { contents: read, pages: write, id-token: write }`
    - Checks out `ref: main` explicitly (critical on `release` events where `GITHUB_REF` is the tag!), derives `Nightly`'s `--version` and `--commit` from the checked-out `main` `HEAD`, builds `NYANPASU_DEMO_VERSION_ID=nightly pnpm run web:build:demo`, fetches `refs/web-demo/snapshots` (`--depth=1`) read-only into `_archive/` when present, and runs `pnpm run ops release web-demo --mode assemble ... --out _site`.
    - Checks `gh api "repos/${GITHUB_REPOSITORY}/pages" | jq -e '.build_type == "workflow"'`: if enabled, runs `actions/configure-pages`, `actions/upload-pages-artifact` (`path: _site`), and `actions/deploy-pages`; otherwise writes a summary instruction and exits 0.

---

## 8. Standards & Guide Compliance Matrix

| Guide rule                                                          | How this design complies                                                                                                                                        |
| ------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `AGENTS.md` §2 Simplicity First                                     | Zero changes to `libnyanpasu.github.io`; zero cross-repo app tokens/dispatches; single `RpcTransport.connectionDetails` seam; no `specta_export.rs` changes     |
| `AGENTS.md` §3 Surgical Changes                                     | Moved mock generators update all callers (including `perf/` and `connections-split`) without re-export shims; `knip.config.ts` updated                          |
| `frontend-packages.md` Package boundaries                           | `@nyanpasu/mock` depends only on `rpc`, `theme`, `es-toolkit`; `./generators` has zero `MOCK_BUILD_MARKER`/WASM imports; enforced in `policy.ts`                |
| `frontend-platform.md` Runtime facts & adapters                     | `hasDesktopNativeBridge(runtime)` preserves Android (`mobile + tauri`) and LuCI (`browser + luci`) while enabling simulated `desktop/mobile/browser + none`     |
| `design-language.md` M3E / A17 colors, WASM engine & floating tiers | `@nyanpasu/theme/wasm` in mock + Studio; `ConnectedButtonGroup`; `FloatingBoundaryProvider`; portaled `FloatingToolbar` integrated with `FloatingInsetProvider` |
| `typescript.md` `normalize.css` `h1`, `Select variant="chip"`, i18n | `m-0! text-base!` documented on Studio `<h1>`; chip `Select`s; React Compiler style; `studio_*` & `demo_*` keys in all 6 locale files                           |
| `scripts.md` `defineCommand` & `OPS_GROUPS`                         | Both `ops check mock-free-dist` (marker + `.wasm` check) and `ops release web-demo` (strict `--tag` regex) use `defineCommand` + `node:test` suites             |
| `workflow.md` Workflow security, `actions.lock` & doc-site sync     | 3-part SemVer actions + `gh actions-lock` + Plumber compliance; `libnyanpasu.github.io` intentionally untouched now (Studio link deferred until Pages flip)     |
