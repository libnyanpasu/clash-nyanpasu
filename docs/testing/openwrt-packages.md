# OpenWrt packages

This guide covers getting, building, installing and testing the OpenWrt / ImmortalWrt
packages. The product definition is in [OpenWrt product definition](../design/openwrt-mvp.md)
and the status of each milestone in the [OpenWrt roadmap](../design/openwrt-roadmap.md).

The packages are experimental development builds. The nightly workflow publishes the
`apk` packages (OpenWrt 25.12 and later) to a signed feed; no release ships them.
OpenWrt 24.10 (`opkg`) support is kept in the sources but CI does not build it.

## Packages

| Package                    | Arch       | Contents                                                                                             |
| -------------------------- | ---------- | ---------------------------------------------------------------------------------------------------- |
| `nyanpasu`                 | per target | `nyanpasu-server`, `nyanpasu-cli`, the rpcd plugin, the procd init script and `/etc/config/nyanpasu` |
| `nyanpasu-tproxy`          | per target | `nyanpasu-netd` (privileged nftables/route owner), its init script, hotplug and fw4 include          |
| `nyanpasu-webui`           | `all`      | Pre-compressed WebUI under `/usr/share/nyanpasu/webui`                                               |
| `luci-app-nyanpasu`        | `all`      | LuCI menu, ACL, views and the embedded full-screen app entry                                         |
| `luci-i18n-nyanpasu-zh-cn` | `all`      | Simplified Chinese LuCI translations                                                                 |

`nyanpasu-server` runs as the unprivileged `nyanpasu` user (`650:650`). Only
`nyanpasu-netd` runs as root, and only to apply the `inet nyanpasu` nftables table,
policy routes and the RAM-only dnsmasq fragment it renders from the server's plan.
Without `nyanpasu-tproxy` the router runs proxy-only mode (mixed port, no transparent
interception).

None of the packages ships a core. Open the app from LuCI and download one under
**Settings → Clash → Core Manager**; it is stored in `data_dir`. A core in `/usr/bin`, for
example from the distribution's `mihomo` package, is used when `data_dir` has none.

The first download also fetches `Country.mmdb` and `geosite.dat` when `data_dir` lacks
them and the flash has room. The running core works on its own copy below `runtime_dir`,
so geodata also takes its size once in RAM.

`sysupgrade` keeps the settings, profiles, certificates and databases. It does not keep
the packages, the cores or the geodata: install the packages again and download the core
again afterwards.

Releases and targets are listed in `OPENWRT_SDK_MATRIX` in
`scripts/src/openwrt/matrix.ts`: 24.10 (`.ipk`, not built by CI), 25.12 and 26 snapshot
(`.apk`), each for `x86_64`, `aarch64_generic`, `aarch64_cortex-a53` and
`aarch64_cortex-a72`.

## Install from the nightly feed

On OpenWrt 25.12 or a 26 snapshot, set `release` to `25.12` or `26` and `arch` to one of
the targets above (`. /etc/openwrt_release; echo $DISTRIB_ARCH` prints it):

```sh
release=25.12
arch=aarch64_cortex-a53
wget -O /etc/apk/keys/nyanpasu.pem https://repo.nyanpasu.org/openwrt/keys/nyanpasu.pem
echo "https://repo.nyanpasu.org/openwrt/nightly/$release/$arch/packages.adb" \
  >>/etc/apk/repositories.d/customfeeds.list
apk update
apk add luci-app-nyanpasu luci-i18n-nyanpasu-zh-cn nyanpasu-tproxy
```

`apk upgrade` moves to the newest build. The feed keeps the last three.

The feed indexes are signed; the packages themselves are not, so installing a downloaded
file still needs `--allow-untrusted`.

## Get nightly artifacts

The `[Release] Build and Publish Nightly` workflow calls `[Reusable] Build OpenWrt Packages`
whenever it builds. The OpenWrt job does not block publication of the desktop
nightly. Artifacts are kept for 14 days and are named
`openwrt-packages-<release>-<subarch>`, for example `openwrt-packages-25.12-aarch64_cortex-a53`.

```sh
gh run list --workflow target-dev-build.yaml --branch main --limit 5
gh run download <run-id> --name openwrt-packages-25.12-x86_64 --dir ./openwrt-packages
```

The package version is the root `package.json` version; the package release number is
the workflow run number. Run `[Reusable] Build OpenWrt Packages` manually from the
Actions tab to build a branch without a full nightly.

## Build locally

The CI steps can be reproduced locally. All commands run from the repository root.

