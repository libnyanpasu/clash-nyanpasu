import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import {
  assembleWebDemoSite,
  deleteReleaseDemoSnapshot,
  snapshotReleaseDemo,
  validateReleaseTag,
  webDemoCommand,
} from './web-demo.ts'

async function withTempDir(fn: (dir: string) => Promise<void>) {
  const dir = await mkdtemp(join(tmpdir(), 'nyanpasu-web-demo-ops-'))
  try {
    await fn(dir)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

async function createFakeDist(dir: string, withStudio: boolean, label: string) {
  await mkdir(join(dir, 'assets'), { recursive: true })
  await writeFile(join(dir, 'index.html'), `<!doctype html><!-- ${label} -->`)
  await writeFile(join(dir, 'assets/app.js'), `console.log("${label}")`)
  if (withStudio) {
    await mkdir(join(dir, 'studio'), { recursive: true })
    await writeFile(
      join(dir, 'studio/index.html'),
      `<!doctype html><!-- studio ${label} -->`,
    )
  }
}

test('validateReleaseTag enforces strict vX.Y.Z SemVer tags and rejects unsafe inputs', () => {
  assert.equal(validateReleaseTag('v2.0.2'), '2.0.2')
  assert.equal(validateReleaseTag('v2.1.0-beta.1'), '2.1.0-beta.1')

  for (const invalid of [
    'pre-release',
    '2.0.2',
    'v2.0',
    '../v2.0.2',
    'v2.0.2/../../etc',
    'v2.0.2;rm -rf /',
  ]) {
    assert.throws(() => validateReleaseTag(invalid), /Invalid/)
  }
})

test('snapshots prune superseded prereleases, cap stable count at 8, and strip studio/', async () => {
  await withTempDir(async (root) => {
    const archive = join(root, 'archive')
    const dist = join(root, 'dist')
    await createFakeDist(dist, true, 'snap')

    // Prerelease before v2.0.2
    await snapshotReleaseDemo({
      distDir: dist,
      archiveDir: archive,
      tag: 'v2.0.2-rc.1',
      commit: '1111111',
      publishedAt: '2026-12-01T00:00:00Z',
    })
    assert.equal(
      await stat(join(archive, 'versions/v2.0.2-rc.1/studio')).catch(
        () => null,
      ),
      null,
    )

    // Publishing 9 stable releases (v2.0.1 .. v2.0.9) prunes v2.0.2-rc.1 and the oldest stable (v2.0.1)
    for (let patch = 1; patch <= 9; patch++) {
      await snapshotReleaseDemo({
        distDir: dist,
        archiveDir: archive,
        tag: `v2.0.${patch}`,
        commit: `commit${patch}`,
        publishedAt: `2026-12-0${patch}T00:00:00Z`,
      })
    }

    // Newer prerelease v2.1.0-alpha.1 is retained because it is > v2.0.9
    const { retained } = await snapshotReleaseDemo({
      distDir: dist,
      archiveDir: archive,
      tag: 'v2.1.0-alpha.1',
      commit: 'alpha1',
      publishedAt: '2026-12-15T00:00:00Z',
    })

    const tags = retained.map((r) => r.tag)
    assert.equal(tags[0], 'v2.1.0-alpha.1')
    assert.equal(tags[1], 'v2.0.9')
    assert.equal(tags.includes('v2.0.2-rc.1'), false)
    assert.equal(tags.includes('v2.0.1'), false)
    assert.equal(tags.filter((t) => !t.includes('-')).length, 8)
    assert.equal(
      await stat(join(archive, 'versions/v2.0.2-rc.1')).catch(() => null),
      null,
    )
    assert.equal(
      await stat(join(archive, 'versions/v2.0.1')).catch(() => null),
      null,
    )

    // Delete v2.0.5 explicitly
    const deleted = await deleteReleaseDemoSnapshot({
      archiveDir: archive,
      tag: 'v2.0.5',
    })
    assert.equal(deleted.removed, true)
    assert.equal(
      await stat(join(archive, 'versions/v2.0.5')).catch(() => null),
      null,
    )
  })
})

test('assemble builds _site with nightly root, evergreen studio, v/<tag> snapshots, versions.json, and .nojekyll', async () => {
  await withTempDir(async (root) => {
    const archive = join(root, 'archive')
    const snapDist = join(root, 'snap-dist')
    const nightlyDist = join(root, 'nightly-dist')
    const siteOut = join(root, '_site')

    await createFakeDist(snapDist, false, 'v2.0.2')
    await createFakeDist(nightlyDist, true, 'nightly')

    await webDemoCommand.execute({
      argv: [
        '--mode',
        'snapshot',
        '--dist',
        snapDist,
        '--archive',
        archive,
        '--tag',
        'v2.0.2',
        '--commit',
        'abc1234',
        '--published-at',
        '2026-12-20T00:00:00Z',
      ],
      stdout: () => {},
    })

    await webDemoCommand.execute({
      argv: [
        '--mode',
        'assemble',
        '--dist',
        nightlyDist,
        '--archive',
        archive,
        '--out',
        siteOut,
        '--version',
        '2.0.3',
        '--commit',
        'a70e634',
        '--published-at',
        '2026-12-30T10:00:00Z',
      ],
      stdout: () => {},
    })

    const manifest = JSON.parse(
      await readFile(join(siteOut, 'versions.json'), 'utf8'),
    )
    assert.equal(manifest.schemaVersion, 1)
    assert.equal(manifest.defaultVersion, 'nightly')
    assert.deepEqual(
      manifest.versions.map((v: { id: string; path: string }) => [
        v.id,
        v.path,
      ]),
      [
        ['nightly', '.'],
        ['v2.0.2', 'v/v2.0.2'],
      ],
    )

    assert.match(await readFile(join(siteOut, 'index.html'), 'utf8'), /nightly/)
    assert.match(
      await readFile(join(siteOut, 'studio/index.html'), 'utf8'),
      /studio nightly/,
    )
    assert.match(
      await readFile(join(siteOut, 'v/v2.0.2/index.html'), 'utf8'),
      /v2\.0\.2/,
    )
    assert.equal(await readFile(join(siteOut, '.nojekyll'), 'utf8'), '')

    // Assemble also succeeds cleanly when no archive exists yet (initial bootstrap)
    const freshSite = join(root, '_site_fresh')
    const freshManifest = await assembleWebDemoSite({
      distDir: nightlyDist,
      outDir: freshSite,
      version: '2.0.3',
      commit: 'a70e634',
    })
    assert.equal(freshManifest.versions.length, 1)
    assert.equal(freshManifest.versions[0].id, 'nightly')
  })
})
