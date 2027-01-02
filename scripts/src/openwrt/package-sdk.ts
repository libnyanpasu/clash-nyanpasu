/**
 * Stages `openwrt/{nyanpasu,nyanpasu-webui,luci-app-nyanpasu,nyanpasu-tproxy}` into an
 * OpenWrt 24.10 (`opkg`) or 25.12 (`apk`) SDK checkout and builds all 4 packages for a subarch.
 */

import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import {
  appendFile,
  cp,
  mkdir,
  readdir,
  readFile,
  rm,
  stat,
} from 'node:fs/promises'
import path from 'node:path'
import { Agent } from 'undici'
import { runCommand, type CommandOutput } from '../shared/command.ts'
import { pathExists } from '../shared/path-exists.ts'
import { WORKSPACE_ROOT } from '../shared/repo-paths.ts'
import { retry, type RetryOptions } from '../shared/retry.ts'
import {
  normalizeOpenWrtVersion,
  OPENWRT_PACKAGES,
  OPENWRT_SDK_MATRIX,
  openWrtCompileMakeArgs,
  openWrtSdkCacheKey,
  openWrtSdkConfigOverrides,
  openWrtSdkMirrorUrls,
  resolveOpenWrtSdk,
  type OpenWrtReleaseLine,
  type OpenWrtSdkResolution,
  type OpenWrtSdkTarget,
} from './matrix.ts'

interface PackageSdkArgs {
  sdkDir: string
  prebuiltDir: string
  webuiDistDir: string
  outDir: string
  release: OpenWrtReleaseLine
  subarch: OpenWrtSdkTarget['subarch']
  version: string | undefined
  releaseNum: string
}

interface ResolveSdkArgs {
  release: OpenWrtReleaseLine
  subarch: OpenWrtSdkTarget['subarch']
}

interface DownloadSdkArgs {
  release: OpenWrtReleaseLine
  subarch: OpenWrtSdkTarget['subarch']
  outFile: string
  url: string | undefined
  sha256: string | undefined
}

const RELEASE_RETRY_OPTIONS = {
  maxAttemptsPerUrl: 3,
  connectTimeoutSeconds: 20,
  speedTimeSeconds: 20,
  speedLimitBytesPerSecond: 10_240,
} as const

const SNAPSHOT_RETRY_OPTIONS = {
  maxAttemptsPerUrl: 20,
  connectTimeoutSeconds: 30,
  speedTimeSeconds: 30,
  speedLimitBytesPerSecond: 1024,
} as const

function parseFlagMap(argv: string[]): Map<string, string> {
  const normalized = argv[0] === '--' ? argv.slice(1) : argv
  const map = new Map<string, string>()
  for (let i = 0; i < normalized.length; i++) {
    const key = normalized[i]
    if (key === '--resolve-sdk' || key === '--download-sdk') {
      continue
    }
    const value = normalized[++i]
    if (!key?.startsWith('--') || !value) {
      throw new Error(`Invalid argument near "${key ?? ''}"`)
    }
    map.set(key.slice(2), value)
  }
  return map
}

function findSdkTarget(
  release: OpenWrtReleaseLine | undefined,
  subarch: OpenWrtSdkTarget['subarch'] | undefined,
): OpenWrtSdkTarget {
  const target = OPENWRT_SDK_MATRIX.find(
    (entry) => entry.release === release && entry.subarch === subarch,
  )
  if (!target) {
    throw new Error(
      `Unknown OpenWrt SDK target: release=${release ?? ''} subarch=${subarch ?? ''}`,
    )
  }
  return target
}

function parseResolveSdkArgs(argv: string[]): ResolveSdkArgs {
  const map = parseFlagMap(argv)
  const release = map.get('release') as OpenWrtReleaseLine | undefined
  const subarch = map.get('subarch') as OpenWrtSdkTarget['subarch'] | undefined
  if (!release || !subarch) {
    throw new Error('Required flags: --release <24.10|25.12|26> --subarch')
  }
  const target = findSdkTarget(release, subarch)
  return { release: target.release, subarch: target.subarch }
}

function parseDownloadSdkArgs(argv: string[]): DownloadSdkArgs {
  const map = parseFlagMap(argv)
  const release = map.get('release') as OpenWrtReleaseLine | undefined
  const subarch = map.get('subarch') as OpenWrtSdkTarget['subarch'] | undefined
  const outFile = map.get('out')
  if (!release || !subarch || !outFile) {
    throw new Error(
      'Required flags: --download-sdk --release <24.10|25.12|26> --subarch --out <file>',
    )
  }
  const target = findSdkTarget(release, subarch)
  return {
    release: target.release,
    subarch: target.subarch,
    outFile: path.resolve(outFile),
    url: map.get('url'),
    sha256: map.get('sha256'),
  }
}

