import assert from 'node:assert/strict'
import { createHash, generateKeyPairSync, sign, verify } from 'node:crypto'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import {
  assetsForCommit,
  nightlyAssetName,
  nightlyFeed,
} from '../updater/nightly-assets.ts'
import { collectUpdaterPlatforms } from '../updater/updater-platforms.ts'
import { obsoleteAssets, releaseFiles } from './publish-assets.ts'
import {
  replaceAssets,
  retireAssets,
  type Asset,
  type ReleaseAssets,
} from './release-assets.ts'

function digest(bytes: string) {
  return 'sha256:' + createHash('sha256').update(bytes).digest('hex')
}

function file(name: string, bytes: string) {
  return {
    name,
    size: Buffer.byteLength(bytes),
    digest: digest(bytes),
    body: async () => new Blob([bytes]),
  }
}

const base = 'https://example.org/releases/download/pre-release/'
function release() {
  const items = new Map<number, Asset & { bytes: string }>()
  let id = 0
  const api: ReleaseAssets = {
    async list() {
      return [...items.values()]
    },
    async upload(name, local) {
      const bytes = await (await local.body()).text()
      const asset = {
        id: ++id,
        name,
        state: 'uploaded',
        size: Buffer.byteLength(bytes),
        digest: digest(bytes),
        bytes,
      }
      items.set(id, asset)

      return asset
    },
    async rename(id, name) {
      assert.ok(
        ![...items.values()].some(
          (item) => item.name === name && item.id !== id,
        ),
      )
      items.set(id, { ...items.get(id)!, name })
    },
    async remove(asset) {
      items.delete(asset.id)
    },
  }
  function download(url: string) {
    const item = [...items.values()].find((asset) => base + asset.name === url)
    assert.ok(item, 'Missing ' + url)

    return item.bytes
  }

  return { api, download, items }
}

