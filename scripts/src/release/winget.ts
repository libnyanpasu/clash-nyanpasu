import { createHash } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import * as path from 'node:path'
import { Octokit } from 'octokit'
import semver from 'semver'
import { z } from 'zod'
import { CliUsageError, defineCommand, runCliCommand } from '../shared/cli.ts'
import { consola } from '../shared/logger.ts'

export type WingetChannel = 'stable' | 'prerelease'
export type WingetArch = 'x64' | 'arm64'

export const WINGET_MANIFEST_VERSION = '1.10.0'
export const WINGET_UPSTREAM_OWNER = 'microsoft'
export const WINGET_UPSTREAM_REPO = 'winget-pkgs'

export const WINGET_DEFAULTS = {
  stablePackageIdentifier: 'LibNyanpasu.clash-nyanpasu',
  prereleasePackageIdentifier: 'LibNyanpasu.clash-nyanpasu.Pre-release',
  publisher: 'LibNyanpasu',
  publisherUrl: 'https://github.com/libnyanpasu',
  publisherSupportUrl: 'https://github.com/libnyanpasu/clash-nyanpasu/issues',
  author: 'LibNyanpasu',
  packageName: 'Clash Nyanpasu',
  packageUrl: 'https://nyanpasu.org',
  documentationLabel: 'Installation Guide',
  documentationUrl: 'https://nyanpasu.org/tutorial/install',
  license: 'GPL-3.0-only',
  licenseUrl: 'https://github.com/libnyanpasu/clash-nyanpasu/blob/HEAD/LICENSE',
  copyright: 'Copyright © 2024-2027 LibNyanpasu',
  copyrightUrl: 'https://nyanpasu.org',
  shortDescription: 'A Clash GUI based on Tauri.',
  description:
    'Clash Nyanpasu! (∠・ω< )⌒☆ An opinionated Clash GUI based on Tauri.',
  moniker: 'clash-nyanpasu',
  tags: [
    'clash',
    'clash-meta',
    'clash-nyanpasu',
    'clash-rs',
    'mihomo',
    'proxy',
    'rust',
    'tauri',
  ],
} as const

const VCREDIST_BY_ARCH: Record<WingetArch, string> = {
  x64: 'Microsoft.VCRedist.2015+.x64',
  arm64: 'Microsoft.VCRedist.2015+.arm64',
}

const RELEASE_NOTES_MAX_LENGTH = 10_000
const SHORT_DESCRIPTION_MAX_LENGTH = 256
const SHA256_RE = /^sha256:([0-9a-f]{64})$/i
const ROLLING_TAGS = new Set(['pre-release', 'nightly', 'updater'])

export interface ReleaseAssetLike {
  name: string
  browser_download_url: string
  digest?: string | null
}

export interface ReleaseLike {
  tag_name: string
  draft: boolean
  prerelease: boolean
  body?: string | null
  published_at?: string | null
  html_url?: string
  assets: ReleaseAssetLike[]
}

export interface WingetInstallerEntry {
  architecture: WingetArch
  installerUrl: string
  installerSha256: string
  dependencyIdentifier: string
}

export interface WingetManifestFiles {
  directory: string
  versionFile: { path: string; content: string }
  localeFile: { path: string; content: string }
  installerFile: { path: string; content: string }
}

export type ChannelDecision =
  | { skip: true; reason: string }
  | { skip: false; version: string; packageIdentifier: string }

/**
 * Validates whether a GitHub Release can be published to WinGet for the chosen
 * channel. Rolling tags (such as `pre-release`) are rejected because WinGet
 * requires immutable per-version URLs and checksums.
 */
