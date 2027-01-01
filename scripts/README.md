# Repository automation

Source is grouped under `src/`; tests live beside their modules. This directory
is the `@nyanpasu/scripts` pnpm workspace package: it owns the script
dependencies and its `tsconfig.json`. Most repository operations are exposed
through the unified CLI `pnpm run ops <group> <command>` (defined in
`src/cli.ts`). Only high-frequency local development, lint, and test entrypoints
remain as top-level tasks in the root `package.json` (`prepare:check`,
`prepare:worktree`, `lint:*`, `test:scripts`). Run them from the repository
root.

Scripts run on Node.js directly, which strips TypeScript types at load time, so
there is no build step. See the
[development guide](../docs/development/scripts.md) for categories, task
conventions, dependency handling and verification.

```sh
pnpm run ops --help
pnpm run prepare:check
pnpm run ops gen git-info
pnpm run lint:ts:scripts
pnpm run lint:frontend-boundaries
pnpm run test:scripts
pnpm run ops test release
pnpm run ops test release/windows-bundle
```

## Root tasks (high-frequency)

| Task                       | What it does                                                                                                     |
| -------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `ops`                      | Unified repository operations CLI (`pnpm run ops --help` lists all groups and commands)                          |
| `prepare:check`            | Check and download sidecars and resources; build `nyanpasu-cli` and its completions                              |
| `prepare:worktree`         | Initialize submodules from a local checkout and install dependencies from the pnpm store                         |
| `test:scripts`             | Run all script tests (delegates to `pnpm run ops test all`)                                                      |
| `lint:architecture-ledger` | Check the architecture migration gate against its snapshot                                                       |
| `lint:backend-boundaries`  | Reject GUI, Tauri and reverse platform dependencies in neutral backend crates                                    |
| `lint:frontend-boundaries` | Check frontend workspace package exports and dependency boundaries                                               |
| `lint:script-types`        | Check that the generated script editor types are current and match the builtin module versions the engine embeds |
| `lint:credits`             | Check that every shipped dependency and component is credited under an accepted license                          |
| `lint:tray-icons`          | Check that the bundled cat tray icons match their logo SVGs                                                      |

## `ops` commands