1. Build the static musl binaries. The host needs a musl Rust toolchain; on hosts
   without one, run the command inside a `rust:alpine` container.

   ```sh
   pnpm run ops openwrt build-binaries --arch x86_64 --out-dir dist/openwrt-prebuilt
   ```

   The helper builds with `-C target-feature=-aes,-vaes` and checks that
   `nyanpasu-rpcd` and `nyanpasu-netd` contain no AES instructions, so they start on
   router CPUs without AES extensions. `nyanpasu-server` and `nyanpasu-cli` link
   aws-lc, which selects AES code at run time from CPUID, so they are not scanned.

2. Build the gzip-only WebUI:

   ```sh
   pnpm run web:build:gzip
   ```

3. Download and unpack an SDK, update the `luci` feed, then package. The
   `--resolve-sdk` mode prints the SDK URL and SHA-256 that CI pins.

   ```sh
   pnpm run ops openwrt package-sdk --resolve-sdk --release 25.12 --subarch x86_64
   # download, verify and extract to /path/to/sdk, then:
   /path/to/sdk/scripts/feeds update luci
   /path/to/sdk/scripts/feeds install luci-base
   pnpm run ops openwrt package-sdk \
     --sdk-dir /path/to/sdk \
     --prebuilt-dir dist/openwrt-prebuilt \
     --webui-dist backend/tauri/tmp/dist \
     --out-dir dist/openwrt-packages \
     --release 25.12 --subarch x86_64 --pkg-release 1
   ```

   Packages are compiled with `NO_DEPS=1` because they only repackage prebuilt files;
   their runtime dependencies stay in the package metadata. The SDK host build of
   `luci-base` (for `po2lmo`) is known to fail on some rolling-release hosts; use an
   Ubuntu 24.04 container if it does.

## Install package files

Copy the packages for the router's release and subarch, then:

```sh
# OpenWrt 24.10 (local builds only)
opkg update
opkg install ./nyanpasu_*.ipk ./nyanpasu-webui_*.ipk ./luci-app-nyanpasu_*.ipk \
  ./luci-i18n-nyanpasu-zh-cn_*.ipk ./nyanpasu-tproxy_*.ipk

# OpenWrt 25.12 and later (apk)
apk update
apk add --allow-untrusted ./nyanpasu-*.apk ./luci-app-nyanpasu-*.apk ./luci-i18n-nyanpasu-zh-cn-*.apk
```

The package files are unsigned, so `apk` needs `--allow-untrusted`. Then enable the
service:

```sh
uci set nyanpasu.main.enabled=1
uci commit nyanpasu
/etc/init.d/nyanpasu enable
/etc/init.d/nyanpasu start
```

Open LuCI over HTTPS, go to **Services → Nyanpasu** and choose
**Open Clash Nyanpasu** for the embedded app.

## Publish the feed

The `Publish Nightly OpenWrt Feed` job runs `pnpm run ops openwrt repo`, which signs each
release/subarch index with the `OPENWRT_APK_KEY` secret and uploads it with the
`LINUX_REPO_SSH_*` credentials of the APT/RPM repository. Without the key the job skips.
Generate the key once:

```sh
openssl ecparam -name prime256v1 -genkey -noout -out nyanpasu-apk.pem
gh secret set OPENWRT_APK_KEY <nyanpasu-apk.pem
```

Keep a private copy: replacing the key makes every router fetch the new public key.

## Test in containers

`openwrt:e2e:podman` installs the packages into OpenWrt rootfs containers and drives the
real services: procd, ubus and rpcd, uhttpd with LuCI, nftables and policy routing, and
Mihomo. It needs podman, the packages laid out as `<release>-x86_64/` directories (the
`--out-dir` layout of `openwrt:package:sdk`) and a static Mihomo binary.

```sh
pnpm run ops openwrt e2e-podman \
  --packages-dir dist/openwrt-packages \
  --core /path/to/mihomo \
  --release 25.12
```

| Release | Image                                               |
| ------- | --------------------------------------------------- |
| 24.10   | `docker.io/immortalwrt/rootfs:x86_64-openwrt-24.10` |
| 25.12   | `docker.io/openwrt/rootfs:x86_64-openwrt-25.12`     |
| 26      | `ghcr.io/openwrt/rootfs:x86-64` (snapshot, `apk`)   |

The releases run in parallel. The harness prints a PASS/FAIL/SKIP table per release and
exits non-zero on any failure. `--only tproxy,boot.restart-cron` runs selected checks or
check groups; the install checks always run because the others depend on them. `--keep`
leaves the containers running for debugging.

The checks cover installation, the service user and procd supervision, the ubus methods
and read/write ACLs, core start/stop and a proxied request, the core dying with the
server, LuCI login, menu, views and the embed gate, the WebUI CGI, the nftables rules and
policy routes for each mode, fw4 and hotplug reloads, the boot options, the diagnostics
bundle redaction, reinstall and removal, and idle memory and flash writes.

