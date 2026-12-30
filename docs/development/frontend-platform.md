# Frontend platform facts and adapters

Use `@nyanpasu/platform` as the single frontend boundary for runtime facts and local browser or native capabilities. Keep platform facts separate from backend capabilities and viewport layout.

## Facts

`PlatformInfo` is the frontend snapshot:

- `surface` is `desktop`, `mobile`, `browser`, or `unknown`. A browser connecting to a desktop backend is still a browser surface. A Tauri webview is a desktop surface unless its shell declares otherwise: `backend/mobile` sets `window.__NYANPASU_SURFACE__ = 'mobile'` in an initialization script, before any page script. The client OS stays `unknown` there.
- The mobile app has no window chrome: no titlebar, and its `More` page offers the titlebar's menu and activity entry. Its webview draws behind the transparent system bars and ends above the keyboard. The shell adds `window.__NYANPASU_SYSTEM_BARS__` (`createSystemBarsAdapter()`), from which the app sets `--safe-area-*` and tells the shell its theme mode. Backgrounds and scrolling content reach the screen edges; controls, headers and overlays keep clear with those variables rather than `env(safe-area-inset-*)`, which the shell does not rely on. A page header that covers the status bar marks itself `data-safe-area="top"`.
- The mobile shell also adds `window.__NYANPASU_WINDOW__` (`createShellWindowAdapter()`). The main window is one Android activity; each editor document opens in an activity of its own, with its own webview, title and recents card, and starts at `/editor`, which redirects to the document the activity was opened for. Opening the same document again returns to its window. Everything else stays in the main window. `ExperimentalThemeProvider` reports the theme mode and both surface colors through `setTheme()`; the shell keeps them, so that a window shows the page's color before the page has loaded.
- The system's back gesture belongs to the page only while `SystemBackHandler` has enabled it, which it does ahead of time when an overlay is open, an editor has unsaved changes, or the page is not a tab of the mobile navbar and the history has an earlier entry. Otherwise the system leaves the window with its own preview. An enabled gesture arrives as `nyanpasu:back-start` and `nyanpasu:back-progress` (Android 14 and later), then as `nyanpasu:back-cancel` or the cancelable `nyanpasu:back`. The topmost layer of `@nyanpasu/ui/back-gesture` takes it; overlays register with `useBackGestureLayer`. Without one, `AnimatedOutlet` shows the previous page behind the current one: the history steps back when the gesture starts and forward again if it is given up. The motion copies Android's own animation between activities, with the values in `page-back-motion.ts`; a page that fills the window lifts off with a copy of the navbar, and `app-root` moves behind it as the previous window does. Page changes without a gesture use the system's open and close animations there, and a page returned to keeps its scroll position. The tabs of the mobile navbar lie side by side instead: `createTabSwipe` in `tab-swipe.ts` moves between them with a sideways swipe, and a tap slides them the same way. A swipe is left to whatever scrolls sideways or sets `touch-action: none` or `pan-y`, and to the system near the window's edges. `BackButton` steps back in the history instead of adding its parent to it. A page with a `useBlocker` is not previewed, since it may refuse to be left.
- `clientOs` is `windows`, `macos`, `linux`, or `unknown`. It identifies the device rendering the frontend and is best effort for browsers.
- `RuntimeInfo.bridge` is `tauri`, `luci`, or `none`. It selects local IPC, embedded-host and native adapters independently from surface. `luci` means the app is framed by the LuCI host page (`?host=luci` and a parent window); its surface is `browser`. The probe never throws when a cross-origin parent cannot be read.
- `backendHost` is `openwrt` or `generic`, and absent until the backend has described itself. It comes from `rpc_describe`'s `server.host`, so a LuCI dialog and a LAN WebUI of the same router both have it; never infer the router from the `luci` bridge.

`detectRuntime()` is the runtime probe. In `@nyanpasu/nyanpasu`, read the snapshot through `getRuntime()` in `src/services/runtime.ts`: production builds delegate directly to `detectRuntime()`, while static Web Demo builds (`VITE_NYANPASU_BACKEND=mock`) simulate `?platform=windows|macos|linux|mobile|browser` with `bridge: 'none'`. Gate desktop-only native Tauri commands (clipboard, native file dialogs, native ask dialogs, `reportWindowReady`) with `hasDesktopNativeBridge(runtime)` (`runtime.bridge === 'tauri' && runtime.platform.surface === 'desktop'`) so Android (`mobile + tauri`), LuCI (`browser + luci`), HTTP WebUI (`browser + none`), and simulated Web Demo surfaces all retain Web APIs via `createBrowserAdapter(runtime)`. `detectRuntime()` does not use Vite's build machine OS as a client OS fallback. Mobile user-agent hints remain `unknown` for the three desktop operating systems. `useIsMobile` and breakpoint hooks describe viewport width; do not use them to infer OS or shell.