test('a failed B manifest keeps A downloadable and verifiable until C succeeds', async (t) => {
  const packages = release()
  const feeds = release()
  const dir = await mkdtemp(join(tmpdir(), 'nightly-build-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const { privateKey, publicKey } = generateKeyPairSync('ed25519')
  const archive = 'Clash Nyanpasu_2.1.0_x64-setup.nsis.zip'
  const starter = await packages.api.upload(
    'Clash.Nyanpasu_2.0.0_x64-setup.nsis.zip',
    file('unfinished', 'partial'),
  )
  packages.items.get(starter.id)!.state = 'starter'
  const feedUrl = base + 'update-nightly.json'
  const build = async (run: number, letter: string) => {
    const commit = letter.repeat(40)
    const version = '2.1.0-alpha+' + commit.slice(0, 7)
    const bytes = 'package ' + letter
    const signature = sign(null, Buffer.from(bytes), privateKey).toString(
      'base64',
    )
    await writeFile(join(dir, archive), bytes)
    await writeFile(
      join(dir, archive + '.sig'),
      btoa('test\n' + signature + '\ntrusted comment: version:' + version),
    )
    await writeFile(join(dir, archive + '.core-compat.json'), digest(bytes))
    const files = await releaseFiles(dir, run + '-1-' + commit)
    const result = await replaceAssets(packages.api, files)
    const platforms = await collectUpdaterPlatforms(
      result.published.map((asset) => ({
        ...asset,
        browser_download_url: base + asset.name,
      })),
      async (url) => packages.download(url),
      version,
    )
    const manifest = JSON.stringify({ platforms })

    return {
      result,
      files,
      manifest,
      platform: platforms['windows-x86_64'],
      hash: digest(bytes),
    }
  }
  const publish = async (next: Awaited<ReturnType<typeof build>>) => {
    const prior = feeds.items.size
      ? [nightlyFeed.parse(JSON.parse(feeds.download(feedUrl)))]
      : []
    const { previous, published, backups } = next.result
    const obsolete = obsoleteAssets(previous, published, backups, prior)
    await replaceAssets(feeds.api, [
      file('update-nightly.json', next.manifest),
      file('update-nightly-proxy.json', next.manifest),
    ])
    await retireAssets(packages.api, obsolete)
  }
  const check = (cached: Awaited<ReturnType<typeof build>>) => {
    const { url, signature } = cached.platform
    const bytes = packages.download(url)
    assert.equal(digest(bytes), cached.hash)
    assert.ok(
      verify(
        null,
        Buffer.from(bytes),
        publicKey,
        Buffer.from(atob(signature).split('\n')[1], 'base64'),
      ),
    )
    assert.equal(packages.download(url + '.sig'), signature)
    assert.equal(packages.download(url + '.core-compat.json'), digest(bytes))
  }

  const a = await build(1, 'a')
  await publish(a)
  assert.ok(a.platform.url.includes('a'.repeat(40)))
  await assert.rejects(
    replaceAssets(
      packages.api,
      a.files.map((item) => ({ ...item, digest: digest('different bytes') })),
    ),
    /immutable/,
  )
  const b = await build(2, 'b')
  const { rename } = feeds.api
  feeds.api.rename = async (id, name) => {
    if (name === 'update-nightly-proxy.json' && id > 2)
      throw new Error('manifest promotion failed')
    await rename(id, name)
  }
  await assert.rejects(publish(b), /manifest promotion failed/)
  assert.equal(feeds.download(feedUrl), a.manifest)
  check(a)
  assert.notEqual(a.platform.url, b.platform.url)

  feeds.api.rename = rename
  await publish(b)
  check(a)
  check(b)
  const c = await build(3, 'c')
  await publish(c)
  check(b)
  check(c)
  for (const asset of a.result.published)
    assert.ok(!packages.items.has(asset.id))
  assert.equal(packages.items.get(starter.id)?.state, 'starter')
})

test('retirement recognizes both Windows layouts and keeps all sidecars for the previous feed', () => {
  const old = 'Clash.Nyanpasu_2.1.0_x64-setup.nsis.zip'
  const windows = 'Clash.Nyanpasu_2.1.0_fixed-webview-arm64-'
  const next = windows + 'updater.zip'
  const buildId = '123-2-' + 'c'.repeat(40)
  const current = nightlyAssetName(next, buildId)
  const names = [
    old,
    next,
    windows + 'installer.exe',
    'Clash.Nyanpasu.aarch64.app.tar.gz',
    'Clash.Nyanpasu_2.1.0-alpha.20261229221627.g85c4d8a_amd64.AppImage.tar.gz',
    nightlyAssetName(next, '101-1-' + 'a'.repeat(40)),
  ]
  const assets = names
    .flatMap((name) => [name, name + '.sig', name + '.core-compat.json'])
    .concat(['custom-updater.zip', 'Clash.Nyanpasu_2.1.0_custom-installer.exe'])
    .map((name, id) => ({ id: id + 1, name, size: 10, state: 'uploaded' }))
  const published = [{ ...assets[0], name: current, id: 100 }]
  const feed = (name: string) => ({
    platforms: { windows: { url: base + name } },
  })
  const obsolete = (...archives: string[]) =>
    obsoleteAssets(assets, published, [], archives.map(feed)).map(
      (item) => item.name,
    )

  assert.deepEqual(
    obsolete(old),
    assets.slice(3, -2).map((item) => item.name),
  )
  assert.deepEqual(
    obsolete(next, old),
    assets.slice(6, -2).map((item) => item.name),
  )
  assert.deepEqual(obsolete(current), obsolete())
  assert.deepEqual(obsolete('%broken.nsis.zip'), obsolete())
  assert.ok(!obsolete().includes(old))
  assert.equal(nightlyAssetName(next + '.sig', buildId), current + '.sig')
  assert.equal(nightlyAssetName(next), next)
})

test('manual updater regeneration selects one attempt matching the tagged commit', () => {
  const commit = 'b'.repeat(40)
  const archive = 'Clash.Nyanpasu.x86_64.app.tar.gz'
  const names = [
    archive,
    nightlyAssetName(archive, '9-1-' + commit),
    nightlyAssetName(archive, '10-1-' + commit),
    nightlyAssetName(archive, '10-2-' + commit),
    nightlyAssetName(archive, '11-1-' + 'c'.repeat(40)),
  ]
  const assets = names.flatMap((name) => [{ name }, { name: name + '.sig' }])
  assert.deepEqual(assetsForCommit(assets, commit), assets.slice(6, 8))
  assert.deepEqual(assetsForCommit(assets, 'a'.repeat(40)), assets.slice(0, 2))
})
