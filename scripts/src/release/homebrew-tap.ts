import { createHash } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import * as path from 'node:path'
import { Octokit } from 'octokit'
import semver from 'semver'
import { z } from 'zod'
import { CliUsageError, defineCommand, runCliCommand } from '../shared/cli.ts'
import { consola } from '../shared/logger.ts'
import { listReleaseAssets } from './release-assets.ts'

export type HomebrewChannel = 'stable' | 'nightly'

export const DEFAULT_TAP_REPO = 'libnyanpasu/homebrew-tap'
export const DEFAULT_SOURCE_REPO = 'libnyanpasu/clash-nyanpasu'
export const DEFAULT_HOMEPAGE = 'https://nyanpasu.org'
export const STABLE_CASK_TOKEN = 'clash-nyanpasu'
export const NIGHTLY_CASK_TOKEN = 'clash-nyanpasu@nightly'

const SHA256_RE = /^sha256:([0-9a-f]{64})$/i
const STABLE_DMG_RE = /^Clash\.Nyanpasu_(\d+\.\d+\.\d+)_(aarch64|x64)\.dmg$/
const NIGHTLY_DMG_RE =
  /^Clash\.Nyanpasu_(\d+\.\d+\.\d+-alpha)\+([0-9a-f]+)_(aarch64|x64)\.dmg$/i

export interface ReleaseAssetLike {
  name: string
  browser_download_url: string
  digest?: string | null
}

export interface SelectedMacosAssets {
  channel: HomebrewChannel
  caskToken: string
  caskVersion: string
  armAsset: ReleaseAssetLike
  intelAsset: ReleaseAssetLike
  armSha256: string
  intelSha256: string
}

export function parseSha256Digest(digest: string | null | undefined): string {
  if (!digest) {
    throw new Error('Release asset is missing sha256 digest')
  }
  const match = SHA256_RE.exec(digest.trim())
  if (!match) {
    throw new Error(`Unsupported release asset digest format: "${digest}"`)
  }
  return match[1].toLowerCase()
}

export function selectMacosAssets(
  channel: HomebrewChannel,
  assets: readonly ReleaseAssetLike[],
  resolvedDigests?: ReadonlyMap<string, string>,
): SelectedMacosAssets {
  const pattern = channel === 'stable' ? STABLE_DMG_RE : NIGHTLY_DMG_RE
  let arm: { asset: ReleaseAssetLike; version: string } | undefined
  let intel: { asset: ReleaseAssetLike; version: string } | undefined

  for (const asset of assets) {
    const match = pattern.exec(asset.name)
    if (!match) continue
    if (channel === 'stable') {
      const [, rawVersion, arch] = match
      if (!semver.valid(rawVersion)) continue
      if (arch === 'aarch64') arm = { asset, version: rawVersion }
      if (arch === 'x64') intel = { asset, version: rawVersion }
    } else {
      const [, baseVersion, commitHash, arch] = match
      // Encode `<version>-alpha+<hash>` as Homebrew CSV version `<version>-alpha,<hash>`
      // so `version.csv.first` + `+` + `version.csv.second` reconstructs the DMG filename.
      const caskVersion = `${baseVersion},${commitHash.toLowerCase()}`
      if (arch === 'aarch64') arm = { asset, version: caskVersion }
      if (arch === 'x64') intel = { asset, version: caskVersion }
    }
  }

  if (!arm) {
    throw new Error(`Missing macOS aarch64 DMG asset for channel "${channel}"`)
  }
  if (!intel) {
    throw new Error(`Missing macOS x64 DMG asset for channel "${channel}"`)
  }
  if (arm.version !== intel.version) {
    throw new Error(
      `Mismatched macOS DMG versions: aarch64=${arm.version}, x64=${intel.version}`,
    )
  }

  const armDigest = resolvedDigests?.get(arm.asset.name) ?? arm.asset.digest
  const intelDigest =
    resolvedDigests?.get(intel.asset.name) ?? intel.asset.digest

  return {
    channel,
    caskToken: channel === 'stable' ? STABLE_CASK_TOKEN : NIGHTLY_CASK_TOKEN,
    caskVersion: arm.version,
    armAsset: arm.asset,
    intelAsset: intel.asset,
    armSha256: parseSha256Digest(armDigest),
    intelSha256: parseSha256Digest(intelDigest),
  }
}

