import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { matchesGlob } from 'node:path'
import { test } from 'node:test'
import { parse } from 'smol-toml'
import { installerAssets } from '../prepare/installer.ts'
import { targetsForArchive } from '../updater/updater-platforms.ts'
import {
  bundleWindowsCommand,
  candidateName,
  packArgs,
} from './bundle-windows.ts'

test('only fixed offline setups embed VC++ and only test updaters request ZIPs', () => {
  const targets: string[] = []
  for (const arch of ['x64', 'arm64']) {
    const tools = {
      ...installerAssets(arch, 'win32', 'x64'),
      bootstrapper: 'bootstrap.exe',
    }
    for (const variant of ['standard', 'fixed-webview'] as const) {
      const fixed = variant === 'fixed-webview'
      for (const updater of [false, true]) {
        const args = packArgs(tools, 'compiled app', 'output', variant, updater)
        const value = (flag: string) => args[args.indexOf(flag) + 1]
        assert.equal(value('--target'), tools.target)
        assert.equal(value('--stub'), tools.stub)
        assert.equal(value('--app-dir'), 'compiled app')
        assert.equal(value('--webview2'), fixed ? 'fixed' : 'embed')
        assert.equal(args.includes(tools.bootstrapper), !fixed)
        assert.equal(
          value('--vc-redist'),
          fixed && !updater ? 'embed' : 'download',
        )
        assert.equal(args.includes('--updater-zip'), updater)
        assert.deepEqual(
          args.flatMap((arg, i) => (arg === '-c' ? [args[i + 1]] : [])),
          [
            'tauri.windows.conf.json',
            'tauri.nightly.conf.json',
            'overrides/nyanpasu-installer.conf.json',
            ...(fixed ? ['overrides/fixed-webview2.conf.json'] : []),
          ],
        )

        const name = candidateName(
          'Clash Nyanpasu',
          '2.1.0',
          arch,
          variant,
          updater,
        )
        if (updater) targets.push(...targetsForArchive(name))
        else assert.deepEqual(targetsForArchive(name), [])
      }
    }
  }
  assert.deepEqual(targets, [
    'win64',
    'windows-x86_64',
    'windows-x86_64-fixed-webview',
    'windows-aarch64',
    'windows-aarch64-fixed-webview',
  ])
})

test('test updaters require signing before any preparation', async () => {
  await assert.rejects(
    bundleWindowsCommand.execute({
      argv: ['--arch', 'aarch64', '--app-dir', 'app', '--signed-updater'],
      env: {},
    }),
    /TAURI_SIGNING_PRIVATE_KEY/,
  )
})

test('Nightly candidates stay out of public releases and storage inventories', async () => {
  const workflow = (file: string) =>
    readFile(
      new URL(`../../../.github/workflows/${file}.yaml`, import.meta.url),
      'utf8',
    )
  const windows = await workflow('deps-build-windows-nsis')
  const nightly = await workflow('target-dev-build')
  assert.equal(nightly.match(/use-nyanpasu-installer: true/g)?.length, 2)
  assert.doesNotMatch(
    await workflow('target-release-build'),
    /use-nyanpasu-installer: true/,
  )
  assert.match(windows, /inputs\.nightly && inputs\.use-nyanpasu-installer/)
  assert.doesNotMatch(windows, /--signed-updater/)
  const artifact = windows.match(
    /name: (.+)\s+path: backend\/tauri\/tmp\/installer-candidates\//,
  )?.[1]
  assert.ok(artifact)
  for (const collector of [
    'deps-upload-release-assets',
    'deps-publish-storage',
    'storage-recovery',
  ]) {
    const pattern = (await workflow(collector)).match(/pattern: (\S+)/)?.[1]
    assert.ok(pattern)
    assert.ok(
      matchesGlob('Clash.Nyanpasu-windows-x86_64-nsis-installer', pattern),
    )
    assert.equal(matchesGlob(artifact, pattern), false)
  }
})

test('installer keeps active CLI sessions and excludes the default install root from data cleanup', async () => {
  const manifest = structuredClone(
    parse(
      await readFile(
        new URL('../../../backend/tauri/installer.toml', import.meta.url),
        'utf8',
      ),
    ),
  )
  assert.partialDeepStrictEqual(manifest, {
    processes: { 'preserve-running': ['nyanpasu-cli.exe'] },
    integrations: { 'cli-path': true, 'run-value': 'Clash Nyanpasu' },
  })
  assert.deepEqual(manifest['system-proxy'], {
    servers: [],
    'pac-url-prefixes': [],
  })
  assert.deepEqual(manifest['app-data'], {
    dirs: [
      '{AppData}/moe.elaina.clash.nyanpasu',
      '{LocalAppData}/moe.elaina.clash.nyanpasu',
      '{AppData}/Clash Nyanpasu',
      '{LocalAppData}/Clash Nyanpasu/data',
    ],
    'dir-pointer': { key: 'Software\\Clash Nyanpasu', value: 'AppDir' },
  })
})
