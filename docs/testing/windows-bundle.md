# Windows bundle reuse (#5293)

For each architecture and release channel, compile the application once with
`tauri build --no-bundle`. The `standard`, `fixed-webview`, and `both` workflow
inputs select subsequent `tauri bundle` calls. Fixed packaging uses the static
`overrides/fixed-webview2.conf.json` override after the release/nightly config.

`pnpm run ops release prepare` and `pnpm run ops release prepare-nightly` remain shared across platforms. Windows
bundle selection adds no commands to `package.json` and no generated package
marker or descriptor. Installed and portable fixed packages both place their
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

## Automated checks

```sh
pnpm run ops test release/windows-bundle
pnpm run ops test prepare/installer release/bundle-windows release/sign-nightly-updater
pnpm run ops test updater
cargo test --manifest-path backend/Cargo.toml -p clash-nyanpasu --lib startup:: --locked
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
2. Inspect installed NSIS and extracted portable layouts. Only fixed packages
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
   installing a newer NSIS build. Confirm the old processes survive, new CLI
   invocations use the new sidecar, and `nyanpasu-cli.exe.old-*` is removed once
   the old process exits. The socket session should exit when the app closes;
   the HTTP session should remain usable and continue from its old image.

The workflow retains the Cargo build-directory workaround required by the pinned
`tauri-build`.

## Nightly installer candidates

Nightly sets `use-nyanpasu-installer` for both Windows jobs. To test a branch,
dispatch the Windows workflow with both `nightly` and `use-nyanpasu-installer`
enabled. The latter defaults to false. A failed candidate step fails that
direct test run but allows the Nightly publisher to finish. The build and upload
steps have separate 15 and 5 minute limits and report a warning on failure.
To pause candidates,
remove the two opt-ins from `target-dev-build.yaml`.

Download `nyanpasu-installer-candidates-<arch>` from the Actions run. Only
standalone EXEs go there. Release and mirror collectors select `Clash.Nyanpasu-*`,
so NSIS remains the sole source of public updater archives, signatures and
core policies. Stable, WinGet, symbols and portable packages keep their current
inputs. These EXEs contain the **public Nightly updater**. Never treat them
as isolated feed clients or install them on the build host.

### Reproduce a candidate

On a Windows x64 builder, follow the workflow through the single
`tauri build --no-bundle` with `pnpm run ops release prepare-nightly --nsis`.
Keep the prepared sidecars, resources, completions and generated Nightly config.
Run from the repository root, omitting the fixed runtime step for standard only.

```sh
pnpm run prepare:check --only nyanpasu-installer --arch x86_64
pnpm run prepare:check --only fixed-webview --arch x86_64
pnpm run ops release bundle-windows --arch x86_64 --app-dir backend/target/release --bundle-type both
```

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

| Output under `backend/tauri/tmp/`                     | WebView2                  | VC++ when required |
| ----------------------------------------------------- | ------------------------- | ------------------ |
| `installer-candidates/<version>/<arch>/` standard EXE | Embedded bootstrapper     | Download           |
| `installer-candidates/<version>/<arch>/` fixed EXE    | Bundled runtime           | Embedded           |
| `installer-updaters/<version>/<arch>/` test ZIP       | Matches installed variant | Download           |

Each invocation publishes the selected variants together under the full root
package version, including the commit suffix. Archive an existing output
directory before repeating the same version and architecture.

### Isolated updater rehearsal

Use disposable worktrees for the NSIS baseline and two later Nightly commits
with distinct seven-character hashes. Use this branch's packaging scripts
for both candidates. Keep the fixture local to the test builds. Never push
the patched worktrees or publish their output.

1. In each worktree apply `git apply scripts/fixtures/installer-test-feed.patch`
   from the repo root. For an older checkout use the absolute path to this
   branch's patch. The patch routes both Tauri setup and each adapter check
   to `https://updates.test/update-nightly.json` and limits downloads to
   HTTPS test ZIPs on that host. Changing only Tauri JSON cannot do this.
   Set `plugins.updater.pubkey` in `backend/tauri/overrides/nightly.conf.json`
   to the **same disposable test public key** in all three worktrees. Leave
   production keys out of the test environment.
2. Prepare each worktree as above and use an independent clean target for
   each build. Run `pnpm run ops release prepare-nightly --nsis`, then from
   `backend/tauri` run
   `pnpm exec tauri build --no-bundle -f nightly -c ./tauri.nightly.conf.json`.
   Add `--target aarch64-pc-windows-msvc` throughout for ARM64. Record the
   root package version, target, full Git HEAD and EXE digest **at build
   time**. For the baseline use `pnpm exec tauri bundle --bundles nsis -f nightly -c ./tauri.nightly.conf.json`
   with the matching target and, for fixed, `-c ./overrides/fixed-webview2.conf.json`.
3. For each candidate use the matching test signing key and password via
   the Tauri signing environment. From the repository root on x64 run
   the following in PowerShell, using the actual compiled name if it is
   `clash-nyanpasu.exe`. Keep the original digest if packaging is deferred.

   ```powershell
   $app = 'backend/target/release'
   $digest = (Get-FileHash -Algorithm SHA256 -LiteralPath "$app/Clash Nyanpasu.exe").Hash
   pnpm run ops release bundle-windows --arch x86_64 --app-dir $app --bundle-type both --signed-updater --app-sha256 $digest
   ```

   The command checks the staged PE machine, digest and test endpoint
   containing the compiled version, commit and target. It writes a local
   `update-nightly.json` alongside the signed ZIPs and core policies. Check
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
