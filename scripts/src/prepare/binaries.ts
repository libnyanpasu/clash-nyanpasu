import { readFile } from 'node:fs/promises'
import * as path from 'node:path'
import type { DebugLog } from './download.ts'
import { mapArch } from './platform.ts'
import type { BinInfo, ClashManifest, VersionManifest } from './types.ts'
import {
  extractVersionFromAssetList,
  fetchText,
  isValidVersion,
  normalizeVersion,
} from './versions.ts'

const MIHOMO_ALPHA_ASSETS_URL =
  'https://github.com/MetaCubeX/mihomo/releases/expanded_assets/Prerelease-Alpha'
const MEOW_ALPHA_ASSETS_URL =
  'https://github.com/meow-rs/meow-rs/releases/expanded_assets/Prerelease-Alpha'

export interface BinaryResolverOptions {
  versionManifest: VersionManifest
  sidecarHost: string
  platform: string
  arch: string
  workspaceRoot: string
  debugLog?: DebugLog
}

export function createBinaryResolvers(options: BinaryResolverOptions) {
  const { versionManifest, sidecarHost, platform, arch, workspaceRoot } =
    options
  const debugLog = options.debugLog ?? (() => {})

  const clashMetaManifest: ClashManifest = {
    URL_PREFIX: `https://github.com/MetaCubeX/mihomo/releases/download/${versionManifest.latest.mihomo}`,
    VERSION: versionManifest.latest.mihomo,
    ARCH_MAPPING: versionManifest.arch_template.mihomo,
  }

  const clashMetaAlphaManifest: ClashManifest = {
    VERSION_URL:
      'https://github.com/MetaCubeX/mihomo/releases/download/Prerelease-Alpha/version.txt',
    URL_PREFIX:
      'https://github.com/MetaCubeX/mihomo/releases/download/Prerelease-Alpha',
    ARCH_MAPPING: versionManifest.arch_template.mihomo_alpha,
  }

  const clashRsManifest: ClashManifest = {
    URL_PREFIX: 'https://github.com/oxi-proxy/clash-rs/releases/download/',
    VERSION: versionManifest.latest.clash_rs,
    ARCH_MAPPING: versionManifest.arch_template.clash_rs,
  }

  const clashRsAlphaManifest: ClashManifest = {
    // The rolling `latest` tag serves versionless assets, so its URL stays
    // valid even when the manifest version lags behind.
    URL_PREFIX:
      'https://github.com/oxi-proxy/clash-rs/releases/download/latest',
    ARCH_MAPPING: versionManifest.arch_template.clash_rs_alpha,
  }

  const meowManifest: ClashManifest = {
    URL_PREFIX: 'https://github.com/meow-rs/meow-rs/releases/download/',
    VERSION: versionManifest.latest.meow,
    ARCH_MAPPING: versionManifest.arch_template.meow,
  }

  const meowAlphaManifest: ClashManifest = {
    URL_PREFIX:
      'https://github.com/meow-rs/meow-rs/releases/download/Prerelease-Alpha',
    VERSION: versionManifest.latest.meow_alpha,
    ARCH_MAPPING: versionManifest.arch_template.meow_alpha,
  }

  function targetName(name: string): string {
    return `${name}-${sidecarHost}${platform === 'win32' ? '.exe' : ''}`
  }

  function withMappedAsset(manifest: ClashManifest): {
    version?: string
    assetName: string
  } {
    const version = manifest.VERSION
    const assetName = manifest.ARCH_MAPPING[mapArch(platform, arch)].replace(
      '{}',
      version!,
    )
    return { version, assetName }
  }

  function getClashMetaInfo(): BinInfo {
    const { URL_PREFIX } = clashMetaManifest
    const { version, assetName } = withMappedAsset(clashMetaManifest)
    const isWin = platform === 'win32'
    return {
      name: 'mihomo',
      version,
      targetFile: targetName('mihomo'),
      exeFile: `${assetName}${isWin ? '.exe' : ''}`,
      tmpFile: assetName,
      downloadURL: `${URL_PREFIX}/${assetName}`,
    }
  }

  function makeClashMetaAlphaFallback(): BinInfo {
    const stable = getClashMetaInfo()
    debugLog(
      `mihomo-alpha Prerelease-Alpha unavailable, falling back to stable (${stable.version})`,
    )
    return {
      ...stable,
      name: 'mihomo-alpha',
      targetFile: targetName('mihomo-alpha'),
    }
  }

  async function getClashMetaAlphaInfo(): Promise<BinInfo> {
    const { ARCH_MAPPING, URL_PREFIX, VERSION_URL } = clashMetaAlphaManifest
    const assetTemplate = ARCH_MAPPING[mapArch(platform, arch)]
    const [assetsPage, versionText] = await Promise.all([
      fetchText(MIHOMO_ALPHA_ASSETS_URL),
      fetchText(VERSION_URL!),
    ])
    // Prefer the version extracted from the live asset list over version.txt:
    // upstream deletes all Prerelease-Alpha assets before re-uploading them
    // non-atomically, so version.txt can be ahead of or behind the target
    // platform binary.
    const versionFromAssets = extractVersionFromAssetList(
      assetsPage ?? '',
      assetTemplate,
    )
    const versionFromFile = normalizeVersion(versionText?.trim())
    const fallbackVersion = normalizeVersion(
      versionManifest.latest.mihomo_alpha,
    )
    const version = [versionFromAssets, versionFromFile, fallbackVersion].find(
      isValidVersion,
    )
    if (!version) throw new Error('cannot resolve mihomo-alpha version')

    debugLog(`mihomo-alpha version: ${version}`)
    const name = assetTemplate.replace('{}', version)
    const isWin = platform === 'win32'
    return {
      name: 'mihomo-alpha',
      version,
      targetFile: targetName('mihomo-alpha'),
      exeFile: `${name}${isWin ? '.exe' : ''}`,
      tmpFile: name,
      downloadURL: `${URL_PREFIX}/${name}`,
      refresh: () => getClashMetaAlphaInfo(),
      fallback: () => makeClashMetaAlphaFallback(),
    }
  }

  function getClashRustInfo(): BinInfo {
    const { URL_PREFIX, VERSION } = clashRsManifest
    const { assetName } = withMappedAsset(clashRsManifest)
    return {
      name: 'clash-rs',
      version: VERSION,
      targetFile: targetName('clash-rs'),
      exeFile: assetName,
      tmpFile: assetName,
      downloadURL: `${URL_PREFIX}${VERSION}/${assetName}`,
    }
  }

  function makeClashRustAlphaInfo(urlPrefix: string, version: string): BinInfo {
    const name = clashRsAlphaManifest.ARCH_MAPPING[
      mapArch(platform, arch)
    ].replace('{}', version)
    return {
      name: 'clash-rs-alpha',
      version,
      targetFile: targetName('clash-rs-alpha'),
      exeFile: name,
      tmpFile: name,
      downloadURL: `${urlPrefix}/${name}`,
    }
  }

  function makeClashRustAlphaFallback(): BinInfo {
    const stableVersion = versionManifest.latest.clash_rs
    debugLog(
      `clash-rs-alpha latest tag unavailable, falling back to stable (${stableVersion})`,
    )
    return makeClashRustAlphaInfo(
      `https://github.com/oxi-proxy/clash-rs/releases/download/${stableVersion}`,
      stableVersion,
    )
  }

  function getClashRustAlphaInfo(): BinInfo {
    const { URL_PREFIX } = clashRsAlphaManifest
    const version = versionManifest.latest.clash_rs_alpha
    debugLog(`clash-rs-alpha version: ${version}`)
    return {
      ...makeClashRustAlphaInfo(URL_PREFIX, version),
      refresh: async () => {
        const stableVersion = versionManifest.latest.clash_rs
        debugLog(
          `clash-rs-alpha latest tag unavailable, falling back to latest release (${stableVersion})`,
        )
        return makeClashRustAlphaInfo(
          'https://github.com/oxi-proxy/clash-rs/releases/latest/download',
          stableVersion,
        )
      },
      fallback: () => makeClashRustAlphaFallback(),
    }
  }

  function getMeowInfo(): BinInfo {
    const { URL_PREFIX, VERSION } = meowManifest
    const { assetName } = withMappedAsset(meowManifest)
    return {
      name: 'meow',
      version: VERSION,
      targetFile: targetName('meow'),
      exeFile:
        platform === 'win32'
          ? 'meow.exe'
          : `${assetName.replace(/\.tar\.gz$/, '')}/meow`,
      tmpFile: assetName,
      downloadURL: `${URL_PREFIX}${VERSION}/${assetName}`,
    }
  }

  function makeMeowAlphaInfo(version: string): BinInfo {
    const { URL_PREFIX, ARCH_MAPPING } = meowAlphaManifest
    const mappedArch = mapArch(platform, arch)
    const assetName = ARCH_MAPPING[mappedArch].replace('{}', version)
    return {
      name: 'meow-alpha',
      version,
      targetFile: targetName('meow-alpha'),
      exeFile:
        platform === 'win32'
          ? 'meow.exe'
          : `${assetName.replace(/\.tar\.gz$/, '')}/meow`,
      tmpFile: assetName,
      downloadURL: `${URL_PREFIX}/${assetName}`,
    }
  }

  function makeMeowAlphaFallback(): BinInfo {
    const stable = getMeowInfo()
    debugLog(
      `meow-alpha Prerelease-Alpha unavailable, falling back to stable (${stable.version})`,
    )
    return {
      ...stable,
      name: 'meow-alpha',
      targetFile: targetName('meow-alpha'),
    }
  }

  function getMeowAlphaInfo(): BinInfo {
    return {
      ...makeMeowAlphaInfo(versionManifest.latest.meow_alpha),
      refresh: async () => {
        const assetTemplate =
          meowAlphaManifest.ARCH_MAPPING[mapArch(platform, arch)]
        const page = await fetchText(MEOW_ALPHA_ASSETS_URL)
        const version = extractVersionFromAssetList(page ?? '', assetTemplate)
        if (!version) throw new Error('cannot resolve meow-alpha version')
        debugLog(`meow-alpha version: ${version}`)
        return makeMeowAlphaInfo(version)
      },
      fallback: () => makeMeowAlphaFallback(),
    }
  }

  async function getNyanpasuServiceInfo(): Promise<BinInfo> {
    const manifestPath = path.join(
      workspaceRoot,
      'backend/nyanpasu-runtime/nyanpasu_service/Cargo.toml',
    )
    const manifest = await readFile(manifestPath, 'utf8')
    const match = manifest.match(/^\[package\][^[]*?^version\s*=\s*"([^"]+)"/ms)
    if (!match) {
      throw new Error(
        `failed to parse nyanpasu-service version from ${manifestPath}`,
      )
    }
    const version = `v${match[1]}`
    debugLog(`nyanpasu-service version: ${version}`)
    const serviceRepo = 'libnyanpasu/nyanpasu-runtime'
    const isWin = sidecarHost.includes('windows')
    const urlExt = isWin ? 'zip' : 'tar.gz'
    const name = 'nyanpasu-service'
    return {
      name,
      version,
      targetFile: `${name}-${sidecarHost}${isWin ? '.exe' : ''}`,
      exeFile: `${name}${isWin ? '.exe' : ''}`,
      tmpFile: `${name}-${version}-${sidecarHost}.${urlExt}`,
      downloadURL: `https://github.com/${serviceRepo}/releases/download/${version}/${name}-${sidecarHost}.${urlExt}`,
    }
  }

  return {
    mihomo: getClashMetaInfo,
    mihomoAlpha: getClashMetaAlphaInfo,
    clashRs: getClashRustInfo,
    clashRsAlpha: getClashRustAlphaInfo,
    meow: getMeowInfo,
    meowAlpha: getMeowAlphaInfo,
    nyanpasuService: getNyanpasuServiceInfo,
  }
}