class PermanentSdkHttpError extends Error {}

export async function fetchSnapshotSha256Sums(
  target: OpenWrtSdkTarget,
  request = fetch,
  delay?: RetryOptions['delay'],
): Promise<string | undefined> {
  if (target.sdkChannel !== 'snapshot') {
    return undefined
  }

  // Concurrent SDK jobs have hit HTTP/2 PROTOCOL_ERROR on downloads.openwrt.org.
  const dispatcher = new Agent({ allowH2: false, connectTimeout: 30_000 })
  const url = `${target.sdkSnapshotBaseUrl}/sha256sums`
  try {
    return await retry(
      async () => {
        const response = await request(url, { dispatcher })
        if (response.ok) return await response.text()

        await response.body?.cancel()
        const message = `Failed to fetch ${url}: HTTP ${response.status}`
        if (response.status === 429 || response.status >= 500) {
          throw new Error(message)
        }
        throw new PermanentSdkHttpError(message)
      },
      {
        maxAttempts: 5,
        isRetriable: (error) => !(error instanceof PermanentSdkHttpError),
        delay,
      },
    )
  } finally {
    await dispatcher.close()
  }
}

async function computeFileSha256(filePath: string): Promise<string> {
  const hash = createHash('sha256')
  const stream = createReadStream(filePath)
  for await (const chunk of stream) {
    hash.update(chunk)
  }
  return hash.digest('hex')
}

export interface DownloadSdkDependencies {
  runCurl?: (args: readonly string[]) => Promise<CommandOutput>
  sha256File?: (filePath: string) => Promise<string>
  fileExists?: (filePath: string) => Promise<boolean>
  removeFile?: (filePath: string) => Promise<void>
  ensureParentDir?: (dirPath: string) => Promise<void>
  delay?: (ms: number) => Promise<void>
}

export function resolveSdkOverride(
  target: OpenWrtSdkTarget,
  overrideUrl: string | undefined,
  overrideSha256: string | undefined,
): OpenWrtSdkResolution | undefined {
  if (overrideUrl == null && overrideSha256 == null) {
    return undefined
  }
  if (!overrideUrl || !overrideSha256) {
    throw new Error('Both --url and --sha256 must be provided together')
  }
  const normalizedSha256 = overrideSha256.toLowerCase()
  if (target.sdkChannel === 'release') {
    if (
      overrideUrl !== target.sdkUrl ||
      normalizedSha256 !== target.sdkSha256
    ) {
      throw new Error(
        `Pinned release SDK ${target.release}/${target.subarch} does not accept mismatched --url or --sha256 overrides`,
      )
    }
    return { url: target.sdkUrl, sha256: target.sdkSha256 }
  }
  return { url: overrideUrl, sha256: normalizedSha256 }
}

/**
 * Ensures `outFile` holds the SHA-256-verified OpenWrt SDK archive.
 *
 * Existing verified archives (such as a GitHub Actions cache hit) skip all network
 * requests. Downloads use HTTP/1.1 with per-URL resume (`curl -C -`), clear partial
 * bytes when switching hosts, and verify the SHA-256 digest before succeeding.
 */