| Command                                    | What it does                                                                                                          |
| ------------------------------------------ | --------------------------------------------------------------------------------------------------------------------- |
| `ops dev prepare-check`                    | Check and download sidecars and resources; build `nyanpasu-cli` and its completions                                   |
| `ops dev worktree`                         | Initialize submodules from a local checkout and install dependencies from the pnpm store                              |
| `ops dev clean-target`                     | Remove stale Cargo artifacts via `cargo-sweep` (`cargo binstall cargo-sweep` or `cargo install cargo-sweep`)          |
| `ops test all`                             | Run all repository script tests                                                                                       |
| `ops test release`                         | Test release preparation, versioning, packaging, and channel selection (`release/*_test.ts` + `release-channel`)      |
| `ops test updater`                         | Test updater platform manifests, SourceForge mirrors, and release channels                                            |
| `ops test manifest`                        | Test host resource selection and service downloads                                                                    |
| `ops test <dir>` / `ops test <dir>/<name>` | Shorthand to run a directory or single `*_test.ts` file under `scripts/src/`                                          |
| `ops test backend-musl`                    | Build neutral backend tests with musl in Docker and run them in ImmortalWrt or a supplied OpenWrt rootfs              |
| `ops test http-ui`                         | Run the browser HTTP UI integration test                                                                              |
| `ops check changed-parts`                  | Report which of frontend, backend and scripts changed since the given base; every part without one                    |
| `ops check nightly-changes`                | Check whether build inputs changed since the previous nightly tag                                                     |
| `ops check architecture-ledger`            | Check the architecture migration gate against its snapshot                                                            |
| `ops check architecture-report`            | Print the architecture migration report                                                                               |
| `ops check backend-boundaries`             | Reject GUI, Tauri and reverse platform dependencies in neutral backend crates                                         |
| `ops check frontend-boundaries`            | Check frontend workspace package exports and dependency boundaries                                                    |
| `ops check mock-free-dist`                 | Verify production frontend dist contains no mock backend marker or WebAssembly assets                                 |
| `ops check credits`                        | Check that every shipped dependency and component is credited under an accepted license                               |
| `ops check script-types`                   | Check that the generated script editor types are current and match the builtin module versions the engine embeds      |
| `ops check tray-icons`                     | Check that the bundled cat tray icons match their logo SVGs                                                           |
| `ops gen git-info`                         | Generate Git summary information for the Tauri build                                                                  |
| `ops gen completions`                      | Generate the `nyanpasu-cli` shell completion scripts                                                                  |
| `ops gen data-slots`                       | Generate the frontend data-slot registry                                                                              |
| `ops gen topology-map`                     | Generate the frontend topology map data                                                                               |
| `ops gen script-types`                     | Generate the script editor's `ClashConfig` types, `nyan:` module declarations and Lua docs                            |
| `ops gen credits`                          | Generate the open source credits the about page lists                                                                 |
| `ops gen tray-icons`                       | Render the bundled cat tray icons from the frontend logo SVGs                                                         |
| `ops gen theme-wasm`                       | Build the theme generator as WebAssembly into `frontend/theme/wasm/`                                                  |
| `ops release prepare`                      | Prepare the Tauri configuration for a release build                                                                   |
| `ops release prepare-nightly`              | Prepare the Tauri configuration for a nightly build                                                                   |
| `ops release prepare-preview`              | Prepare the Tauri configuration for a preview build                                                                   |
| `ops release publish`                      | Bump monorepo versions for a release                                                                                  |
| `ops release publish-assets <directory>`   | Stage and verify release files. Nightly requires `--reports <directory>` and moves the tag after verification.        |
| `ops release retire-nightly`               | Remove the previous inventory's obsolete IDs from `OBSOLETE_ASSETS` after the updater succeeds.                       |
| `ops release portable`                     | Create a Windows portable package: ZIP, or 7z with the fixed WebView2 runtime                                         |
| `ops release bundle-windows`               | Pack [Windows installers and signed updates](../docs/testing/windows-bundle.md) for release and Nightly               |
| `ops release finalize-linux`               | Finalize Linux release package metadata                                                                               |
| `ops release finalize-macos-dmg`           | Keep the hidden DMG background inside the Finder scroll bounds                                                        |
| `ops release sign-core-compat`             | Sign Linux and macOS Tauri archive policies. Pass `--nightly` for nightly builds.                                     |
| `ops release sign-nightly-updater`         | Sign nightly Linux AppImage updates. Windows signing runs in `bundle-windows`.                                        |
| `ops release updater`                      | Generate and upload stable or beta updater metadata                                                                   |
| `ops release updater-nightly`              | Generate and upload nightly updater metadata                                                                          |
| `ops release upload-macos-updater`         | Upload the macOS updater to GitHub Releases                                                                           |
| `ops release telegram-notify`              | Send a Telegram notification for releases or nightly builds                                                           |
| `ops release winget-publish`               | Generate WinGet 1.10.0 manifests for a stable or versioned prerelease tag and optionally open a `winget-pkgs` PR      |
| `ops release homebrew-tap`                 | Generate and optionally publish stable or nightly Homebrew Casks to `libnyanpasu/homebrew-tap`                        |
| `ops release linux-repo`                   | Build, GPG-sign, and optionally publish APT and RPM repositories for `stable`, `beta`, or `nightly` releases          |
| `ops release web-demo`                     | Snapshot, prune, delete, and assemble multi-version Web Demo and Theme Studio GitHub Pages deployments                |
| `ops storage preflight`                    | Check mirror configuration, archive authentication/database and SFTP connectivity without uploading                   |
| `ops storage prepare-manifest`             | Hash finalized target artifacts into an archive and mirror manifest                                                   |
| `ops storage prepare-central`              | Validate all six downloaded build targets and hash centralized publication inventories                                |
| `ops storage recover-central`              | Restore original publication identity and validate retained build bytes                                               |
| `ops storage recover`                      | Register, upload or verify selected retained storage targets without rebuilding                                       |
| `ops storage sourceforge-upload`           | Upload a target's finalized artifacts to SourceForge FRS                                                              |
| `ops storage sourceforge-web`              | Publish and verify SourceForge Project Web updater manifests                                                          |
| `ops storage sourceforge-verify`           | Verify all SourceForge target reports and public asset hashes                                                         |
| `ops storage sourceforge-cleanup`          | Retain the promoted nightly SourceForge build and remove older managed builds                                         |
| `ops storage telegram-publish`             | Upload finalized six-target artifacts to the Telegram channel using MTProto                                           |
| `ops storage upload-artifacts`             | Upload build artifacts to the file server                                                                             |
| `ops bench ab`                             | Run a frontend page benchmark alternately without and with the working tree's frontend changes and compare the rounds |
| `ops bench profile`                        | Summarize a frontend page benchmark's CPU profile by category, source and function, or one function's callers         |
| `ops bench trace`                          | Break the longest main-thread tasks of frontend page benchmark traces into their steps                                |
| `ops openwrt build-binaries`               | Build stripped zero-AES musl binaries for OpenWrt/ImmortalWrt                                                         |
| `ops openwrt package-sdk`                  | Stage and build OpenWrt SDK packages for a target release/subarch                                                     |
| `ops openwrt repo`                         | Build, sign, and optionally publish the nightly OpenWrt `apk` feed                                                    |
| `ops openwrt e2e-podman`                   | Install built OpenWrt packages into podman OpenWrt containers and run the end-to-end checks (`--help` for options)    |
| `ops legacy ia-publish`                    | [LEGACY] Register and upload a target build directly to Internet Archive                                              |
| `ops legacy ia-register`                   | [LEGACY] Register a retained IA manifest without uploading bytes                                                      |
| `ops legacy ia-verify`                     | [LEGACY] Reconcile delayed Internet Archive ingest through the archive API                                            |
| `ops legacy ia-verify-reports`             | [LEGACY] Verify Internet Archive target upload and ingest reports                                                     |
| `ops legacy verify-archive-uploads`        | [LEGACY] Verify all release or nightly archive upload reports                                                         |
| `ops legacy build-cache`                   | [LEGACY] Save or restore the build cache through the file server                                                      |

