# Mobile shells and privileged service modes

**Date:** 2026-11-10

**Status:** Draft proposal, revised 2026-12-23. The Tauri app (§5) runs on a rooted
device; its service mode (§6) is in progress.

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
   | Android  | `VpnService`, core started by the app | Root daemon, installed by the app through `su` or as a module   |
   | iOS      | NetworkExtension packet tunnel        | Root daemon on a jailbroken device, or a TrollStore root helper |

3. The privileged modes reuse the existing service path: `ServiceEndpoint`
   (`endpoint.rs:442`), the `nyanpasu-ipc` v2 API, `nyanpasu-service` and the
   `ServiceProcessControl` port (`nyanpasu-contracts/src/service.rs`). The shell or
   a mobile target crate implements the port and the shell injects it. Core gains
   no mobile-specific branch.
4. **The mobile product is the Tauri app** (decision 1). Without root it runs the
   core itself. A WebUI in the browser does not replace it: it has no app
   lifecycle, notifications, quick settings tile, system intents or `VpnService`.
5. **KernelSU on Android 17 is the first target.** The KernelSU module has one
   purpose: to run `nyanpasu-service` as root for the app, the Android analogue of
   desktop service mode (§6). It contains no `nyanpasu-server`, CLI or WebUI.
   The app can also install the same daemon through `su` without a module (§6.6).
   `VpnService` mode (§8) comes next and the iOS modes last. Magisk and APatch are
   verified after KernelSU and do not block it.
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

| Package                         | Role                                                                                                        | Depends on                                                       |
| ------------------------------- | ----------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| Mobile shell (`backend/mobile`) | Tauri mobile app: composition root, Tauri IPC binding, mobile adapters and the Android (later iOS) projects | `nyanpasu-server` library, rpc, core, foundation, `nyanpasu-ios` |
| `nyanpasu-ios`                  | Target crate: jailbreak/TrollStore detection, daemon control and consent                                    | Foundation layer only                                            |
| Android and iOS plugins         | Kotlin `VpnService` and Swift NetworkExtension code, as Tauri mobile plugins owned by the shell             | The shell                                                        |