export function resolveWingetTarget(
  release: Pick<ReleaseLike, 'tag_name' | 'draft' | 'prerelease'>,
  channel: WingetChannel,
  packageIdOverride?: string,
): ChannelDecision {
  const tag = release.tag_name.trim()
  if (ROLLING_TAGS.has(tag)) {
    throw new Error(
      `Refusing to publish rolling tag "${tag}" to WinGet: WinGet requires immutable per-version download URLs and SHA256 hashes.`,
    )
  }
  if (release.draft) {
    return { skip: true, reason: `release ${tag} is still a draft` }
  }
  const stripped = tag.replace(/^v/, '')
  const validVersion = semver.valid(stripped)
  if (!validVersion) {
    throw new Error(`Release tag "${tag}" is not a valid semver version`)
  }
  const isPrerelease =
    release.prerelease || semver.prerelease(validVersion) !== null
  if (channel === 'stable' && isPrerelease) {
    return {
      skip: true,
      reason: `release ${tag} is a prerelease and channel is stable`,
    }
  }
  if (channel === 'prerelease' && !isPrerelease) {
    return {
      skip: true,
      reason: `release ${tag} is stable and channel is prerelease`,
    }
  }
  const packageIdentifier =
    packageIdOverride ??
    (channel === 'stable'
      ? WINGET_DEFAULTS.stablePackageIdentifier
      : WINGET_DEFAULTS.prereleasePackageIdentifier)
  return { skip: false, version: validVersion, packageIdentifier }
}

/**
 * Parses a GitHub release asset `digest` string (`sha256:<64 hex>`) into the
 * uppercase hex format expected by WinGet manifests.
 */
export function parseSha256Digest(digest: string | null | undefined): string {
  if (!digest) {
    throw new Error('Release asset is missing sha256 digest')
  }
  const match = SHA256_RE.exec(digest.trim())
  if (!match) {
    throw new Error(`Unsupported release asset digest format: "${digest}"`)
  }
  return match[1].toUpperCase()
}

function standardInstallers(version: string) {
  return (['x64', 'arm64'] as const).map((arch) => ({
    arch,
    filename: `Clash.Nyanpasu_${version}_${arch}-installer.exe`,
  }))
}

export function selectWingetInstallers(
  version: string,
  assets: readonly ReleaseAssetLike[],
  resolvedDigests?: ReadonlyMap<string, string>,
): WingetInstallerEntry[] {
  const entries: WingetInstallerEntry[] = []
  for (const candidate of standardInstallers(version)) {
    const asset = assets.find((item) => item.name === candidate.filename)
    if (!asset) {
      throw new Error(
        `Missing required Windows installer asset: ${candidate.filename}`,
      )
    }
    const digest = resolvedDigests?.get(asset.name) ?? asset.digest
    entries.push({
      architecture: candidate.arch,
      installerUrl: asset.browser_download_url,
      installerSha256: parseSha256Digest(digest),
      dependencyIdentifier: VCREDIST_BY_ARCH[candidate.arch],
    })
  }
  return entries
}

/**
 * Computes the canonical `microsoft/winget-pkgs` manifest directory path for a
 * package identifier and version.
 */
export function manifestDirectory(
  packageIdentifier: string,
  version: string,
): string {
  const parts = packageIdentifier.split('.')
  if (parts.length < 2 || parts.some((part) => !part)) {
    throw new Error(`Invalid WinGet package identifier: "${packageIdentifier}"`)
  }
  const firstLetter = parts[0][0].toLowerCase()
  return ['manifests', firstLetter, ...parts, version].join('/')
}

function stripDisallowedCharacters(text: string): string {
  let result = ''
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0
    if (
      code === 0x09 ||
      code === 0x0a ||
      (code >= 0x20 && code !== 0x7f && code !== 0x200b)
    ) {
      result += ch
    }
  }
  return result
}

/**
 * Strips disallowed ASCII control characters and normalizes line endings for
 * WinGet `ReleaseNotes`.
 */
export function sanitizeReleaseNotes(
  body: string | null | undefined,
): string | undefined {
  if (!body) return undefined
  // Strip C0 control chars except \n and \t, plus zero-width spaces.
  const cleaned = stripDisallowedCharacters(body.replace(/\r\n?/g, '\n')).trim()
  if (!cleaned) return undefined
  if (cleaned.length <= RELEASE_NOTES_MAX_LENGTH) return cleaned
  return `${cleaned.slice(0, RELEASE_NOTES_MAX_LENGTH - 3).trimEnd()}...`
}

