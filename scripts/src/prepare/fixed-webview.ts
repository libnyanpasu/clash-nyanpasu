import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import {
  mkdir,
  mkdtemp,
  readFile,
  rename,
  rm,
  writeFile,
} from 'node:fs/promises'
import * as path from 'node:path'
import { runCommand } from '../shared/command.ts'
import { buildGitHubApiHeaders } from '../shared/github.ts'
import { pathExists } from '../shared/path-exists.ts'
import { downloadFile } from './download.ts'
import type { ResolveInfo, ResolveOptions } from './types.ts'
import { isValidVersion } from './versions.ts'

export const FIXED_WEBVIEW_LATEST_RELEASE_URL =
  'https://api.github.com/repos/libnyanpasu/webview2-runtime-archive/releases/latest'

const SUPPORTED_ARCHES = new Set(['x64', 'arm64'])

export interface FixedWebviewRelease {
  version: string
  assetName: string
  downloadURL: string
  sha256: string
}

export interface FixedWebviewContext {
  outputDir: string
  tempRoot: string
  stampPath: string
  arch: string
}

export interface FixedWebviewDeps {
  fetch?: typeof fetch
  download?: typeof downloadFile
  extract?: (cabPath: string, extractDir: string) => Promise<void>
}

interface GitHubReleaseAsset {
  name?: unknown
  browser_download_url?: unknown
  digest?: unknown
}

interface GitHubReleaseResponse {
  tag_name?: unknown
  assets?: unknown
}

export function fixedWebviewAssetName(arch: string): string {
  return `Microsoft.WebView2.FixedVersionRuntime.${arch}.cab`
}

export function fixedWebviewFolderName(version: string, arch: string): string {
  return `Microsoft.WebView2.FixedVersionRuntime.${version}.${arch}`
}

function assertSupportedArch(arch: string): void {
  if (!SUPPORTED_ARCHES.has(arch)) {
    throw new Error(`unsupported fixed WebView2 arch ${arch}`)
  }
}

export function parseFixedWebviewRelease(
  payload: unknown,
  arch: string,
): FixedWebviewRelease {
  assertSupportedArch(arch)
  if (!payload || typeof payload !== 'object') {
    throw new Error('invalid WebView2 release response')
  }
  const release = payload as GitHubReleaseResponse
  const version =
    typeof release.tag_name === 'string' ? release.tag_name.trim() : undefined
  if (!isValidVersion(version)) {
    throw new Error('invalid WebView2 release tag')
  }
  if (!Array.isArray(release.assets)) {
    throw new Error(`WebView2 release ${version} has no assets list`)
  }

  const assetName = fixedWebviewAssetName(arch)
  const asset = (release.assets as GitHubReleaseAsset[]).find(
    (entry) => entry && entry.name === assetName,
  )
  if (!asset) {
    throw new Error(`WebView2 release ${version} is missing ${assetName}`)
  }
  if (
    typeof asset.browser_download_url !== 'string' ||
    !asset.browser_download_url.startsWith('https://')
  ) {
    throw new Error(`invalid download URL for ${assetName}`)
  }
  if (typeof asset.digest !== 'string' || !asset.digest.startsWith('sha256:')) {
    throw new Error(`missing sha256 digest for ${assetName}`)
  }
  const sha256 = asset.digest.slice('sha256:'.length).toLowerCase()
  if (!/^[0-9a-f]{64}$/.test(sha256)) {
    throw new Error(`invalid sha256 digest for ${assetName}`)
  }

  return {
    version,
    assetName,
    downloadURL: asset.browser_download_url,
    sha256,
  }
}

export async function fetchLatestFixedWebview(
  arch: string,
  fetchImpl: typeof fetch = fetch,
): Promise<FixedWebviewRelease> {
  assertSupportedArch(arch)
  const response = await fetchImpl(FIXED_WEBVIEW_LATEST_RELEASE_URL, {
    method: 'GET',
    headers: buildGitHubApiHeaders(),
  })
  if (!response.ok) {
    const statusText = response.statusText ? `${response.statusText} ` : ''
    throw new Error(
      `failed to fetch latest WebView2 release: ${statusText}(${response.status})`,
    )
  }
  const payload: unknown = await response.json()
  return parseFixedWebviewRelease(payload, arch)
}

async function sha256File(filePath: string): Promise<string> {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(filePath)) {
    hash.update(chunk)
  }
  return hash.digest('hex')
}

async function readVersionStamp(stampPath: string): Promise<string | null> {
  try {
    return (await readFile(stampPath, 'utf8')).trim()
  } catch {
    return null
  }
}

async function extractCab(cabPath: string, extractDir: string): Promise<void> {
  const { code, stderr, stdout } = await runCommand('expand.exe', {
    args: [cabPath, '-F:*', extractDir],
    stdout: 'piped',
    stderr: 'piped',
  })
  if (code !== 0) {
    const detail =
      stderr.toString('utf8').trim() || stdout.toString('utf8').trim()
    throw new Error(`failed to extract fixed WebView2 (${code}): ${detail}`)
  }
}

/**
 * Resolves the latest archived fixed WebView2 runtime, verifies its SHA-256,
 * extracts it, and replaces `outputDir` only after verification succeeds.
 */
export async function resolveFixedWebview(
  context: FixedWebviewContext,
  options?: ResolveOptions,
  deps: FixedWebviewDeps = {},
): Promise<ResolveInfo> {
  assertSupportedArch(context.arch)
  const fetchImpl = deps.fetch ?? fetch
  const download = deps.download ?? downloadFile
  const extract = deps.extract ?? extractCab

  const release = await fetchLatestFixedWebview(context.arch, fetchImpl)
  const stamp = `${release.version}/${context.arch}`
  const exePath = path.join(context.outputDir, 'msedgewebview2.exe')

  if (
    !options?.force &&
    (await readVersionStamp(context.stampPath)) === stamp &&
    (await pathExists(exePath))
  ) {
    return {
      file: release.assetName,
      version: release.version,
      cached: true,
    }
  }

  await mkdir(context.tempRoot, { recursive: true })
  const tempDir = await mkdtemp(path.join(context.tempRoot, 'fixed-webview-'))
  try {
    const cabPath = path.join(tempDir, release.assetName)
    const { size, speed } = await download(
      release.downloadURL,
      cabPath,
      (progress) =>
        options?.onProgress?.({ ...progress, version: release.version }),
    )
    const actual = await sha256File(cabPath)
    if (actual !== release.sha256) {
      throw new Error(`fixed WebView2 SHA-256 mismatch: ${actual}`)
    }

    const extractDir = path.join(tempDir, 'extract')
    await mkdir(extractDir, { recursive: true })
    await extract(cabPath, extractDir)

    const extractedRuntimeDir = path.join(
      extractDir,
      fixedWebviewFolderName(release.version, context.arch),
    )
    if (
      !(await pathExists(path.join(extractedRuntimeDir, 'msedgewebview2.exe')))
    ) {
      throw new Error(
        `fixed WebView2 runtime incomplete in ${extractedRuntimeDir}`,
      )
    }

    await rm(context.outputDir, { recursive: true, force: true })
    await mkdir(path.dirname(context.outputDir), { recursive: true })
    await rename(extractedRuntimeDir, context.outputDir)

    await mkdir(path.dirname(context.stampPath), { recursive: true })
    await writeFile(context.stampPath, stamp)

    return {
      file: release.assetName,
      version: release.version,
      size,
      speed,
      cached: false,
    }
  } finally {
    await rm(tempDir, { recursive: true, force: true })
  }
}
