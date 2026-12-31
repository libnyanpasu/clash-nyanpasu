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
  candidateName,
  packArgs,
  stageCandidates,
  verifyTestClient,
} from './bundle-windows.ts'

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
  verifyTestClient(exe, target, version, commit, hash)
  assert.throws(
    () => verifyTestClient(header, target, version, commit, hash),
    /isolated/,
  )
  assert.throws(
    () => verifyTestClient(exe, target, '2.1.0-alpha+abcdef0', commit, hash),
    /isolated/,
  )
  assert.throws(
    () => verifyTestClient(exe, target, version, 'b'.repeat(40), hash),
    /isolated/,
  )
  assert.throws(
    () =>
      verifyTestClient(exe, 'aarch64-pc-windows-msvc', version, commit, hash),
    /PE/,
  )
  assert.throws(
    () => verifyTestClient(exe, target, version, commit, '0'.repeat(64)),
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
  verifyTestClient(armExe, armTarget, version, commit, armHash)
  armExe.writeUInt16LE(0, 64)
  assert.throws(
    () => verifyTestClient(armExe, armTarget, version, commit, armHash),
    /PE/,
  )
})

test('publish complete builds separately and discard a failed second variant', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'candidate-output-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const a = join(root, '2.1.0-alpha+aaaaaaa', 'x64')
  const b = join(root, '2.1.0-alpha+bbbbbbb', 'x64')
  await stageCandidates(a, async (_, artifacts) => {
    await writeFile(join(artifacts, 'standard.exe'), 'a')
    await writeFile(join(artifacts, 'fixed.exe'), 'a')
  })
  await assert.rejects(
    stageCandidates(b, async (_, artifacts) => {
      await writeFile(join(artifacts, 'standard.exe'), 'b')
      throw new Error('fixed failed')
    }),
    /fixed failed/,
  )
  assert.deepEqual(await readdir(join(b, '..')), [])
  await stageCandidates(b, async (_, artifacts) => {
    await writeFile(join(artifacts, 'standard.exe'), 'b')
  })
  assert.deepEqual(await readdir(b), ['standard.exe'])
  await assert.rejects(
    stageCandidates(a, async () => {}),
    /already exists/,
  )
  assert.equal(await readFile(join(a, 'fixed.exe'), 'utf8'), 'a')
})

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
      argv: ['--arch', 'aarch64', '--app-dir', 'app', '--signed-updater'],
      env: {},
    }),
    /TAURI_SIGNING_PRIVATE_KEY/,
  )
  await assert.rejects(
    bundleWindowsCommand.execute({
      argv: ['--arch', 'x64', '--app-dir', 'app', '--signed-updater'],
      env: { TAURI_SIGNING_PRIVATE_KEY: 'unused' },
    }),
    /--app-sha256/,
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
  type Step = {
    id?: string
    uses?: string
    with?: { name?: string; pattern?: string; path?: string }
    'timeout-minutes'?: number
    'continue-on-error'?: string
  }
  function steps(source: string) {
    const jobs: Record<string, { steps?: Step[] }> = parseYaml(source).jobs
    return Object.values(jobs).flatMap((job) => job.steps ?? [])
  }
  const candidates = steps(windows).filter(
    (step) => step.id === 'candidates' || step.id === 'upload-candidates',
  )
  assert.equal(candidates.length, 2)
  for (const step of candidates) {
    assert.equal(step['timeout-minutes'], step.id === 'candidates' ? 15 : 5)
    assert.equal(
      step['continue-on-error'],
      `\${{ contains(github.workflow_ref, '/target-dev-build.yaml@') }}`,
    )
    assert.ok(windows.includes(`steps.${step.id}.outcome == 'failure'`))
  }
  const artifact = candidates[1].with?.name
  assert.equal(
    candidates[1].with?.path,
    `backend/tauri/tmp/installer-candidates/\${{ steps.candidates.outputs.version }}/\${{ inputs.arch == 'aarch64' && 'arm64' || 'x64' }}/*.exe`,
  )
  const archInput = /\$\{\{ inputs\.arch \}\}/
  assert.ok(artifact && archInput.test(artifact))
  for (const collector of [
    'deps-upload-release-assets',
    'deps-publish-storage',
    'storage-recovery',
  ]) {
    const downloads = steps(await workflow(collector)).filter((step) =>
      step.uses?.startsWith('actions/download-artifact@'),
    )
    for (const arch of ['x86_64', 'aarch64']) {
      const name: string = artifact.replace(archInput, arch)
      let nsis = false
      for (const step of downloads) {
        if (step.with?.name) {
          assert.notEqual(step.with.name, name)
          continue
        }
        const pattern = step.with?.pattern
        assert.ok(pattern, `${collector} downloads all artifacts`)
        nsis ||= matchesGlob(
          `Clash.Nyanpasu-windows-${arch}-nsis-installer`,
          pattern,
        )
        assert.equal(matchesGlob(name, pattern), false)
      }
      assert.ok(nsis, collector)
    }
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
