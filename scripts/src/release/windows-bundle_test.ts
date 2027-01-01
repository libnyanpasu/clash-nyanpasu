import assert from 'node:assert/strict'
import {
  copyFile,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  writeFile,
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import * as path from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import AdmZip from 'adm-zip'
import semver from 'semver'
import { execText, runCommand } from '../shared/command.ts'
import {
  collectPortableContents,
  createPortable7z,
  createPortableZip,
  portableArchiveFormat,
  portableArchiveName,
} from './portable.ts'

const FIXED_WEBVIEW_DIR = 'WebView2'

const tauriSource = new URL('../../../backend/tauri/', import.meta.url)

// Tauri merges config using JSON Merge Patch: objects merge, arrays replace.
function mergeConfig(...configs: Record<string, unknown>[]) {
  const result: Record<string, unknown> = {}
  for (const config of configs) {
    for (const [key, value] of Object.entries(config)) {
      if (value === null) {
        delete result[key]
      } else if (typeof value === 'object' && !Array.isArray(value)) {
        const previous = result[key]
        result[key] = mergeConfig(
          previous && typeof previous === 'object' && !Array.isArray(previous)
            ? (previous as Record<string, unknown>)
            : {},
          value as Record<string, unknown>,
        )
      } else {
        result[key] = value
      }
    }
  }
  return result
}

async function withFixture(run: (directory: string) => Promise<void>) {
  const directory = await mkdtemp(path.join(tmpdir(), 'nyanpasu-bundle-test-'))
  try {
    await mkdir(path.join(directory, 'overrides'), { recursive: true })
    for (const file of [
      'tauri.conf.json',
      'tauri.windows.conf.json',
      'overrides/fixed-webview2.conf.json',
      'overrides/nightly.conf.json',
    ]) {
      await copyFile(new URL(file, tauriSource), path.join(directory, file))
    }
    await run(directory)
  } finally {
    await rm(directory, { recursive: true })
  }
}

async function addRuntime(directory: string) {
  const runtime = path.join(directory, FIXED_WEBVIEW_DIR)
  await mkdir(path.join(runtime, 'locales'), { recursive: true })
  await writeFile(path.join(runtime, 'msedgewebview2.exe'), 'runtime')
  await writeFile(path.join(runtime, 'locales/en-US.pak'), 'locale')
}

test('fixed packaging changes only WebView2 mode and keeps shared update URLs', async () => {
  await withFixture(async (directory) => {
    const read = async (file: string) =>
      JSON.parse(await readFile(path.join(directory, file), 'utf8'))
    const base = await read('tauri.conf.json')
    const windows = await read('tauri.windows.conf.json')
    const fixed = await read('overrides/fixed-webview2.conf.json')
    const nightly = mergeConfig(base, await read('overrides/nightly.conf.json'))
    for (const channel of [{}, nightly]) {
      const compiled = mergeConfig(base, windows, channel)
      const bundled = mergeConfig(compiled, fixed)
      assert.deepStrictEqual(
        bundled,
        mergeConfig(compiled, {
          $schema: fixed.$schema,
          bundle: {
            windows: {
              webviewInstallMode: {
                type: 'fixedRuntime',
                path: FIXED_WEBVIEW_DIR,
              },
            },
          },
        }),
      )
    }
  })
})

test('Windows Nightly records the signed SemVer for NSIS migration and beta upgrades', async () => {
  await withFixture(async (directory) => {
    const tauri = path.join(directory, 'backend/tauri')
    await mkdir(path.join(tauri, 'overrides'), { recursive: true })
    await mkdir(path.join(directory, 'frontend/nyanpasu'), { recursive: true })
    for (const file of ['package.json', 'frontend/nyanpasu/package.json']) {
      await writeFile(path.join(directory, file), '{}')
    }
    for (const file of ['tauri.conf.json', 'overrides/nightly.conf.json']) {
      await copyFile(path.join(directory, file), path.join(tauri, file))
    }
    const { version: base } = JSON.parse(
      await readFile(path.join(tauri, 'overrides/nightly.conf.json'), 'utf8'),
    )

    const gitDir = await execText('git', {
      args: ['rev-parse', '--absolute-git-dir'],
    })
    const head = await execText('git', { args: ['rev-parse', 'HEAD'] })
    await execText(process.execPath, {
      args: [
        fileURLToPath(new URL('prepare-nightly.ts', import.meta.url)),
        '--windows',
      ],
      cwd: directory,
      env: { GIT_DIR: gitDir },
    })
    const config = JSON.parse(
      await readFile(path.join(tauri, 'tauri.nightly.conf.json'), 'utf8'),
    )
    const pkg = JSON.parse(
      await readFile(path.join(directory, 'package.json'), 'utf8'),
    )
    assert.equal(config.version, `${base}-alpha+${head.slice(0, 7)}`)
    assert.equal(config.version, pkg.version)
    assert.equal(config.bundle.active, false)
    assert.deepEqual(config.bundle.targets, [])

    // rc.1 rejects strictly lower precedence. The last NSIS Nightly
    // recorded a numeric DisplayVersion, without a prerelease marker.
    const nextNightly = `${base}-alpha+abcdef0`
    const beta = `${base}-beta.1`
    assert.ok(semver.gt(config.version, '2.0.1'))
    assert.ok(semver.gt(config.version, '2.1.0'))
    assert.ok(semver.eq(nextNightly, config.version))
    assert.ok(semver.gt(beta, nextNightly))
    assert.ok(semver.lt(config.version, base))
    assert.ok(semver.lt(beta, base))
  })
})

test('shared release preparation preserves Linux and macOS config without Windows assets', async () => {
  await withFixture(async (directory) => {
    const tauriDir = path.join(directory, 'backend/tauri')
    await mkdir(tauriDir, { recursive: true })
    const manifest = '{"name":"release-fixture","version":"1.2.3"}\n'
    await writeFile(path.join(directory, 'package.json'), manifest)
    for (const targets of [
      ['deb', 'appimage', 'rpm'],
      ['app', 'dmg'],
    ]) {
      const config = {
        version: '1.2.3',
        bundle: { targets, resources: ['resources'] },
        plugins: {
          updater: { endpoints: ['https://example.com/update.json'] },
        },
      }
      await writeFile(
        path.join(tauriDir, 'tauri.conf.json'),
        JSON.stringify(config),
      )
      const result = await runCommand(process.execPath, {
        args: [fileURLToPath(new URL('prepare-release.ts', import.meta.url))],
        cwd: directory,
        stdout: 'piped',
        stderr: 'piped',
      })
      assert(result.success, result.stderr.toString('utf8'))
      assert.deepStrictEqual(
        JSON.parse(
          await readFile(path.join(tauriDir, 'tauri.conf.json'), 'utf8'),
        ),
        config,
      )
      assert.deepStrictEqual(
        await readFile(path.join(directory, 'package.json'), 'utf8'),
        manifest,
      )
      assert.deepStrictEqual(await readdir(tauriDir), ['tauri.conf.json'])
    }
  })
})

const binaryNames = [
  'Clash Nyanpasu.exe',
  'mihomo.exe',
  'nyanpasu-service.exe',
  'nyanpasu-cli.exe',
]

async function addBuild(directory: string) {
  await addRuntime(directory)
  const buildDir = path.join(directory, 'target/release')
  await mkdir(path.join(buildDir, 'resources'), { recursive: true })
  await mkdir(path.join(buildDir, 'skills/nyanpasu-cli'), { recursive: true })
  await mkdir(path.join(buildDir, 'completions'), { recursive: true })
  // A reused build directory may still contain cores from an older release.
  for (const name of [
    ...binaryNames,
    'clash-rs.exe',
    'meow.exe',
    'mihomo-alpha.exe',
  ]) {
    await writeFile(path.join(buildDir, name), `binary:${name}`)
  }
  await writeFile(path.join(buildDir, 'resources/geoip.dat'), 'geoip')
  await writeFile(path.join(buildDir, 'skills/nyanpasu-cli/SKILL.md'), 'skill')
  await writeFile(
    path.join(buildDir, 'completions/_nyanpasu-cli.ps1'),
    'ps-completion',
  )
  return buildDir
}

function expectedPortableFiles(variant: 'standard' | 'fixed-webview') {
  return [
    ...binaryNames,
    '.config/PORTABLE',
    'completions/_nyanpasu-cli.ps1',
    'resources/geoip.dat',
    'skills/nyanpasu-cli/SKILL.md',
    ...(variant === 'fixed-webview'
      ? ['WebView2/msedgewebview2.exe', 'WebView2/locales/en-US.pak']
      : []),
  ].sort()
}

test('portable archives reuse the application and differ only by bundled runtime', async () => {
  await withFixture(async (directory) => {
    const buildDir = await addBuild(directory)
    for (const variant of [
      'fixed-webview',
      'standard',
      'fixed-webview',
    ] as const) {
      const contents = await collectPortableContents(
        buildDir,
        directory,
        variant,
      )
      // Round-trip the actual ZIP bytes, not just the in-memory entry list.
      const zip = new AdmZip(createPortableZip(contents).toBuffer())
      assert.deepStrictEqual(
        zip
          .getEntries()
          .filter((entry) => !entry.isDirectory)
          .map((entry) => entry.entryName)
          .sort(),
        expectedPortableFiles(variant),
      )
      assert(zip.getEntry('.config/PORTABLE'))
      assert.deepStrictEqual(zip.readAsText('resources/geoip.dat'), 'geoip')
      assert.deepStrictEqual(
        zip.readAsText('skills/nyanpasu-cli/SKILL.md'),
        'skill',
      )
      assert.deepStrictEqual(
        zip.readAsText('completions/_nyanpasu-cli.ps1'),
        'ps-completion',
      )
      for (const name of binaryNames) {
        assert.deepStrictEqual(zip.readAsText(name), `binary:${name}`)
      }
      const runtimeFiles = zip
        .getEntries()
        .filter(
          (entry) =>
            entry.entryName.startsWith(`${FIXED_WEBVIEW_DIR}/`) &&
            !entry.isDirectory,
        )
        .map((entry) => entry.entryName)
        .sort()
      assert.deepStrictEqual(
        runtimeFiles,
        variant === 'fixed-webview'
          ? ['WebView2/locales/en-US.pak', 'WebView2/msedgewebview2.exe']
          : [],
      )
    }
    await rm(path.join(directory, FIXED_WEBVIEW_DIR), {
      recursive: true,
    })
    await assert.rejects(
      () => collectPortableContents(buildDir, directory, 'fixed-webview'),
      { message: /WebView2 runtime not found/ },
    )
    await collectPortableContents(buildDir, directory, 'standard')
    assert.deepStrictEqual(
      await readFile(path.join(buildDir, 'Clash Nyanpasu.exe'), 'utf8'),
      'binary:Clash Nyanpasu.exe',
    )
  })
})

test('only the fixed-webview portable package is a 7z archive', () => {
  assert.deepStrictEqual(
    (['standard', 'fixed-webview'] as const).map((variant) => [
      portableArchiveFormat(variant),
      portableArchiveName('2.0.1', 'x86_64', variant),
    ]),
    [
      ['zip', 'Clash.Nyanpasu_2.0.1_x86_64_portable.zip'],
      ['7z', 'Clash.Nyanpasu_2.0.1_x86_64_fixed-webview_portable.7z'],
    ],
  )
})

const sevenZipAvailable = await runCommand('7z').then(
  () => true,
  () => false,
)

test(
  'the fixed-webview 7z archive unpacks to the portable layout',
  { skip: !sevenZipAvailable && '7z is not installed' },
  async () => {
    await withFixture(async (directory) => {
      const buildDir = await addBuild(directory)
      const contents = await collectPortableContents(
        buildDir,
        directory,
        'fixed-webview',
      )
      const archive = path.join(directory, 'portable.7z')
      // A stale archive must be replaced, not updated in place.
      await writeFile(archive, 'stale')
      await createPortable7z(contents, archive)

      const unpacked = path.join(directory, 'unpacked')
      const result = await runCommand('7z', {
        args: ['x', '-y', `-o${unpacked}`, archive],
      })
      assert(result.success, result.stderr.toString('utf8'))
      const files = (
        await readdir(unpacked, { recursive: true, withFileTypes: true })
      )
        .filter((entry) => entry.isFile())
        .map((entry) =>
          path
            .relative(unpacked, path.join(entry.parentPath, entry.name))
            .split(path.sep)
            .join('/'),
        )
        .sort()
      assert.deepStrictEqual(files, expectedPortableFiles('fixed-webview'))
      assert.deepStrictEqual(
        await readFile(
          path.join(unpacked, 'WebView2/locales/en-US.pak'),
          'utf8',
        ),
        'locale',
      )
      assert.deepStrictEqual(
        await readFile(path.join(unpacked, 'Clash Nyanpasu.exe'), 'utf8'),
        'binary:Clash Nyanpasu.exe',
      )
    })
  },
)
