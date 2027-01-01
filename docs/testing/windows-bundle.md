# Windows installers and portable packages

For each architecture and release channel, compile the application once with
`tauri build --no-bundle`. The `standard`, `fixed-webview`, and `both` workflow
inputs select the variants for `pnpm run ops release bundle-windows`. Tauri's
Windows bundler is disabled. The pinned `nyanpasu-bundler` reads the Tauri
resources, sidecars and application metadata plus `installer.toml`. Its private
`overrides/nyanpasu-installer.conf.json` supplies the dual-scope field
`bundle.windows.nsis.installMode` required by rc.1's Tauri importer. Without
it the importer silently selects current-user installs only.

Installed and portable fixed packages both place their
runtime in `WebView2/` next to the application EXE.
The fixed portable package is a 7z archive, because LZMA2 packs the bundled runtime
far smaller than deflate; the standard portable package stays a ZIP.

## Startup selection

Before constructing the updater plugin or calling `Builder::build`, `AppStartup`
reads an injected `StartupSource` and returns an immutable `StartupSelection`.
The filesystem adapter inspects the executable directory:

- No `WebView2/`: keep the configured system runtime and default updater target.
- `WebView2/msedgewebview2.exe` exists: use the bundled runtime and the matching
  fixed updater target.
- `WebView2/` exists but is incomplete: report a startup error.

The selection policy has no Tauri or filesystem dependency. The Tauri adapter
applies the runtime choice to the context and the target to the updater plugin
builder. It never rewrites updater endpoints. Non-Windows startup retains its
existing configuration without inspecting Windows directories. The later
`setup::setup` phase continues to assemble `NyanpasuClient` and its actors.

Directory contents are authoritative. Extracting a standard portable package
onto an existing fixed package leaves it in fixed mode while `WebView2/` remains;
use a clean directory or remove that runtime to switch to standard mode.

## Shared updater manifests

Release clients share the existing `update.json` feed and its mirrors; nightly
clients share `update-nightly.json` and its mirrors. Each feed contains all
platforms and Windows variants. Proxy copies contain the same target set with
proxied artifact download URLs. There are no separately generated fixed feeds.

| Package                 | Manifest target                 |
| ----------------------- | ------------------------------- |
| Windows x86_64 standard | `windows-x86_64`                |
| Windows ARM64 standard  | `windows-aarch64`               |
| Windows x86_64 fixed    | `windows-x86_64-fixed-webview`  |
| Windows ARM64 fixed     | `windows-aarch64-fixed-webview` |

Linux/macOS targets and existing standard aliases remain in the same manifest.
Each archive is paired with its own signature; missing signatures or ambiguous
target assignments fail manifest generation. The updater workflow runs the generator
once per channel.

Older fixed clients have their separate feed URLs embedded in the executable.
They must install/extract this version manually before using the shared feed and
custom target. This change does not publish new updates to those old fixed feeds.

### Windows version migration

The last NSIS Nightly recorded `2.1.0` in the uninstall entry. The first
new Nightly uses a higher base because `2.1.0-alpha+<commit>` would rank
below that numeric version. Keep downgrade protection enabled.

Start with the old NSIS Nightly and check that the installer and the
signed feed agree on the full version at each step. Upgrade from `2.1.0`
to `2.1.1-alpha+<sha1>`, then to a later build `2.1.1-alpha+<sha2>`, and
finally to `2.1.1-beta.1`. The two Nightlies have equal SemVer precedence,
so the installer accepts the later build. From stable `2.1.1`, verify that
the installer rejects both the Nightly and the beta as downgrades.

## Automated checks

```sh
pnpm run ops test release/windows-bundle
pnpm run ops test prepare/installer release/bundle-windows release/sign-nightly-updater
pnpm run ops test updater
cargo test --manifest-path backend/Cargo.toml -p clash-nyanpasu --lib --locked -- bundle:: startup::
```

Rust tests cover directory detection, incomplete runtimes, source failures,
unchanged endpoints for both channels, native startup, and Tauri's selection of
standard/fixed artifacts from one manifest. Script tests cover portable ZIP and
7z contents, platform-neutral release preparation, shared packaging endpoints,
all manifest targets, and archive/signature pairing.

## Windows artifact acceptance

These checks require Windows and produced artifacts; unit tests do not establish
installer or WebView2 runtime acceptance.

1. Exercise both architectures, both channels, all three bundle inputs, and
   portable on/off. Confirm one application/frontend compilation per job, expected
   artifact names, and valid updater signatures.
2. Inspect installed EXE and extracted portable layouts. Only fixed packages
   should include `WebView2/`; compare application payload hashes between variants
   from the same compilation.