## Nightly build eligibility

Scheduled and manual nightly runs first execute
`pnpm run ops check nightly-changes`. The check compares the `pre-release` tag's
tree with the run's checkout, excluding `docs/`, Markdown/reStructuredText
files, `tests/` and `__tests__/` directories, and files named `*_test.*`,
`*.test.*` or `*.spec.*`. Other changes, including core version manifests,
dependencies, submodule revisions, resources, build scripts and workflows,
trigger the six platform builds. A fully reverted change does not.

If there are no build input changes, package builds, tag/release updates,
uploads, updater publication, archive verification and Telegram notifications
are skipped. The check reports its decision in the Actions summary. A missing
`pre-release` tag allows the first build; Git failures fail the check. The tag
is the existing nightly baseline. Publishing requires an existing nightly release.
The publisher checks the six manifests, symbols, updater signatures and core
policies before staging changed assets. It checks sizes and SHA-256 digests
again after renaming and moves the tag only once the final inventory matches.
Nightly updater archives, signatures and core policies use the same
`nightly-<run>-<attempt>-<sha>-` prefix on GitHub and SourceForge. A retry
cannot replace those names with different bytes. The updater, Homebrew and
Linux jobs select the published IDs while older assets are still present.
Cleanup waits for the base updater, rechecks the tag and obsolete IDs, and
keeps the packages referenced by both previous feeds through the next
successful publication. If the previous feeds cannot be established, keep
older updater packages. If a later job fails, rerun that job to complete publication.

## Updater distribution

`pnpm run ops release updater` publishes the latest stable and beta feeds. The nightly feed
is published by `pnpm run ops release updater-nightly`. The release workflow copies these
manifests to `nyanpasu.surge.sh`. Surge currently hosts manifests only; package
downloads use the sources selected in the app's About settings: Nyanpasu, GitHub
Releases, GHFast, or SourceForge. GHFast and SourceForge are optional and do not
change saved source order. Its URLs prefix the complete GitHub URL with
`https://ghfast.top/`; Nyanpasu uses the GitHub path without its host. Every
package source retains the same release signature and updater public key.

The SourceForge web site is a separate, optional manifest host. Its manifests
are published as static JSON at `https://<project>.sourceforge.io/updater/`;
binary files stay on SourceForge FRS under immutable
`nightly/<run>-<attempt>-<sha>` or `releases/<tag>` directories. The app
receives the Project Web endpoint at build time only when that host is enabled.
Surge and GitHub feeds remain available independently.

## Binary mirrors and archive uploads

GitHub Releases remain the primary publisher. After all six platform builds
finish, the central storage workflow downloads their finalized GitHub artifacts,
validates the complete target set and unique asset names, then publishes the six
target inventories to configured mirrors with one shared UTC timestamp. Setting
`SOURCEFORGE_PROJECT` automatically connects FRS mirroring, Project Web manifest
publication, and the compiled app fallback endpoint. It also requires the
`SOURCEFORGE_USERNAME` variable (or secret) and the `SOURCEFORGE_SSH_KEY` and
`SOURCEFORGE_KNOWN_HOSTS` secrets. There are no separate enabled flags. The
known-hosts value must cover both `frs.sourceforge.net` and
`web.sourceforge.net` for FRS and Project Web. The publication workflow verifies
every public file's size and SHA-256 before promoting mirror metadata.