export interface RenderCaskInput {
  selected: SelectedMacosAssets
  sourceRepo: string
  homepage: string
  tag: string
}

/**
 * Renders a Homebrew Cask definition following the modern `preflight_steps`
 * declarative DSL (no deprecated Ruby `postflight` / `system_command` blocks).
 */
export function renderCask(input: RenderCaskInput): string {
  const { selected, sourceRepo, homepage, tag } = input
  const isNightly = selected.channel === 'nightly'
  const conflictToken = isNightly ? STABLE_CASK_TOKEN : NIGHTLY_CASK_TOKEN
  const urlLine = isNightly
    ? `  url "https://github.com/${sourceRepo}/releases/download/${tag}/Clash.Nyanpasu_#{version.csv.first}+#{version.csv.second}_#{arch}.dmg",`
    : `  url "https://github.com/${sourceRepo}/releases/download/v#{version}/Clash.Nyanpasu_#{version}_#{arch}.dmg",`

  const livecheckBlock = isNightly
    ? [
        '  livecheck do',
        '    skip "Rolling nightly build updated by CI"',
        '  end',
      ]
    : ['  livecheck do', '    url :url', '    strategy :github_latest', '  end']

  const caveatsLines = isNightly
    ? [
        '  caveats <<~EOS',
        '    This cask installs an unsigned nightly build of Clash Nyanpasu.',
        '    Because the upstream `pre-release` release rotates daily, run `brew update`',
        '    before installing or upgrading if a download returns HTTP 404.',
        '  EOS',
      ]
    : [
        '  caveats <<~EOS',
        '    Clash Nyanpasu is not currently signed or notarized by Apple.',
        '    This cask clears the quarantine attribute during installation.',
        '  EOS',
      ]

  const lines = [
    `cask "${selected.caskToken}" do`,
    '  arch arm: "aarch64", intel: "x64"',
    '',
    `  version "${selected.caskVersion}"`,
    `  sha256 arm:   "${selected.armSha256}",`,
    `         intel: "${selected.intelSha256}"`,
    '',
    urlLine,
    `      verified: "github.com/${sourceRepo}/"`,
    `  name "${isNightly ? 'Clash Nyanpasu Nightly' : 'Clash Nyanpasu'}"`,
    `  desc "${isNightly ? 'Nightly build of Clash Nyanpasu, a Clash GUI based on Tauri' : 'Clash GUI based on Tauri'}"`,
    `  homepage "${homepage}"`,
    '',
    ...livecheckBlock,
    '',
    `  conflicts_with cask: "${conflictToken}"`,
    '  depends_on macos: :monterey',
    '',
    '  app "Clash Nyanpasu.app"',
    '',
    '  preflight_steps do',
    '    run "xattr", args: ["-cr", "{{staged_path}}/Clash Nyanpasu.app"]',
    '  end',
    '',
    '  zap trash: [',
    '    "~/Library/Application Support/Clash Nyanpasu",',
    '    "~/Library/Caches/moe.elaina.clash.nyanpasu",',
    '    "~/Library/Saved Application State/moe.elaina.clash.nyanpasu.savedState",',
    '    "~/Library/WebKit/moe.elaina.clash.nyanpasu",',
    '  ]',
    '',
    ...caveatsLines,
    'end',
  ]
  return `${lines.join('\n')}\n`
}

