import { chmod, mkdir, mkdtemp, readFile, rename, rm } from 'node:fs/promises'
import * as path from 'node:path'
import { pathExists } from '../shared/path-exists.ts'
import { downloadFile, sha256File } from './download.ts'
import type { ResolveOptions } from './types.ts'

const VERSION = 'v0.1.0-rc.1'
const RELEASE = `https://github.com/libnyanpasu/nyanpasu-installer/releases/download/${VERSION}`
// Pin the exact SHA256SUMS bytes too, including when reusing the local cache.
const SUMS_SHA256 =
  'f23c015b93f64d1e473ee60b1833a50380df6787315a9e044a8c1dd43aa51357'

// Final Microsoft redirect of https://go.microsoft.com/fwlink/p/?LinkId=2124703
const BOOTSTRAPPER = 'MicrosoftEdgeWebview2Setup.exe'
const BOOTSTRAPPER_URL = `https://msedge.sf.dl.delivery.mp.microsoft.com/filestreamingservice/files/63f5c9e2-3ccf-47c3-88cc-36a62477a1c5/${BOOTSTRAPPER}`
const BOOTSTRAPPER_SHA256 =
  '63e5bf691a7ef836950a28ab98dca63a0572bdadabe15a69588e61cf7f1812a1'

export function installerAssets(
  arch: string,
  platform: NodeJS.Platform,
  hostArch: string,
) {
  if (arch !== 'x64' && arch !== 'arm64') {
    throw new Error(`Unsupported installer architecture: ${arch}`)
  }
  if (hostArch !== 'x64' || (platform !== 'win32' && platform !== 'linux')) {
    throw new Error(`No nyanpasu-bundler for ${platform}-${hostArch}`)
  }
  const target = `${arch === 'x64' ? 'x86_64' : 'aarch64'}-pc-windows-msvc`
  return {
    target,
    stub: `nyanpasu-installer-${target}.exe`,
    bundler:
      platform === 'win32'
        ? 'nyanpasu-bundler-x86_64-pc-windows-msvc.exe'
        : 'nyanpasu-bundler-x86_64-unknown-linux-gnu',
  }
}

export function installerChecksum(sums: string, file: string): string {
  const entries = sums
    .split(/\r?\n/)
    .filter((line) => line.endsWith(`  ${file}`))
  if (entries.length !== 1 || !/^[a-f0-9]{64} {2}\S+$/.test(entries[0])) {
    throw new Error(
      `${VERSION} SHA256SUMS missing, invalid or duplicate entry for ${file}`,
    )
  }
  return entries[0].slice(0, 64)
}

export async function cacheInstallerFile(
  output: string,
  url: string,
  digest: string,
  options: ResolveOptions,
  download = downloadFile,
) {
  if (
    !options.force &&
    (await pathExists(output)) &&
    (await sha256File(output)) === digest
  ) {
    return true
  }
  const temp = await mkdtemp(path.join(path.dirname(output), 'download-'))
  try {
    const file = path.basename(output)
    const stage = path.join(temp, file)
    await download(url, stage, options.onProgress)
    const actual = await sha256File(stage)
    if (actual !== digest) {
      throw new Error(
        `${file} SHA-256 mismatch: expected ${digest}, got ${actual}`,
      )
    }
    await rename(stage, output)
    return false
  } finally {
    await rm(temp, { recursive: true, force: true })
  }
}

export async function prepareInstaller(
  root: string,
  arch: string,
  options: ResolveOptions = {},
) {
  const assets = installerAssets(arch, process.platform, process.arch)
  const dir = path.join(root, 'backend/tauri/tmp/nyanpasu-installer', VERSION)
  await mkdir(dir, { recursive: true })
  let cached = true

  async function verified(
    file: string,
    digest: string,
    url = `${RELEASE}/${file}`,
  ) {
    const output = path.join(dir, file)
    const hit = await cacheInstallerFile(output, url, digest, options)
    if (!hit) cached = false
    return output
  }

  const sums = await readFile(await verified('SHA256SUMS', SUMS_SHA256), 'utf8')
  const stub = await verified(assets.stub, installerChecksum(sums, assets.stub))
  const bundler = await verified(
    assets.bundler,
    installerChecksum(sums, assets.bundler),
  )
  if (process.platform === 'linux') await chmod(bundler, 0o755)
  const bootstrapper = await verified(
    BOOTSTRAPPER,
    BOOTSTRAPPER_SHA256,
    BOOTSTRAPPER_URL,
  )
  return {
    file: assets.stub,
    version: VERSION,
    cached,
    target: assets.target,
    stub,
    bundler,
    bootstrapper,
  }
}
