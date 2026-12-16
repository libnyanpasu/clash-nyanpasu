import { readdirSync } from 'node:fs'
import {
  chmod,
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
  rename,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises'
import * as path from 'node:path'
import AdmZip from 'adm-zip'
import { runCommand } from '../shared/command.ts'
import { pathExists } from '../shared/path-exists.ts'
import {
  downloadFile,
  extractTarGz,
  extractZip,
  gunzipFile,
  type DebugLog,
} from './download.ts'
import {
  verifyEnableLoopbackChecksum,
  type EnableLoopbackAsset,
  type EnableLoopbackInfo,
} from './enable-loopback.ts'
import { normalizeArch, normalizePlatform } from './platform.ts'
import type {
  BinInfo,
  DownloadProgress,
  ResolveInfo,
  ResolveOptions,
} from './types.ts'

export interface ResourceResolverOptions {
  resourcesDir: string
  sidecarDir: string
  tempRoot: string
  platform: string
  arch: string
  debugLog?: DebugLog
  warnLog?: DebugLog
  runMeowVersion?: (executablePath: string) => Promise<string>
}

export async function resolveResource(
  context: ResourceResolverOptions,
  binInfo: { file: string; downloadURL: string; version?: string },
  options?: ResolveOptions,
): Promise<ResolveInfo> {
  const { file, downloadURL, version } = binInfo
  const targetPath = path.join(context.resourcesDir, file)
  const debugLog = context.debugLog ?? (() => {})

  if (!options?.force && (await pathExists(targetPath))) {
    return {
      file,
      version,
      size: (await stat(targetPath)).size,
      cached: true,
    }
  }

  await mkdir(context.resourcesDir, { recursive: true })
  const { size, speed } = await downloadFile(
    downloadURL,
    targetPath,
    (progress) => options?.onProgress?.({ ...progress, version }),
    debugLog,
  )
  debugLog(`resolve ${file} finished`)
  return { file, version, size, speed, cached: false }
}

async function readVersionStamp(stampPath: string): Promise<string | null> {
  try {
    return (await readFile(stampPath, 'utf8')).trim()
  } catch {
    return null
  }
}

export async function resolveEnableLoopback(
  context: ResourceResolverOptions,
  info: Promise<EnableLoopbackInfo> | EnableLoopbackInfo,
  options?: ResolveOptions,
  download = downloadFile,
): Promise<ResolveInfo> {
  const resolved = await info
  return resolveEnableLoopbackAsset(
    context,
    resolved.version,
    resolved,
    'enableLoopback.exe',
    options,
    download,
  )
}

/** Windows builds before Windows 11 24H1 load it beside enableLoopback.exe. */
export async function resolveEnableLoopbackBootstrapper(
  context: ResourceResolverOptions,
  info: Promise<EnableLoopbackInfo> | EnableLoopbackInfo,
  options?: ResolveOptions,
  download = downloadFile,
): Promise<ResolveInfo> {
  const resolved = await info
  return resolveEnableLoopbackAsset(
    context,
    resolved.version,
    resolved.bootstrapper,
    'Microsoft.WindowsAppRuntime.Bootstrap.dll',
    options,
    download,
  )
}

async function resolveEnableLoopbackAsset(
  context: ResourceResolverOptions,
  version: string,
  { assetName, downloadURL, checksumURL }: EnableLoopbackAsset,
  file: string,
  options: ResolveOptions | undefined,
  download: typeof downloadFile,
): Promise<ResolveInfo> {
  const targetPath = path.join(context.resourcesDir, file)
  const stampPath = `${targetPath}.version`
  const stamp = `${version}/${assetName}`
  await mkdir(context.tempRoot, { recursive: true })
  const tempDir = await mkdtemp(path.join(context.tempRoot, 'enable-loopback-'))
  try {
    const checksumPath = path.join(tempDir, `${assetName}.sha256`)
    await download(checksumURL, checksumPath, undefined, context.debugLog)
    const checksum = await readFile(checksumPath, 'utf8')
    if (
      !options?.force &&
      (await readVersionStamp(stampPath)) === stamp &&
      (await pathExists(targetPath))
    ) {
      await verifyEnableLoopbackChecksum(
        new Uint8Array(await readFile(targetPath)),
        checksum,
        assetName,
      )
      return {
        file,
        version,
        size: (await stat(targetPath)).size,
        cached: true,
      }
    }
    const tempFile = path.join(tempDir, assetName)
    const { size, speed } = await download(
      downloadURL,
      tempFile,
      (progress) => options?.onProgress?.({ ...progress, version }),
      context.debugLog,
    )
    await verifyEnableLoopbackChecksum(
      new Uint8Array(await readFile(tempFile)),
      checksum,
      assetName,
    )
    await mkdir(context.resourcesDir, { recursive: true })
    await copyFile(tempFile, targetPath)
    await writeFile(stampPath, stamp)
    return { file, version, size, speed, cached: false }
  } finally {
    await rm(tempDir, { recursive: true })
  }
}

function hasExecutableFormat(bytes: Uint8Array, platform: string): boolean {
  if (platform === 'win32') return bytes[0] === 0x4d && bytes[1] === 0x5a
  if (platform === 'linux') {
    return (
      bytes[0] === 0x7f &&
      bytes[1] === 0x45 &&
      bytes[2] === 0x4c &&
      bytes[3] === 0x46
    )
  }
  if (platform === 'darwin') {
    const magic = Array.from(bytes.slice(0, 4))
      .map((byte) => byte.toString(16).padStart(2, '0'))
      .join('')
    return [
      'cffaedfe',
      'cefaedfe',
      'feedfacf',
      'feedface',
      'cafebabe',
    ].includes(magic)
  }
  return false
}

export function assertMeowVersion(
  output: string,
  expectedVersion: string,
): void {
  const actualVersion = output.trim().split(/\s+/).at(-1)
  if (!actualVersion) throw new Error('meow -v returned no version')

  if (expectedVersion.startsWith('alpha-')) {
    const expectedSha = expectedVersion.slice('alpha-'.length)
    if (!actualVersion.endsWith(`-alpha+${expectedSha}`)) {
      throw new Error(`unexpected Meow alpha version: ${actualVersion}`)
    }
  } else if (
    actualVersion.replace(/^v/, '') !== expectedVersion.replace(/^v/, '')
  ) {
    throw new Error(`unexpected Meow version: ${actualVersion}`)
  }
}

async function verifyMeowExecutable(
  executablePath: string,
  platform: string,
  arch: string,
  version: string,
  runVersion = runMeowVersion,
): Promise<void> {
  const bytes = await readFile(executablePath)
  if (!hasExecutableFormat(bytes, platform)) {
    throw new Error(`invalid ${platform} executable format for Meow`)
  }

  if (
    platform !== normalizePlatform(process.platform) ||
    arch !== normalizeArch(process.arch)
  ) {
    return
  }

  const output = (await runVersion(executablePath)).trim()
  if (!output) throw new Error('meow -v returned no version')
  assertMeowVersion(output, version)
}

async function runMeowVersion(executablePath: string): Promise<string> {
  const result = await runCommand(executablePath, {
    args: ['-v'],
    stdout: 'piped',
    stderr: 'piped',
  })
  const output = result.stdout.toString('utf8').trim()
  if (result.code !== 0 || !output) {
    const stderr = result.stderr.toString('utf8').trim()
    throw new Error(`meow -v failed (${result.code}): ${stderr}`)
  }
  return output
}

export async function resolveSidecar(
  context: ResourceResolverOptions,
  binInfo: BinInfo | Promise<BinInfo>,
  options?: ResolveOptions,
): Promise<ResolveInfo> {
  const info = await binInfo
  const debugLog = context.debugLog ?? (() => {})
  const warnLog = context.warnLog ?? debugLog
  let primaryErr: unknown

  try {
    return await materializeSidecar(context, info, options)
  } catch (err) {
    primaryErr = err
  }

  if (info.refresh) {
    try {
      const refreshed = await info.refresh()
      debugLog(`retrying ${info.name} with version ${refreshed.version}`)
      return await materializeSidecar(context, refreshed, options)
    } catch (refreshErr) {
      debugLog(`failed to refresh ${info.name}: ${String(refreshErr)}`)
    }
  }

  if (options?.allowFallback && info.fallback) {
    const fallback = await info.fallback()
    warnLog(
      `${info.name} rolling release unavailable, falling back to stable ${fallback.version ?? ''}`.trim(),
    )
    return await materializeSidecar(context, fallback, options)
  }

  throw primaryErr
}

async function materializeSidecar(
  context: ResourceResolverOptions,
  binInfo: BinInfo,
  options?: ResolveOptions,
): Promise<ResolveInfo> {
  const { name, version, targetFile, tmpFile, exeFile, downloadURL } = binInfo
  const sidecarPath = path.join(context.sidecarDir, targetFile)
  const versionStampPath = `${sidecarPath}.version`
  const debugLog = context.debugLog ?? (() => {})

  await mkdir(context.sidecarDir, { recursive: true })

  // These cached targets are only trusted alongside a matching version stamp
  // written after successful materialization.
  const needsVersionStamp = ['nyanpasu-service', 'meow', 'meow-alpha'].includes(
    name,
  )
  const cachedTargetIsValid = needsVersionStamp
    ? (await pathExists(sidecarPath)) &&
      (await readVersionStamp(versionStampPath)) === version
    : await pathExists(sidecarPath)

  if (!options?.force && cachedTargetIsValid) {
    return {
      file: targetFile,
      version,
      size: (await stat(sidecarPath)).size,
      cached: true,
    }
  }

  const tempDir = path.join(context.tempRoot, name)
  const tempFile = path.join(tempDir, tmpFile)
  const tempExe = path.join(tempDir, exeFile)
  await mkdir(tempDir, { recursive: true })

  try {
    let size: number
    let speed: number | undefined
    if (!(await pathExists(tempFile))) {
      const result = await downloadFile(
        downloadURL,
        tempFile,
        (progress) => options?.onProgress?.({ ...progress, version }),
        debugLog,
      )
      size = result.size
      speed = result.speed
    } else {
      size = (await stat(tempFile)).size
    }

    const isMeow = name === 'meow' || name === 'meow-alpha'
    if (tmpFile.endsWith('.zip')) {
      const extractedExe = await extractZip(tempFile, tempDir, name, debugLog)
      await rename(extractedExe, tempExe)
      if (!isMeow) await rename(tempExe, sidecarPath)
    } else if (tmpFile.endsWith('.tar.gz')) {
      await extractTarGz(tempFile, tempDir)
      if (!isMeow) await rename(tempExe, sidecarPath)
    } else if (tmpFile.endsWith('.gz')) {
      await gunzipFile(tempFile, sidecarPath)
      await chmod(sidecarPath, 0o755)
    } else {
      await rename(tempFile, sidecarPath)
      if (context.platform !== 'win32') await chmod(sidecarPath, 0o755)
    }

    if (isMeow) {
      if (context.platform !== 'win32') {
        await chmod(tempExe, 0o755)
      }
      if (!version) throw new Error(`missing version for ${name}`)
      await verifyMeowExecutable(
        tempExe,
        context.platform,
        context.arch,
        version,
        context.runMeowVersion,
      )
      await rename(tempExe, sidecarPath)
    }

    if (needsVersionStamp && version) {
      await writeFile(versionStampPath, version)
    }

    debugLog(`resolve ${name} finished`)
    return { file: targetFile, version, size, speed, cached: false }
  } catch (err) {
    if (!needsVersionStamp) {
      try {
        await rm(sidecarPath)
      } catch {
        // ignore
      }
    }
    throw err
  } finally {
    try {
      await rm(tempDir, { recursive: true })
    } catch {
      // ignore
    }
  }
}

export async function resolveWintun(
  context: ResourceResolverOptions,
  force: boolean,
  onProgress?: (progress: DownloadProgress) => void,
): Promise<ResolveInfo> {
  if (context.platform !== 'win32') {
    return { file: 'wintun.dll', cached: true }
  }

  const wintunArchMap: Record<string, string> = {
    x64: 'amd64',
    ia32: 'x86',
    arm: 'arm',
    arm64: 'arm64',
  }
  const wintunArch = wintunArchMap[context.arch]
  if (!wintunArch) throw new Error(`unsupported arch ${context.arch}`)

  const url = 'https://www.wintun.net/builds/wintun-0.14.1.zip'
  const expectedHash =
    '07c256185d6ee3652e09fa55c0b673e2624b565e02c4b9091c79ca7d2f24ef51'
  const tempDir = path.join(context.tempRoot, 'wintun')
  const tempZip = path.join(tempDir, 'wintun.zip')
  const targetPath = path.join(context.resourcesDir, 'wintun.dll')
  const debugLog = context.debugLog ?? (() => {})

  if (!force && (await pathExists(targetPath))) {
    return {
      file: 'wintun.dll',
      size: (await stat(targetPath)).size,
      cached: true,
    }
  }

  await mkdir(tempDir, { recursive: true })
  let size: number
  let speed: number | undefined
  if (!(await pathExists(tempZip))) {
    const result = await downloadFile(url, tempZip, onProgress, debugLog)
    size = result.size
    speed = result.speed
  } else {
    size = (await stat(tempZip)).size
  }

  const fileData = await readFile(tempZip)
  const hashBuffer = await crypto.subtle.digest(
    'SHA-256',
    new Uint8Array(fileData),
  )
  const hashHex = Array.from(new Uint8Array(hashBuffer))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
  if (hashHex !== expectedHash) {
    throw new Error(`wintun hash not match ${hashHex}`)
  }

  const zip = new AdmZip(tempZip)
  zip.extractAllTo(tempDir, true)

  function findDlls(dir: string): string[] {
    const results: string[] = []
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const fullPath = path.join(dir, entry.name)
      if (entry.isDirectory()) {
        results.push(...findDlls(fullPath))
      } else if (entry.name === 'wintun.dll' && fullPath.includes(wintunArch)) {
        results.push(fullPath)
      }
    }
    return results
  }

  const dll = findDlls(tempDir)[0]
  if (!dll) throw new Error(`wintun not found for arch ${wintunArch}`)

  await mkdir(path.dirname(targetPath), { recursive: true })
  await copyFile(dll, targetPath)
  await rm(tempDir, { recursive: true })
  debugLog('resolve wintun.dll finished')
  return { file: 'wintun.dll', size, speed, cached: false }
}
