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

const android = Buffer.concat([
  elf('/system/bin/linker64'),
  Buffer.from('android'),
])
const linux = Buffer.concat([elf(), Buffer.from('linux')])

async function workspace(
  t: TestContext,
  service: Buffer = android,
  vpnCore: Buffer = linux,
) {
  const root = await mkdtemp(path.join(tmpdir(), 'android-mobile-core-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  await mkdir(path.join(root, 'manifest'))
  await writeFile(
    path.join(root, 'manifest/version.json'),
    '{"latest":{"mihomo":"v9.9.9"}}',
  )
  await mkdir(path.join(root, 'bin'))
  await writeFile(path.join(root, 'bin/nyanpasu-service'), service)

  const downloads: string[] = []
  const options = {
    workspaceRoot: root,
    binDir: path.join(root, 'bin'),
    download: async (url: string, file: string) => {
      downloads.push(url)
      await writeFile(
        file,
        gzipSync(url.includes('-linux-') ? vpnCore : android),
      )
      return { size: 0, speed: 0 }
    },
  }
  const jniLibs = path.join(
    root,
    'backend/mobile/gen/android/app/src/main/jniLibs/arm64-v8a',
  )
  return { options, downloads, jniLibs }
}

test('placeMobileCore writes the three payloads of the app', async (t) => {
  const { options, downloads, jniLibs } = await workspace(t)

  await placeMobileCore(options)
  await placeMobileCore(options)

  const release = 'https://github.com/MetaCubeX/mihomo/releases/download/v9.9.9'
  assert.deepEqual(downloads, [
    `${release}/mihomo-android-arm64-v8-v9.9.9.gz`,
    `${release}/mihomo-linux-arm64-v9.9.9.gz`,
  ])
  assert.deepEqual((await readdir(jniLibs)).sort(), [
    'libmihomo.so',
    'libmihomo_vpn.so',
    'libnyanpasu_service.so',
  ])
  const read = (name: string) => readFile(path.join(jniLibs, name))
  assert.deepEqual(await read('libmihomo.so'), android)
  assert.deepEqual(await read('libmihomo_vpn.so'), linux)
  assert.deepEqual(await read('libnyanpasu_service.so'), android)
})

test('placeMobileCore refuses binaries Android cannot run', async (t) => {
  const glibc = elf('/lib/ld-linux-aarch64.so.1')
  for (const [service, vpnCore, message] of [
    [linux, linux, /nyanpasu-service is not an Android binary/],
    [android, glibc, /mihomo for VPN mode is not an Android binary/],
  ] as const) {
    const { options, jniLibs } = await workspace(t, service, vpnCore)

    await assert.rejects(placeMobileCore(options), message)

    await assert.rejects(readdir(jniLibs), { code: 'ENOENT' })
  }
})
