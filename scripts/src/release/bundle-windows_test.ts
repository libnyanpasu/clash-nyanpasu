import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, matchesGlob } from 'node:path'
import { test } from 'node:test'
import { parse as parseYaml } from 'nyan-builtin-yaml'
import { parse } from 'smol-toml'
import { installerAssets } from '../prepare/installer.ts'
import { CliUsageError } from '../shared/cli.ts'
import { targetsForArchive } from '../updater/updater-platforms.ts'
import {
  bundleWindowsCommand,
  packArgs,
  stageWindowsBundles,
  verifyWindowsClient,
} from './bundle-windows.ts'

test('public builds reject a main executable for the other architecture', () => {
  const exe = Buffer.alloc(128)
  exe.write('MZ')
  exe.writeUInt32LE(64, 0x3c)
  exe.write('PE', 64)
  exe.writeUInt16LE(0x8664, 68)
  verifyWindowsClient(exe, 'x86_64-pc-windows-msvc', '2.1.0', '')
  assert.throws(
    () => verifyWindowsClient(exe, 'aarch64-pc-windows-msvc', '2.1.0', ''),
    /Windows PE/,
  )
})

test('signing binds the compiled test client to this checkout, PE target and recorded digest', () => {
  const commit = 'a'.repeat(40)
  const version = '2.1.0-alpha+aaaaaaa'
  const target = 'x86_64-pc-windows-msvc'
  const header = Buffer.alloc(128)
  header.write('MZ')
  header.writeUInt32LE(64, 0x3c)
  header.write('PE', 64)
  header.writeUInt16LE(0x8664, 68)
  const exe = Buffer.concat([
    header,
    Buffer.from(
      `https://updates.test/update-nightly.json?app=${version}&commit=${commit}&target=${target}`,
    ),
  ])
  const hash = createHash('sha256').update(exe).digest('hex')
  verifyWindowsClient(exe, target, version, commit, hash)
  assert.throws(
    () => verifyWindowsClient(header, target, version, commit, hash),
    /isolated/,
  )
  assert.throws(
    () => verifyWindowsClient(exe, target, '2.1.0-alpha+abcdef0', commit, hash),
    /isolated/,
  )
  assert.throws(
    () => verifyWindowsClient(exe, target, version, 'b'.repeat(40), hash),
    /isolated/,
  )
  assert.throws(
    () =>
      verifyWindowsClient(
        exe,
        'aarch64-pc-windows-msvc',
        version,
        commit,
        hash,
      ),
    /PE/,
  )
  assert.throws(
    () => verifyWindowsClient(exe, target, version, commit, '0'.repeat(64)),
    /SHA-256/,
  )
  const armTarget = 'aarch64-pc-windows-msvc'
  header.writeUInt16LE(0xaa64, 68)
  const armExe = Buffer.concat([
    header,
    Buffer.from(
      `https://updates.test/update-nightly.json?app=${version}&commit=${commit}&target=${armTarget}`,
    ),
  ])
  const armHash = createHash('sha256').update(armExe).digest('hex')
  verifyWindowsClient(armExe, armTarget, version, commit, armHash)
  armExe.writeUInt16LE(0, 64)
  assert.throws(
    () => verifyWindowsClient(armExe, armTarget, version, commit, armHash),
    /PE/,
  )
})

test('publish complete builds separately and discard a failed second variant', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'candidate-output-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const a = join(root, '2.1.0-alpha+aaaaaaa', 'x64')
  const b = join(root, '2.1.0-alpha+bbbbbbb', 'x64')
  await stageWindowsBundles(a, async (_, artifacts) => {
    await writeFile(join(artifacts, 'standard.exe'), 'a')
    await writeFile(join(artifacts, 'fixed.exe'), 'a')
  })
  await assert.rejects(
    stageWindowsBundles(b, async (_, artifacts) => {
      await writeFile(join(artifacts, 'standard.exe'), 'b')
      throw new Error('fixed failed')
    }),
    /fixed failed/,
  )
  assert.deepEqual(await readdir(join(b, '..')), [])
  await stageWindowsBundles(b, async (_, artifacts) => {
    await writeFile(join(artifacts, 'standard.exe'), 'b')
  })
  assert.deepEqual(await readdir(b), ['standard.exe'])
  await assert.rejects(
    stageWindowsBundles(a, async () => {}),
    /already exists/,
  )
  assert.equal(await readFile(join(a, 'fixed.exe'), 'utf8'), 'a')
})