When a feature needs to know more about the backend host, use a backend query or add an explicit RPC fact. The local snapshot never assumes the backend runs on the same OS as a WebUI client. Packaging facts such as AppImage and portable mode remain backend queries.

## Matching and React

Use the pure `matchesPlatform(info, condition)` for non-React code and `matchPlatform(info, implementations)` to select a callback. String OS keys (`windows`, `macos`, `linux`) mean a desktop app on that OS; use an object such as `{ surface: 'browser', clientOs: 'windows' }` when the client OS matters in a browser. `openwrt` matches the backend host on any surface; `linux` still means the Linux desktop app. Condition arrays are OR; object fields are AND. `matchPlatform` checks the matching desktop OS before the `desktop` fallback, then invokes the first matching case. It preserves the selected callback's result and does not retry a fallback after a callback throws. Its map takes no `openwrt` key, since that would overlap the surface keys.

`<Platform when="…">` and `<Platform unless="…">` say whether a feature exists on a platform: a router has no system proxy, tray or login items, so those are wrapped in `<Platform unless="openwrt">`. Whether this caller may use a feature that exists is a capability question; ask `canCall` or `RequireCapability`, never the surface. Most controls need both.

Use the `@nyanpasu/platform/react` subpath for `PlatformProvider`, `usePlatform`, `useMatchesPlatform`, `useWindowAdapter`, `useWindowLabel`, and the `Platform*` render gates. The app creates one runtime snapshot in `main.tsx` and provides it above the router; after sign-in, `BackendPlatformBoundary` in `__root.tsx` nests a second provider that adds `backendHost` and passes the bridge and window on. `PlatformProvider` also accepts an optional `window` prop (`WindowAdapter | null`) and otherwise lazily resolves `createWindowAdapter(bridge)` once for its subtree. Tests and embedded component harnesses can wrap the subject in `<PlatformProvider platform={...} bridge={...} window={...}>` to make both runtime facts and the native window explicit without mocking `@tauri-apps/api/webviewWindow`. The hooks fall back to the shared runtime probe when rendered outside a provider; production app routes use the provided snapshot.

A render gate does not protect module-scope expressions or parent render work. Keep native resource access inside `useWindowAdapter()` (or `createWindowAdapter()` outside React) and call it only where that capability is used. A missing adapter is an unavailable capability, not an OS guess.

## Application windows

Keep window classification and render gates in the application layer rather than `@nyanpasu/platform`: `@nyanpasu/platform/react` exposes the generic `WindowAdapter` and raw `label` (`string | null`), while `@nyanpasu/nyanpasu` interprets Nyanpasu's window labels.

Pure helpers live in `frontend/nyanpasu/src/utils/app-window.ts` (`@/utils/app-window`):

- `EditorWindowKind` is `'editor-profile' | 'editor-css' | 'editor-dns-hosts'`.
- `AppWindowKind` is `'main' | 'first-run' | 'tray-menu' | 'section' | 'editor' | EditorWindowKind | 'unknown'`.
- `resolveAppWindowKind(label)` maps backend window labels (from `backend/tauri/src/consts.rs` and `backend/tauri/src/window/kinds.rs`) to `AppWindowKind | null`:
  - `null` (browser or non-native runtime) stays `null`, orthogonal to `PlatformInfo.surface`. Use `PlatformBrowser` or `usePlatform()` for browser checks.
  - `'main'`, `'first-run'`, and `'tray-menu'` map directly.
  - `'editor-profile'` or `'editor-profile-*'` maps to `'editor-profile'`; `'editor-css'` or `'editor-css-*'` maps to `'editor-css'`; `'editor-dns-hosts'` maps to `'editor-dns-hosts'`.
  - `'editor'` or any other `'editor-*'` label maps to `'editor'`.
  - `'section-<name>'` maps to `'section'` when `<name>` is a `NavigationSection`; `sectionOfWindow(label)` returns that page.
  - Any other non-null label maps to `'unknown'`.
- `isEditorWindowKind(kind)` returns `true` for `'editor'` and all `EditorWindowKind` subtypes.
- `matchesAppWindow(kind, condition)` accepts a single `AppWindowKind` or a non-empty OR array. `null` never matches. Matching `'editor'` matches `'editor'` as well as `'editor-profile'`, `'editor-css'`, and `'editor-dns-hosts'`.
- `matchAppWindow(kind, options)` supports both `{ cases, default }` and a handler map keyed by `AppWindowKind`. In the map form, a specific `EditorWindowKind` handler takes precedence over the `'editor'` fallback, which takes precedence over `default`. Like `matchPlatform`, it preserves the selected callback's result and does not retry a fallback after a callback throws.

