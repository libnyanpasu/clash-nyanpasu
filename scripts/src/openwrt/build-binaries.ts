/**
 * Builds stripped zero-AES musl binaries for OpenWrt / ImmortalWrt (`x86_64` or `aarch64`),
 * verifies zero hardware AES instructions via `objdump` in binaries that link no
 * runtime-dispatched AES code, and writes a SHA-256 manifest.
 */

import { createHash } from 'node:crypto'
import { copyFile, mkdir, readFile, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { runCommand } from '../shared/command.ts'
import { WORKSPACE_ROOT } from '../shared/repo-paths.ts'
import { MUSL_BINARY_TARGETS, type MuslArch } from './matrix.ts'

export const AES_INSN_PATTERN =
  /\b(?:vaes(?:enc|dec|imc|keygenassist)?|aes(?:enc|dec|imc|keygenassist)|aese|aesd|aesmc)\b/m

export function resolveObjdumpCommand(
  arch: MuslArch,
  hostArch: NodeJS.Architecture = process.arch,
): string {
  if (arch === 'aarch64') {
    return hostArch === 'arm64' ? 'objdump' : 'aarch64-linux-gnu-objdump'
  }
  return 'objdump'
}

function parseArgs(argv: string[]): { arch: MuslArch; outDir: string } {
  let arch: MuslArch = 'x86_64'
  let outDir = path.join(WORKSPACE_ROOT, 'dist', 'openwrt-prebuilt')
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--arch' && argv[i + 1]) {
      const value = argv[++i]
      if (value !== 'x86_64' && value !== 'aarch64') {
        throw new Error(
          `Unsupported --arch "${value}" (expected x86_64 or aarch64)`,
        )
      }
      arch = value
    } else if (argv[i] === '--out-dir' && argv[i + 1]) {
      outDir = path.resolve(argv[++i])
    }
  }
  return { arch, outDir: path.join(outDir, arch) }
}

async function verifyZeroAesInstructions(
  binaryPath: string,
  arch: MuslArch,
): Promise<void> {
  const objdump = resolveObjdumpCommand(arch)
  const result = await runCommand(objdump, {
    cwd: WORKSPACE_ROOT,
    args: ['-d', binaryPath],
  })
  if (result.code !== 0) {
    throw new Error(
      `${objdump} failed on ${binaryPath}: ${result.stderr.toString('utf8')}`,
    )
  }
  const disasm = result.stdout.toString('utf8')
  if (AES_INSN_PATTERN.test(disasm)) {
    throw new Error(
      `Hardware AES instructions detected in ${binaryPath}; refusing OpenWrt artifact`,
    )
  }
}

async function sha256File(filePath: string): Promise<string> {
  const bytes = await readFile(filePath)
  return createHash('sha256').update(bytes).digest('hex')
}

async function main() {
  const { arch, outDir } = parseArgs(process.argv.slice(2))
  const spec = MUSL_BINARY_TARGETS[arch]
  await mkdir(outDir, { recursive: true })

  const backendManifest = path.join(WORKSPACE_ROOT, 'backend', 'Cargo.toml')
  const env: Record<string, string> = {
    RUSTFLAGS: [process.env.RUSTFLAGS, spec.rustflags]
      .filter(Boolean)
      .join(' '),
  }

  const manifestLines: string[] = []
  for (const bin of spec.binaries) {
    const args = [
      'build',
      '--manifest-path',
      backendManifest,
      '--release',
      '--target',
      spec.rustTarget,
      '-p',
      bin.packageName,
      '--bin',
      bin.binName,
    ]
    if (bin.noDefaultFeatures) {
      args.push('--no-default-features')
    }
    const build = await runCommand('cargo', {
      cwd: WORKSPACE_ROOT,
      args,
      env,
      stdout: 'inherit',
      stderr: 'inherit',
    })
    if (build.code !== 0) {
      throw new Error(`Failed to build ${bin.binName} for ${spec.rustTarget}`)
    }
    const builtPath = path.join(
      WORKSPACE_ROOT,
      'backend',
      'target',
      spec.rustTarget,
      'release',
      bin.binName,
    )
    const destPath = path.join(outDir, bin.binName)
    await copyFile(builtPath, destPath)

    if (!bin.linksRuntimeDispatchedAes) {
      await verifyZeroAesInstructions(destPath, arch)
    }

    const size = (await stat(destPath)).size
    const digest = await sha256File(destPath)
    manifestLines.push(`${digest}  ${bin.binName}  # ${size} bytes`)
    console.log(
      `[openwrt-bin] ${arch}/${bin.binName}: ${(size / 1048576).toFixed(2)} MiB (${digest.slice(0, 12)})`,
    )
  }

  await writeFile(
    path.join(outDir, 'SHA256SUMS'),
    `${manifestLines.join('\n')}\n`,
    'utf8',
  )
}

if (import.meta.main) {
  await main()
}
