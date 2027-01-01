import assert from 'node:assert/strict'
import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  writeFile,
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { renameLinuxBundles } from '../release/finalize-linux-release.ts'
import {
  policySchema,
  selectDeclaration,
  serializeDeclaration,
} from './core-compat.ts'
import { mapUpdaterPlatformUrls } from './sourceforge-mirrors.ts'
import {
  collectUpdaterPlatforms,
  requireCompletePlatforms,
  UPDATER_TARGETS,
  type ReleaseAsset,
} from './updater-platforms.ts'

test('signed policy stays bound to the build, feed, platform, and archive through URL rewrites', async () => {
  const name = 'Clash.Nyanpasu_fixed-webview-x64-updater.zip'
  const target = 'windows-x86_64-fixed-webview'
  const version = '2.0.0'
  const digest = 'a'.repeat(64)
  const policy = JSON.parse(
    await readFile(
      new URL('../../../core-compat.json', import.meta.url),
      'utf8',
    ),
  )
  const declaration = {
    ...policy,
    app: version,
    target,
    package_sha256: digest,
  }
  const assets = [
    { ...asset(name), digest: `sha256:${digest}` },
    asset(`${name}.sig`),
    asset(`${name}.core-compat.json`),
  ]
  for (const channel of ['stable', 'beta'] as const) {
    const payload = serializeDeclaration({ ...declaration, channel })
    const signed = { payload, signature: 'detached' }
    const sidecar = { [`${channel}/${target}`]: signed }
    const load = async (url: string) =>
      url.endsWith('.sig') ? signature(version, url) : JSON.stringify(sidecar)
    const platforms = await collectUpdaterPlatforms(
      assets,
      load,
      version,
      channel,
    )
    assert.deepEqual(
      mapUpdaterPlatformUrls(platforms, () => 'proxy')[target].core_compat,
      signed,
    )
    await assert.rejects(
      collectUpdaterPlatforms(assets.slice(0, 2), load, version, channel),
      /Missing core policy/,
    )
    for (const change of [
      { app: '2.0.1' },
      { channel: 'nightly' },
      { target: 'win64' },
      { package_sha256: '0'.repeat(64) },
      { schema: 2 },
      { slots: {} },
    ]) {
      const wrong = {
        ...signed,
        payload: JSON.stringify({ ...declaration, channel, ...change }),
      }
      assert.throws(() =>
        selectDeclaration(
          { [`${channel}/${target}`]: wrong },
          version,
          channel,
          target,
          `sha256:${digest}`,
        ),
      )
    }
  }
})

function asset(name: string): ReleaseAsset {
  return { name, browser_download_url: `https://example.com/${name}` }
}

function signature(version?: string, file = 'app.zip'): string {
  const comment = `timestamp:1\tfile:${file}${
    version ? `\tversion:${version}` : ''
  }`
  return btoa(
    `untrusted comment: test\nsignature\ntrusted comment: ${comment}\nglobal signature\n`,
  )
}

test('nightly manifest rejects installer versions and different build hashes', async () => {
  for (const version of ['2.0.0', '2.0.0+alpha.83fbe50', '2.0.0-alpha+old']) {
    const name = 'Clash.Nyanpasu_x64-updater.zip'
    await assert.rejects(
      () =>
        collectUpdaterPlatforms(
          [asset(name), asset(`${name}.sig`)],
          () => Promise.resolve(signature(version)),
          'v2.0.0-alpha+83fbe50',
        ),
      { message: /Signed version mismatch/ },
    )
  }
})

test('matching signed versions remain usable with or without a v prefix', async () => {
  for (const version of ['2.0.0-alpha+83fbe50', 'v2.0.0-alpha+83fbe50']) {
    const name = 'Clash.Nyanpasu_x64-updater.zip'
    const signed = signature(version)
    const platforms = await collectUpdaterPlatforms(
      [asset(name), asset(`${name}.sig`)],
      () => Promise.resolve(signed),
      'v2.0.0-alpha+83fbe50',
    )
    assert.deepStrictEqual(platforms['windows-x86_64'].signature, signed)
  }
})

