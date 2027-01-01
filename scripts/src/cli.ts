import { join } from 'node:path'
import { cleanTargetCommand } from './artifacts/clean-target.ts'
import { storagePreflightCommand } from './artifacts/storage-preflight.ts'
import { changedPartsCommand } from './ci/changed-parts.ts'
import { mockFreeDistCommand } from './frontend/mock-free-dist.ts'
import { generateThemeWasmCommand } from './generate/theme-wasm/generate-theme-wasm.ts'
import { bundleWindowsCommand } from './release/bundle-windows.ts'
import {
  publishAssetsCommand,
  retireNightlyCommand,
} from './release/publish-assets.ts'
import { webDemoCommand } from './release/web-demo.ts'
import {
  CliUsageError,
  createCliRouter,
  type RouterGroup,
  type ScriptCommand,
} from './shared/cli.ts'
import { WORKSPACE_ROOT } from './shared/repo-paths.ts'
import { runTestsCommand } from './testing/run-tests.ts'
import { TEST_SUITES, type TestSuiteName } from './testing/suites.ts'

function testSuite(name: TestSuiteName): ScriptCommand {
  return {
    name,
    summary: TEST_SUITES[name].summary,
    formatHelp: () => runTestsCommand.formatHelp(),
    execute: (io = {}) =>
      runTestsCommand.execute({
        ...io,
        argv: [name, ...(io.argv ?? [])],
      }),
  }
}

function script(
  name: string,
  summary: string,
  relativePath: string,
  extraArgs?: readonly string[],
) {
  return {
    kind: 'script' as const,
    name,
    summary,
    scriptPath: join(WORKSPACE_ROOT, 'scripts/src', relativePath),
    ...(extraArgs ? { extraArgs } : {}),
  }
}

