/** The mihomo build that Android runs, and the check that Android can load a binary. */

import { mkdir, readFile, rename } from 'node:fs/promises'
import path from 'node:path'
import { promisify } from 'node:util'
import { gunzip } from 'node:zlib'
import type { downloadFile } from '../prepare/download.ts'
import { pathExists } from '../shared/path-exists.ts'

const ELF_CLASS_64 = 2
const ELF_LITTLE_ENDIAN = 1
const EM_AARCH64 = 183
const PT_INTERP = 3
const ANDROID_INTERPRETER = '/system/bin/linker64'

/** Throws unless the file is an aarch64 ELF that Android can load. */
export function verifyAndroidElf(
  bytes: Buffer,
  name: string,
  { allowStatic = false } = {},
): void {
  if (
    bytes.length < 64 ||
    bytes.toString('latin1', 0, 4) !== '\x7fELF' ||
    bytes[4] !== ELF_CLASS_64 ||
    bytes[5] !== ELF_LITTLE_ENDIAN ||
    bytes.readUInt16LE(18) !== EM_AARCH64
  ) {
    throw new Error(`${name} is not an aarch64 ELF executable`)
  }
  const headers = Number(bytes.readBigUInt64LE(32))
  const headerSize = bytes.readUInt16LE(54)
  for (let index = 0; index < bytes.readUInt16LE(56); index++) {
    const header = headers + index * headerSize
    if (bytes.readUInt32LE(header) !== PT_INTERP) continue
    const offset = Number(bytes.readBigUInt64LE(header + 8))
    const size = Number(bytes.readBigUInt64LE(header + 32))
    // The segment includes the terminating NUL.
    const interpreter = bytes.toString('utf8', offset, offset + size - 1)
    if (interpreter !== ANDROID_INTERPRETER) {
      throw new Error(
        `${name} is not an Android binary: its interpreter is ${interpreter}`,
      )
    }
    return
  }
  if (!allowStatic) {
    throw new Error(
      `${name} is not an Android binary: it has no interpreter (statically linked)`,
    )
  }
}

export async function fetchCore(
  workspaceRoot: string,
  download: typeof downloadFile,
): Promise<Buffer> {
  const manifest = JSON.parse(
    await readFile(path.join(workspaceRoot, 'manifest/version.json'), 'utf8'),
  ) as { latest: { mihomo: string } }
  const version = manifest.latest.mihomo
  // Not in the manifest's `arch_template`, which lists desktop sidecar hosts only.
  const asset = `mihomo-android-arm64-v8-${version}.gz`
  const cacheDir = path.join(workspaceRoot, 'node_modules/.verge/android')
  const archive = path.join(cacheDir, asset)
  await mkdir(cacheDir, { recursive: true })
  if (!(await pathExists(archive))) {
    await download(
      `https://github.com/MetaCubeX/mihomo/releases/download/${version}/${asset}`,
      `${archive}.part`,
    )
    await rename(`${archive}.part`, archive)
  }
  return promisify(gunzip)(await readFile(archive))
}