export async function downloadOpenWrtSdk(
  target: OpenWrtSdkTarget,
  resolution: OpenWrtSdkResolution,
  outFile: string,
  deps: DownloadSdkDependencies = {},
): Promise<'cached' | 'downloaded'> {
  const runCurl =
    deps.runCurl ??
    ((args) =>
      runCommand('curl', {
        cwd: WORKSPACE_ROOT,
        args,
        stdout: 'piped',
        stderr: 'inherit',
      }))
  const sha256File = deps.sha256File ?? computeFileSha256
  const fileExists = deps.fileExists ?? pathExists
  const removeFile =
    deps.removeFile ?? ((filePath) => rm(filePath, { force: true }))
  const ensureParentDir =
    deps.ensureParentDir ??
    (async (dirPath) => {
      await mkdir(dirPath, { recursive: true })
    })
  const delay =
    deps.delay ??
    ((ms) => new Promise<void>((resolve) => setTimeout(resolve, ms)))

  if (await fileExists(outFile)) {
    const existingDigest = await sha256File(outFile)
    if (existingDigest === resolution.sha256) {
      console.log(
        `[openwrt-sdk] Using verified archive ${outFile} (${existingDigest.slice(0, 12)})`,
      )
      return 'cached'
    }
    console.warn(
      `[openwrt-sdk] Removing unverified archive ${outFile} (expected ${resolution.sha256.slice(0, 12)}, got ${existingDigest.slice(0, 12)})`,
    )
    await removeFile(outFile)
  }

  await ensureParentDir(path.dirname(outFile))

  const candidateUrls = [resolution.url, ...openWrtSdkMirrorUrls(target)]
  const retryPolicy =
    candidateUrls.length > 1 ? RELEASE_RETRY_OPTIONS : SNAPSHOT_RETRY_OPTIONS

  for (const [urlIndex, url] of candidateUrls.entries()) {
    // Never resume partial bytes downloaded from a previous mirror.
    if (urlIndex > 0) {
      await removeFile(outFile)
    }

    for (let attempt = 1; attempt <= retryPolicy.maxAttemptsPerUrl; attempt++) {
      const result = await runCurl([
        '--http1.1',
        '-fsSL',
        '-C',
        '-',
        '--connect-timeout',
        String(retryPolicy.connectTimeoutSeconds),
        '--speed-time',
        String(retryPolicy.speedTimeSeconds),
        '--speed-limit',
        String(retryPolicy.speedLimitBytesPerSecond),
        '--write-out',
        '%{http_code}',
        url,
        '-o',
        outFile,
      ])
      const httpCode = result.stdout.toString('utf8').trim()

      // curl can report success for HTTP 416 when resuming.
      if (result.code === 33 || httpCode === '416') {
        await removeFile(outFile)
      } else if (result.code === 0) {
        const digest = await sha256File(outFile)
        if (digest === resolution.sha256) {
          console.log(
            `[openwrt-sdk] Downloaded and verified ${url} (${digest.slice(0, 12)})`,
          )
          return 'downloaded'
        }
        console.warn(
          `[openwrt-sdk] SHA-256 mismatch from ${url} (expected ${resolution.sha256.slice(0, 12)}, got ${digest.slice(0, 12)})`,
        )
        await removeFile(outFile)
        break
      }

      console.warn(
        `OpenWrt SDK download failed (${url}, attempt ${attempt}/${retryPolicy.maxAttemptsPerUrl}, curl ${result.code}, HTTP ${httpCode || 'unknown'})`,
      )
      if (attempt < retryPolicy.maxAttemptsPerUrl) {
        await delay(5000)
      }
    }
  }

  throw new Error(
    `Failed to download OpenWrt SDK ${target.release}/${target.subarch} from ${candidateUrls.join(', ')}`,
  )
}

async function resolveSdk(args: ResolveSdkArgs): Promise<void> {
  const target = findSdkTarget(args.release, args.subarch)
  const sha256SumsText = await fetchSnapshotSha256Sums(target)
  const resolution = resolveOpenWrtSdk(target, sha256SumsText)
  const lines = [`url=${resolution.url}`, `sha256=${resolution.sha256}`]
  const cacheKey = openWrtSdkCacheKey(target)
  if (cacheKey) {
    lines.push(`cache_key=${cacheKey}`)
  }
  process.stdout.write(`${lines.join('\n')}\n`)
}

async function downloadSdk(args: DownloadSdkArgs): Promise<void> {
  const target = findSdkTarget(args.release, args.subarch)
  const override = resolveSdkOverride(target, args.url, args.sha256)
  const resolution =
    override ?? resolveOpenWrtSdk(target, await fetchSnapshotSha256Sums(target))
  await downloadOpenWrtSdk(target, resolution, args.outFile)
}

function parseArgs(argv: string[]): PackageSdkArgs {
  const normalized = argv[0] === '--' ? argv.slice(1) : argv
  const map = new Map<string, string>()
  for (let i = 0; i < normalized.length; i += 2) {
    const key = normalized[i]
    const value = normalized[i + 1]
    if (!key?.startsWith('--') || !value) {
      throw new Error(`Invalid argument near "${key ?? ''}"`)
    }
    map.set(key.slice(2), value)
  }
  const release = map.get('release') as OpenWrtReleaseLine | undefined
  const subarch = map.get('subarch') as OpenWrtSdkTarget['subarch'] | undefined
  const target = findSdkTarget(release, subarch)
  const sdkDir = map.get('sdk-dir')
  const prebuiltDir = map.get('prebuilt-dir')
  const webuiDistDir = map.get('webui-dist')
  const outDir = map.get('out-dir')
  if (!sdkDir || !prebuiltDir || !webuiDistDir || !outDir) {
    throw new Error(
      'Required flags: --sdk-dir --prebuilt-dir --webui-dist --out-dir --release --subarch',
    )
  }
  return {
    sdkDir: path.resolve(sdkDir),
    prebuiltDir: path.resolve(prebuiltDir),
    webuiDistDir: path.resolve(webuiDistDir),
    outDir: path.resolve(outDir),
    release: target.release,
    subarch: target.subarch,
    version: map.get('version'),
    releaseNum: map.get('pkg-release') ?? '1',
  }
}

