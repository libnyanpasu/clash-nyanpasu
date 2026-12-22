# Mobile shells and privileged service modes

**Date:** 2026-11-10

**Status:** Draft proposal, revised 2026-12-22 after a first review against a rooted
device. The server module (§5) runs on that device; the Tauri app (§6) is next.

**Baseline:** main `78bf9b55a`, `backend/nyanpasu-runtime` at `bfc2090`.

**Reference device:** Android 17 (SDK 37), arm64, kernel 5.15, KernelSU
(`ksud 3.3.2`), SELinux enforcing. Statements marked _measured_ come from it.

**Authority order:** current `AGENTS.md` and development guides >
[shared core, shells and package split](../../design/application-platform-extraction.md) >
[core package split spec](../2026-11-03-core-package-split/design.md) > this spec >
[tasks](tasks.md).

## 1. Decisions

1. Android and iOS are served by a **mobile shell**, the "mobile shell (later)"
   of the [target ownership](../../design/application-platform-extraction.md#target-ownership).
   It is a composition root like `backend/tauri`, runs core in process and
   serves the existing frontend over Tauri IPC.
2. Each mobile platform has two operating modes, matching the desktop split
   between the local host and the service host
   (`ExecutionHost::{Local, Service}`, `nyanpasu-runtime-values/src/execution_host.rs`):

   | Platform | Unprivileged mode (`Local`)           | Privileged mode (`Service`)                                     |
   | -------- | ------------------------------------- | --------------------------------------------------------------- |
   | Android  | `VpnService`, core started by the app | Root daemon installed as a KernelSU, Magisk or APatch module    |
   | iOS      | NetworkExtension packet tunnel        | Root daemon on a jailbroken device, or a TrollStore root helper |

3. The privileged modes reuse the existing service path: `ServiceEndpoint`
   (`endpoint.rs:442`), the `nyanpasu-ipc` v2 API, `nyanpasu-service` and the
   `ServiceProcessControl` and `ElevationConsent` ports
   (`nyanpasu-contracts/src/service.rs`, `nyanpasu-contracts/src/elevation.rs`).
   The mobile target crates implement these ports and the shell injects them.
   Core gains no mobile-specific branch. It does need one platform-neutral
   addition, a service phase for "installed, waiting for a reboot" (§6.1).
4. **The mobile product is the Tauri app** (decision 1). A WebUI in the browser does
   not replace it: it has no app lifecycle, notifications, quick settings tile,
   system intents or `VpnService`.
5. **KernelSU on Android 17 is the first target.** The work starts with the
   **server module** (§5): `nyanpasu-server` runs as root inside a KernelSU module.
   It proves the core, TUN capture, packaging and module lifecycle on a device
   before the app exists. Its WebUI is for that verification and for diagnostics.
   The Tauri app (§6) follows directly, before any further capture method, and uses
   a module of the same shape for its privileged daemon. `VpnService` mode comes
   next and the iOS modes last. Magisk and APatch are verified after KernelSU and do
   not block it.
6. iOS on a stock device, including the Simulator and development builds, has
   no privileged mode. The sandbox allows neither daemons nor root helpers, so
   NetworkExtension is the only route there. The iOS privileged mode is for
   jailbroken devices and testing, outside the App Store.
7. The core package split prerequisites (D1–D4, A2b, E1–E5) have landed (§9), so
   no card waits for that stack any more.

## 2. Current facts

| Area                 | Fact                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | Source                                                                                            |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| Tauri crate          | Builds as `rlib` only since #6907; `run()` still carries `#[cfg_attr(mobile, tauri::mobile_entry_point)]`. The mobile shell owns the mobile `cdylib`/`staticlib`.                                                                                                                                                                                                                                                                                                                                                           | `backend/tauri/Cargo.toml:14`; `backend/tauri/src/lib.rs:213`                                     |
| Mobile project       | No `gen/android` or `gen/apple` project and no mobile section in `tauri.conf.json`.                                                                                                                                                                                                                                                                                                                                                                                                                                         | `backend/tauri/`                                                                                  |
| Toolchain            | `cargo check` for `aarch64-linux-android` with C code stubbed: the core family, rpc, net, profile-io, scripts, observers, migration and updater pass once two dependencies are fixed. Failures: `kill_tree 0.2.4` (no Android support), `nyanpasu-utils` `dirs.rs` (two functions without an Android arm), `nyanpasu-service-runtime` `utils/os/user.rs` (four functions), `nyanpasu-os` (`sysproxy` and `auto-launch` have no Android backend). `aws-lc-sys`, `zstd-sys` and `mlua-sys` need the NDK. iOS is not verified. | Probe of 2026-12-22                                                                               |
| TLS                  | `reqwest` verifies through `rustls-platform-verifier`, which on Android calls into a JVM and panics when none is registered. A native daemon has none.                                                                                                                                                                                                                                                                                                                                                                      | `rustls-platform-verifier 0.7.0`, `src/android.rs:90`                                             |
| Headless server      | `nyanpasu-server` runs the application graph in process with `LocalEndpoint`, `RefuseElevation`, a managed HTTP listener and a deployment profile (`standard`, `openwrt`).                                                                                                                                                                                                                                                                                                                                                  | `backend/nyanpasu-server/src/main.rs`, `src/compose.rs`                                           |
| Core control         | `ControlEndpoint` has two implementations, `LocalEndpoint` and `ServiceEndpoint`; the router consumes a trait object plus an `ExecutionHost` tag.                                                                                                                                                                                                                                                                                                                                                                           | `nyanpasu-core/src/actor_v2/endpoint.rs:104,192,442`                                              |
| Local core process   | The core manager starts the core as a child process from `spec.core.binary_path`.                                                                                                                                                                                                                                                                                                                                                                                                                                           | `nyanpasu-core-manager/src/instance.rs:649`                                                       |
| Core dependencies    | `nyanpasu-core` depends on `nyanpasu-core-manager` and `nyanpasu-ipc` unconditionally.                                                                                                                                                                                                                                                                                                                                                                                                                                      | `backend/nyanpasu-core/Cargo.toml:55,64`                                                          |
| Service ports        | `ServiceProcessControl` covers probe, install, uninstall, start, stop and update. `ServiceHostManagement` tells core whether the daemon is `Installable`, `ExternallyManaged` or `Absent`. While service mode is on, core probes every 10 s.                                                                                                                                                                                                                                                                                | `nyanpasu-contracts/src/service.rs`; `nyanpasu-core/src/actor_v2/service_actor.rs:133`            |
| IPC endpoint         | Unix endpoints are fixed at `/var/run/{name}.sock`. After bind, the server runs `chown` and `chmod` as external commands: owner UID with mode 660 when the installation recorded one, otherwise `root:nyanpasu` with 664.                                                                                                                                                                                                                                                                                                   | `nyanpasu_ipc/src/utils/mod.rs`; `nyanpasu_ipc/src/utils/os.rs`; `nyanpasu_ipc/src/server/mod.rs` |
| Heap pointers        | Android arm64 tags the top byte of heap pointers, which Boa's default NaN-boxed values reject with a panic. Every configuration change runs a built-in script, so none could be applied until `jsvalue-enum` was enabled for Android (_measured_).                                                                                                                                                                                                                                                                          | `boa_engine 0.22.0`, `src/value/inner/nan_boxed.rs:284`                                           |
| Module shell         | Android's own tools break a supervisor: `sh` (mksh) answers a TERM in a subshell by signalling its whole process group, and toybox `tr` spins forever when the process whose `/proc` file it reads exits (_measured_).                                                                                                                                                                                                                                                                                                      | Device acceptance of 2026-12-22                                                                   |
| Browser entry        | Chrome on Android treats a link opened by another app as cross-site, redirects included, and withholds a `SameSite=Strict` cookie, so the `303` after a launch-code exchange ended on the login page (_measured_).                                                                                                                                                                                                                                                                                                          | `backend/nyanpasu-rpc/src/http/mod.rs`                                                            |
| Transparent proxy    | The Linux capture drives `nft` and `ip` and is compiled for `target_os = "linux"`. The reference kernel has `CONFIG_NF_TABLES` disabled and no `nft` (_measured_).                                                                                                                                                                                                                                                                                                                                                          | `nyanpasu-service-runtime/src/server/transparent_proxy.rs`                                        |
| Service installation | `nyanpasu-service-runtime` installs through `service-manager` (systemd, launchd, Windows SCM).                                                                                                                                                                                                                                                                                                                                                                                                                              | `nyanpasu-service-runtime/Cargo.toml:66`                                                          |
| Frontend platform    | #6257 has landed the platform detection proposal; see the frontend platform guide.                                                                                                                                                                                                                                                                                                                                                                                                                                          | `docs/development/frontend-platform.md`                                                           |

Paths starting with `nyanpasu_ipc/`, `nyanpasu-core-manager/` and
`nyanpasu-service-runtime/` are inside the `backend/nyanpasu-runtime` submodule
(`nyanpasu-core-manager` and `nyanpasu-service-runtime` under `crates/`).
Changes there are PRs in
[libnyanpasu/nyanpasu-runtime](https://github.com/libnyanpasu/nyanpasu-runtime)
followed by a gitlink update on a released tag.

## 3. Package ownership

Working names; the PR that creates each crate settles its name.

| Package                         | Role                                                                                                          | Depends on                                                     |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| Mobile shell (`backend/mobile`) | Tauri mobile app: composition root, Tauri IPC binding, mobile presentation adapters, Android and iOS projects | `nyanpasu-rpc`, core, implementation crates, its target crates |
| `nyanpasu-android`              | Target crate: root detection, `su`-based `ServiceProcessControl` and `ElevationConsent`, module install       | Foundation layer only                                          |
| `nyanpasu-ios`                  | Target crate: jailbreak/TrollStore detection, daemon control and consent                                      | Foundation layer only                                          |
| Android and iOS plugins         | Kotlin `VpnService` and Swift NetworkExtension code, as Tauri mobile plugins owned by the shell               | The shell                                                      |

- The mobile shell is a separate shell, not `backend/tauri` with `cfg(mobile)`.
  Desktop presentation (tray, widget, Slint windows, global shortcuts) and
  `nyanpasu-os` stay out of the mobile dependency graph instead of being gated
  inside one crate. Whether the two Tauri shells share their Tauri IPC binding
  through a small crate was open question O-1; each keeps its own.
- The mobile shell provides no window control, hotkey validation or
  presentation effect executor at first. Core already reports these as
  structured unsupported (phase C1b), and the E1 capability admission rejects
  commands the shell cannot serve with `unsupported`.
- The target crates follow the [backend package rules](../../development/backend-packages.md):
  foundation layer only, no dependency on core or other implementation crates,
  registered in `lint:backend-boundaries`, the static gate prefixes and the musl
  runner where applicable.

## 4. Mode selection

- The mode is the existing service-mode setting. Root mode corresponds to
  service mode on; the unprivileged mode is service mode off.
- The two modes never capture traffic at the same time. Switching to root mode
  stops the `VpnService` or NetworkExtension tunnel before the daemon starts
  capture; switching back stops the daemon's capture first.
- On a device without root (or without a jailbreak), the shell injects a
  refusing `ElevationConsent`, as the headless server does. Enabling
  service mode then fails before any `su` call with the existing structured
  refusal.

## 5. Android server module (device bring-up)

### 5.1 Composition

- The module runs `nyanpasu-server --host-profile android` as root. The core is
  its child through `LocalEndpoint`, bound to the server's lifetime, so a killed
  server leaves no core holding the TUN device.
- The profile sets `ServiceHostManagement::Absent`, has no OS proxy, autostart or
  PAC, and never prints a launch URL. `nyanpasu-os` compiles those modules out on
  Android instead of offering no-op substitutes.
- The binaries link against bionic (`aarch64-linux-android`), not musl: Android
  has no `/etc/resolv.conf` (_measured_), and only bionic's resolver reaches the
  system DNS service.
- TLS keeps full verification. When no JVM is registered, the platform verifier
  uses webpki with the system roots in `/apex/com.android.conscrypt/cacerts`; when
  the mobile shell registers one, it keeps the Android trust manager.

### 5.2 Module layout and lifecycle

- The module directory holds read-only files: server, CLI, the Android build of
  mihomo, geodata and the WebUI. The core binary is taken only from there.
- State lives in `/data/adb/nyanpasu`. A module update replaces
  `/data/adb/modules/<id>`, so nothing mutable may be stored in it. The directory
  is also readable before the first unlock, unlike an app's private directory.
- **Install without a reboot.** The module requests KernelSU's
  [hot install](https://kernelsu.org/guide/module.html#hot-install); its hot-run
  script stops the old instance and starts the new one. KernelSU falls back to the
  next boot by itself.
- **Supervision.** `service.sh` runs once per boot and nothing restarts what it
  starts, so the module has its own supervisor with a bounded backoff. The control
  script always runs under KernelSU's BusyBox, because Android's own shell tools
  break it (§2).
- **Desired state.** An explicit stop is persistent: the next boot does not start
  the server until the user starts it again.
- The manager's Action button starts a stopped server, since the manager offers no
  other way to, and opens the WebUI through a single-use launch code.
  HTTP listens on loopback only by default; every app on the device can reach
  loopback, so authentication stays required.

### 5.3 Traffic capture

The user chooses the capture method; the host reports which ones the device can
run, and the others are shown as unavailable with the reason.

| Method          | Needs                                                                              | Reference device (_measured_)       | Delivery           |
| --------------- | ---------------------------------------------------------------------------------- | ----------------------------------- | ------------------ |
| TUN (default)   | `CONFIG_TUN`, `/dev/tun`                                                           | Available                           | First version (M3) |
| iptables TPROXY | `iptables`, `CONFIG_NETFILTER_XT_TARGET_TPROXY`, `CONFIG_NETFILTER_XT_MATCH_OWNER` | Available                           | M4                 |
| nftables TPROXY | `CONFIG_NF_TABLES` and an `nft` binary, which Android does not ship                | Unavailable: disabled in the kernel | M4                 |

- **TUN:** mihomo opens `/dev/tun` and manages its own routing. Per-app selection
  uses its Android filters (`include-package`, `exclude-package`,
  `include-android-user`), which need the `android` build of the core.
- **TPROXY:** the request and its status stay those of the
  [Linux transparent proxy](../../design/linux-transparent-proxy.md) (#6258). Only
  the rule backend differs, so rule generation moves behind a backend boundary with
  the current `nft` implementation as one side and `iptables` as the other. Today
  that code belongs to the service daemon and requires `ExecutionHost::Service`; the
  server module has neither, so M4 first decides where the rules owner lives.
- **Choice and detection:** the backend is `auto`, `nftables` or `iptables`. `auto`
  prefers nftables. Detection performs a real operation against the kernel instead
  of trusting `/proc/config.gz`, which a kernel may not expose. An explicit choice
  that the device cannot run is refused with a structured error before any rule
  changes; it never falls back silently.
- Only one method captures at a time, as the existing validation already enforces
  between TUN and transparent proxy. Rules carry their own chains or table, so
  cleanup never touches the rules of `netd` or of other modules.
- Interaction with Android Private DNS and with other VPN apps is recorded as a
  known limitation, not handled in the first version.

## 6. Android app with a privileged daemon

The app is the mobile shell; core runs in the app process and controls
`nyanpasu-service`, which the module of §5 then starts instead of the server. The
module ships one or the other, never both.

### 6.1 Daemon host

- `nyanpasu-service` runs in the foreground under the module's supervisor. Its
  `start`, `stop`, `status`, `install`, `uninstall` and `update` commands all go
  through `service-manager`, which has no Android backend; the module's control
  script takes their place.
- `install`, `uninstall` and `update` map to the manager CLI (`ksud module
install`). With hot install the daemon is ready immediately. A manager that
  needs a reboot leaves the module installed but not running; core has no phase for
  that today and reports `daemon did not reach Ready` right after an install. A
  neutral `ServicePhase` for a pending reboot is added before such a manager is
  supported.
- The host stays `Installable`, since the app installs and starts the module. The
  startup version reconcile then updates an incompatible daemon by itself; on
  Android the shell must make that an explicit user action, because it reinstalls a
  module.
- **`probe` must not use `su`.** Core probes every 10 s in service mode. The
  adapter asks the daemon over its socket first and calls `su` only when the socket
  is unreachable, to tell "not installed" from "stopped". The contract stays: real
  output or an error, never a synthesized "stopped".
- The daemon looks for a core binary in the data directory before the install
  directory. If the data directory belonged to the app, anything running as the app
  could replace a binary that runs as root, even after the user revoked its root
  grant. On Android only the module directory is searched, and the daemon's data
  directory is `/data/adb/nyanpasu`.

### 6.2 IPC endpoint and peer authorization

The desktop endpoint policy does not carry over: `/var/run` does not exist on
Android, there is no `nyanpasu` group, and each app has its own UID.

- The endpoint becomes a per-platform policy in `nyanpasu-ipc`: name, creation
  and peer authorization, with the desktop behavior unchanged.
- **Android endpoint (O-3):** a Linux abstract-namespace socket, which needs
  no directory that both the root domain and the app can reach. `interprocess`
  supports both the name type and peer credentials on Android. A path socket needs
  such a directory: SELinux refused the app domain one under `/data/local/tmp`
  (_measured_).
- **Authorization is mutual.** The daemon accepts only the app's UID
  (`SO_PEERCRED`). Any app can bind an abstract name before the daemon does, so the
  client accepts only a server whose peer UID is 0.
- The app's UID changes when it is reinstalled. The daemon resolves the UID from
  the package name instead of trusting one recorded at install time, and checks the
  package's signing certificate before it binds a new UID.
- **KernelSU needs no `sepolicy.rule` for this.** With SELinux enforcing, a process
  in the `untrusted_app` domain with an app's MLS categories connected to an
  abstract socket of a `u:r:ksu:s0` process, and each side read the other's UID
  (_measured_ with a probe that switched to that domain, not with an installed
  app; M9 repeats it with the app). The policy therefore lets any app connect, and
  the peer check is the only gate. Other root managers are verified in M10.

### 6.3 Elevation and consent

- `ElevationConsent` on a rooted device permits `ElevationOperation::Service`;
  the root manager's grant dialog is the "existing OS prompt". A denied grant is
  an execution failure of the command, as a cancelled desktop prompt is.
- `DnsFlush` and `CoreBinaryCopy` are refused on Android: there is no DNS cache
  to flush from the app, and core binaries are updated with the module.

## 7. iOS privileged mode

- **Rootless jailbreak (for example Dopamine, palera1n):** the daemon ships as a
  `.deb` with a LaunchDaemon plist under `/var/jb/Library/LaunchDaemons` and
  runs as root. The XNU `utun` path that mihomo uses on macOS is expected to
  work unchanged (to verify, M12). The endpoint is a Unix socket under the
  jailbreak prefix with peer-UID authorization.
- **TrollStore:** apps installed with TrollStore can carry the entitlements to
  spawn a root helper. The helper replaces the LaunchDaemon; it does not
  survive reboots, so the shell starts it on launch.
- Whether a sandboxed mobile shell may connect to the daemon's socket at all,
  or must itself be installed unsandboxed, is open question O-4.
- `ServiceProcessControl` maps to `launchctl` (jailbreak) or the helper's own
  lifecycle (TrollStore); `install` and `uninstall` are package-manager
  operations the user performs, so the shell reports them as unsupported.

## 8. Unprivileged modes (outline)

These need their own refined spec before implementation; this section records
the constraints that affect package design now.

- **Android `VpnService`:** a Kotlin plugin establishes the VPN, excludes the
  app's own package, and hands the TUN file descriptor to the core
  (`tun.file-descriptor`). Android permits executing binaries packaged in the
  app's native library directory, so the core may stay a child process started
  by `LocalEndpoint`, given a fd-passing hook in the core manager. The adopted
  [core manager design](../../design/2026-08-08-core-manager-control-plane-runtime-backend-design.md)
  chose an embedded backend for Android instead (D10, §21); O-5 decides between
  them, and the losing document is amended.
- The app process needs `rustls-platform-verifier`'s Kotlin component and its
  JVM registration before the first HTTPS request.
- **iOS NetworkExtension:** the extension is a separate process that cannot
  spawn children and has a tight memory limit. The core must run in process
  inside the extension, and the app talks to it across the app/extension
  boundary. This is a third `ControlEndpoint` and the largest piece of mobile
  work.

## 9. Prerequisites and ordering

Every prerequisite in this repository has landed: D1–D4 (#6224, #6229, #6231,
#6232), A2b (#6234), E1 and E2 (#6235, #6236), E3 (#6239, #6240, #6241), and the
frontend platform proposal (#6257). The remaining order follows from the cards'
own dependencies in [tasks](tasks.md).

## 10. Open questions

- **O-1 (decided):** Each shell keeps its own Tauri IPC binding. The shared part is
  one `call_rpc` entry point over the neutral registry; the rest of the desktop
  binding serves native desktop commands that the mobile shell does not have.
- **O-2 (decided):** The first start needs no reboot; KernelSU hot install
  provides it (§5.2).
- **O-3 (decided):** An abstract socket with mutual `SO_PEERCRED` checks (§6.2).
- **O-4:** Can a sandboxed iOS app reach the jailbreak daemon's socket?
- **O-5:** Child process with a passed TUN fd, or an in-process core library,
  for Android `VpnService` mode?
- **O-6:** Distribution: GitHub releases and F-Droid for Android; whether a
  Play Store build without root mode is in scope.

## 11. Out of scope

- Mobile UI layout and navigation, which get their own spec.
- Play Store and App Store submission.
- OpenWrt.
- Changing desktop service mode behavior.
