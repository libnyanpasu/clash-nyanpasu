import { buildGitHubApiHeaders, isGitHubApiUrl } from '../shared/github.ts'
import { consola } from '../shared/logger.ts'

// === Types ===

export type SupportedArch =
  | 'windows-x86_64'
  | 'windows-arm64'
  | 'linux-aarch64'
  | 'linux-amd64'
  | 'darwin-arm64'
  | 'darwin-x64'

// Clients prefer a `-v2` build when the CPU supports x86-64-v2. The plain key
// must run on every amd64 CPU: packages bundle it and older clients read only it.
export type ArchMapping = Record<SupportedArch, string> &
  Partial<Record<'windows-x86_64-v2' | 'linux-amd64-v2', string>>

export type SupportedCore =
  | 'mihomo'
  | 'mihomo_alpha'
  | 'clash_rs'
  | 'clash_rs_alpha'
  | 'meow'
  | 'meow_alpha'

export type ManifestCore = SupportedCore | 'clash_premium'

export interface ResolvedCoreVersion {
  name: SupportedCore
  version: string
  archMapping: ArchMapping
}

export type LatestVersionResolver = Promise<ResolvedCoreVersion>

export interface VersionManifest {
  manifest_version: number
  latest: Record<ManifestCore, string>
  arch_template: Record<ManifestCore, ArchMapping>
  updated_at?: string
}

const MANIFEST_VERSION = 1

// TODO(actor-migration): keep the removed Clash Premium manifest fields.
// Reason: released manifest v1 clients treat `clash_premium` as required, so
// its absence prevents them from reading any core update.
// Remove when: no maintained release channel still serves manifest v1 clients.
const LEGACY_CLASH_PREMIUM = {
  version: '2023-09-05-gdcc8d87',
  archMapping: {
    'windows-x86_64': 'clash-windows-amd64-n{}.zip',
    'windows-arm64': 'clash-windows-arm64-n{}.zip',
    'linux-aarch64': 'clash-linux-arm64-n{}.gz',
    'linux-amd64': 'clash-linux-amd64-n{}.gz',
    'darwin-arm64': 'clash-darwin-arm64-n{}.gz',
    'darwin-x64': 'clash-darwin-amd64-n{}.gz',
  } satisfies ArchMapping,
}

export function createVersionManifest(
  results: readonly ResolvedCoreVersion[],
): VersionManifest {
  const manifest: VersionManifest = {
    manifest_version: MANIFEST_VERSION,
    latest: {} as Record<ManifestCore, string>,
    arch_template: {} as Record<ManifestCore, ArchMapping>,
  }

  for (const result of results) {
    manifest.latest[result.name] = result.version
    manifest.arch_template[result.name] = result.archMapping
  }

  manifest.latest.clash_premium = LEGACY_CLASH_PREMIUM.version
  manifest.arch_template.clash_premium = LEGACY_CLASH_PREMIUM.archMapping

  return manifest
}

export interface GitHubReleaseAsset {
  name: string
}

export interface GitHubRelease {
  tag_name: string
  prerelease: boolean
  assets: GitHubReleaseAsset[]
}

// === GitHub API helpers ===

const WEB_FETCH_HEADERS = {
  'User-Agent': 'clash-nyanpasu',
}

const MIHOMO_ALPHA_VERSION_URL =
  'https://github.com/MetaCubeX/mihomo/releases/download/Prerelease-Alpha/version.txt'
const MIHOMO_ALPHA_ASSETS_URL =
  'https://github.com/MetaCubeX/mihomo/releases/expanded_assets/Prerelease-Alpha'

async function githubFetch<T>(url: string): Promise<T> {
  const resp = await fetch(url, { headers: buildGitHubApiHeaders() })
  if (!resp.ok) {
    throw new Error(
      `GitHub API error: ${resp.statusText} (${resp.status}) — ${url}`,
    )
  }
  return resp.json() as Promise<T>
}

