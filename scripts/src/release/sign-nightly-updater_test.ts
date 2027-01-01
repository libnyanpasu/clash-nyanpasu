import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import * as path from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { runCommand } from '../shared/command.ts'
import {
  collectUpdaterPlatforms,
  type ReleaseAsset,
} from '../updater/updater-platforms.ts'
import { writeTestFeed } from './bundle-windows.ts'
import { policyChannels, signCoreCompat } from './sign-core-compat.ts'
import { signFile } from './sign-nightly-updater.ts'

const tauriCli = createRequire(import.meta.url).resolve(
  '@tauri-apps/cli/tauri.js',
)

test('nightly updater signatures bind all installer variants to the release version', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'nyanpasu-sign-test-'))
  try {
    const keyPath = path.join(directory, 'test.key')
    const generated = await runCommand('node', {
      args: [
        tauriCli,
        'signer',
        'generate',
        '--ci',
        '--password',
        '',
        '--write-keys',
        keyPath,
      ],
      stdout: 'piped',
      stderr: 'piped',
    })
    assert.deepStrictEqual(generated.success, true)
    const env = {
      TAURI_SIGNING_PRIVATE_KEY: await readFile(keyPath, 'utf8'),
      TAURI_SIGNING_PRIVATE_KEY_PASSWORD: '',
    }
    const version = '2.0.0-alpha+83fbe50'
    await writeFile(
      path.join(directory, 'package.json'),
      JSON.stringify({ version }),
    )
    const bundleDir = path.join(directory, 'backend/target/release/bundle')
    await mkdir(bundleDir, { recursive: true })
    const archives = [
      'Clash.Nyanpasu_2.0.0_x64-updater.zip',
      'Clash.Nyanpasu_2.0.0_fixed-webview-x64-updater.zip',
      'Clash.Nyanpasu_2.0.0_arm64-updater.zip',
      'Clash.Nyanpasu_2.0.0_fixed-webview-arm64-updater.zip',
      'Clash.Nyanpasu_2.0.0+alpha.83fbe50_amd64.AppImage.tar.gz',
    ]
    const assets: ReleaseAsset[] = []
    for (const name of archives) {
      const archive = path.join(bundleDir, name)
      await writeFile(archive, `updater fixture ${name}`)
      const signed = await runCommand('node', {
        args: [tauriCli, 'signer', 'sign', '--app-version', '2.0.0', archive],
        env,
        stdout: 'null',
        stderr: 'piped',
      })
      assert.deepStrictEqual(signed.success, true)
      assets.push(
        {
          name,
          browser_download_url: archive,
          digest:
            'sha256:' +
            createHash('sha256')
              .update(await readFile(archive))
              .digest('hex'),
        },
        { name: `${name}.sig`, browser_download_url: `${archive}.sig` },
      )
    }
    await assert.rejects(
      () =>
        collectUpdaterPlatforms(
          assets,
          (file: string) => readFile(file, 'utf8'),
          version,
        ),
      { message: /Signed version mismatch/ },
    )
    const windowsArchive = path.join(bundleDir, archives[0])
    const original = await readFile(`${windowsArchive}.sig`, 'utf8')
    const result = await runCommand(process.execPath, {
      args: [
        fileURLToPath(new URL('sign-nightly-updater.ts', import.meta.url)),
      ],
      cwd: directory,
      env,
      stdout: 'piped',
      stderr: 'piped',
    })
    assert.deepStrictEqual(result.success, true, result.stderr.toString('utf8'))
    await writeFile(
      path.join(directory, 'core-compat.json'),
      await readFile(new URL('../../../core-compat.json', import.meta.url)),
    )
    const policyResult = await runCommand(process.execPath, {
      args: [
        fileURLToPath(new URL('sign-core-compat.ts', import.meta.url)),
        '--nightly',
      ],
      cwd: directory,
      env,
      stdout: 'piped',
      stderr: 'piped',
    })
    assert.deepStrictEqual(
      policyResult.success,
      true,
      policyResult.stderr.toString('utf8'),
    )
    // The Tauri scanners must leave stray Windows archives untouched.
    assert.equal(await readFile(`${windowsArchive}.sig`, 'utf8'), original)
    await assert.rejects(readFile(`${windowsArchive}.core-compat.json`), {
      code: 'ENOENT',
    })
    const context = { cwd: directory, env }
    for (const name of archives) {
      if (name.endsWith('-updater.zip')) {
        const archive = path.join(bundleDir, name)
        await signFile(archive, version, context)
        await signCoreCompat(
          [archive],
          version,
          policyChannels(version, true),
          context,
        )
      }
      const file = `${name}.core-compat.json`
      assets.push({
        name: file,
        browser_download_url: path.join(bundleDir, file),
      })
    }
    const platforms = await collectUpdaterPlatforms(
      assets,
      (file: string) => readFile(file, 'utf8'),
      `v${version}`,
      'nightly',
    )
    assert.deepStrictEqual(Object.keys(platforms).length, 7)
    const stable = windowsArchive
    for (const app of ['2.0.0', '2.0.1-rc.1']) {
      await signFile(stable, app, context)
      await signCoreCompat([stable], app, policyChannels(app, false), context)
      const files = assets.filter((asset) => asset.name.startsWith(archives[0]))
      const collect = (channel: 'stable' | 'beta') =>
        collectUpdaterPlatforms(
          files,
          (file) => readFile(file, 'utf8'),
          app,
          channel,
        )
      assert.equal((await collect('beta'))['windows-x86_64'].url, stable)
      if (app === '2.0.0') assert.ok((await collect('stable')).win64)
      else await assert.rejects(collect('stable'))
    }
    assert.deepEqual(policyChannels(version, true), ['nightly'])
    const testDir = path.join(directory, 'isolated')
    await mkdir(testDir)
    const candidate = 'Clash.Nyanpasu_2.0.0-alpha+83fbe50_x64-updater.zip'
    await writeFile(path.join(testDir, candidate), 'test feed archive')
    const relative = path.join('isolated', candidate)
    await signFile(relative, version, context)
    await signCoreCompat([relative], version, ['nightly'], context)
    await writeTestFeed(testDir, version)
    const feed = JSON.parse(
      await readFile(path.join(testDir, 'update-nightly.json'), 'utf8'),
    )
    assert.equal(feed.name, `v${version}`)
    assert.deepEqual(Object.keys(feed.platforms), ['win64', 'windows-x86_64'])
    const platform = feed.platforms['windows-x86_64']
    assert.equal(
      platform.url,
      `https://updates.test/${encodeURIComponent(candidate)}`,
    )
    assert.equal(JSON.parse(platform.core_compat.payload).app, version)
    await assert.rejects(
      signCoreCompat([relative], version, ['nightly'], { cwd: testDir, env }),
      /core-compat.json/,
    )
    await writeFile(path.join(testDir, candidate), 'wrong archive')
    await assert.rejects(
      writeTestFeed(testDir, version),
      /Core policy mismatch/,
    )
    for (const [target, { signature, core_compat: policy }] of Object.entries(
      platforms,
    )) {
      assert.ok(policy)
      assert.equal(JSON.parse(policy.payload).target, target)
      assert.equal(JSON.parse(policy.payload).app, version)
      assert.ok(atob(policy.signature).includes(`version:${version}`))
      assert.deepStrictEqual(
        atob(signature).split('\n')[2].endsWith(`\tversion:${version}`),
        true,
      )
    }
  } finally {
    await rm(directory, { recursive: true })
  }
})