React bindings live in `frontend/nyanpasu/src/components/window/app-window.tsx` (`@/components/window/app-window`):

- Hooks: `useAppWindowKind()` (`AppWindowKind | null`) `useMatchesAppWindow(when)`, and `useWindowSection()` (the page a `'section'` window was opened for, or `null`).
- Generic render gate: `<AppWindow when={...} fallback={...}>`.
- Short-named render gates: `<MainWindow>`, `<FirstRunWindow>`, `<TrayMenuWindow>`, `<EditorWindow>`, `<ProfileEditorWindow>`, `<CssEditorWindow>`, and `<DnsHostsEditorWindow>`.

Do not compare `appWindow?.label() === '...'` directly in components or repeat `useState(createWindowAdapter)` across React hooks and components; read `useWindowAdapter()`, `useWindowLabel()`, `useAppWindowKind()`, or the window render gates instead.

### Pages in their own window

Each page of the navigation bar can move to a window of its own. The backend owns which pages have done so (`desktop/section_windows.rs`); the frontend reads the list with `useDetachedSections()` and never keeps a copy.

- `SectionWindowsProvider` decides which window every navigation goes to, through one history blocker. Link to pages with ordinary router links; do not call `openSectionWindow` from a page.
- A page that holds changes the user has not saved reports them with `useUnsavedDraft(hasDraft)`. `FloatingSaveDock` already does. The window asks before a draft is lost by moving the page or closing its window.
- `src/utils/sections.ts` lists the pages. A new page of the navigation bar needs an entry there and in `NavigationSection` in `nyanpasu-config`.

## Transport and local adapters

`@nyanpasu/rpc` selects command and event transports once when the client is created, from the same `RuntimeInfo`: Tauri IPC for a Tauri bridge, ubus (`fetch('/ubus')` in the frame's own realm, with the host's session id) for a LuCI bridge, HTTP/SSE for an identified browser, and no real transport for an unknown surface. The LuCI transport keeps at most three calls in flight, chunks large requests and responses, maps an expired session to `onUnauthorized` and an rpcd timeout to an unknown-outcome `timeout` failure without retrying, and drives `listenResync` and the dashboard's snapshot polling only while the page is visible. It serves no icon URLs and no connection-details stream. Elsewhere the connection-details adapter selects Tauri Channel or dedicated SSE from that same runtime. Query owns subscription demand and UI state; it does not detect Tauri or construct EventSource/Channel objects. Inject a transport in tests. A failed request does not retry over another transport.

Use `createWindowAdapter()` for Tauri window operations and `createBrowserAdapter()` for browser dialogs, navigation, external links, and downloads. These factories return `null` when their surface is unavailable and do not obtain native window handles at import time. Keep browser file and clipboard APIs behind the same runtime decision in the app's interaction utilities. Backend authorization and operation support still belong to RPC; platform-based hiding is not an authorization check.

`createEmbedHostAdapter()` is the separate adapter for the LuCI host and returns `null` unless the bridge is `luci`. It never widens `WindowAdapter`: `createWindowAdapter()` stays `null` outside Tauri, so theme tracking and editor-window logic keep treating the dialog as a browser. The adapter speaks a versioned, reference-free `postMessage` protocol (`LUCI_HOST_MESSAGE_TYPES`, `LUCI_HOST_PROTOCOL_VERSION`) that the LuCI host script and the app share: `hello` and `init` (which carries the session id) form the handshake; `mounted`, `close` and `sessionExpired` are runtime notifications. Every message carries the dialog's per-open `nonce` from the document URL, and the app accepts an answer only from its own origin, its parent window and that nonce. A document opened as a top-level page (`isStandaloneLuciDirectOpen()`) returns to the LuCI overview.

## Review checklist

- Search frontend source for raw Tauri detection, imports of `getCurrentWebviewWindow` outside `@nyanpasu/platform`, ad-hoc `appWindow?.label() === ...` checks, and repeated `useState(createWindowAdapter)` in React components.
- Confirm every gate uses the required dimension: surface, client OS, bridge, application window kind, backend capability, or viewport.
- Check that browser actions remain available where intended and native commands, writes, and subscriptions are not issued from the browser.
- Exercise desktop and browser snapshots with matching and mismatching OS hints, plus an unknown snapshot. Test that excluded children do not mount.
- Keep `OS_PLATFORM` and client OS globals out of build config. Use backend queries for package behavior and host-specific capability data.