async function collectPackages(
  dir: string,
  ext: '.ipk' | '.apk',
): Promise<string[]> {
  const found: string[] = []
  let entries
  try {
    entries = await readdir(dir, { withFileTypes: true })
  } catch {
    return found
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      found.push(...(await collectPackages(full, ext)))
    } else if (entry.name.endsWith(ext) && entry.name.includes('nyanpasu')) {
      found.push(full)
    }
  }
  return found
}

/** The app version in the root `package.json`, used when `--version` is omitted. */
async function readWorkspaceVersion(): Promise<string> {
  const raw = await readFile(path.join(WORKSPACE_ROOT, 'package.json'), 'utf8')
  return (JSON.parse(raw) as { version: string }).version
}

async function main() {
  if (process.argv.includes('--resolve-sdk')) {
    await resolveSdk(parseResolveSdkArgs(process.argv.slice(2)))
    return
  }
  if (process.argv.includes('--download-sdk')) {
    await downloadSdk(parseDownloadSdkArgs(process.argv.slice(2)))
    return
  }
  const args = parseArgs(process.argv.slice(2))
  const target = OPENWRT_SDK_MATRIX.find(
    (entry) => entry.release === args.release && entry.subarch === args.subarch,
  )!

  const feedPkgDir = path.join(args.sdkDir, 'package', 'nyanpasu-feed')
  await mkdir(feedPkgDir, { recursive: true })
  for (const pkg of OPENWRT_PACKAGES) {
    await cp(
      path.join(WORKSPACE_ROOT, 'openwrt', pkg),
      path.join(feedPkgDir, pkg),
      { recursive: true, force: true },
    )
  }

  const version = normalizeOpenWrtVersion(
    args.version ?? (await readWorkspaceVersion()),
  )
  const makeEnv: Record<string, string> = {
    NYANPASU_PKG_VERSION: version,
    NYANPASU_PKG_RELEASE: args.releaseNum,
    NYANPASU_PREBUILT_DIR: path.join(args.prebuiltDir, target.muslArch),
    NYANPASU_WEBUI_DIST: args.webuiDistDir,
  }

  const configOverrides = openWrtSdkConfigOverrides(target.packageFormat)
  if (configOverrides.length > 0) {
    await appendFile(
      path.join(args.sdkDir, '.config'),
      `${configOverrides.join('\n')}\n`,
    )
  }

  const defconfig = await runCommand('make', {
    cwd: args.sdkDir,
    args: ['defconfig'],
    env: makeEnv,
    stdout: 'inherit',
    stderr: 'inherit',
  })
  if (defconfig.code !== 0) {
    throw new Error('OpenWrt SDK `make defconfig` failed')
  }

  for (const pkg of OPENWRT_PACKAGES) {
    for (const makeArgs of openWrtCompileMakeArgs(pkg)) {
      const compile = await runCommand('make', {
        cwd: args.sdkDir,
        args: [...makeArgs],
        env: makeEnv,
        stdout: 'inherit',
        stderr: 'inherit',
      })
      if (compile.code !== 0) {
        throw new Error(
          `OpenWrt SDK failed compiling package ${pkg} (make ${makeArgs.join(' ')})`,
        )
      }
    }
  }

  const ext = target.packageFormat === 'apk' ? '.apk' : '.ipk'
  const builtFiles = await collectPackages(path.join(args.sdkDir, 'bin'), ext)
  if (builtFiles.length < OPENWRT_PACKAGES.length) {
    throw new Error(
      `Expected at least ${OPENWRT_PACKAGES.length} ${ext} packages, found ${builtFiles.length}`,
    )
  }

  const destDir = path.join(args.outDir, `${args.release}-${args.subarch}`)
  await mkdir(destDir, { recursive: true })
  for (const file of builtFiles) {
    const dest = path.join(destDir, path.basename(file))
    await cp(file, dest, { force: true })
    const size = (await stat(dest)).size
    console.log(
      `[openwrt-pkg] ${args.release}/${args.subarch}: ${path.basename(dest)} (${(size / 1024).toFixed(1)} KiB)`,
    )
  }
}

if (import.meta.main) {
  await main()
}
