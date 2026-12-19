import { copyFile, mkdir, mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import * as path from 'node:path'
import { pathExists } from '../shared/path-exists.ts'
import { downloadFile } from './download.ts'
import type { ResolveInfo, ResolveOptions } from './types.ts'

/**
 * Microsoft Visual C++ Redistributable embedded in the Windows NSIS installer.
 *
 * nyanpasu-service, clash-rs and meow link the dynamic CRT (VCRUNTIME140.dll,
 * MSVCP140.dll). A clean Windows install does not ship it, so without the
 * runtime every service probe pops a modal "system error" dialog and the
 * service never starts. The installer runs it only when the runtime is missing
 * or older than this build (see the VCRedist section in
 * backend/tauri/templates/installer.nsi).
 *
 * Pinned to an exact build: the `aka.ms/vc14` links move with every release.
 * To update, download the latest `https://aka.ms/vc14/vc_redist.<arch>.exe`,
 * follow its redirect and copy the final URL and SHA-256 here.
 */
export const VC_REDIST: Record<
  string,
  { version: string; downloadURL: string; sha256: string }
> = {
  x64: {
    version: '14.52.37025.0',
    downloadURL:
      'https://download.visualstudio.microsoft.com/download/pr/abe25094-a33b-4d5d-8ada-f9e2e1bdd7a0/7ACA0477C32519E54D888102ECF02495C8C05F83D61858A73BF75958DDC29835/VC_redist.x64.exe',
    sha256: '7aca0477c32519e54d888102ecf02495c8c05f83d61858a73bf75958ddc29835',
  },
  arm64: {
    version: '14.52.37025.0',
    downloadURL:
      'https://download.visualstudio.microsoft.com/download/pr/abe25094-a33b-4d5d-8ada-f9e2e1bdd7a0/D7396DB95BE3A5F0BC93E02BD915C856081DD5FED9F231A7065F26C57F60ADAC/VC_redist.arm64.exe',
    sha256: 'd7396db95be3a5f0bc93e02bd915c856081dd5fed9f231a7065f26c57f60adac',
  },
}

export function vcRedistFileName(arch: string): string {
  return `vc_redist.${arch}.exe`
}

async function sha256Hex(file: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new Uint8Array(await readFile(file)),
  )
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('')
}

/** Downloads the pinned redistributable into `outputDir` and verifies its hash. */
export async function resolveVCRedist(
  context: { outputDir: string; tempRoot: string; arch: string },
  options?: ResolveOptions,
  download = downloadFile,
): Promise<ResolveInfo> {
  const info = VC_REDIST[context.arch]
  if (!info) throw new Error(`unsupported VC++ redist arch ${context.arch}`)
  const file = vcRedistFileName(context.arch)
  const targetPath = path.join(context.outputDir, file)

  if (
    !options?.force &&
    (await pathExists(targetPath)) &&
    (await sha256Hex(targetPath)) === info.sha256
  ) {
    return {
      file,
      version: info.version,
      size: (await stat(targetPath)).size,
      cached: true,
    }
  }

  await mkdir(context.tempRoot, { recursive: true })
  const tempDir = await mkdtemp(path.join(context.tempRoot, 'vc-redist-'))
  try {
    const tempFile = path.join(tempDir, file)
    const { size, speed } = await download(
      info.downloadURL,
      tempFile,
      (progress) =>
        options?.onProgress?.({ ...progress, version: info.version }),
    )
    const actual = await sha256Hex(tempFile)
    if (actual !== info.sha256) {
      throw new Error(`VC++ redist SHA-256 mismatch: ${actual}`)
    }
    await mkdir(context.outputDir, { recursive: true })
    await copyFile(tempFile, targetPath)
    return { file, version: info.version, size, speed, cached: false }
  } finally {
    await rm(tempDir, { recursive: true })
  }
}
