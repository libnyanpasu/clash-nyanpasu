# Frontend platform facts and adapters

Use `@nyanpasu/platform` as the single frontend boundary for runtime facts and local browser or native capabilities. Keep platform facts separate from backend capabilities and viewport layout.

## Facts

`PlatformInfo` is the frontend snapshot:

- `surface` is `desktop`, `browser`, or `unknown`. A browser connecting to a desktop backend is still a browser surface. Current Tauri webviews are desktop surfaces; a future mobile shell must identify its surface explicitly.
- `clientOs` is `windows`, `macos`, `linux`, or `unknown`. It identifies the device rendering the frontend and is best effort for browsers.
- `RuntimeInfo.bridge` is `tauri`, `luci`, or `none`. It selects local IPC, embedded-host and native adapters independently from surface. `luci` means the app is framed by the LuCI host page (`?host=luci` and a parent window); its surface is `browser`. The probe never throws when a cross-origin parent cannot be read.

`detectRuntime()` is the runtime probe. It does not use Vite's build machine OS as a client OS fallback. Mobile user-agent hints remain `unknown` for the three desktop operating systems. `useIsMobile` and breakpoint hooks describe viewport width; do not use them to infer OS or shell.

When a feature needs to know the backend host, use a backend query or add an explicit RPC fact. The local snapshot never assumes the backend runs on the same OS as a WebUI client. Packaging facts such as AppImage and portable mode remain backend queries.

## Matching and React

Use the pure `matchesPlatform(info, condition)` for non-React code and `matchPlatform(info, implementations)` to select a callback. String OS keys (`windows`, `macos`, `linux`) mean a desktop app on that OS; use an object such as `{ surface: 'browser', clientOs: 'windows' }` when the client OS matters in a browser. Condition arrays are OR; object fields are AND. `matchPlatform` checks the matching desktop OS before the `desktop` fallback, then invokes the first matching case. It preserves the selected callback's result and does not retry a fallback after a callback throws.

Use the `@nyanpasu/platform/react` subpath for `PlatformProvider`, `usePlatform`, `useMatchesPlatform`, and the `Platform*` render gates. The app creates one runtime snapshot in `main.tsx` and provides it above the router. Tests and embedded component harnesses can wrap the subject in `<PlatformProvider platform={...}>` to make their environment explicit. The hook uses the shared runtime probe when rendered outside a provider; production app routes use the provided snapshot.

A render gate does not protect module-scope expressions or parent render work. Keep native resource access inside `createWindowAdapter()` or another lazy adapter, and call it only where that capability is used. A missing adapter is an unavailable capability, not an OS guess.

## Transport and local adapters

`@nyanpasu/rpc` selects command and event transports once when the client is created, from the same `RuntimeInfo`: Tauri IPC for a Tauri bridge, ubus (`fetch('/ubus')` in the frame's own realm, with the host's session id) for a LuCI bridge, HTTP/SSE for an identified browser, and no real transport for an unknown surface. The LuCI transport keeps at most three calls in flight, chunks large requests and responses, maps an expired session to `onUnauthorized` and an rpcd timeout to an unknown-outcome `timeout` failure without retrying, and drives `listenResync` and the dashboard's snapshot polling only while the page is visible. It serves no icon URLs and no connection-details stream. Elsewhere the connection-details adapter selects Tauri Channel or dedicated SSE from that same runtime. Query owns subscription demand and UI state; it does not detect Tauri or construct EventSource/Channel objects. Inject a transport in tests. A failed request does not retry over another transport.

Use `createWindowAdapter()` for Tauri window operations and `createBrowserAdapter()` for browser dialogs, navigation, external links, and downloads. These factories return `null` when their surface is unavailable and do not obtain native window handles at import time. Keep browser file and clipboard APIs behind the same runtime decision in the app's interaction utilities. Backend authorization and operation support still belong to RPC; platform-based hiding is not an authorization check.

`createEmbedHostAdapter()` is the separate adapter for the LuCI host and returns `null` unless the bridge is `luci`. It never widens `WindowAdapter`: `createWindowAdapter()` stays `null` outside Tauri, so theme tracking and editor-window logic keep treating the dialog as a browser. The adapter speaks a versioned, reference-free `postMessage` protocol (`LUCI_HOST_MESSAGE_TYPES`, `LUCI_HOST_PROTOCOL_VERSION`) that the LuCI host script and the app share: `hello` and `init` (which carries the session id) form the handshake; `mounted`, `close` and `sessionExpired` are runtime notifications. Every message carries the dialog's per-open `nonce` from the document URL, and the app accepts an answer only from its own origin, its parent window and that nonce. A document opened as a top-level page (`isStandaloneLuciDirectOpen()`) returns to the LuCI overview.

## Review checklist

- Search frontend source for raw Tauri detection and imports of `getCurrentWebviewWindow` outside `@nyanpasu/platform`.
- Confirm every gate uses the required dimension: surface, client OS, bridge, backend capability, or viewport.
- Check that browser actions remain available where intended and native commands, writes, and subscriptions are not issued from the browser.
- Exercise desktop and browser snapshots with matching and mismatching OS hints, plus an unknown snapshot. Test that excluded children do not mount.
- Keep `OS_PLATFORM` and client OS globals out of build config. Use backend queries for package behavior and host-specific capability data.