function formatYamlScalar(value: string): string {
  if (
    value === '' ||
    value.includes('\n') ||
    value.startsWith(' ') ||
    value.endsWith(' ') ||
    /^[-?:,[\]{}#&*!|>'"%@`]/.test(value) ||
    /:\s/.test(value) ||
    /\s#/.test(value) ||
    /^(true|false|null|~|yes|no|on|off)$/i.test(value) ||
    /^[+-]?\d+(\.\d+)?$/.test(value)
  ) {
    return JSON.stringify(value)
  }
  return value
}

function formatBlockText(text: string): string[] {
  const lines = text.split('\n')
  return ['|-', ...lines.map((line) => (line === '' ? '' : `  ${line}`))]
}

function formatReleaseDate(publishedAt: string | null | undefined): string {
  if (!publishedAt) {
    return new Date().toISOString().slice(0, 10)
  }
  const date = new Date(publishedAt)
  if (Number.isNaN(date.getTime())) {
    throw new Error(`Invalid release published_at timestamp: "${publishedAt}"`)
  }
  return date.toISOString().slice(0, 10)
}

export interface BuildWingetManifestsInput {
  packageIdentifier: string
  version: string
  sourceRepo: string
  tag: string
  releaseNotes?: string
  releaseDate: string
  installers: readonly WingetInstallerEntry[]
}

/**
 * Renders the three canonical WinGet manifest YAML files conforming to schema
 * `1.10.0`.
 */
export function buildWingetManifests(
  input: BuildWingetManifestsInput,
): WingetManifestFiles {
  const {
    packageIdentifier,
    version,
    sourceRepo,
    tag,
    releaseNotes,
    releaseDate,
    installers,
  } = input
  if (installers.length === 0) {
    throw new Error('At least one installer entry is required')
  }
  if (WINGET_DEFAULTS.shortDescription.length > SHORT_DESCRIPTION_MAX_LENGTH) {
    throw new Error('ShortDescription exceeds WinGet limit')
  }
  const dir = manifestDirectory(packageIdentifier, version)
  const releaseNotesUrl = `https://github.com/${sourceRepo}/releases/tag/${encodeURIComponent(tag)}`

  const versionLines = [
    `# yaml-language-server: $schema=https://aka.ms/winget-manifest.version.${WINGET_MANIFEST_VERSION}.schema.json`,
    '',
    `PackageIdentifier: ${packageIdentifier}`,
    `PackageVersion: ${formatYamlScalar(version)}`,
    'DefaultLocale: en-US',
    'ManifestType: version',
    `ManifestVersion: ${WINGET_MANIFEST_VERSION}`,
  ]

  const localeLines = [
    `# yaml-language-server: $schema=https://aka.ms/winget-manifest.defaultLocale.${WINGET_MANIFEST_VERSION}.schema.json`,
    '',
    `PackageIdentifier: ${packageIdentifier}`,
    `PackageVersion: ${formatYamlScalar(version)}`,
    'PackageLocale: en-US',
    `Publisher: ${formatYamlScalar(WINGET_DEFAULTS.publisher)}`,
    `PublisherUrl: ${WINGET_DEFAULTS.publisherUrl}`,
    `PublisherSupportUrl: ${WINGET_DEFAULTS.publisherSupportUrl}`,
    `Author: ${formatYamlScalar(WINGET_DEFAULTS.author)}`,
    `PackageName: ${formatYamlScalar(WINGET_DEFAULTS.packageName)}`,
    `PackageUrl: ${WINGET_DEFAULTS.packageUrl}`,
    `License: ${WINGET_DEFAULTS.license}`,
    `LicenseUrl: ${WINGET_DEFAULTS.licenseUrl}`,
    `Copyright: ${formatYamlScalar(WINGET_DEFAULTS.copyright)}`,
    `CopyrightUrl: ${WINGET_DEFAULTS.copyrightUrl}`,
    `ShortDescription: ${formatYamlScalar(WINGET_DEFAULTS.shortDescription)}`,
    `Description: ${formatYamlScalar(WINGET_DEFAULTS.description)}`,
    `Moniker: ${WINGET_DEFAULTS.moniker}`,
    'Tags:',
    ...WINGET_DEFAULTS.tags.map((tagName) => `- ${tagName}`),
  ]
  if (releaseNotes) {
    if (releaseNotes.includes('\n')) {
      const [indicator, ...indented] = formatBlockText(releaseNotes)
      localeLines.push(`ReleaseNotes: ${indicator}`, ...indented)
    } else {
      localeLines.push(`ReleaseNotes: ${formatYamlScalar(releaseNotes)}`)
    }
  }
  localeLines.push(
    `ReleaseNotesUrl: ${releaseNotesUrl}`,
    'Documentations:',
    `- DocumentLabel: ${formatYamlScalar(WINGET_DEFAULTS.documentationLabel)}`,
    `  DocumentUrl: ${WINGET_DEFAULTS.documentationUrl}`,
    'ManifestType: defaultLocale',
    `ManifestVersion: ${WINGET_MANIFEST_VERSION}`,
  )

  const installerLines = [
    `# yaml-language-server: $schema=https://aka.ms/winget-manifest.installer.${WINGET_MANIFEST_VERSION}.schema.json`,
    '',
    `PackageIdentifier: ${packageIdentifier}`,
    `PackageVersion: ${formatYamlScalar(version)}`,
    'InstallerType: exe',
    'InstallModes:',
    '- interactive',
    '- silent',
    '- silentWithProgress',
    // rc.1 uses the product name as the uninstall key and defaults the
    // publisher to the second component of the Tauri identifier.
    'AppsAndFeaturesEntries:',
    `- DisplayName: ${WINGET_DEFAULTS.packageName}`,
    '  Publisher: elaina',
    `  ProductCode: ${WINGET_DEFAULTS.packageName}`,
    'UpgradeBehavior: install',
    `ReleaseDate: ${releaseDate}`,
    'Installers:',
  ]
  for (const installer of installers) {
    for (const scope of ['user', 'machine']) {
      installerLines.push(
        `- Architecture: ${installer.architecture}`,
        `  Scope: ${scope}`,
        '  InstallerSwitches:',
        '    Silent: /S',
        '    SilentWithProgress: /P',
        `    Custom: ${scope === 'user' ? '/CurrentUser' : '/AllUsers'}`,
        '    Upgrade: /UPDATE',
        '    InstallLocation: /D=<INSTALLPATH>',
        `  InstallerUrl: ${installer.installerUrl}`,
        `  InstallerSha256: ${installer.installerSha256}`,
      )
      // WinGet applies --scope to dependencies too. VCRedist only ships
      // machine packages, so user installs rely on the installer's CRT check.
      if (scope === 'machine') {
        installerLines.push(
          '  ElevationRequirement: elevatesSelf',
          '  Dependencies:',
          '    PackageDependencies:',
          `    - PackageIdentifier: ${installer.dependencyIdentifier}`,
        )
      }
    }
  }
  installerLines.push(
    'ManifestType: installer',
    `ManifestVersion: ${WINGET_MANIFEST_VERSION}`,
  )

  return {
    directory: dir,
    versionFile: {
      path: `${dir}/${packageIdentifier}.yaml`,
      content: `${versionLines.join('\n')}\n`,
    },
    localeFile: {
      path: `${dir}/${packageIdentifier}.locale.en-US.yaml`,
      content: `${localeLines.join('\n')}\n`,
    },
    installerFile: {
      path: `${dir}/${packageIdentifier}.installer.yaml`,
      content: `${installerLines.join('\n')}\n`,
    },
  }
}

async function computeRemoteSha256(url: string): Promise<string> {
  const response = await fetch(url, { signal: AbortSignal.timeout(120_000) })
  if (!response.ok) {
    await response.body?.cancel()
    throw new Error(`Failed to download ${url}: HTTP ${response.status}`)
  }
  const hasher = createHash('sha256')
  if (!response.body) {
    throw new Error(`Empty response body downloading ${url}`)
  }
  for await (const chunk of response.body) {
    hasher.update(chunk)
  }
  return `sha256:${hasher.digest('hex')}`
}

async function ensureMissingDigests(
  version: string,
  assets: readonly ReleaseAssetLike[],
): Promise<Map<string, string>> {
  const digests = new Map<string, string>()
  const names = new Set(
    standardInstallers(version).map((item) => item.filename),
  )
  for (const asset of assets) {
    if (!names.has(asset.name) || asset.digest) continue
    consola.info(`Computing sha256 for ${asset.name} (digest absent in API)...`)
    digests.set(
      asset.name,
      await computeRemoteSha256(asset.browser_download_url),
    )
  }
  return digests
}

async function writeManifestsToDir(
  outputDir: string,
  manifests: WingetManifestFiles,
): Promise<void> {
  const files = [
    manifests.versionFile,
    manifests.localeFile,
    manifests.installerFile,
  ]
  for (const file of files) {
    const target = path.join(outputDir, file.path)
    await mkdir(path.dirname(target), { recursive: true })
    await writeFile(target, file.content, 'utf8')
  }
}

async function pathExistsInRepo(
  octokit: Octokit,
  owner: string,
  repo: string,
  repoPath: string,
): Promise<boolean> {
  try {
    await octokit.rest.repos.getContent({ owner, repo, path: repoPath })
    return true
  } catch (error) {
    if (
      typeof error === 'object' &&
      error !== null &&
      'status' in error &&
      error.status === 404
    ) {
      return false
    }
    throw error
  }
}

async function waitForForkReady(
  octokit: Octokit,
  owner: string,
  repo: string,
): Promise<string> {
  for (let attempt = 0; attempt < 10; attempt++) {
    try {
      const { data } = await octokit.rest.repos.get({ owner, repo })
      return data.default_branch
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 2_000))
    }
  }
  throw new Error(`Timed out waiting for fork ${owner}/${repo} to become ready`)
}