Release uploads also read the existing GitHub `sourceforge-mirrors.json` before
writing to FRS. Recorded files must keep the same size, SHA-256 and mirror URL;
lookup failures stop the upload. CI supplies `GITHUB_TOKEN` and
`GITHUB_REPOSITORY` for this check. Manual release uploads require those values
as well. Before uploading release bytes, the uploader also reserves each file
using an exclusive SFTP directory under `releases/<tag>/upload-inventory/` and
records its size and SHA-256. Retries must match that write-once inventory even
when a previous attempt failed before attaching the GitHub sidecar. Identical
retries can finish partial uploads; conflicting bytes are rejected. Release and
backfill workflows share a concurrency group to serialize their writers. If a
connection fails between creating a reservation and saving its inventory, the
uploader fails closed. Inspect the FRS file and reservation before repairing the
missing or incomplete inventory; do not remove a claim for published bytes.

Updater manifests are published on SourceForge Project Web using the same
project and SSH values. The workflow stages each feed and renames it only after
all files have uploaded; it verifies the public JSON before the nightly cleanup
job can run. It only adds `updater/index.html` when that file is absent.

Release files reserve their immutable size/SHA-256 inventory under
`releases/<tag>/upload-inventory/<filename>/inventory.json` before uploading.
SourceForge forbids dot-prefixed file and directory names, so this directory
must not start with `.`. An unreadable reservation fails closed and reports both
its creation error and its read error; do not remove the reservation to bypass
an immutable-byte conflict.

Nightly and release builds validate all six target inventories before storage
writes. SourceForge and Telegram publish in separate jobs with independent
writer locks. GitHub updater generation starts after GitHub asset upload and
does not wait for storage. A subsequent updater job attaches only verified
SourceForge metadata and publishes those feeds to SourceForge Project Web.
SourceForge preflight errors are reported without blocking package builds or the
GitHub updater.

All finalized packages, updater bundles and signatures are uploaded as documents
to the channel configured by the `TELEGRAM_ARCHIVE_CHANNEL` GitHub Actions
variable, using the historical MTProto/GramJS approach. Configure that variable
with the public channel username (including its leading `@`), plus
`TELEGRAM_API_ID`, `TELEGRAM_API_HASH`, `TELEGRAM_TOKEN` and an archive
registration token (`ARCHIVE_UPLOAD_TOKEN`, `FILE_SERVER_TOKEN` or
`UPLOAD_TOKEN`). The bot must be allowed to post documents to the channel.
Documents upload sequentially with eight concurrent part workers per file. No
Bot API download URL or token is exposed. The archive lists Telegram files and
redirects `/bin/:id` to the corresponding `https://t.me/<channel>/<message-id>`
post. This is a Telegram message link; users download the document through
Telegram.

Deploy `nyanpasu-file-list` migration `0004_add_telegram_storage.sql` and its
Telegram-aware routes before enabling this uploader. Old IA and OneDrive rows
remain readable; matching IA copies are hidden when their Telegram replacement
is indexed. New builds no longer upload to IA, and IA credentials are not
required by release/nightly publication. Historical IA tools remain available
for already published data. The retained item prefix only preserves old manifest
identities during recovery; it does not enable IA publication.

SourceForge uploads two targets concurrently with jittered retries for
transient SFTP connection failures, and public verification checks four files
concurrently. Normal publication hashes the mirror once in its independent
verification job. Nightly cleanup keeps the newest two SourceForge directories
and any older build advertised by the previous feeds. It requires archived copies of all six targets
(Telegram, or legacy ready IA entries) before deleting an old SF folder. Missing
credentials or archives retain the folder. Releases are never pruned.

### Debug and recover without rebuilding

Use `[Maintenance] Debug and Recover Storage Publication` with the completed
package run id and `backend=telegram`, `sourceforge` or `both`. `mode=upload`
uses retained signed packages without rebuilding. The six-target inventory,
original run/attempt/commit/timestamp and every size/hash are checked before any
remote write. `mode=preflight` checks configuration, archive auth/database
access and optional SourceForge SFTP connectivity without posting documents.

Telegram checkpoints each uploaded document's message id, document id, size and
hashes in `telegram-report.json`. For subsequent recovery, set
`telegram_report_run_id` to the run containing that report; the default is the
original source run. Recovery checks saved messages and skips already uploaded
documents. `mode=register` retries archive indexing from saved receipts without
uploading bytes; `mode=verify` checks saved channel messages without uploading
or registering. If the first Telegram transfer has no report, use `mode=upload`.
The report remains available even if later uploads or archive registration fail.
An expired or conflicting receipt fails closed rather than posting a duplicate.

