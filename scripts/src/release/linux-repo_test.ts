import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  mergeAptPackages,
  parseGpgFingerprint,
  parseLinuxRepoChannel,
  parseRepomdLocations,
  renderAptArchRelease,
  renderAptRelease,
  selectLinuxAssets,
  updateChannelHistory,
  type ReleaseAssetLike,
} from './linux-repo.ts'
import { sanitizeVersionDir } from './repo-server.ts'

function asset(name: string): ReleaseAssetLike {
  return { name, browser_download_url: `https://example.com/${name}` }
}

test('parseLinuxRepoChannel accepts stable, beta, nightly and rejects others', () => {
  assert.equal(parseLinuxRepoChannel('stable'), 'stable')
  assert.equal(parseLinuxRepoChannel('beta'), 'beta')
  assert.equal(parseLinuxRepoChannel('nightly'), 'nightly')
  assert.throws(() => parseLinuxRepoChannel('alpha'))
  assert.throws(() => parseLinuxRepoChannel(undefined))
})

test('selectLinuxAssets matches stable, beta, and nightly packages', () => {
  const stable = selectLinuxAssets('stable', [
    asset('Clash.Nyanpasu_2.0.1_amd64.deb'),
    asset('Clash.Nyanpasu_2.0.1_arm64.deb'),
    asset('Clash.Nyanpasu-2.0.1-1.x86_64.rpm'),
    asset('Clash.Nyanpasu-2.0.1-1.aarch64.rpm'),
    asset('Clash.Nyanpasu_2.0.1_amd64.AppImage'),
  ])
  assert.equal(stable.version, '2.0.1')
  assert.equal(stable.deb.amd64.name, 'Clash.Nyanpasu_2.0.1_amd64.deb')
  assert.equal(stable.rpm.aarch64.name, 'Clash.Nyanpasu-2.0.1-1.aarch64.rpm')

  const beta = selectLinuxAssets('beta', [
    asset('Clash.Nyanpasu_2.0.2-beta.1_amd64.deb'),
    asset('Clash.Nyanpasu_2.0.2-beta.1_arm64.deb'),
    asset('Clash.Nyanpasu-2.0.2-0.beta.1.x86_64.rpm'),
    asset('Clash.Nyanpasu-2.0.2-0.beta.1.aarch64.rpm'),
  ])
  assert.equal(beta.version, '2.0.2-beta.1')

  const nightly = selectLinuxAssets('nightly', [
    asset('Clash.Nyanpasu_2.1.0-alpha.20261223154338.g9cc7baf_amd64.deb'),
    asset('Clash.Nyanpasu_2.1.0-alpha.20261223154338.g9cc7baf_arm64.deb'),
    asset('Clash.Nyanpasu-2.1.0-0.alpha.20261223154338.g9cc7baf.x86_64.rpm'),
    asset('Clash.Nyanpasu-2.1.0-0.alpha.20261223154338.g9cc7baf.aarch64.rpm'),
  ])
  assert.equal(nightly.version, '2.1.0-alpha.20261223154338.g9cc7baf')
})

test('selectLinuxAssets rejects mismatched versions or missing arch', () => {
  assert.throws(
    () =>
      selectLinuxAssets('stable', [
        asset('Clash.Nyanpasu_2.0.1_amd64.deb'),
        asset('Clash.Nyanpasu_2.0.2_arm64.deb'),
        asset('Clash.Nyanpasu-2.0.1-1.x86_64.rpm'),
        asset('Clash.Nyanpasu-2.0.1-1.aarch64.rpm'),
      ]),
    /Mismatched/,
  )
  assert.throws(
    () =>
      selectLinuxAssets('stable', [
        asset('Clash.Nyanpasu_2.0.1_amd64.deb'),
        asset('Clash.Nyanpasu-2.0.1-1.x86_64.rpm'),
        asset('Clash.Nyanpasu-2.0.1-1.aarch64.rpm'),
      ]),
    /Missing Linux arm64/,
  )
})

