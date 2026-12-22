import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { gzipSync } from 'node:zlib'
import AdmZip from 'adm-zip'
import {
  packageModule,
  verifyAndroidElf,
  versionCode,
} from './package-module.ts'

/** A header-only ELF, with a `PT_INTERP` segment when an interpreter is given. */
function elf(interpreter?: string, machine = 183): Buffer {
  const text = interpreter ? Buffer.from(`${interpreter}\0`) : Buffer.alloc(0)
  const header = Buffer.alloc(64 + 56)
  header.write('\x7fELF', 'latin1')
  header[4] = 2
  header[5] = 1
  header.writeUInt16LE(machine, 18)
  header.writeBigUInt64LE(64n, 32)
  header.writeUInt16LE(56, 54)
  header.writeUInt16LE(1, 56)
  header.writeUInt32LE(interpreter ? 3 : 1, 64)
  header.writeBigUInt64LE(BigInt(header.length), 64 + 8)
  header.writeBigUInt64LE(BigInt(text.length), 64 + 32)
  return Buffer.concat([header, text])
}

test('verifyAndroidElf accepts only binaries Android can load', () => {
  verifyAndroidElf(elf('/system/bin/linker64'), 'server')
  verifyAndroidElf(elf(), 'mihomo', { allowStatic: true })
  assert.throws(() => verifyAndroidElf(elf(), 'server'), /statically linked/)
  for (const interpreter of [
    '/lib/ld-musl-aarch64.so.1',
    '/lib/ld-linux-aarch64.so.1',
  ]) {
    assert.throws(
      () => verifyAndroidElf(elf(interpreter), 'server'),
      /not an Android binary/,
    )
  }
  assert.throws(
    () => verifyAndroidElf(elf('/system/bin/linker64', 62), 'server'),
    /not an aarch64 ELF/,
  )
  assert.throws(
    () => verifyAndroidElf(Buffer.from('#!/bin/sh\n'), 'server'),
    /not an aarch64 ELF/,
  )
})

test('versionCode grows with the version', () => {
  assert.equal(versionCode('2.0.1'), 2_000_001)
  assert.equal(versionCode('2.1.0-alpha.1'), 2_001_000)
  assert.ok(versionCode('10.0.0') > versionCode('9.999.999'))
  assert.throws(() => versionCode('2.0'), /versionCode/)
  assert.throws(() => versionCode('2.1000.0'), /versionCode/)
})

test('packageModule writes the module zip from its inputs', async (t) => {
  const root = await mkdtemp(path.join(tmpdir(), 'android-module-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const write = async (file: string, data: string | Buffer) => {
    await mkdir(path.dirname(path.join(root, file)), { recursive: true })
    await writeFile(path.join(root, file), data)
  }
  const binary = elf('/system/bin/linker64')
  await write('package.json', '{"version":"2.3.4"}')
  await write('manifest/version.json', '{"latest":{"mihomo":"v9.9.9"}}')
  await write(
    'android/kernelsu/module.prop',
    'id=nyanpasu\nversion=0.0.0\nversionCode=0\n',
  )
  await write('android/kernelsu/service.sh', '#!/system/bin/sh\n')
  await write('bin/nyanpasu-service', binary)
  for (const name of ['Country.mmdb', 'geoip.dat', 'geosite.dat']) {
    await write(`backend/tauri/resources/${name}`, name)
  }

  const downloads: string[] = []
  const options = {
    workspaceRoot: root,
    binDir: path.join(root, 'bin'),
    download: async (url: string, file: string) => {
      downloads.push(url)
      await writeFile(file, gzipSync(binary))
      return { size: 0, speed: 0 }
    },
  }

  const file = await packageModule(options)
  await packageModule(options)

  assert.equal(file, path.join(root, 'dist/nyanpasu-kernelsu-2.3.4.zip'))
  assert.deepEqual(downloads, [
    'https://github.com/MetaCubeX/mihomo/releases/download/v9.9.9/mihomo-android-arm64-v8-v9.9.9.gz',
  ])
  const zip = new AdmZip(await readFile(file))
  const modes = Object.fromEntries(
    zip
      .getEntries()
      .map((entry) => [entry.entryName, (entry.attr >>> 16) & 0o777]),
  )
  assert.deepEqual(modes, {
    'module.prop': 0o644,
    'service.sh': 0o755,
    'bin/nyanpasu-service': 0o755,
    'core/Country.mmdb': 0o644,
    'core/geoip.dat': 0o644,
    'core/geosite.dat': 0o644,
    'core/mihomo': 0o755,
  })
  assert.equal(
    zip.readAsText('module.prop'),
    'id=nyanpasu\nversion=2.3.4\nversionCode=2003004\n',
  )
})
