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

KernelSU on Android 17 is the acceptance platform. M0–M3 bring the server
module up on a device (design §5). M6–M9 deliver the product, the Tauri app (design §6), and
come directly after M3; M4 and M5 do not block them.

M0–M3 passed on the reference device on 2026-12-22. That covers hot install and hot update,
starting at boot only when the user left it running, TUN capture of root, shell and app traffic,
recovery about 3 s after a killed server with no orphan core, and uninstall with TUN on. A core
killed with `SIGKILL` leaves its policy rules behind; they point to an empty table, so traffic
falls through, and the next clean stop removes them.

M6 passed on the same device on 2026-12-23: the app domain reaches a KernelSU daemon's abstract
socket without extra SELinux rules, and both sides read the peer's UID (design §6.2).

| Card | Content                                                                                                                                                                                                     | Depends on              | Done when                                                                                                                                                                                                                                                          |
| ---- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| M0   | Build probe: the core family, implementation crates, `nyanpasu-server` and `nyanpasu-cli` for `aarch64-linux-android`                                                                                       | —                       | Failing crates and causes recorded in design §2                                                                                                                                                                                                                    |
| M1   | _part runtime_: Android port of `nyanpasu-utils` (`kill_tree`, service directories, parent-death binding), `nyanpasu-os` without desktop mechanisms, TLS verification without a JVM, `HostProfile::Android` | M0                      | Server and CLI link against bionic; desktop and musl checks unchanged                                                                                                                                                                                              |
| M2   | KernelSU module and packager: control script with supervisor and persistent desired state, hot install, Action button, `pnpm run` entrypoint that refuses non-Android binaries                              | M1                      | The entrypoint produces an installable zip; the control script is tested with a fake server                                                                                                                                                                        |
| M3   | Device acceptance of the server module                                                                                                                                                                      | M2                      | On the reference device: hot install, WebUI reachable, a subscription fetched over verified TLS, TUN captures traffic, a killed server restarts without an orphan core, stop restores routing, a reboot honours the desired state, uninstall leaves nothing behind |
| M4   | Selectable capture: a rule backend boundary with nftables and iptables TPROXY, capability detection, and the user setting `auto`, `nftables` or `iptables`                                                  | M3                      | On the reference device: iptables captures and cleans up after a stop and a killed server; choosing nftables is refused with its reason. nftables is verified on a kernel that has it; Linux desktop behavior unchanged                                            |
| M5   | CI build of the module as an artifact                                                                                                                                                                       | M3                      | CI artifact installs on the reference device                                                                                                                                                                                                                       |
| M6   | Spike: an app connects to a root daemon over an abstract socket under KernelSU                                                                                                                              | —                       | Required SELinux rules recorded in the design; O-3 decided                                                                                                                                                                                                         |
| M7   | _runtime_: per-platform IPC endpoint policy with mutual peer checks; `nyanpasu-service` builds for Android and runs without `service-manager`; the core binary comes only from the install directory        | M6                      | Desktop endpoints unchanged (existing tests); an allowed and a rejected UID tested on both sides                                                                                                                                                                   |
| M8   | Mobile shell skeleton: Tauri mobile crate, composition root with neutral sinks and no presentation capabilities, Android project, JVM registration for TLS                                                  | M1                      | App starts in unprivileged mode with no core running; shared queries answer; presentation commands return `unsupported`                                                                                                                                            |
| M9   | `nyanpasu-android`: root detection, socket-first `probe`, module install through `ksud`, consent policy; then root mode end to end                                                                          | M7, M8                  | Port tests with fake runners; no `su` call on an unrooted device or for a probe of a running daemon; on the device: install, start, switch profiles, stop, uninstall; the two modes never capture at once                                                          |
| M10  | Magisk and APatch: installation, SELinux rules and the pending-reboot phase                                                                                                                                 | M3; for the app also M9 | M3 and M9 acceptance repeated under each manager                                                                                                                                                                                                                   |
| M11  | Android `VpnService` mode: refine design §8 into its own spec, then implement                                                                                                                               | M8; O-5 decided         | Separate spec reviewed                                                                                                                                                                                                                                             |
| M12  | iOS spike on a jailbroken device and under TrollStore: daemon or root helper, `utun` capture, socket reachability from the app                                                                              | M7                      | O-4 decided; the design's iOS section updated with the verified mechanism                                                                                                                                                                                          |
| M13  | iOS shell and NetworkExtension mode: separate spec                                                                                                                                                          | M8, M12                 | Separate spec reviewed                                                                                                                                                                                                                                             |

Mobile UI work has its own spec.
