# Mobile shells and privileged service modes: tasks

Milestone cards for the [design](design.md). Each card is refined to
task-level detail and reviewed before work on it starts, as in the
[core package split tasks](../2026-11-03-core-package-split/tasks.md).
Cards marked _runtime_ are PRs in
[libnyanpasu/nyanpasu-runtime](https://github.com/libnyanpasu/nyanpasu-runtime),
landed here as a gitlink update on a released tag.

## Global constraints

- No new Tauri dependency in core, the target crates or any neutral crate; new
  crates are registered in `lint:backend-boundaries`, the static gate prefixes
  and, where they build on Linux, the musl test runner.
- Desktop behavior does not change. Each card that touches shared code runs the
  desktop checks from [Testing and review](../../development/testing.md) and
  keeps generated bindings without diff.
- Mobile ports reuse `ServiceProcessControl`, `ElevationConsent` and
  `ControlEndpoint`; a card that needs a new port records why the existing one
  does not fit.

## Cards

KernelSU on Android 17 is the acceptance platform. M0–M3 brought up the Android binaries on a
device through a module that ran `nyanpasu-server`; that module is not a product, and the root
module of M7 replaces it. M6–M9 deliver the product, the Tauri app (design §5) and its service
mode (design §6); M4 and M5 do not block them.

M0–M3 passed on the reference device on 2026-12-22. That covers hot install and hot update,
starting at boot only when the user left it running, TUN capture of root, shell and app traffic,
recovery about 3 s after a killed server with no orphan core, and uninstall with TUN on. A core
killed with `SIGKILL` leaves its policy rules behind; they point to an empty table, so traffic
falls through, and the next clean stop removes them.

M6 passed on the same device on 2026-12-23: the owning app connects to a path socket of the root
daemon without extra SELinux rules, both sides read the right peer UID, and another app is
refused (design §6.2).

M8 passed on the same device on 2026-12-23.

M7 and M9 run on the same device since 2026-12-23. The app turns service mode on and off, TUN
captures traffic as root while adb keeps working, the service and TUN outlive a stopped app, a
killed daemon recovers without an orphan core, and the app returns to its own core when the module
stops. Three checks are open: a reboot, a real uninstall and reinstall of the app (only a changed
owner UID was simulated), and switching profiles in service mode.

| Card | Content                                                                                                                                                                                                                                                  | Depends on      | Done when                                                                                                                                                                                                                                                          |
| ---- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| M0   | Build probe: the core family, implementation crates, `nyanpasu-server` and `nyanpasu-cli` for `aarch64-linux-android`                                                                                                                                    | —               | Failing crates and causes recorded in design §2                                                                                                                                                                                                                    |
| M1   | _part runtime_: Android port of `nyanpasu-utils` (`kill_tree`, service directories, parent-death binding), `nyanpasu-os` without desktop mechanisms, TLS verification without a JVM, `HostProfile::Android`                                              | M0              | Server and CLI link against bionic; desktop and musl checks unchanged                                                                                                                                                                                              |
| M2   | Bring-up: KernelSU module running `nyanpasu-server`, with its packager: control script with supervisor and persistent desired state, hot install, Action button, `pnpm run` entrypoint that refuses non-Android binaries                                 | M1              | The entrypoint produces an installable zip; the control script is tested with a fake server                                                                                                                                                                        |
| M3   | Bring-up: device acceptance of that module                                                                                                                                                                                                               | M2              | On the reference device: hot install, WebUI reachable, a subscription fetched over verified TLS, TUN captures traffic, a killed server restarts without an orphan core, stop restores routing, a reboot honours the desired state, uninstall leaves nothing behind |
| M4   | Selectable capture in the daemon: a rule backend boundary with nftables and iptables TPROXY or redirect, capability detection, and the user setting `auto`, `nftables` or `iptables`                                                                     | M9              | On the reference device: iptables captures and cleans up after a stop and a killed server; choosing nftables is refused with its reason. nftables is verified on a kernel that has it; Linux desktop behavior unchanged                                            |
| M5   | CI builds of the app and the module as artifacts; the app bundles geodata                                                                                                                                                                                | M7, M8          | CI artifacts install on the reference device; the app runs its core with the bundled geodata                                                                                                                                                                       |
| M6   | Spike: an app connects to a root daemon over a Unix socket under KernelSU                                                                                                                                                                                | —               | Required SELinux rules and the endpoint recorded in the design                                                                                                                                                                                                     |
| M7   | _part runtime_: Android IPC endpoint; `nyanpasu-service` builds for Android, runs without `service-manager`, takes the app UID from the data directory and runs cores only from the module; the KernelSU module and packager run this daemon (design §6) | M6              | Desktop endpoints unchanged (existing tests); on the device the owning app connects and another app is refused; the daemon follows a reinstalled app                                                                                                               |
| M8   | Mobile shell: Tauri mobile crate, composition shared with `nyanpasu-server`, mobile frontend surface, Android project with the bundled core                                                                                                              | M1              | App starts in unprivileged mode and runs its core; shared queries answer; commands without a capability return `unsupported`                                                                                                                                       |
| M9   | Service mode in the app: `probe` over IPC, `ServiceHostManagement::ExternallyManaged`, core host switching and the HTTP external controller                                                                                                              | M7, M8          | Port tests with a fake daemon; no `su` call; on the device: turn service mode on, switch profiles, turn it off; without the module the app keeps its own core; the two modes never capture at once                                                                 |
| M10  | Magisk and APatch: module installation and SELinux rules                                                                                                                                                                                                 | M9              | M7 and M9 acceptance repeated under each manager                                                                                                                                                                                                                   |
| M11  | Android `VpnService` mode, with a foreground service that keeps the app alive and a first-run notice on mobile: refine design §8 into its own spec, then implement                                                                                       | M8; O-2 decided | Separate spec reviewed                                                                                                                                                                                                                                             |
| M12  | iOS spike on a jailbroken device and under TrollStore: daemon or root helper, `utun` capture, socket reachability from the app                                                                                                                           | M7              | O-1 decided; the design's iOS section updated with the verified mechanism                                                                                                                                                                                          |
| M13  | iOS shell and NetworkExtension mode: separate spec                                                                                                                                                                                                       | M8, M12         | Separate spec reviewed                                                                                                                                                                                                                                             |

Mobile UI work beyond design §5.2 has its own spec.