export function renderTapReadme(options: {
  tapRepo: string
  sourceRepo: string
  homepage: string
}): string {
  const { tapRepo, sourceRepo, homepage } = options
  const tapName = tapRepo.replace(/\/homebrew-/, '/')
  return [
    '# Clash Nyanpasu Homebrew Tap',
    '',
    `Official Homebrew tap for [Clash Nyanpasu](${homepage}) ([source](https://github.com/${sourceRepo})).`,
    '',
    'macOS release bundles are not yet signed or notarized with an Apple Developer certificate, so they cannot be accepted into `homebrew/cask`. Both casks clear the quarantine attribute via `preflight_steps` during installation.',
    '',
    '## Install',
    '',
    '```sh',
    `brew tap ${tapName}`,
    '```',
    '',
    '### Stable',
    '',
    '```sh',
    `brew install --cask ${STABLE_CASK_TOKEN}`,
    '```',
    '',
    '### Nightly',
    '',
    '```sh',
    `brew install --cask ${NIGHTLY_CASK_TOKEN}`,
    '```',
    '',
    '> **Note:** `clash-nyanpasu` and `clash-nyanpasu@nightly` conflict because both install `Clash Nyanpasu.app`. The nightly cask tracks the rolling `pre-release` release updated by CI; run `brew update` before installing or upgrading if a previous build returns HTTP 404.',
    '',
    '## Upgrade',
    '',
    '```sh',
    'brew update',
    `brew upgrade --cask ${STABLE_CASK_TOKEN}`,
    '```',
    '',
  ].join('\n')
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
  channel: HomebrewChannel,
  assets: readonly ReleaseAssetLike[],
): Promise<Map<string, string>> {
  const pattern = channel === 'stable' ? STABLE_DMG_RE : NIGHTLY_DMG_RE
  const digests = new Map<string, string>()
  for (const asset of assets) {
    if (!pattern.test(asset.name) || asset.digest) continue
    consola.info(`Computing sha256 for ${asset.name} (digest absent in API)...`)
    digests.set(
      asset.name,
      await computeRemoteSha256(asset.browser_download_url),
    )
  }
  return digests
}

async function publishCaskToTap(options: {
  token: string
  tapRepo: string
  caskPath: string
  content: string
  commitMessage: string
}): Promise<void> {
  const { token, tapRepo, caskPath, content, commitMessage } = options
  const { owner, repo } = parseRepoSlug(tapRepo)
  const octokit = new Octokit({ auth: token })

  let existingSha: string | undefined
  try {
    const { data } = await octokit.rest.repos.getContent({
      owner,
      repo,
      path: caskPath,
    })
    if (!Array.isArray(data) && data.type === 'file') {
      existingSha = data.sha
      const existingContent = Buffer.from(data.content, 'base64').toString(
        'utf8',
      )
      if (existingContent === content) {
        consola.info(`${caskPath} is already up to date in ${tapRepo}.`)
        return
      }
    }
  } catch (error) {
    if (!(
      typeof error === 'object' &&
      error !== null &&
      'status' in error &&
      error.status === 404
    )) {
      throw error
    }
  }

  await octokit.rest.repos.createOrUpdateFileContents({
    owner,
    repo,
    path: caskPath,
    message: commitMessage,
    content: Buffer.from(content, 'utf8').toString('base64'),
    ...(existingSha ? { sha: existingSha } : {}),
  })
  consola.success(`Updated ${caskPath} in ${tapRepo}`)
}

function parseRepoSlug(repoSlug: string): { owner: string; repo: string } {
  const parts = repoSlug.split('/')
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    throw new CliUsageError(`Expected owner/repo slug, got "${repoSlug}"`)
  }
  return { owner: parts[0], repo: parts[1] }
}

const envSchema = z.object({
  GITHUB_TOKEN: z.string().optional(),
  GITHUB_REPOSITORY: z.string().optional(),
  PUBLISHED_ASSET_IDS: z.string().optional(),
  RELEASE_TAG: z.string().optional(),
  HOMEBREW_TAP_TOKEN: z.string().optional(),
})