test('an installer signature must include its version', async () => {
  const name = 'Clash.Nyanpasu_x64-updater.zip'
  await assert.rejects(
    collectUpdaterPlatforms(
      [asset(name), asset(name + '.sig')],
      async () => signature(),
      'v2.0.0',
    ),
    /Missing signed version/,
  )
})

test('one manifest contains all platforms and both Windows variants with paired signatures', async () => {
  const archives = [
    'Clash.Nyanpasu_2.0.0_x64-updater.zip',
    'Clash.Nyanpasu_2.0.0_fixed-webview-x64-updater.zip',
    'Clash.Nyanpasu_2.0.0_arm64-updater.zip',
    'Clash.Nyanpasu_2.0.0_fixed-webview-arm64-updater.zip',
    'Clash.Nyanpasu_x86_64.app.tar.gz',
    'Clash.Nyanpasu_aarch64.app.tar.gz',
    'Clash.Nyanpasu_amd64.AppImage.tar.gz',
  ]
  const assets = archives.flatMap((name) => [asset(`${name}.sig`), asset(name)])
  assets.push(
    asset('Clash.Nyanpasu_fixed-webview_portable.zip'),
    asset('latest.json'),
  )
  const read: string[] = []
  const platforms = await collectUpdaterPlatforms(
    assets,
    (url) => {
      read.push(url)
      return Promise.resolve(`${signature('2.0.0', url)}\n`)
    },
    '2.0.0',
  )
  assert.deepStrictEqual(
    Object.keys(platforms).sort(),
    [...UPDATER_TARGETS].sort(),
  )
  requireCompletePlatforms(platforms)
  const partial = { ...platforms }
  delete partial['windows-aarch64-fixed-webview']
  assert.throws(
    () => requireCompletePlatforms(partial),
    /windows-aarch64-fixed-webview/,
  )
  const expected: Record<string, number> = {
    win64: 0,
    'windows-x86_64': 0,
    'windows-x86_64-fixed-webview': 1,
    'windows-aarch64': 2,
    'windows-aarch64-fixed-webview': 3,
    darwin: 4,
    'darwin-intel': 4,
    'darwin-x86_64': 4,
    'darwin-aarch64': 5,
    linux: 6,
    'linux-x86_64': 6,
  }
  for (const [target, index] of Object.entries(expected)) {
    const url = `https://example.com/${archives[index]}`
    assert.deepStrictEqual(platforms[target], {
      url,
      signature: signature('2.0.0', `${url}.sig`),
    })
  }
  assert.deepStrictEqual(read.length, archives.length)
})

test('fixed-only and standard-only assets do not masquerade as the other variant', async () => {
  for (const [name, targets] of [
    [
      'Clash.Nyanpasu_fixed-webview-x64-updater.zip',
      ['windows-x86_64-fixed-webview'],
    ],
    ['Clash.Nyanpasu_x64-updater.zip', ['win64', 'windows-x86_64']],
  ] as const) {
    const platforms = await collectUpdaterPlatforms(
      [asset(name), asset(`${name}.sig`)],
      () => Promise.resolve(signature('2.0.0')),
      '2.0.0',
    )
    assert.deepStrictEqual(Object.keys(platforms).sort(), [...targets].sort())
  }
})

test('incomplete or ambiguous artifacts fail manifest generation', async () => {
  const name = 'Clash.Nyanpasu_x64-updater.zip'
  await assert.rejects(
    () =>
      collectUpdaterPlatforms(
        [asset(name)],
        () => Promise.resolve('sig'),
        '2.0.0',
      ),
    { message: /Missing signature/ },
  )
  await assert.rejects(
    () =>
      collectUpdaterPlatforms(
        [asset(name), asset(`${name}.sig`)],
        () => Promise.resolve(''),
        '2.0.0',
      ),
    { message: /Empty signature/ },
  )
  await assert.rejects(
    () =>
      collectUpdaterPlatforms(
        [asset(name), asset(`${name}.sig`)],
        () => Promise.reject(new Error('download failed')),
        '2.0.0',
      ),
    { message: /download failed/ },
  )
  const duplicate = 'Clash.Nyanpasu_old_x64-updater.zip'
  await assert.rejects(
    () =>
      collectUpdaterPlatforms(
        [
          asset(name),
          asset(`${name}.sig`),
          asset(duplicate),
          asset(`${duplicate}.sig`),
        ],
        () => Promise.resolve(signature('2.0.0')),
        '2.0.0',
      ),
    { message: /Multiple updater archives/ },
  )
})