For the failed release run `37342393456`, choose that `source_run_id`,
`mode=upload`, `backend=telegram`, `target=all` after deploying the archive
change and pushing the main repository changes. This transfers its existing
signed packages to the channel. Recovery does not publish updater feeds:
manually run `[Reusable] Publish Updater Manifests` with `nightly=false` to
regenerate the GitHub/Surge feeds; pass verified SF metadata only after SF
recovery succeeds. Re-running an old release job uses its original SHA, not
these new scripts.

Locally, use
`pnpm run ops storage telegram-publish --publication-dir <dir> --report
<report.json>`; an
existing report is reused and must belong to the same inventory. Add
`--target <target>`, `--register-only` or `--verify-only` for scoped recovery.
SF-only recovery verifies public hashes and saves a complete
`recovery-reports/sourceforge-mirrors.json` for the updater workflow. Partial
mirror metadata must not replace the complete six-target mirror inventory.

Use `[Maintenance] Backfill SourceForge Release Mirror` for an existing
published release tag when Actions artifacts are no longer retained. It
downloads GitHub release assets, verifies SF bytes and attaches mirror metadata;
it does not rebuild packages or publish an updater feed.

## Legacy OneDrive upload diagnostics

These diagnostics apply to historical OneDrive publication runs and the legacy
upload tools. Current publication workflows keep OneDrive package uploads
disabled.

If a report contains `quotaLimitReached` (sometimes wrapped in HTTP 500) or HTTP
507, the archive's backing OneDrive storage has exhausted its quota. The
uploader stops retrying that file and the final verification summary includes
the file name, upstream error, and recovery advice. Network and transient server
failures retain bounded retries. A quota failure still fails archive
verification; it does not count as a successful upload or allow the archive
notification.

Check storage usage on the backing drive, remove obsolete nightly archives under
an agreed retention policy, or increase capacity before retrying. Monitor free
space and reserve enough for all platforms, including fixed-WebView bundles.
Reducing chunk size or increasing retry counts does not add storage capacity.
See Microsoft's
[OneDrive error codes](https://learn.microsoft.com/en-us/onedrive/developer/rest-api/concepts/errors?view=odsp-graph-online).

GitHub Actions package artifacts and GitHub Release publication are independent
of archive verification and remain fallback downloads when their steps
succeeded. Re-running a historical `Verify Archive Uploads` job rechecks the
same reports; it does not upload missing files. After capacity is restored,
retry the affected upload from the retained artifacts into its original
`FOLDER_PATH`, or start a fresh nightly build. Avoid rebuilding all platforms
merely to diagnose a storage quota error.

## Telegram notifications

Telegram notifications contain release/build information and the corresponding
GitHub Release download page (`pre-release` for nightly builds). Notifications
are available through manual dispatch; normal release/nightly jobs upload files
through `pnpm run ops storage telegram-publish`. The manual notification does not download or upload
packages. Set the `TELEGRAM_RELEASE_CHANNEL` GitHub Actions variable to the
public channel username, including its leading `@`. To resend a release
notification after the updated workflow is available on GitHub, manually run
`[Reusable] Notify Telegram of Releases` with `nightly: false` and the published
`tag`, for example `v2.0.0-beta.1`. This sends only the notification to the
channel configured by the `TELEGRAM_RELEASE_CHANNEL` GitHub Actions variable; it
does not rebuild packages. Re-running an older failed publication run uses that
run's original workflow and scripts.

### Signed build resources

Desktop packages include only stable Mihomo. Its base variant in the signed
catalog uses x86-64-v2 on x64. Install other variants, ClashRS and Meow
on demand in Core Manager.

`prepare:check` filters tasks before building the Rust host tool. One locked
Cargo invocation prepares all selected core and geodata outputs for the target
architecture. For example, a Windows x64 runner can use
`pnpm run prepare:check --arch arm64 --sidecar-host aarch64-pc-windows-msvc --only mihomo,mmdb`.
Selecting only `fixed-webview` skips the host tool.

Each output has a `.manifest.json` stamp in `backend/tauri/tmp/manifest/` with
the catalog digest, platform,
resource, tags, version, archive checksum and installed file hash. A mismatch
or missing stamp triggers a fresh download. Use `--force` to bypass reuse.
Preparation fails if verification fails or a rolling release disappears.
Service, CLI, WebView and Windows helper tasks keep their own preparation paths.

The static `manifest/version.json` remains available for 2.0.x clients. Desktop builds and v2 updates use the signed catalog.
The catalog does not include Android. The Android packaging script pins the
ARM64 Mihomo release in `src/android/android-core.ts` and checks its ELF format.
