import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { parse } from 'nyan-builtin-yaml'
import { CENTRAL_PUBLICATION_TARGETS } from '../artifacts/central-publication.ts'
import { WORKSPACE_ROOT } from '../shared/repo-paths.ts'
import {
  obsoleteAssets,
  releaseFiles,
  verifyNightly,
} from './publish-assets.ts'

test('only retire previously uploaded managed IDs, preserving starter, current and unrelated assets', () => {
  const old = {
    id: 1,
    name: 'Clash.Nyanpasu_2.1.0-alpha+85c4d8a_x64.dmg',
    state: 'uploaded',
    size: 23,
    digest: 'sha256:old',
  }
  const current = {
    ...old,
    id: 2,
    name: 'Clash.Nyanpasu_2.1.0-alpha+abcdef0_x64.dmg',
  }
  const previous = [
    old,
    current,
    {
      ...old,
      id: 3,
      state: 'starter',
      name: 'Clash.Nyanpasu_2.0.0-alpha+0c939eb_aarch64.dmg',
    },
    { ...old, id: 4, name: 'Clash.Nyanpasu_custom.dmg' },
    { ...old, id: 5, name: 'latest.json' },
  ]
  assert.deepEqual(obsoleteAssets(previous, [current], []), [old])
})

test('preflight binds all target reports and the two symbol archives before checking signatures', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'publish-assets-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const artifacts = join(root, 'artifacts')
  const commit = 'a'.repeat(40)
  await mkdir(join(root, 'manifests'))
  const directories = [
    'windows-x86_64-installer',
    'windows-aarch64-portable',
    'linux-x86_64-appimage',
    'linux-aarch64-rpm',
    'macOS-amd64',
    'macOS-aarch64',
    'windows-x86_64-symbols',
    'windows-aarch64-symbols',
  ]
  for (const [index, directory] of directories.entries()) {
    const dir = join(artifacts, 'Clash.Nyanpasu-' + directory)
    await mkdir(dir, { recursive: true })
    const name = directory.endsWith('-symbols')
      ? 'Clash.Nyanpasu_aaaaaaaaa_' +
        directory.replace('-symbols', '_symbols.7z')
      : index === 0
        ? 'Clash.Nyanpasu_x64-updater.zip'
        : directory
    await writeFile(join(dir, name), 'package')
  }
  const buildId = `123-1-${commit}`
  const files = await releaseFiles(artifacts, buildId)
  for (const [index, target] of CENTRAL_PUBLICATION_TARGETS.entries()) {
    const file = files.find((entry) =>
      entry.directory.endsWith(directories[index]),
    )!
    await writeFile(
      join(root, 'manifests', target + '.json'),
      JSON.stringify({
        channel: 'nightly',
        target,
        buildId: `123-1-${commit}-${target}`,
        artifacts: [
          {
            fileName: file.name,
            fileSize: file.size,
            sha256: file.digest.slice(7),
          },
        ],
      }),
    )
  }

  await assert.rejects(
    verifyNightly(files, root, commit, '123', buildId),
    /Missing signature/,
  )
  await assert.rejects(
    verifyNightly(files, root, commit, '124', buildId),
    /Wrong build identity/,
  )
  await assert.rejects(
    verifyNightly(
      files.filter((file) => !file.name.endsWith('.7z')),
      root,
      commit,
      '123',
      buildId,
    ),
    /Missing Clash/,
  )
  const changed = files.map((file) => ({ ...file, digest: 'sha256:different' }))
  await assert.rejects(
    verifyNightly(changed, root, commit, '123', buildId),
    /Inventory mismatch/,
  )

  await writeFile(
    join(
      artifacts,
      'Clash.Nyanpasu-windows-aarch64-symbols',
      'Clash.Nyanpasu_x64-updater.zip',
    ),
    'conflict',
  )
  await assert.rejects(releaseFiles(artifacts), /Duplicate release asset/)
})

test('nightly gates mirrors and notifications on publication and cleanup on updater success', async () => {
  const workflow = await readFile(
    join(WORKSPACE_ROOT, '.github/workflows/target-dev-build.yaml'),
    'utf8',
  )
  const { jobs, concurrency } = parse(workflow)
  assert.deepEqual(concurrency, {
    group: 'dev-build',
    'cancel-in-progress': false,
  })
  assert.deepEqual(jobs.upload_release_assets.needs, ['publish_storage'])
  assert.deepEqual(jobs.update_tag.needs, ['upload_release_assets'])
  for (const job of [
    'updater',
    'publish_homebrew_tap_nightly',
    'publish_linux_repo_nightly',
    'publish_sourceforge',
    'telegram',
    'notify_telegram',
  ]) {
    assert.ok(jobs[job].needs.includes('update_tag'), job)
  }
  assert.deepEqual(jobs.retire_obsolete_assets.needs, [
    'upload_release_assets',
    'updater',
  ])
})