test('policy validation checks all six slots in their own version domains', async () => {
  const policy = policySchema.parse(
    JSON.parse(
      await readFile(
        new URL('../../../core-compat.json', import.meta.url),
        'utf8',
      ),
    ),
  )
  const valid = (changes: Record<string, unknown>) =>
    policySchema.safeParse({
      ...policy,
      slots: { ...policy.slots, ...changes },
    }).success
  const exact = (build: string) => ({ kind: 'exact', builds: [build] })
  const rolling = { kind: 'exact', builds: [], allow_rolling: true }
  assert.deepEqual(policy.slots['mihomo-alpha'], rolling)
  assert.ok(!valid({ mihomo: rolling }))
  assert.ok(
    !valid({ 'mihomo-alpha': { ...rolling, builds: ['alpha-1234567'] } }),
  )
  assert.ok(
    valid({
      'clash-rs-alpha': exact('0.14.0-alpha+sha.1234567'),
      'meow-alpha': exact('alpha-' + 'a'.repeat(40)),
    }),
  )
  for (const build of [
    'alpha-123456',
    'alpha-' + 'a'.repeat(41),
    'alpha-12ZZabc',
    'alpha-ABCDEF1',
    '0.14.0-alpha+sha.1234567',
  ]) {
    assert.ok(!valid({ 'mihomo-alpha': exact(build) }))
  }
  assert.ok(!valid({ 'clash-rs-alpha': exact('alpha-1234567') }))
  assert.ok(!valid({ meow: exact('alpha-1234567') }))
  for (const min of ['1.0.0-beta', 'v1.0.0', '2.0.0+a']) {
    assert.ok(
      !valid({ mihomo: { kind: 'stable', min, max_exclusive: '2.0.0+b' } }),
    )
  }
})

test('Linux prerelease archives keep their signed policies through finalization', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'linux-feed-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const dir = join(root, 'backend/target/release/bundle/appimage')
  await mkdir(dir, { recursive: true })
  const policy = policySchema.parse(
    JSON.parse(
      await readFile(
        new URL('../../../core-compat.json', import.meta.url),
        'utf8',
      ),
    ),
  )
  const digest = 'a'.repeat(64)
  const name = 'Clash.Nyanpasu_2.0.0_amd64.AppImage.tar.gz'
  const app = '2.0.0-beta.1'
  const sidecar = Object.fromEntries(
    ['linux', 'linux-x86_64'].map((target) => [
      'beta/' + target,
      {
        payload: serializeDeclaration({
          ...policy,
          app,
          channel: 'beta',
          target,
          package_sha256: digest,
        }),
        signature: 'detached',
      },
    ]),
  )
  await writeFile(join(dir, name), 'archive')
  await writeFile(join(dir, name + '.sig'), signature(app))
  await writeFile(
    join(dir, name + '.core-compat.json'),
    JSON.stringify(sidecar),
  )
  await renameLinuxBundles(root, '2.0.0', app)
  const assets = (await readdir(dir)).map((file) => ({
    name: file,
    browser_download_url: join(dir, file),
    digest: 'sha256:' + digest,
  }))
  const platforms = await collectUpdaterPlatforms(
    assets,
    (url) => readFile(url, 'utf8'),
    app,
    'beta',
  )
  for (const target of ['linux', 'linux-x86_64']) {
    assert.ok(platforms[target].url.includes(app))
    assert.deepEqual(platforms[target].core_compat, sidecar['beta/' + target])
  }
})