async function getLatestRelease(owner: string, repo: string): Promise<string> {
  const data = await githubFetch<{ tag_name: string }>(
    `https://api.github.com/repos/${owner}/${repo}/releases/latest`,
  )
  return data.tag_name
}

function isValidVersion(version?: string): version is string {
  return Boolean(version && /^[A-Za-z0-9._+-]+$/.test(version))
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function extractVersionFromAssetList(
  page: string,
  assetTemplate: string,
): string | undefined {
  const [prefix, suffix] = assetTemplate.split('{}')
  if (prefix === undefined || suffix === undefined) return undefined

  const matcher = new RegExp(
    `${escapeRegExp(prefix)}([A-Za-z0-9._+-]+)${escapeRegExp(suffix)}`,
  )
  const matched = page.match(matcher)?.[1]
  return isValidVersion(matched) ? matched : undefined
}

async function fetchText(url: string): Promise<string | undefined> {
  const headers = isGitHubApiUrl(url)
    ? buildGitHubApiHeaders()
    : WEB_FETCH_HEADERS
  const resp = await fetch(url, { headers })
  if (!resp.ok) {
    return undefined
  }
  return await resp.text()
}

// === Resolvers ===

export const resolveMihomo = async (): LatestVersionResolver => {
  const version = await getLatestRelease('MetaCubeX', 'mihomo')
  consola.debug(`mihomo latest release: ${version}`)

  const archMapping: ArchMapping = {
    'windows-x86_64': 'mihomo-windows-amd64-v1-{}.zip',
    'windows-x86_64-v2': 'mihomo-windows-amd64-v2-{}.zip',
    'windows-arm64': 'mihomo-windows-arm64-{}.zip',
    'linux-aarch64': 'mihomo-linux-arm64-{}.gz',
    'linux-amd64': 'mihomo-linux-amd64-v1-{}.gz',
    'linux-amd64-v2': 'mihomo-linux-amd64-v2-{}.gz',
    'darwin-arm64': 'mihomo-darwin-arm64-{}.gz',
    'darwin-x64': 'mihomo-darwin-amd64-v2-{}.gz',
  }

  return { name: 'mihomo', version, archMapping }
}

function extractCompleteVersionFromAssetList(
  page: string,
  archMapping: ArchMapping,
): string | undefined {
  let resolvedVersion: string | undefined

  for (const template of Object.values(archMapping)) {
    const version = extractVersionFromAssetList(page, template)
    if (!version) return undefined
    if (resolvedVersion && version !== resolvedVersion) return undefined
    resolvedVersion = version
  }

  return resolvedVersion
}

export const resolveMihomoAlpha = async (): LatestVersionResolver => {
  const archMapping: ArchMapping = {
    'windows-x86_64': 'mihomo-windows-amd64-v1-{}.zip',
    'windows-x86_64-v2': 'mihomo-windows-amd64-v2-{}.zip',
    'windows-arm64': 'mihomo-windows-arm64-{}.zip',
    'linux-aarch64': 'mihomo-linux-arm64-{}.gz',
    'linux-amd64': 'mihomo-linux-amd64-v1-{}.gz',
    'linux-amd64-v2': 'mihomo-linux-amd64-v2-{}.gz',
    'darwin-arm64': 'mihomo-darwin-arm64-{}.gz',
    'darwin-x64': 'mihomo-darwin-amd64-v2-{}.gz',
  }

  const [assetsPage, versionFileText] = await Promise.all([
    fetchText(MIHOMO_ALPHA_ASSETS_URL),
    fetchText(MIHOMO_ALPHA_VERSION_URL),
  ])

  let alphaReleaseHash: string | undefined
  if (assetsPage !== undefined) {
    // Upstream deletes and re-uploads Prerelease-Alpha assets non-atomically.
    // Require every mapped asset to be present at the same version before
    // recording it in manifest/version.json.
    alphaReleaseHash = extractCompleteVersionFromAssetList(
      assetsPage,
      archMapping,
    )
    if (!alphaReleaseHash) {
      throw new Error('Incomplete mihomo alpha release assets')
    }
  } else {
    const versionFromFile = versionFileText?.trim()
    if (isValidVersion(versionFromFile)) {
      alphaReleaseHash = versionFromFile
    }
  }

  if (!alphaReleaseHash) {
    throw new Error('Unable to resolve mihomo alpha version')
  }

  consola.debug(`mihomo alpha release: ${alphaReleaseHash}`)

  return { name: 'mihomo_alpha', version: alphaReleaseHash, archMapping }
}

const CLASH_RS_OWNER = 'oxi-proxy'
const CLASH_RS_REPO = 'clash-rs'

interface GitRefResponse {
  object: { type: string; sha: string; url: string }
}

async function fetchGitTagRef(
  owner: string,
  repo: string,
  tag: string,
): Promise<GitRefResponse | undefined> {
  const url = `https://api.github.com/repos/${owner}/${repo}/git/ref/tags/${encodeURIComponent(tag)}`
  const resp = await fetch(url, { headers: buildGitHubApiHeaders() })
  if (resp.status === 404) {
    return undefined
  }
  if (!resp.ok) {
    throw new Error(
      `GitHub API error: ${resp.statusText} (${resp.status}) — ${url}`,
    )
  }
  return resp.json() as Promise<GitRefResponse>
}

export const resolveClashRs = async (): LatestVersionResolver => {
  const version = await getLatestRelease(CLASH_RS_OWNER, CLASH_RS_REPO)
  consola.debug(`clash-rs latest release: ${version}`)

  const archMapping: ArchMapping = {
    'windows-x86_64': 'clash-rs-x86_64-pc-windows-msvc.exe',
    'windows-arm64': 'clash-rs-aarch64-pc-windows-msvc.exe',
    'linux-aarch64': 'clash-rs-aarch64-unknown-linux-gnu',
    'linux-amd64': 'clash-rs-x86_64-unknown-linux-gnu-static-crt',
    'darwin-arm64': 'clash-rs-aarch64-apple-darwin',
    'darwin-x64': 'clash-rs-x86_64-apple-darwin',
  }

  return { name: 'clash_rs', version, archMapping }
}

export const resolveClashRsAlpha = async (): LatestVersionResolver => {
  // Fetch commit SHA for the "latest" pre-release tag and the stable base version in parallel.
  // Upstream temporarily deletes `tags/latest` while rebuilding it, so fall back to the stable
  // release tag when `tags/latest` returns 404.
  const [latestRef, stableTag] = await Promise.all([
    fetchGitTagRef(CLASH_RS_OWNER, CLASH_RS_REPO, 'latest'),
    getLatestRelease(CLASH_RS_OWNER, CLASH_RS_REPO),
  ])
  const ref =
    latestRef ??
    (await githubFetch<GitRefResponse>(
      `https://api.github.com/repos/${CLASH_RS_OWNER}/${CLASH_RS_REPO}/git/ref/tags/${encodeURIComponent(stableTag)}`,
    ))

  // Dereference annotated tags to get the underlying commit SHA
  let commitSha = ref.object.sha
  if (ref.object.type === 'tag') {
    const tagObj = await githubFetch<{ object: { sha: string } }>(
      ref.object.url,
    )
    commitSha = tagObj.object.sha
  }

  const shortSha = commitSha.substring(0, 7)
  const baseVersion = stableTag.replace(/^v/, '')
  const alphaVersion = `${baseVersion}-alpha+sha.${shortSha}`
  consola.debug(`clash-rs alpha latest release: ${alphaVersion}`)

  const archMapping: ArchMapping = {
    'windows-x86_64': 'clash-rs-x86_64-pc-windows-msvc.exe',
    'windows-arm64': 'clash-rs-aarch64-pc-windows-msvc.exe',
    'linux-aarch64': 'clash-rs-aarch64-unknown-linux-gnu',
    'linux-amd64': 'clash-rs-x86_64-unknown-linux-gnu-static-crt',
    'darwin-arm64': 'clash-rs-aarch64-apple-darwin',
    'darwin-x64': 'clash-rs-x86_64-apple-darwin',
  }

  return { name: 'clash_rs_alpha', version: alphaVersion, archMapping }
}

export const resolveMeow = async (): LatestVersionResolver => {
  const version = await getLatestRelease('meow-rs', 'meow-rs')
  consola.debug(`meow-rs latest release: ${version}`)

  const archMapping: ArchMapping = {
    'windows-x86_64': 'meow-{}-x86_64-pc-windows-msvc.zip',
    'windows-arm64': 'meow-{}-aarch64-pc-windows-msvc.zip',
    'linux-aarch64': 'meow-{}-aarch64-unknown-linux-musl.tar.gz',
    'linux-amd64': 'meow-{}-x86_64-unknown-linux-musl.tar.gz',
    'darwin-arm64': 'meow-{}-aarch64-apple-darwin.tar.gz',
    'darwin-x64': 'meow-{}-x86_64-apple-darwin.tar.gz',
  }

  return { name: 'meow', version, archMapping }
}

const MEOW_ALPHA_RELEASE_URL =
  'https://api.github.com/repos/meow-rs/meow-rs/releases/tags/Prerelease-Alpha'

const MEOW_ALPHA_ARCH_MAPPING: ArchMapping = {
  'windows-x86_64': 'meow-{}-x86_64-pc-windows-msvc.zip',
  'windows-arm64': 'meow-{}-aarch64-pc-windows-msvc.zip',
  'linux-aarch64': 'meow-{}-aarch64-unknown-linux-musl.tar.gz',
  'linux-amd64': 'meow-{}-x86_64-unknown-linux-musl.tar.gz',
  'darwin-arm64': 'meow-{}-aarch64-apple-darwin.tar.gz',
  'darwin-x64': 'meow-{}-x86_64-apple-darwin.tar.gz',
}

export function resolveMeowAlphaRelease(
  release: GitHubRelease,
): ResolvedCoreVersion {
  if (release.tag_name !== 'Prerelease-Alpha' || !release.prerelease) {
    throw new Error('unexpected meow-rs alpha release metadata')
  }

  let commitSha: string | undefined

  for (const [arch, template] of Object.entries(
    MEOW_ALPHA_ARCH_MAPPING,
  ) as Array<[SupportedArch, string]>) {
    const [prefix, suffix] = template.split('{}')
    const matcher = new RegExp(
      `^${escapeRegExp(prefix)}alpha-([a-f0-9]{7,40})${escapeRegExp(suffix)}$`,
    )
    const matches = release.assets.filter((asset) => matcher.test(asset.name))
    if (matches.length !== 1) {
      throw new Error(`expected exactly one meow-rs alpha asset for ${arch}`)
    }

    const assetSha = matches[0].name.match(matcher)?.[1]
    if (!assetSha) {
      throw new Error(`meow-rs alpha asset for ${arch} has invalid metadata`)
    }
    if (commitSha && assetSha !== commitSha) {
      throw new Error('meow-rs alpha assets do not belong to the same commit')
    }

    commitSha = assetSha
  }

  if (!commitSha) {
    throw new Error('incomplete meow-rs alpha release assets')
  }

  return {
    name: 'meow_alpha',
    version: `alpha-${commitSha}`,
    archMapping: MEOW_ALPHA_ARCH_MAPPING,
  }
}

export const resolveMeowAlpha = async (): LatestVersionResolver => {
  const release = await githubFetch<GitHubRelease>(MEOW_ALPHA_RELEASE_URL)
  const result = resolveMeowAlphaRelease(release)
  consola.debug(`meow-rs alpha release: ${result.version}`)
  return result
}