export const homebrewTapCommand = defineCommand({
  name: 'pnpm run ops release homebrew-tap',
  summary:
    'Generate Homebrew Casks for stable or nightly releases and optionally publish them to the tap repository',
  options: {
    channel: {
      type: 'string',
      description: 'Release channel: stable or nightly',
      placeholder: 'stable|nightly',
    },
    tag: {
      type: 'string',
      description:
        'GitHub release tag (defaults to pre-release for nightly; required for stable or RELEASE_TAG env)',
    },
    'source-repo': {
      type: 'string',
      description: 'Source GitHub repository (owner/repo)',
      placeholder: DEFAULT_SOURCE_REPO,
    },
    'tap-repo': {
      type: 'string',
      default: DEFAULT_TAP_REPO,
      description: 'Target Homebrew tap repository (owner/repo)',
    },
    'output-dir': {
      type: 'string',
      description:
        'Write generated Casks/<token>.rb (and README.md) to this directory',
    },
    publish: {
      type: 'boolean',
      default: false,
      description: 'Commit the generated cask file to the tap repository',
    },
    'skip-if-unconfigured': {
      type: 'boolean',
      default: false,
      description:
        'Exit successfully when --publish is set without HOMEBREW_TAP_TOKEN',
    },
  },
  env: envSchema,
  envDocs: [
    {
      name: 'GITHUB_TOKEN',
      description: 'Optional token for reading the source GitHub release',
    },
    {
      name: 'HOMEBREW_TAP_TOKEN',
      description:
        'Token with contents:write permission on the target Homebrew tap repository (required for --publish)',
    },
  ],
  async run({ options, env, stdout }) {
    const channel = options.channel
    if (channel !== 'stable' && channel !== 'nightly') {
      throw new CliUsageError(
        `Invalid --channel "${channel ?? ''}": expected "stable" or "nightly"`,
      )
    }
    const tag =
      options.tag ??
      env.RELEASE_TAG ??
      (channel === 'nightly' ? 'pre-release' : undefined)
    if (!tag) {
      throw new CliUsageError('--tag or RELEASE_TAG is required for stable')
    }
    const sourceRepo =
      options['source-repo'] ?? env.GITHUB_REPOSITORY ?? DEFAULT_SOURCE_REPO
    const tapRepo = options['tap-repo']
    const { owner, repo } = parseRepoSlug(sourceRepo)

    const sourceOctokit = new Octokit({ auth: env.GITHUB_TOKEN || undefined })
    const { data: release } = await sourceOctokit.rest.repos.getReleaseByTag({
      owner,
      repo,
      tag,
    })

    if (release.draft) {
      consola.info(`Skipping Homebrew tap update: release ${tag} is a draft`)
      return
    }
    if (channel === 'stable' && release.prerelease) {
      consola.info(
        `Skipping stable Homebrew tap update: release ${tag} is a prerelease`,
      )
      return
    }

    const assets = await listReleaseAssets(
      sourceOctokit,
      { owner, repo },
      release.id,
      env.PUBLISHED_ASSET_IDS,
    )
    const fallbackDigests = await ensureMissingDigests(channel, assets)
    const selected = selectMacosAssets(channel, assets, fallbackDigests)
    const caskContent = renderCask({
      selected,
      sourceRepo,
      homepage: DEFAULT_HOMEPAGE,
      tag: release.tag_name,
    })
    const caskPath = `Casks/${selected.caskToken}.rb`

    if (options['output-dir']) {
      const targetCask = path.join(options['output-dir'], caskPath)
      await mkdir(path.dirname(targetCask), { recursive: true })
      await writeFile(targetCask, caskContent, 'utf8')
      const readmePath = path.join(options['output-dir'], 'README.md')
      await writeFile(
        readmePath,
        renderTapReadme({
          tapRepo,
          sourceRepo,
          homepage: DEFAULT_HOMEPAGE,
        }),
        'utf8',
      )
      consola.success(
        `Wrote ${caskPath} and README.md to ${options['output-dir']}`,
      )
    } else if (!options.publish) {
      stdout(caskContent)
    }

    if (options.publish) {
      const token = env.HOMEBREW_TAP_TOKEN
      if (!token) {
        if (options['skip-if-unconfigured']) {
          consola.warn(
            'HOMEBREW_TAP_TOKEN is not configured; skipping Homebrew tap update.',
          )
          return
        }
        throw new CliUsageError(
          'HOMEBREW_TAP_TOKEN is required when --publish is passed',
        )
      }
      await publishCaskToTap({
        token,
        tapRepo,
        caskPath,
        content: caskContent,
        commitMessage: `${selected.caskToken} ${selected.caskVersion}`,
      })
    }
  },
})

if (import.meta.main) {
  await runCliCommand(homebrewTapCommand)
}