3. Start fixed packages without system WebView2 and inspect the runtime process
   executable path. Standard packages must retain system-runtime/bootstrapper
   behavior. Test an incomplete runtime directory as well.
4. Observe that standard/fixed and Linux/macOS clients request the same feed for
   their channel. Verify each Windows target selects its own signed installer,
   then update and restart to confirm directory detection retains the variant.
5. Test fresh directories, covering an existing portable directory, NSIS upgrades,
   and uninstall resource cleanup. Migrate older fixed clients manually as noted
   above before testing subsequent automatic upgrades.
6. Keep `nyanpasu-cli conn list -f` running over the local socket and over HTTP while
   installing a newer build. Confirm the old processes survive, new CLI
   invocations use the new sidecar, and the old copy is removed once
   the old process exits. The socket session should exit when the app closes;
   the HTTP session should remain usable and continue from its old image.

The workflow retains the Cargo build-directory workaround required by the pinned
`tauri-build`.

## Build Windows packages

Release and Nightly jobs both run `deps-build-windows.yaml`. Use an x64
Windows builder with the workflow's prepared inputs. For stable and prerelease
builds use `pnpm run ops release prepare`. For Nightly use
`pnpm run ops release prepare-nightly --windows`, pass
`-f nightly -c ./tauri.nightly.conf.json` to `tauri build --no-bundle`
and add `--nightly` to the packaging command. Supply the Tauri signing key
and password via the signing environment. Use disposable keys for testing.

```sh
pnpm run prepare:check --only nyanpasu-installer --arch x86_64
pnpm run prepare:check --only fixed-webview,vc-redist --arch x86_64
pnpm run ops release bundle-windows --arch x86_64 --app-dir backend/target/release --bundle-type both
```

The fixed workflow prepares WebView2 and the offline VC++ redistributable
together. Each download gets up to five attempts with backoff. Packaging
verifies the cached VC++ digest before embedding it.