Containers share the host kernel and have no real WAN, DHCP or `/dev/net/tun`, so TUN
mode is skipped and kernel modules, dnsmasq and real offloading are not exercised.
Confirm those on a router or a VM before claiming support for them.

## Configuration

### Service options

The service reads `config nyanpasu 'main'` in `/etc/config/nyanpasu`.

| Option                                 | Default                       | Meaning                                                                  |
| -------------------------------------- | ----------------------------- | ------------------------------------------------------------------------ |
| `enabled`                              | `0`                           | Start the service at boot                                                |
| `config_dir`, `data_dir`               | `/etc/nyanpasu/{config,data}` | Persistent state on flash                                                |
| `runtime_dir`, `logs_dir`, `cache_dir` | `/tmp/nyanpasu/…`             | High-churn state in RAM                                                  |
| `webui_dir`                            | `/usr/share/nyanpasu/webui`   | WebUI assets                                                             |
| `http_port`                            | `7899`                        | Optional standalone LAN WebUI port (off unless enabled in settings)      |
| `traffic_db`                           | `off`                         | Traffic statistics database; `off` avoids flash writes                   |
| `scripts_enabled`                      | `0`                           | Allow profile scripts, run in the sandbox                                |
| `start_delay`                          | `0`                           | Seconds to wait before starting at boot                                  |
| `wait_for_wan`                         | `0`                           | Wait for the WAN interface to be up before starting at boot              |
| `wait_for_wan_timeout`                 | `60`                          | Longest wait for WAN, in seconds; the service starts anyway after it     |
| `restart_cron`                         | empty                         | Five-field cron schedule for a periodic restart, for example `0 4 * * *` |

### Transparent proxy

These are the fields of `OpenWrtTransparentConfig` in `nyanpasu-openwrt`, which
`nyanpasu-netd` renders into the `inet nyanpasu` table. No
interface edits them yet; see [Known gaps](#known-gaps).

| Setting                   | Meaning                                                                                                       |
| ------------------------- | ------------------------------------------------------------------------------------------------------------- |
| Mode                      | `tproxy` (default), `redirect` or `tun`                                                                       |
| DNS mode                  | nftables port-53 redirect to Mihomo (default) or a RAM-only dnsmasq forwarding fragment                       |
| Block DoT                 | Reject outbound TCP 853 from LAN clients                                                                      |
| Block QUIC                | Reject UDP 443 from intercepted clients so browsers fall back to TCP                                          |
| Bypass MACs / IPv4 / IPv6 | Clients that are never intercepted                                                                            |
| Allow MACs / IPv4 / IPv6  | When any is set, only matching clients are intercepted; bypass lists still win                                |
| Bypass destination ports  | Destination ports that are never intercepted                                                                  |
| Proxy destination ports   | When set, only these ports or `start-end` ranges are intercepted; bypass ports and management ports still win |

Management ports (SSH, LuCI HTTP/HTTPS and the LAN WebUI port) are always exempt so a
bad rule set cannot lock you out of the router.

## Remote access

Open the app from LuCI and go to **Settings → Remote Access** to choose the port and the allowed
networks, export the root certificate, and manage access tokens and signed-in browsers. The router
always serves HTTPS with sign-in, and tokens hold the viewer or operator role. **Open WebUI**
signs a new tab in; it needs LuCI over HTTPS and a server that local networks can reach. The app
opened over the LAN cannot change these settings.

## Troubleshoot

- `logread -e nyanpasu` shows procd and service output; core logs are under `logs_dir`.
- `ubus call nyanpasu service_status` and `ubus call nyanpasu core_status` report the service and core state.
- **Diagnostic report** on the LuCI overview page, or `ubus call nyanpasu
diagnostics_bundle`, collects versions, service state, the rendered nftables table,
  policy routes and recent logs, with secrets redacted. Attach it to bug reports.
- `nft list table inet nyanpasu` shows the active transparent proxy rules, and
  `ubus call nyanpasu net_diagnostics` reports what `nyanpasu-netd` applied.
  `ubus call nyanpasu net_cleanup` removes the table and the policy routes.

## Known gaps

- **Transparent proxy is not wired end to end.** The `net_reconcile` ubus method
  accepts the settings, but nothing turns them into the netd config at
  `/tmp/nyanpasu/run/tproxy.json`, and `nyanpasu-server` does not yet configure Mihomo's
  TProxy/redirect listener, DNS listener or routing mark. `nyanpasu-netd` renders and
  applies a correct rule set when given that file (the E2E checks write it by hand).
  LuCI only offers to remove leftover rules. The `tproxy.reconcile-writes-config` E2E check fails
  until this is wired.
- Only `x86_64` packages have been installed and tested; the `aarch64` packages are built
  but not run.
