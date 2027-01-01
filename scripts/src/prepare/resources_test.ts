import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { resolveSidecar } from './resources.ts'

test('the service sidecar still uses its independent version stamp', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'service-stamp-'))
  try {
    const info = {
      name: 'nyanpasu-service',
      targetFile: 'service.exe',
      tmpFile: 'service.zip',
      exeFile: 'service.exe',
      version: 'v3.0.0',
      downloadURL: 'https://invalid.invalid',
    }
    await writeFile(join(dir, info.targetFile), 'service')
    await writeFile(join(dir, info.targetFile + '.version'), info.version)
    const result = await resolveSidecar(
      {
        sidecarDir: dir,
        resourcesDir: dir,
        tempRoot: dir,
        platform: 'win32',
        arch: 'x64',
      },
      info,
    )
    assert.equal(result.cached, true)
    assert.equal(result.version, info.version)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