- The mobile shell is a separate shell, not `backend/tauri` with `cfg(mobile)`.
  It reuses the composition of the `nyanpasu-server` library
  ([Mobile shell](../../development/backend-packages.md#mobile-shell)), so the two
  shells share one application graph.
- Desktop presentation (tray, widget, Slint windows, global shortcuts) and
  `backend/tauri` stay out of the mobile dependency graph. `nyanpasu-os` is reached
  through `nyanpasu-server` and compiles its desktop mechanisms out on Android.
- Each Tauri shell keeps its own Tauri IPC binding. The shared part is one
  `call_rpc` entry point over the neutral registry; the rest of the desktop binding
  serves native desktop commands that the mobile shell does not have.
- The mobile shell advertises `CallerWebview` and no other shell capability, and
  composes no HTTP server. Commands that need another capability are rejected with
  `unsupported`.
- A target crate follows the [backend package rules](../../development/backend-packages.md):
  foundation layer only, no dependency on core or other implementation crates,
  registered in `lint:backend-boundaries`, the static gate prefixes and the musl
  runner where applicable.

## 4. Mode selection

- The mode is the existing service-mode setting. Root mode corresponds to
  service mode on; the unprivileged mode is service mode off.
- The two modes never capture traffic at the same time. Switching to root mode
  stops the `VpnService` or NetworkExtension tunnel before the daemon starts
  capture; switching back stops the daemon's capture first.
- Without root, enabling service mode fails with a structured refusal and the core
  stays in the app. The app calls `su` only to install, start, stop, update or
  uninstall the daemon, never to probe it.

## 5. Android app

### 5.1 Composition

- The app is the mobile shell; the application graph runs in the app process with
  `HostProfile::Android`: no OS proxy, autostart or PAC.
- In unprivileged mode the core is a child process of the app, started through
  `LocalEndpoint`. The APK carries mihomo as `libmihomo.so`, because Android runs a
  packaged executable only from the app's native library directory. It also carries
  `libmihomo_vpn.so` (§8) and `libnyanpasu_service.so` (§6.6).
- The app and the daemon link against bionic (`aarch64-linux-android`), not musl:
  Android has no `/etc/resolv.conf` (_measured_), and only bionic's resolver
  reaches the system DNS service.
- TLS keeps full verification. No JVM is registered with
  `rustls-platform-verifier`, so it verifies with WebPKI against the system trust
  store, which the shell names in `SSL_CERT_DIR`.

### 5.2 User interface

The app serves the shared frontend on a `mobile` surface:

- There is no title bar. The content draws edge to edge, under the status bar and
  the gesture pill, and controls and overlays keep clear of them.
- The system back gesture closes an open sheet before it navigates.
- External links open in the system browser; the webview never leaves the app.
- Settings that only a desktop can apply are hidden.

## 6. Android service mode: the root module

The module runs `nyanpasu-service` as root; the app stays where it is, connects to
the daemon over IPC and moves the core there while service mode is on.

### 6.1 Daemon host

- `nyanpasu-service` runs in the foreground under the module's supervisor. Its
  `start`, `stop`, `status`, `install`, `uninstall` and `update` commands all go
  through `service-manager`, which has no Android backend; the module's control
  script takes their place.
- The daemon's own state is in `/data/adb/nyanpasu-service/{config,data}`, with its
  logs in `data/logs`. The application configuration and data directories it serves
  are `config` and `data` under `/data/user/0/moe.elaina.clash.nyanpasu`.
- **App identity.** The daemon takes the app's UID from the owner of the app's data
  directory at startup and requires an app UID (10000 or above). Nothing records
  the UID at install time.
- The daemon runs cores only from the module's own directory, never from the data
  directory. Anything running as the app could replace a binary there that runs as
  root, even after the user revoked the app's access. Geodata is seeded from the
  module too.

### 6.2 IPC endpoint and peer authorization

The desktop endpoint policy does not carry over: `/var/run` does not exist on
Android, there is no `nyanpasu` group, and each app has its own UID. The endpoint
is a per-platform policy in `nyanpasu-ipc`, with the desktop behavior unchanged,
and the client is the desktop one.

- The socket is `/dev/nyanpasu-service/<placeholder>.sock`. The daemon creates the
  directory anew on each boot (`/dev` is a tmpfs), owned by root with mode 0711 and
  labelled `u:object_r:app_data_file:s0`, which the socket inherits. The socket is
  owned by the app's UID with mode 0600.
- Only root can create names there, so no other app can take the name while the
  daemon is down and receive the profile. An abstract-namespace socket allows that,
  and the HTTP client over it could not check who answers.
- File permissions refuse other apps before the daemon sees them.
- A path under `/data/local/tmp` does not work: SELinux refuses the app domain
  (_measured_).
- **KernelSU needs no `sepolicy.rule` for this.** With SELinux enforcing, the owning
  app connects, both sides read the right peer UID, and another app's process gets
  `EACCES` (_measured_). Other root managers are verified in M10.
- The daemon's controller socket is not available on Android, so in service mode
  the app reaches the core through the HTTP external controller.

### 6.3 Management and consent

- The host is `ServiceHostManagement::Shared`: the app may install and run the daemon,
  and so may the module. The app probes the daemon over IPC, keeps watching for one it
  did not start, and leaves it running when the core moves back.
- An enabled module wins. The app then only starts and stops the module's daemon;
  installing, updating and uninstalling it are refused and stay with KernelSU.
- `probe` returns the daemon's real status or an error. The one exception is a daemon the
  app deployed itself (§6.6). Core probes every 10 s in service mode, and no probe uses `su`.
- `DnsFlush` and `CoreBinaryCopy` are refused on Android: there is no DNS cache
  to flush from the app, and core binaries are updated with the module or the app.

### 6.4 Module layout and lifecycle

- The module directory holds read-only files: the daemon, the Android build of
  mihomo, geodata and the control scripts.
- A module update replaces `/data/adb/modules/<id>`, so nothing mutable may be
  stored in it.
- **Install without a reboot.** The module requests KernelSU's
  [hot install](https://kernelsu.org/guide/module.html#hot-install); its hot-run
  script stops the old instance and starts the new one. KernelSU falls back to the
  next boot by itself.
- **Supervision.** `service.sh` runs once per boot and nothing restarts what it
  starts, so the module has its own supervisor with a bounded backoff. The control
  script always runs under KernelSU's BusyBox, because Android's own shell tools
  break it (§2).
- The supervisor waits until the app's data directory exists, which takes the app
  installed, launched once and the device unlocked once after boot. It restarts the
  daemon when the directory's owner changes, as a reinstall does, or the directory
  disappears.
- **Desired state.** An explicit stop is persistent: the next boot does not start
  the daemon until the user starts it again. The manager's Action button starts a
  stopped daemon.

### 6.5 Traffic capture

The daemon offers several capture methods and the user chooses one. It detects
which ones the device can run; the others are shown as unavailable with the
reason. The choice and its detection are not implemented yet (M4).

| Method            | Needs                                                                              | Reference device (_measured_)       | Delivery |
| ----------------- | ---------------------------------------------------------------------------------- | ----------------------------------- | -------- |
| TUN (default)     | `CONFIG_TUN`, `/dev/tun`                                                           | Available                           | M9       |
| iptables TPROXY   | `iptables`, `CONFIG_NETFILTER_XT_TARGET_TPROXY`, `CONFIG_NETFILTER_XT_MATCH_OWNER` | Available                           | M4       |
| iptables redirect | `iptables` with the `nat` table and the `REDIRECT` target; TCP only                | Not probed                          | M4       |
| nftables TPROXY   | `CONFIG_NF_TABLES` and an `nft` binary, which Android does not ship                | Unavailable: disabled in the kernel | M4       |

- **TUN:** mihomo opens `/dev/tun` and manages its own routing. Per-app selection
  uses its Android filters (`include-package`, `exclude-package`,
  `include-android-user`), which need the `android` build of the core.
- **TPROXY and redirect:** the request and its status stay those of the
  [Linux transparent proxy](../../design/linux-transparent-proxy.md) (#6258). Only
  the rule backend differs, so rule generation moves behind a backend boundary with
  the current `nft` implementation as one side and `iptables` as the other. The
  daemon owns the rules, as on Linux.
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

### 6.6 Without a module

The app can install the daemon itself, for users who do not want a module.

- It feeds a script to `su` on stdin. The script copies the daemon and mihomo from the
  app's native library directory to `/data/adb/nyanpasu-service/app` and runs the
  module's control script there, so supervision, state and the socket are the same.
- Files are staged and swapped after the old daemon has stopped; a failed swap puts the
  old ones back. The daemon never runs a file the app can still write.
- A refused `su` is reported as a denied authorization, not as a failed command.
- A daemon that does not run is invisible without root. The app therefore records in its
  data directory that it deployed one, and reports a silent daemon as stopped instead of
  not installed. A script run that finds nothing deployed clears the record.
- Nothing starts this daemon at boot. The app starts it when it opens in service mode.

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
  or must itself be installed unsandboxed, is open question O-1.
- `ServiceProcessControl` maps to `launchctl` (jailbreak) or the helper's own
  lifecycle (TrollStore); `install` and `uninstall` are package-manager
  operations the user performs, so the shell reports them as unsupported.

## 8. Unprivileged modes

iOS needs its own refined spec before implementation; this section records the
constraints that affect package design now.

- **Android `VpnService`:** the core stays a child process of the app and inherits the
  TUN descriptor (`tun.file-descriptor`); O-2 is decided this way.
  - The core manager opens the device through its `HostTun` port at the head of a
    transaction and closes it once no live core uses it. A changed device starts a new
    core process, because a descriptor is inherited only at spawn.
  - A Tauri plugin in the shell creates the device and holds a foreground service. The
    app's own package is excluded, so the core's connections leave the VPN.
  - While the device is open the app runs the `linux-arm64` build of mihomo. The
    `android` build reads `/data/system/packages.xml` before it opens any TUN and fails
    in the app domain (_measured_).
  - The core uses the `gvisor` stack; `mixed` receives no traffic there (_measured_).
  - Only a core that uses the device inherits it. Any other child process would keep the
    VPN up after the app closed it (_measured_).
  - When the user or another VPN ends the VPN, the app turns TUN mode off. Swiping the
    app away keeps the VPN and its core running.
  - Limits: `PROCESS-NAME` rules do not match, the `system` nameserver does not work, a
    core that died leaves the VPN up without a way out, and always-on VPN is not
    supported. Without an activity no new device can be opened, so a background update
    that changes the fake-IP range or the MTU turns TUN off until the app is opened.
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

- **O-1:** Can a sandboxed iOS app reach the jailbreak daemon's socket?
- **O-2:** Decided on 2026-12-23: a child process with a passed TUN descriptor (§8).
- **O-3:** Distribution: GitHub releases and F-Droid for Android; whether a
  Play Store build without root mode is in scope.

## 11. Out of scope

- Mobile UI layout and navigation beyond §5.2, which get their own spec.
- Play Store and App Store submission.
- OpenWrt.
- Changing desktop service mode behavior.
