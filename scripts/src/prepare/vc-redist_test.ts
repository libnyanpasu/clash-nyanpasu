import assert from 'node:assert/strict'
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import * as path from 'node:path'
import { test } from 'node:test'
import type { downloadFile } from './download.ts'
import { resolveVCRedist, VC_REDIST } from './vc-redist.ts'

const BYTES = new TextEncoder().encode('abc')
const HASH = 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'

test('VC++ redist pins an exact Microsoft build for every Windows arch', () => {
  for (const arch of ['x64', 'arm64']) {
    const info = VC_REDIST[arch]
    assert.ok(info, arch)
    assert.match(
      info.downloadURL,
      /^https:\/\/download\.visualstudio\.microsoft\.com\//,
    )
    assert.match(info.downloadURL, new RegExp(`VC_redist\\.${arch}\\.exe$`))
    assert.match(info.sha256, /^[0-9a-f]{64}$/)
    assert.match(info.version, /^14\.\d+\.\d+\.\d+$/)
  }
})

test('VC++ redist installs verified bytes, caches them and rejects a mismatch', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'nyanpasu-vc-redist-'))
  const context = {
    outputDir: path.join(root, 'out'),
    tempRoot: path.join(root, 'temp'),
    arch: 'x64',
  }
  const original = VC_REDIST.x64
  VC_REDIST.x64 = { ...original, sha256: HASH }
  let corrupt = false
  let downloads = 0
  const download: typeof downloadFile = async (url, destination) => {
    assert.deepStrictEqual(url, original.downloadURL)
    downloads++
    await writeFile(destination, corrupt ? new Uint8Array([0]) : BYTES)
    return { size: 3, speed: 1 }
  }
  try {
    const target = path.join(context.outputDir, 'vc_redist.x64.exe')
    assert.deepStrictEqual(
      (await resolveVCRedist(context, undefined, download)).cached,
      false,
    )
    assert.deepStrictEqual(new Uint8Array(await readFile(target)), BYTES)
    assert.deepStrictEqual(
      (await resolveVCRedist(context, undefined, download)).cached,
      true,
    )
    assert.deepStrictEqual(downloads, 1)

    corrupt = true
    await assert.rejects(
      () => resolveVCRedist(context, { force: true }, download),
      { message: /SHA-256 mismatch/ },
    )
    assert.deepStrictEqual(new Uint8Array(await readFile(target)), BYTES)

    // A tampered cache is downloaded again instead of being trusted.
    corrupt = false
    await writeFile(target, 'tampered')
    assert.deepStrictEqual(
      (await resolveVCRedist(context, undefined, download)).cached,
      false,
    )
    assert.deepStrictEqual(new Uint8Array(await readFile(target)), BYTES)
    assert.deepStrictEqual(await readdir(context.tempRoot), [])
  } finally {
    VC_REDIST.x64 = original
    await rm(root, { recursive: true })
  }
})

test('VC++ redist rejects unsupported arches', async () => {
  await assert.rejects(
    () =>
      resolveVCRedist(
        { outputDir: 'x', tempRoot: 'y', arch: 'ia32' },
        undefined,
      ),
    { message: /unsupported VC\+\+ redist arch ia32/ },
  )
})