test('only fixed offline setups embed VC++ and only updaters request ZIPs', () => {
  const targets: string[] = []
  for (const arch of ['x64', 'arm64']) {
    const tools = {
      ...installerAssets(arch, 'win32', 'x64'),
      bootstrapper: 'bootstrap.exe',
    }
    for (const variant of ['standard', 'fixed-webview'] as const) {
      const fixed = variant === 'fixed-webview'
      for (const updater of [false, true]) {
        const args = packArgs(
          tools,
          'compiled app',
          'output',
          variant,
          updater,
          true,
        )
        assert.deepEqual(
          packArgs(tools, 'compiled app', 'output', variant, updater, false),
          args.toSpliced(args.indexOf('tauri.nightly.conf.json') - 1, 2),
        )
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

        const name = `Clash.Nyanpasu_2.1.0_${fixed ? 'fixed-webview-' : ''}${arch}-${updater ? 'updater.zip' : 'installer.exe'}`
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

test('all Windows builds require signing before any preparation', async () => {
  for (const argv of [
    [],
    ['--arch', 'x64'],
    ['--arch', 'ia32', '--app-dir', 'x'],
    ['--arch', 'x64', '--app-dir', 'x', '--bundle-type', 'other'],
  ]) {
    await assert.rejects(
      bundleWindowsCommand.execute({ argv, env: {} }),
      CliUsageError,
    )
  }
  await assert.rejects(
    bundleWindowsCommand.execute({
      argv: ['--arch', 'aarch64', '--app-dir', 'app'],
      env: {},
    }),
    /TAURI_SIGNING_PRIVATE_KEY/,
  )
  await assert.rejects(
    bundleWindowsCommand.execute({
      argv: ['--arch', 'x64', '--app-dir', 'app', '--test-feed'],
      env: { TAURI_SIGNING_PRIVATE_KEY: 'unused' },
    }),
    /--app-sha256/,
  )
})

test('both channels publish signed Windows bundles without a fallback installer', async () => {
  const workflow = (file: string) =>
    readFile(
      new URL(`../../../.github/workflows/${file}.yaml`, import.meta.url),
      'utf8',
    )
  const windows = await workflow('deps-build-windows')
  for (const file of ['target-dev-build', 'target-release-build']) {
    const caller = await workflow(file)
    assert.equal(caller.match(/deps-build-windows.yaml/g)?.length, 2)
    assert.doesNotMatch(caller, /nsis|use-nyanpasu-installer/)
  }
  assert.equal(windows.match(/tauri build --no-bundle/g)?.length, 1)
  assert.doesNotMatch(windows, /nsis|tauri bundle|--test-feed|candidate/i)
  assert.match(windows, /prepare-nightly --windows/)
  assert.equal(windows.match(/--only fixed-webview,vc-redist/g)?.length, 2)
  type Step = {
    id?: string
    uses?: string
    run?: string
    with?: { name?: string; pattern?: string; path?: string }
    'continue-on-error'?: string
  }
  function steps(source: string) {
    const jobs: Record<string, { steps?: Step[] }> = parseYaml(source).jobs
    return Object.values(jobs).flatMap((job) => job.steps ?? [])
  }
  const build = steps(windows)
  const pack = build.find((step) => step.id === 'installers')
  assert.ok(pack?.run)
  assert.ok(pack.run.includes('ops release bundle-windows'))
  assert.ok(pack.run.includes('--nightly'))
  assert.equal(pack['continue-on-error'], undefined)
  const uploads = build.filter((step) =>
    step.with?.name?.endsWith('-installer'),
  )
  assert.equal(uploads.length, 2)
  assert.ok(uploads[0].with?.path?.endsWith('/standard'))
  assert.ok(uploads[1].with?.path?.endsWith('/fixed-webview'))
  for (const collector of [
    'deps-upload-release-assets',
    'deps-publish-storage',
    'storage-recovery',
  ]) {
    const downloads = steps(await workflow(collector)).filter((step) =>
      step.uses?.startsWith('actions/download-artifact@'),
    )
    for (const upload of uploads) {
      for (const arch of ['x86_64', 'aarch64']) {
        const name = upload.with?.name?.replace(
          /\$\{\{ inputs\.arch \}\}/,
          arch,
        )
        assert.ok(
          name &&
            downloads.some(
              (step) =>
                step.with?.pattern && matchesGlob(name, step.with.pattern),
            ),
          collector,
        )
      }
    }
  }
})

test('Tauri no longer runs a Windows bundler or loads NSIS templates', async () => {
  const tauri = new URL('../../../backend/tauri/', import.meta.url)
  const config = async (name: string) =>
    JSON.parse(await readFile(new URL(name, tauri), 'utf8'))
  const base = await config('tauri.conf.json')
  assert.equal(base.bundle.windows.nsis, undefined)
  assert.equal(base.bundle.publisher ?? base.identifier.split('.')[1], 'elaina')
  assert.deepEqual((await config('tauri.windows.conf.json')).bundle, {
    active: false,
    targets: [],
  })
  assert.deepEqual(
    (await readdir(new URL('templates/', tauri))).filter((name) =>
      /\.ns[hi]$|nsis/i.test(name),
    ),
    [],
  )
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
    service: {
      name: 'moe.elaina.nyanpasu-service',
      path: '{ProgramData}/nyanpasu-service/data/nyanpasu-service.exe',
      'data-dir': '{ProgramData}/nyanpasu-service',
    },
    integrations: {
      'cli-path': true,
      'run-value': 'Clash Nyanpasu',
      protocols: ['clash', 'clash-nyanpasu'],
      'license-name': 'GNU GPL v3.0',
    },
  })
  const override = JSON.parse(
    await readFile(
      new URL(
        '../../../backend/tauri/overrides/nyanpasu-installer.conf.json',
        import.meta.url,
      ),
      'utf8',
    ),
  )
  assert.equal(override.bundle.windows.allowDowngrades, false)
  assert.equal(override.bundle.windows.nsis.installMode, 'both')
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
