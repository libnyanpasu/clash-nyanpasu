import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { getNyanpasuServiceInfo } from './binaries.ts'

test('nyanpasu-service version and asset derive from its Cargo manifest', async () => {
  const workspaceRoot = await mkdtemp(join(tmpdir(), 'nyanpasu-scripts-'))
  const manifestPath = `${workspaceRoot}/backend/nyanpasu-runtime/nyanpasu_service/Cargo.toml`
  await mkdir(manifestPath.replace(/\/Cargo\.toml$/, ''), {
    recursive: true,
  })
  await writeFile(
    manifestPath,
    '[package]\nname = "nyanpasu-service"\nversion = "2.3.4-rc.1"\n',
  )

  try {
    assert.deepStrictEqual(
      await getNyanpasuServiceInfo(workspaceRoot, 'x86_64-pc-windows-msvc'),
      {
        name: 'nyanpasu-service',
        version: 'v2.3.4-rc.1',
        targetFile: 'nyanpasu-service-x86_64-pc-windows-msvc.exe',
        exeFile: 'nyanpasu-service.exe',
        tmpFile: 'nyanpasu-service-v2.3.4-rc.1-x86_64-pc-windows-msvc.zip',
        downloadURL:
          'https://github.com/libnyanpasu/nyanpasu-runtime/releases/download/v2.3.4-rc.1/nyanpasu-service-x86_64-pc-windows-msvc.zip',
      },
    )
  } finally {
    await rm(workspaceRoot, { recursive: true })
  }
})
