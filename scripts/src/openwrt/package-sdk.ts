/**
 * Stages `openwrt/{nyanpasu,nyanpasu-webui,luci-app-nyanpasu,nyanpasu-tproxy}` into an
 * OpenWrt 24.10 (`opkg`) or 25.12 (`apk`) SDK checkout and builds all 4 packages for a subarch.
 */

import {
  appendFile,
  cp,
  mkdir,
  readdir,
  readFile,
  stat,
} from 'node:fs/promises'
import path from 'node:path'
import { Agent } from 'undici'
import { runCommand } from '../shared/command.ts'
import { WORKSPACE_ROOT } from '../shared/repo-paths.ts'
import { retry, type RetryOptions } from '../shared/retry.ts'
import {
  normalizeOpenWrtVersion,
  OPENWRT_PACKAGES,
  OPENWRT_SDK_MATRIX,
  openWrtCompileMakeArgs,
  openWrtSdkConfigOverrides,
  resolveOpenWrtSdk,
  type OpenWrtReleaseLine,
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
  let release: OpenWrtReleaseLine | undefined
  let subarch: OpenWrtSdkTarget['subarch'] | undefined
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--' || argv[i] === '--resolve-sdk') {
      continue
    }
    if (argv[i] === '--release' && argv[i + 1]) {
      release = argv[++i] as OpenWrtReleaseLine
    } else if (argv[i] === '--subarch' && argv[i + 1]) {
      subarch = argv[++i] as OpenWrtSdkTarget['subarch']
    } else {
      throw new Error(`Unknown SDK resolver argument "${argv[i]}"`)
    }
  }
  if (!release || !subarch) {
    throw new Error('Required flags: --release <24.10|25.12|26> --subarch')
  }
  const target = findSdkTarget(release, subarch)
  return { release: target.release, subarch: target.subarch }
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

async function resolveSdk(args: ResolveSdkArgs): Promise<void> {
  const target = findSdkTarget(args.release, args.subarch)
  const sha256SumsText = await fetchSnapshotSha256Sums(target)
  const resolution = resolveOpenWrtSdk(target, sha256SumsText)
  process.stdout.write(`url=${resolution.url}\nsha256=${resolution.sha256}\n`)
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
