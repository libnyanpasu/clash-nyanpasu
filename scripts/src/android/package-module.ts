/**
 * Packages the KernelSU module: the sources in `android/kernelsu`, a prebuilt Android
 * `nyanpasu-service`, the mihomo core and geodata.
 */

import { mkdir, readdir, readFile, rename } from 'node:fs/promises'
import path from 'node:path'
import AdmZip from 'adm-zip'
import { downloadFile, gunzipFile } from '../prepare/download.ts'
import { defineCommand, runCliCommand } from '../shared/cli.ts'
import { pathExists } from '../shared/path-exists.ts'
import { WORKSPACE_ROOT } from '../shared/repo-paths.ts'

const ELF_CLASS_64 = 2
const ELF_LITTLE_ENDIAN = 1
const EM_AARCH64 = 183
const PT_INTERP = 3
const ANDROID_INTERPRETER = '/system/bin/linker64'

const GEODATA_FILES = ['Country.mmdb', 'geoip.dat', 'geosite.dat']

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

/** `major * 1000000 + minor * 1000 + patch`; a pre-release suffix is ignored. */
export function versionCode(version: string): number {
  const match = /^(\d+)\.(\d+)\.(\d+)(?:[-+].*)?$/.exec(version)
  const [major, minor, patch] = (match?.slice(1) ?? []).map(Number)
  if (!match || major! > 2000 || minor! > 999 || patch! > 999) {
    throw new Error(`cannot derive a versionCode from version "${version}"`)
  }
  return major! * 1_000_000 + minor! * 1000 + patch!
}

/** Where the runtime's release build leaves the Android binaries. */
export const DEFAULT_BIN_DIR = path.join(
  WORKSPACE_ROOT,
  'backend/nyanpasu-runtime/target/aarch64-linux-android/release',
)

export async function readService(binDir: string): Promise<Buffer> {
  const service = await readFile(path.join(binDir, 'nyanpasu-service'))
  verifyAndroidElf(service, 'nyanpasu-service')
  return service
}

/** The official mihomo release for `target`, at the version the manifest pins. */
export async function fetchCore(
  workspaceRoot: string,
  download: typeof downloadFile,
  target: 'android-arm64-v8' | 'linux-arm64' = 'android-arm64-v8',
): Promise<Buffer> {
  const manifest = JSON.parse(
    await readFile(path.join(workspaceRoot, 'manifest/version.json'), 'utf8'),
  ) as { latest: { mihomo: string } }
  const version = manifest.latest.mihomo
  // Not in the manifest's `arch_template`, which lists desktop sidecar hosts only.
  const asset = `mihomo-${target}-${version}.gz`
  const cacheDir = path.join(
    workspaceRoot,
    'node_modules/.verge/android-module',
  )
  const archive = path.join(cacheDir, asset)
  await mkdir(cacheDir, { recursive: true })
  if (!(await pathExists(archive))) {
    await download(
      `https://github.com/MetaCubeX/mihomo/releases/download/${version}/${asset}`,
      `${archive}.part`,
    )
    await rename(`${archive}.part`, archive)
  }
  const core = archive.slice(0, -'.gz'.length)
  await gunzipFile(archive, core)
  return readFile(core)
}

export interface PackageOptions {
  workspaceRoot: string
  binDir: string
  /** Defaults to `dist/nyanpasu-kernelsu-<version>.zip`. */
  out?: string
  download?: typeof downloadFile
}

export async function packageModule({
  workspaceRoot,
  binDir,
  out,
  download = downloadFile,
}: PackageOptions): Promise<string> {
  const zip = new AdmZip()
  const add = (name: string, data: Buffer, mode = 0o644) =>
    zip.addFile(name, data, '', mode)

  const { version } = JSON.parse(
    await readFile(path.join(workspaceRoot, 'package.json'), 'utf8'),
  ) as { version: string }
  const sourceDir = path.join(workspaceRoot, 'android/kernelsu')
  for (const name of await readdir(sourceDir)) {
    let data = await readFile(path.join(sourceDir, name))
    if (name === 'module.prop') {
      data = Buffer.from(
        data
          .toString('utf8')
          .replace(/^version=.*$/m, `version=${version}`)
          .replace(/^versionCode=.*$/m, `versionCode=${versionCode(version)}`),
      )
    }
    add(name, data, name.endsWith('.sh') ? 0o755 : 0o644)
  }

  add('bin/nyanpasu-service', await readService(binDir), 0o755)

  // The daemon takes both the core and its geodata from this directory.
  for (const name of GEODATA_FILES) {
    const file = path.join(workspaceRoot, 'backend/tauri/resources', name)
    add(`core/${name}`, await readFile(file))
  }

  const core = await fetchCore(workspaceRoot, download)
  // Third-party release asset, which may be statically linked.
  verifyAndroidElf(core, 'mihomo', { allowStatic: true })
  add('core/mihomo', core, 0o755)

  const outFile =
    out ?? path.join(workspaceRoot, 'dist', `nyanpasu-kernelsu-${version}.zip`)
  await mkdir(path.dirname(outFile), { recursive: true })
  await zip.writeZipPromise(outFile)
  return outFile
}

export const packageModuleCommand = defineCommand({
  name: 'pnpm run ops release android-module',
  summary: 'Package the KernelSU module from prebuilt Android binaries',
  options: {
    'bin-dir': {
      type: 'string',
      default: DEFAULT_BIN_DIR,
      placeholder: 'dir',
      description: 'Directory holding nyanpasu-service',
    },
    out: {
      type: 'string',
      placeholder: 'file',
      description: 'Output zip (default: dist/nyanpasu-kernelsu-<version>.zip)',
    },
  },
  async run({ options, stdout }) {
    const file = await packageModule({
      workspaceRoot: WORKSPACE_ROOT,
      binDir: path.resolve(options['bin-dir']),
      out: options.out ? path.resolve(options.out) : undefined,
    })
    stdout(`Wrote ${file}`)
  },
})

if (import.meta.main) {
  await runCliCommand(packageModuleCommand)
}