async function submitWingetPullRequest(options: {
  token: string
  forkOwnerOverride?: string
  manifests: WingetManifestFiles
  packageIdentifier: string
  version: string
  sourceRepo: string
  tag: string
}): Promise<string | undefined> {
  const {
    token,
    forkOwnerOverride,
    manifests,
    packageIdentifier,
    version,
    sourceRepo,
    tag,
  } = options
  const octokit = new Octokit({ auth: token })

  const alreadyPublished = await pathExistsInRepo(
    octokit,
    WINGET_UPSTREAM_OWNER,
    WINGET_UPSTREAM_REPO,
    manifests.directory,
  )
  if (alreadyPublished) {
    consola.info(
      `WinGet manifest ${manifests.directory} already exists upstream; skipping PR.`,
    )
    return undefined
  }

  const { data: upstreamRepo } = await octokit.rest.repos.get({
    owner: WINGET_UPSTREAM_OWNER,
    repo: WINGET_UPSTREAM_REPO,
  })
  const baseBranch = upstreamRepo.default_branch
  const { data: baseRef } = await octokit.rest.git.getRef({
    owner: WINGET_UPSTREAM_OWNER,
    repo: WINGET_UPSTREAM_REPO,
    ref: `heads/${baseBranch}`,
  })
  const baseSha = baseRef.object.sha

  const { data: viewer } = await octokit.rest.users.getAuthenticated()
  const forkOwner = forkOwnerOverride || viewer.login
  const forkRepo = WINGET_UPSTREAM_REPO

  const forkExists = await pathExistsInRepo(
    octokit,
    forkOwner,
    forkRepo,
    'README.md',
  )
  if (!forkExists) {
    consola.info(`Creating fork ${forkOwner}/${forkRepo}...`)
    await octokit.rest.repos.createFork({
      owner: WINGET_UPSTREAM_OWNER,
      repo: WINGET_UPSTREAM_REPO,
      ...(forkOwnerOverride && forkOwnerOverride !== viewer.login
        ? { organization: forkOwnerOverride }
        : {}),
    })
    await waitForForkReady(octokit, forkOwner, forkRepo)
  }

  const branchName = `clash-nyanpasu-${version.replace(/[^A-Za-z0-9._-]/g, '-')}`
  const files = [
    manifests.versionFile,
    manifests.localeFile,
    manifests.installerFile,
  ]

  const treeEntries = await Promise.all(
    files.map(async (file) => {
      const { data: blob } = await octokit.rest.git.createBlob({
        owner: forkOwner,
        repo: forkRepo,
        content: file.content,
        encoding: 'utf-8',
      })
      return {
        path: file.path,
        mode: '100644' as const,
        type: 'blob' as const,
        sha: blob.sha,
      }
    }),
  )

  const { data: tree } = await octokit.rest.git.createTree({
    owner: forkOwner,
    repo: forkRepo,
    base_tree: baseSha,
    tree: treeEntries,
  })

  const title = `New version: ${packageIdentifier} version ${version}`
  const { data: commit } = await octokit.rest.git.createCommit({
    owner: forkOwner,
    repo: forkRepo,
    message: title,
    tree: tree.sha,
    parents: [baseSha],
  })

  const refPath = `heads/${branchName}`
  try {
    await octokit.rest.git.createRef({
      owner: forkOwner,
      repo: forkRepo,
      ref: `refs/${refPath}`,
      sha: commit.sha,
    })
  } catch (error) {
    if (
      typeof error === 'object' &&
      error !== null &&
      'status' in error &&
      error.status === 422
    ) {
      await octokit.rest.git.updateRef({
        owner: forkOwner,
        repo: forkRepo,
        ref: refPath,
        sha: commit.sha,
        force: true,
      })
    } else {
      throw error
    }
  }

  const head = `${forkOwner}:${branchName}`
  const { data: existingPrs } = await octokit.rest.pulls.list({
    owner: WINGET_UPSTREAM_OWNER,
    repo: WINGET_UPSTREAM_REPO,
    state: 'open',
    head,
    base: baseBranch,
  })
  if (existingPrs.length > 0) {
    consola.success(`Updated existing WinGet PR: ${existingPrs[0].html_url}`)
    return existingPrs[0].html_url
  }

  const { data: pr } = await octokit.rest.pulls.create({
    owner: WINGET_UPSTREAM_OWNER,
    repo: WINGET_UPSTREAM_REPO,
    title,
    head,
    base: baseBranch,
    body: [
      `Automated manifest update for **${packageIdentifier}** \`${version}\`.`,
      '',
      `- Release: https://github.com/${sourceRepo}/releases/tag/${encodeURIComponent(tag)}`,
      `- Manifest schema: \`${WINGET_MANIFEST_VERSION}\``,
      '- Includes user and machine Windows EXE installers (`x64`, `arm64`) with VC++ Redistributable dependencies for machine installs.',
    ].join('\n'),
  })
  consola.success(`Opened WinGet PR: ${pr.html_url}`)
  return pr.html_url
}

