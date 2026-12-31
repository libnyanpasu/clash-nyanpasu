import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import * as path from 'node:path'
import { test } from 'node:test'
import {
  cacheInstallerFile,
  installerAssets,
  installerChecksum,
} from './installer.ts'

test('installer selects the stub by target and the bundler by host', () => {
  assert.deepEqual(installerAssets('arm64', 'win32', 'x64'), {
    target: 'aarch64-pc-windows-msvc',
    stub: 'nyanpasu-installer-aarch64-pc-windows-msvc.exe',
    bundler: 'nyanpasu-bundler-x86_64-pc-windows-msvc.exe',
  })
  assert.deepEqual(installerAssets('x64', 'linux', 'x64'), {
    target: 'x86_64-pc-windows-msvc',
    stub: 'nyanpasu-installer-x86_64-pc-windows-msvc.exe',
    bundler: 'nyanpasu-bundler-x86_64-unknown-linux-gnu',
  })
  assert.throws(() => installerAssets('ia32', 'win32', 'x64'), /architecture/)
  assert.throws(() => installerAssets('x64', 'darwin', 'arm64'), /bundler/)
})

test('SHA256SUMS must name each requested asset exactly once', () => {
  const digest = 'a'.repeat(64)
  const line = `${digest}  stub.exe`
  assert.equal(installerChecksum(`other\r\n${line}\r\n`, 'stub.exe'), digest)
  for (const sums of ['', line + '.bak', line.slice(1), `${line}\n${line}`]) {
    assert.throws(
      () => installerChecksum(sums, 'stub.exe'),
      /SHA256SUMS.*stub.exe/,
    )
  }
})

test('cache verifies existing bytes and never replaces good files with a bad download', async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), 'installer-test-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const output = path.join(dir, 'stub.exe')
  const digest = createHash('sha256').update('stub').digest('hex')
  let downloads = 0
  let bytes = 'stub'
  const prepare = (force = false) =>
    cacheInstallerFile(
      output,
      'https://example.org/stub.exe',
      digest,
      { force },
      async (_, file) => {
        downloads++
        await writeFile(file, bytes)
        return { size: bytes.length }
      },
    )

  assert.equal(await prepare(), false)
  assert.equal(await prepare(), true)
  assert.equal(downloads, 1)
  await writeFile(output, 'tampered')
  assert.equal(await prepare(), false)
  bytes = 'corrupt'
  await assert.rejects(prepare(true), /stub.exe SHA-256 mismatch/)
  assert.equal(await readFile(output, 'utf8'), 'stub')
  assert.deepEqual(await readdir(dir), ['stub.exe'])
})