For ARM64 use `aarch64`, the matching sidecars and
`backend/target/aarch64-pc-windows-msvc/release`. The installer task also
supports an x64 Linux host with prebuilt Windows inputs. It downloads the
public release without credentials. Both preparation and packaging verify
the pinned SHA256SUMS file, the target stub, the host bundler and the Microsoft
WebView2 bootstrapper, including cached copies. Use `--force` on preparation
to refresh the cache. When bumping the tool version, update the SHA256SUMS
digest in `scripts/src/prepare/installer.ts` from the same reviewed release.
For a bootstrapper refresh follow Microsoft's
[WebView2 link](https://go.microsoft.com/fwlink/p/?LinkId=2124703), verify
the Microsoft Authenticode signature and update `BOOTSTRAPPER_URL` and
`BOOTSTRAPPER_SHA256` together. For a local proxy set `NODE_USE_ENV_PROXY=1`
before starting Node with `HTTPS_PROXY` or `HTTP_PROXY`.

Packages appear together in `backend/tauri/tmp/installers/<version>/<arch>/`
under `standard/` and `fixed-webview/`. Archive an existing output before
repeating a build. Each directory contains four files with a common stem,
for example `Clash.Nyanpasu_2.0.1_x64` or
`Clash.Nyanpasu_2.0.1_fixed-webview-arm64`.

- `-installer.exe` embeds the WebView2 bootstrapper for standard installations
  and downloads VC++ if needed. The fixed offline installer includes both runtimes.
- `-updater.zip` contains one EXE in the v1-compatible layout. Both variants
  fetch VC++ on demand. The standard ZIP contains the standalone EXE.
- `-updater.zip.sig` signs the final ZIP and full application version, including
  Nightly's commit suffix.
- `-updater.zip.core-compat.json` binds its SHA-256, channel, version and target.
  Final builds serve stable and beta. Prereleases serve beta only.

Before submitting WinGet updates run `winget validate --manifest <directory>`
on the generated manifests. Test both architectures and both scopes using the
standard EXE. Verify `/S`, `/P`, `/UPDATE`, `/CurrentUser`, `/AllUsers` and a
final `/D=<INSTALLPATH>` with spaces. Check the uninstall key `Clash Nyanpasu`
under HKCU or HKLM and its publisher `elaina` (from the application identifier).
On clean VMs, check that `--scope user` reaches the installer's runtime
check without a WinGet dependency on the machine-only VC++ package.
For `--scope machine`, verify the dependency and self-elevation prompt.

### Isolated updater rehearsal

Use disposable worktrees for a pre-cutover baseline and two later Nightly
commits with distinct seven-character hashes. Keep the fixture local to the
test builds. Never push the patched worktrees or publish their output.

1. In all three worktrees apply this branch's
   `scripts/fixtures/installer-test-feed.patch` with `git apply`. The patch
   routes both Tauri setup and each adapter check to
   `https://updates.test/update-nightly.json` and limits downloads to
   HTTPS test ZIPs on that host. Changing only Tauri JSON cannot do this.
   Set `plugins.updater.pubkey` in `backend/tauri/overrides/nightly.conf.json`
   to the **same disposable test public key** in all three worktrees. Leave
   production keys out of the test environment.
2. Build the NSIS baseline using that revision's Windows workflow. For each
   later build use an independent clean target, run
   `pnpm run ops release prepare-nightly --windows`, then from
   `backend/tauri` run
   `pnpm exec tauri build --no-bundle -f nightly -c ./tauri.nightly.conf.json`.
   Add `--target aarch64-pc-windows-msvc` throughout for ARM64. Record the
   root package version, target, full Git HEAD and EXE digest **at build
   time**.
3. For each candidate use the matching test signing key and password via
   the Tauri signing environment. From the repository root on x64 run
   the following in PowerShell, using the actual compiled name if it is
   `clash-nyanpasu.exe`. Keep the original digest if packaging is deferred.

   ```powershell
   $app = 'backend/target/release'
   $digest = (Get-FileHash -Algorithm SHA256 -LiteralPath "$app/Clash Nyanpasu.exe").Hash
   pnpm run ops release bundle-windows --arch x86_64 --app-dir $app --bundle-type both --nightly --test-feed --app-sha256 $digest
   ```

   The command checks the staged PE machine, digest and test endpoint
   containing the compiled version, commit and target. It writes a local
   `update-nightly.json` alongside the signed ZIPs and core policies under
   `backend/tauri/tmp/installer-updaters/<version>/<arch>/`. Check
   each target's channel, version and package digest before serving it.

4. On a private VM network resolve `updates.test` to a static HTTPS server
   with a certificate trusted by the guests. Serve one architecture and
   version directory as its root, ignoring query parameters for file lookup.
   Disable caching, directory listings, redirects and upstream forwarding.
   Block guest Internet egress, disable proxies, preinstall runtimes, select
   Nightly and the GitHub source, and log requests and denied connections.
   Serve candidate 1, then switch the entire root to candidate 2 after the
   first restart. Each publication time must follow the installed build time.
   Require one origin for all manifest and package requests, verify the
   `app`, `commit` and `target` query values on each check against the build
   record, and fail on any public updater attempt. Confirm the final check
   reports no newer build. Test online runtime provisioning in a separate VM.

### Migration acceptance in disposable Windows VMs

Run all eight combinations of x64/ARM64, standard/fixed and
CurrentUser/AllUsers. Take snapshots before each destructive test.

1. Install the previous NSIS version. Record installation path, uninstall hive,
   shortcuts, PATH, Run entry, protocol handlers, service state and data locations.
   Also test a clean install. Check that desktop, Start menu and CLI PATH default
   on interactively, autostart off, and unattended fresh installs omit PATH.
2. Deliver candidate 1 via the isolated feed. Test `/S`, `/P /UPDATE`, `/NS`,
   `/R /ARGS` with quoting, and a final `/D=` on fresh installs. Verify one
   restart, the same scope, directory and variant, all five sidecars and three
   resource trees. Exercise same-version repair, downgrade rejection, conflicting
   hives, WiX, alternate-admin UAC and cancelled elevation. After **each**
   update compare the running version, commit and process architecture with
   the intended build and the next manifest request.
3. Update to candidate 2 while CLI MCP and HTTP sessions are active. Check
   process survival and replacement, deleted shortcuts, conflicting PATH
   switches, `CliInPath` absent/0/1 against PATH present/absent, and long
   non-ASCII paths. Confirm that the old CLI copy is reclaimed after exit,
   concurrent PATH writes survive and `REG_EXPAND_SZ` retains literal
   environment references. Test a WebView2 download exceeding 60 seconds,
   missing fixed runtime files, offline fixed setup and the VC++ 3010 reboot
   prompt. Require a clear failure or documented system-runtime fallback
   for an incomplete fixed installation.
4. Uninstall with and without data deletion. Preserve relocated directories
   referenced by `storage-location.yaml` or `AppDir`, reparse targets, shared
   services, third-party protocols and proxy settings. Test stopped, running
   and denied service removal. Delay SCM deletion and verify service data is
   retained until removal is confirmed. Inject disk exhaustion and registry
   access denial. Stop the process immediately before and after each journaled
   write and reopen it. Require rollback before commit, repeatable repair after
   commit and no stranded owned privileged service.
5. Reject bad signatures, versions, targets and archive digests. Rehearse
   withdrawing the test feed and shipping a higher-version repair package.