function parseRepoSlug(repoSlug: string): { owner: string; repo: string } {
  const [owner, repo] = repoSlug.split('/')
  if (!owner || !repo || repoSlug.split('/').length !== 2) {
    throw new CliUsageError(`Expected owner/repo slug, got "${repoSlug}"`)
  }
  return { owner, repo }
}

const envSchema = z.object({
  GITHUB_TOKEN: z.string().optional(),
  GITHUB_REPOSITORY: z.string().optional(),
  RELEASE_TAG: z.string().optional(),
  WINGET_GITHUB_TOKEN: z.string().optional(),
  WINGET_FORK_OWNER: z.string().optional(),
})

export const wingetCommand = defineCommand({
  name: 'pnpm run ops release winget-publish',
  summary:
    'Generate WinGet 1.10.0 manifests for a release and optionally open a PR on microsoft/winget-pkgs',
  options: {
    tag: {
      type: 'string',
      description: 'GitHub release tag to publish (or RELEASE_TAG env)',
      placeholder: 'v2.0.1',
    },
    repo: {
      type: 'string',
      description: 'Source GitHub repository (owner/repo)',
      placeholder: 'libnyanpasu/clash-nyanpasu',
    },
    channel: {
      type: 'string',
      default: 'stable',
      description: 'Release channel: stable or prerelease',
      placeholder: 'stable|prerelease',
    },
    'package-id': {
      type: 'string',
      description: 'Override the WinGet PackageIdentifier',
    },
    'output-dir': {
      type: 'string',
      description: 'Write the generated manifest YAML files to this directory',
    },
    submit: {
      type: 'boolean',
      default: false,
      description: 'Open or update a pull request on microsoft/winget-pkgs',
    },
    'skip-if-unconfigured': {
      type: 'boolean',
      default: false,
      description:
        'Exit successfully when --submit is set without WINGET_GITHUB_TOKEN',
    },
  },
  env: envSchema,
  envDocs: [
    {
      name: 'GITHUB_TOKEN',
      description: 'Optional token for reading the source GitHub release',
    },
    {
      name: 'WINGET_GITHUB_TOKEN',
      description:
        'GitHub token with permission to fork/push winget-pkgs and open PRs (required for --submit)',
    },
    {
      name: 'WINGET_FORK_OWNER',
      description:
        'Optional owner/org hosting the winget-pkgs fork (defaults to the token user)',
    },
  ],
  async run({ options, env, stdout }) {
    const channel = options.channel
    if (channel !== 'stable' && channel !== 'prerelease') {
      throw new CliUsageError(
        `Invalid --channel "${channel}": expected "stable" or "prerelease"`,
      )
    }
    const tag = options.tag ?? env.RELEASE_TAG
    if (!tag) {
      throw new CliUsageError('--tag or RELEASE_TAG is required')
    }
    const sourceRepo =
      options.repo ?? env.GITHUB_REPOSITORY ?? 'libnyanpasu/clash-nyanpasu'
    const { owner, repo } = parseRepoSlug(sourceRepo)

    const sourceOctokit = new Octokit({
      auth: env.GITHUB_TOKEN || undefined,
    })
    const { data: release } = await sourceOctokit.rest.repos.getReleaseByTag({
      owner,
      repo,
      tag,
    })

    const target = resolveWingetTarget(release, channel, options['package-id'])
    if (target.skip) {
      consola.info(`Skipping WinGet publication: ${target.reason}`)
      return
    }

    const fallbackDigests = await ensureMissingDigests(
      target.version,
      release.assets,
    )
    const installers = selectWingetInstallers(
      target.version,
      release.assets,
      fallbackDigests,
    )
    const manifests = buildWingetManifests({
      packageIdentifier: target.packageIdentifier,
      version: target.version,
      sourceRepo,
      tag: release.tag_name,
      releaseNotes: sanitizeReleaseNotes(release.body),
      releaseDate: formatReleaseDate(release.published_at),
      installers,
    })

    if (options['output-dir']) {
      await writeManifestsToDir(options['output-dir'], manifests)
      consola.success(
        `Wrote WinGet manifests to ${path.join(options['output-dir'], manifests.directory)}`,
      )
    } else if (!options.submit) {
      stdout(manifests.directory)
    }

    if (options.submit) {
      const token = env.WINGET_GITHUB_TOKEN
      if (!token) {
        if (options['skip-if-unconfigured']) {
          consola.warn(
            'WINGET_GITHUB_TOKEN is not configured; skipping WinGet PR submission.',
          )
          return
        }
        throw new CliUsageError(
          'WINGET_GITHUB_TOKEN is required when --submit is passed',
        )
      }
      await submitWingetPullRequest({
        token,
        forkOwnerOverride: env.WINGET_FORK_OWNER,
        manifests,
        packageIdentifier: target.packageIdentifier,
        version: target.version,
        sourceRepo,
        tag: release.tag_name,
      })
    }
  },
})

if (import.meta.main) {
  await runCliCommand(wingetCommand)
}
