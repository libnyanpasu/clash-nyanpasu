import assert from 'node:assert/strict'
import { realpathSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { runCommand } from '../shared/command.ts'

test('storage recovery forwards the backend arguments and environment to ops', async (t) => {
  // Match the child's physical working directory when macOS aliases /var.
  const cwd = realpathSync(await mkdtemp(join(tmpdir(), 'storage recovery ')))
  t.after(() => rm(cwd, { recursive: true, force: true }))
  const target = 'windows-x86_64'
  const manifest = join(cwd, 'manifests', target + '.json')
  const context = { channel: 'nightly', buildId: '42-1-commit', tag: null }
  await mkdir(join(cwd, 'manifests'))
  await writeFile(manifest, '{}')
  await writeFile(
    join(cwd, 'publication-context.json'),
    JSON.stringify(context),
  )
  await writeFile(
    join(cwd, 'package.json'),
    JSON.stringify({ scripts: { ops: 'node capture.cjs' } }),
  )
  await writeFile(
    join(cwd, 'capture.cjs'),
    `
    const { SOURCEFORGE_CHANNEL, SOURCEFORGE_BUILD_ID, SOURCEFORGE_RELEASE_TAG } = process.env
    require('node:fs').writeFileSync('child.json', JSON.stringify({
      args: process.argv.slice(2),
      context: [SOURCEFORGE_CHANNEL, SOURCEFORGE_BUILD_ID, SOURCEFORGE_RELEASE_TAG],
    }))
    process.exitCode = Number(process.env.CHILD_EXIT)
  `,
  )

  const run = (backend: string, mode: string, code = 0) =>
    runCommand(process.execPath, {
      cwd,
      env: { CHILD_EXIT: String(code) },
      args: [
        fileURLToPath(new URL('./recover-storage.ts', import.meta.url)),
        '--backend',
        backend,
        '--mode',
        mode,
        '--publication-dir',
        cwd,
        '--reports-dir',
        'reports',
        '--target',
        target,
        ...(backend === 'sourceforge'
          ? ['--defer-sourceforge-verification']
          : []),
      ],
    })
  const child = async () =>
    JSON.parse(await readFile(join(cwd, 'child.json'), 'utf8'))
  const upload = await run('sourceforge', 'upload')
  assert.equal(upload.code, 0, upload.stderr.toString())
  assert.deepEqual(await child(), {
    args: [
      'storage',
      'sourceforge-upload',
      manifest,
      join(cwd, 'reports', target, 'sourceforge-report.json'),
    ],
    context: ['nightly', context.buildId, ''],
  })

  for (const mode of ['upload', 'register', 'verify']) {
    const result = await run('telegram', mode)
    assert.equal(result.code, 0, result.stderr.toString())
    assert.deepEqual((await child()).args, [
      'storage',
      'telegram-publish',
      '--publication-dir',
      cwd,
      '--report',
      join('reports', 'telegram-report.json'),
      '--target',
      target,
      ...(mode === 'upload' ? [] : ['--' + mode + '-only']),
    ])
  }
  for (const backend of ['sourceforge', 'telegram']) {
    assert.equal((await run(backend, 'upload', 1)).code, 1)
  }
})