export const OPS_GROUPS: readonly RouterGroup[] = [
  {
    name: 'dev',
    summary: 'Local development, worktree, and integration test utilities',
    commands: [
      script(
        'prepare-check',
        'Check/download sidecars and build nyanpasu-cli + completions',
        'prepare/check.ts',
      ),
      script(
        'worktree',
        'Initialize submodules offline from an existing checkout and install deps',
        'worktree/main.ts',
      ),
      { kind: 'command', name: 'clean-target', command: cleanTargetCommand },
    ],
  },
  {
    name: 'test',
    summary: 'Script test suites, shorthand targets, and integration checks',
    commands: [
      { kind: 'command', name: 'all', command: testSuite('all') },
      { kind: 'command', name: 'release', command: testSuite('release') },
      { kind: 'command', name: 'updater', command: testSuite('updater') },
      { kind: 'command', name: 'manifest', command: testSuite('manifest') },
      script(
        'backend-musl',
        'Build neutral backend tests with musl in Docker and run in router rootfs',
        'testing/test-backend-musl.ts',
      ),
      script(
        'http-ui',
        'Run the browser HTTP UI integration test',
        'testing/test-http-ui.ts',
      ),
    ],
    defaultCommand: runTestsCommand,
    helpFooter: [
      'Shorthand targets:',
      '  <dir>                      Run all *_test.ts under scripts/src/<dir>/',
      '  <dir>/<name>               Run scripts/src/<dir>/<name>_test.ts',
      '  Examples: pnpm run ops test architecture-ledger',
      '            pnpm run ops test release/windows-bundle',
    ].join('\n'),
  },
  {
    name: 'check',
    summary: 'Architecture boundaries, generated-asset checks, and CI guards',
    commands: [
      { kind: 'command', name: 'changed-parts', command: changedPartsCommand },
      script(
        'nightly-changes',
        'Check whether build inputs changed since the previous nightly tag',
        'release/check-nightly-changes.ts',
      ),
      script(
        'architecture-ledger',
        'Check the architecture migration gate against its snapshot',
        'architecture-ledger/main.ts',
        ['--mode=gate'],
      ),
      script(
        'architecture-report',
        'Print the architecture migration report',
        'architecture-ledger/main.ts',
        ['--mode=report'],
      ),
      script(
        'backend-boundaries',
        'Reject GUI/Tauri/reverse platform deps in neutral backend crates',
        'architecture-ledger/backend-boundaries.ts',
      ),
      script(
        'frontend-boundaries',
        'Check frontend workspace package exports and dependency boundaries',
        'frontend/main.ts',
      ),
      {
        kind: 'command',
        name: 'mock-free-dist',
        command: mockFreeDistCommand,
      },
      script(
        'credits',
        'Check that open source credits are current and license-compliant',
        'generate/credits/generate-credits.ts',
        ['--check'],
      ),
      script(
        'script-types',
        'Check that generated script editor DTS and Lua docs are current',
        'generate/script-types/generate-script-types.ts',
        ['--check'],
      ),
      script(
        'tray-icons',
        'Check that bundled cat tray icons match their logo SVGs',
        'generate/tray-icons/generate-tray-icons.ts',
        ['--check'],
      ),
    ],
  },
  {
    name: 'gen',
    summary: 'Code, metadata, and asset generators',
    commands: [
      script(
        'git-info',
        'Generate Git summary information for the Tauri build',
        'generate/generate-git-info.ts',
      ),
      script(
        'completions',
        'Generate nyanpasu-cli shell completion scripts',
        'release/generate-completions.ts',
      ),
      script(
        'data-slots',
        'Generate the frontend data-slot registry',
        'generate/extract-data-slots.ts',
      ),
      script(
        'topology-map',
        'Generate the frontend topology map data',
        'generate/generate-topology-map.ts',
      ),
      script(
        'script-types',
        'Generate ClashConfig DTS, nyan: module declarations, and Lua docs',
        'generate/script-types/generate-script-types.ts',
      ),
      script(
        'credits',
        'Generate the open source credits listed on the About page',
        'generate/credits/generate-credits.ts',
      ),
      script(
        'tray-icons',
        'Render bundled cat tray icons from frontend logo SVGs',
        'generate/tray-icons/generate-tray-icons.ts',
      ),
      {
        kind: 'command',
        name: 'theme-wasm',
        command: generateThemeWasmCommand,
      },
    ],
  },
  {
    name: 'release',
    summary: 'Release preparation, packaging, signing, and updater feeds',
    commands: [
      {
        kind: 'command',
        name: 'bundle-windows',
        command: bundleWindowsCommand,
      },
      script(
        'prepare',
        'Prepare Tauri configuration for a stable/beta release build',
        'release/prepare-release.ts',
      ),
      script(
        'prepare-nightly',
        'Prepare Tauri configuration for a nightly build',
        'release/prepare-nightly.ts',
      ),
      script(
        'prepare-preview',
        'Prepare Tauri configuration for a preview build',
        'release/prepare-preview.ts',
      ),
      script(
        'publish',
        'Bump monorepo versions for a release',
        'release/publish.ts',
      ),
      {
        kind: 'command',
        name: 'publish-assets',
        command: publishAssetsCommand,
      },
      {
        kind: 'command',
        name: 'retire-nightly',
        command: retireNightlyCommand,
      },
      script(
        'android-mobile-core',
        'Place mihomo in the Android app as its bundled core',
        'android/mobile-core.ts',
      ),
      script(
        'portable',
        'Create a Windows portable package: ZIP, or 7z with the fixed WebView2 runtime',
        'release/portable.ts',
      ),
      script(
        'finalize-linux',
        'Finalize Linux release package metadata',
        'release/finalize-linux-release.ts',
      ),
      script(
        'finalize-macos-dmg',
        'Keep the hidden DMG background inside Finder scroll bounds',
        'release/finalize-macos-dmg.ts',
      ),
      script(
        'sign-core-compat',
        'Bind the built core policy to each updater archive',
        'release/sign-core-compat.ts',
      ),
      script(
        'sign-nightly-updater',
        'Sign updater artifacts for a nightly build',
        'release/sign-nightly-updater.ts',
      ),
      script(
        'updater',
        'Generate and upload stable or beta updater metadata',
        'updater/updater.ts',
      ),
      script(
        'updater-nightly',
        'Generate and upload nightly updater metadata',
        'updater/updater-nightly.ts',
      ),
      script(
        'upload-macos-updater',
        'Upload the macOS updater to GitHub Releases',
        'artifacts/upload-macos-updater.ts',
      ),
      script(
        'telegram-notify',
        'Send a Telegram notification for releases or nightly builds',
        'notifications/telegram-notify.ts',
      ),
      script(
        'winget-publish',
        'Generate WinGet 1.10.0 manifests and optionally open a winget-pkgs PR',
        'release/winget.ts',
      ),
      script(
        'homebrew-tap',
        'Generate and publish stable or nightly Homebrew Casks to the tap repository',
        'release/homebrew-tap.ts',
      ),
      script(
        'linux-repo',
        'Build, GPG-sign, and publish APT and RPM repositories to repo.nyanpasu.org',
        'release/linux-repo.ts',
      ),
      {
        kind: 'command',
        name: 'web-demo',
        command: webDemoCommand,
      },
    ],
  },
  {
    name: 'storage',
    summary: 'Central publication, SourceForge mirrors, and Telegram archive',
    commands: [
      { kind: 'command', name: 'preflight', command: storagePreflightCommand },
      script(
        'prepare-manifest',
        'Hash finalized target artifacts into an archive and mirror manifest',
        'artifacts/prepare-publish-manifest.ts',
      ),
      script(
        'prepare-central',
        'Validate all six targets and hash centralized publication inventories',
        'artifacts/prepare-central-publication.ts',
      ),
      script(
        'recover-central',
        'Restore original publication identity and validate retained build bytes',
        'artifacts/recover-central-publication.ts',
      ),
      script(
        'recover',
        'Register, upload, or verify retained storage targets without rebuilding',
        'artifacts/recover-storage.ts',
      ),
      script(
        'sourceforge-upload',
        'Upload a target finalized artifacts set to SourceForge FRS',
        'artifacts/publish-sourceforge.ts',
      ),
      script(
        'sourceforge-web',
        'Publish and verify SourceForge Project Web updater manifests',
        'artifacts/publish-sourceforge-web.ts',
      ),
      script(
        'sourceforge-verify',
        'Verify all SourceForge target reports and public asset hashes',
        'artifacts/verify-sourceforge-mirror.ts',
      ),
      script(
        'sourceforge-cleanup',
        'Retain promoted nightly SourceForge build and prune older builds',
        'artifacts/cleanup-sourceforge-nightly.ts',
      ),
      script(
        'telegram-publish',
        'Upload finalized six-target artifacts to the Telegram archive channel',
        'artifacts/publish-telegram.ts',
      ),
      script(
        'upload-artifacts',
        'Upload build artifacts to the file server',
        'artifacts/upload-build-artifacts.ts',
      ),
    ],
  },
  {
    name: 'bench',
    summary: 'Frontend benchmark A/B runs, CPU profiles, and trace breakdowns',
    commands: [
      script(
        'ab',
        'Run alternating frontend page benchmarks without/with working-tree changes',
        'benchmark/bench-ab.ts',
      ),
      script(
        'profile',
        'Summarize a frontend page benchmark CPU profile',
        'benchmark/profile-report.ts',
      ),
      script(
        'trace',
        'Break down longest main-thread tasks in frontend benchmark traces',
        'benchmark/trace-report.ts',
      ),
    ],
  },
  {
    name: 'openwrt',
    summary: 'OpenWrt musl binaries, SDK packaging, and Podman E2E checks',
    commands: [
      script(
        'build-binaries',
        'Build stripped zero-AES musl binaries for OpenWrt/ImmortalWrt',
        'openwrt/build-binaries.ts',
      ),
      script(
        'package-sdk',
        'Stage and build OpenWrt SDK packages for a target release/subarch',
        'openwrt/package-sdk.ts',
      ),
      script(
        'repo',
        'Build, sign, and publish the nightly OpenWrt apk feed',
        'release/openwrt-repo.ts',
      ),
      script(
        'e2e-podman',
        'Install built OpenWrt packages into podman containers and run E2E checks',
        'openwrt/e2e-podman.ts',
      ),
    ],
  },
  {
    name: 'legacy',
    summary: 'Retired Internet Archive & historical file-server recovery tools',
    commands: [
      script(
        'ia-publish',
        '[LEGACY] Register and upload a target build to Internet Archive',
        'artifacts/publish-internet-archive.ts',
      ),
      script(
        'ia-register',
        '[LEGACY] Register a retained IA manifest without uploading bytes',
        'artifacts/internet-archive-upload.ts',
        ['--register-only'],
      ),
      script(
        'ia-verify',
        '[LEGACY] Reconcile delayed Internet Archive ingest via archive API',
        'artifacts/internet-archive-upload.ts',
        ['--verify-only'],
      ),
      script(
        'ia-verify-reports',
        '[LEGACY] Verify Internet Archive target upload and ingest reports',
        'artifacts/verify-ia-reports.ts',
      ),
      script(
        'verify-archive-uploads',
        '[LEGACY] Verify historical archive upload reports',
        'artifacts/verify-upload-reports.ts',
      ),
      script(
        'build-cache',
        '[LEGACY] Save or restore build cache through the legacy file server',
        'artifacts/build-cache.ts',
      ),
    ],
  },
]

export const opsRouter = createCliRouter({
  name: 'pnpm run ops',
  summary: 'Unified clash-nyanpasu repository operations CLI',
  groups: OPS_GROUPS,
})

if (import.meta.main) {
  try {
    await opsRouter.execute()
  } catch (error) {
    if (error instanceof CliUsageError) {
      console.error(error.message)
      process.exitCode = error.exitCode
    } else {
      throw error
    }
  }
}
