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
import path from 'node:path'
import { test, type TestContext } from 'node:test'
import { gzipSync } from 'node:zlib'
import { elf } from './fake-elf.ts'
import { placeMobileCore } from './mobile-core.ts'

async function workspace(t: TestContext, core: Buffer) {
  const root = await mkdtemp(path.join(tmpdir(), 'android-mobile-core-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  await mkdir(path.join(root, 'manifest'))
  await writeFile(
    path.join(root, 'manifest/version.json'),
    '{"latest":{"mihomo":"v9.9.9"}}',
  )

  const downloads: string[] = []
  const download = async (url: string, file: string) => {
    downloads.push(url)
    await writeFile(file, gzipSync(core))
    return { size: 0, speed: 0 }
  }
  return { root, downloads, download }
}

test('placeMobileCore downloads the core once and writes it', async (t) => {
  const core = elf('/system/bin/linker64')
  const { root, downloads, download } = await workspace(t, core)

  await placeMobileCore(root, download)
  const file = await placeMobileCore(root, download)

  assert.deepEqual(downloads, [
    'https://github.com/MetaCubeX/mihomo/releases/download/v9.9.9/mihomo-android-arm64-v8-v9.9.9.gz',
  ])
  assert.equal(
    file,
    path.join(
      root,
      'backend/mobile/gen/android/app/src/main/jniLibs/arm64-v8a/libmihomo.so',
    ),
  )
  assert.deepEqual(await readFile(file), core)
})

test('placeMobileCore refuses a core Android cannot run', async (t) => {
  const { root, download } = await workspace(
    t,
    elf('/lib/ld-linux-aarch64.so.1'),
  )

  await assert.rejects(
    placeMobileCore(root, download),
    /mihomo is not an Android binary/,
  )

  await assert.rejects(readdir(path.join(root, 'backend')), { code: 'ENOENT' })
})