test('updateChannelHistory retains all for stable/beta and caps nightly', () => {
  const mk = (v: string) => ({
    version: v,
    publishedAt: '2026-12-21T00:00:00.000Z',
    deb: { amd64: `${v}-a.deb`, arm64: `${v}-r.deb` },
    rpm: { x86_64: `${v}-x.rpm`, aarch64: `${v}-a.rpm` },
  })

  let state = updateChannelHistory(undefined, mk('v1'), 'nightly', 3)
  state = updateChannelHistory(state.history, mk('v2'), 'nightly', 3)
  state = updateChannelHistory(state.history, mk('v3'), 'nightly', 3)
  assert.equal(state.pruned.length, 0)
  assert.deepEqual(
    state.history.versions.map((v) => v.version),
    ['v3', 'v2', 'v1'],
  )

  state = updateChannelHistory(state.history, mk('v4'), 'nightly', 3)
  assert.deepEqual(
    state.history.versions.map((v) => v.version),
    ['v4', 'v3', 'v2'],
  )
  assert.deepEqual(
    state.pruned.map((v) => v.version),
    ['v1'],
  )

  // Re-publishing an existing version moves it to front without dropping others.
  state = updateChannelHistory(state.history, mk('v2'), 'nightly', 3)
  assert.deepEqual(
    state.history.versions.map((v) => v.version),
    ['v2', 'v4', 'v3'],
  )
  assert.equal(state.pruned.length, 0)
})

test('mergeAptPackages deduplicates by package/arch/version and filters retained', () => {
  const oldStanzas = [
    [
      'Package: clash-nyanpasu',
      'Version: 2.0.0',
      'Architecture: amd64',
      'Filename: pool/nightly/main/c/clash-nyanpasu/old.deb',
      'Description: Old build',
    ].join('\n'),
    [
      'Package: clash-nyanpasu',
      'Version: 2.0.1',
      'Architecture: amd64',
      'Filename: pool/nightly/main/c/clash-nyanpasu/keep.deb',
      'Description: Keep build',
    ].join('\n'),
  ].join('\n\n')

  const newStanza = [
    'Package: clash-nyanpasu',
    'Version: 2.0.1',
    'Architecture: amd64',
    'Filename: pool/nightly/main/c/clash-nyanpasu/keep.deb',
    'Description: Updated keep build',
  ].join('\n')

  const mergedAll = mergeAptPackages(oldStanzas, newStanza)
  assert.match(mergedAll, /Updated keep build/)
  assert.match(mergedAll, /Old build/)
  assert.equal((mergedAll.match(/Version: 2\.0\.1/g) ?? []).length, 1)

  const mergedPruned = mergeAptPackages(
    oldStanzas,
    newStanza,
    new Set(['pool/nightly/main/c/clash-nyanpasu/keep.deb']),
  )
  assert.doesNotMatch(mergedPruned, /Old build/)
  assert.match(mergedPruned, /Updated keep build/)
})

test('renderAptRelease omits Valid-Until and emits SHA256/SHA512 sums', () => {
  const rel = renderAptRelease(
    'stable',
    [{ relPath: 'main/binary-amd64/Packages', data: Buffer.from('hello\n') }],
    new Date('2026-12-21T10:00:00.000Z'),
  )
  assert.match(rel, /^Suite: stable$/m)
  assert.match(rel, /^Codename: stable$/m)
  assert.doesNotMatch(rel, /Valid-Until/)
  assert.match(rel, /^SHA256:\n [0-9a-f]{64} 6 main\/binary-amd64\/Packages$/m)
  assert.match(rel, /^SHA512:\n [0-9a-f]{128} 6 main\/binary-amd64\/Packages$/m)
  assert.match(
    renderAptArchRelease('stable', 'amd64'),
    /^Architecture: amd64$/m,
  )
})

test('parseRepomdLocations, parseGpgFingerprint, and sanitizeVersionDir', () => {
  const xml = `
    <repomd>
      <data type="primary"><location href="repodata/abc-primary.xml.zst"/></data>
      <data type="filelists"><location href="repodata/def-filelists.xml.zst"/></data>
    </repomd>
  `
  assert.deepEqual(parseRepomdLocations(xml), [
    'repodata/abc-primary.xml.zst',
    'repodata/def-filelists.xml.zst',
  ])
  assert.equal(
    parseGpgFingerprint('sec:u:256:22:KEYID:\nfpr:::::::::ABCDEF1234567890:\n'),
    'ABCDEF1234567890',
  )
  assert.equal(sanitizeVersionDir('2.0.2+alpha.9cc7baf'), '2.0.2+alpha.9cc7baf')
  assert.equal(sanitizeVersionDir('2.0.2~beta.1'), '2.0.2~beta.1')
  assert.throws(() => sanitizeVersionDir('../evil'))
  assert.throws(() => sanitizeVersionDir('a/b'))
})
