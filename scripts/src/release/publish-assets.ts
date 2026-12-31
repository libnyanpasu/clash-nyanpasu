import { openAsBlob } from 'node:fs'
import { appendFile, readFile } from 'node:fs/promises'
import { join, relative, sep } from 'node:path'
import { Octokit } from 'octokit'
import { z } from 'zod'
import {
  CENTRAL_PUBLICATION_TARGETS,
  classifyPublicationArtifactDirectory,
  filesUnder,
  publicationName,
} from '../artifacts/central-publication.ts'
import { hashFile } from '../artifacts/sourceforge.ts'
import { defineCommand } from '../shared/cli.ts'
import { WORKSPACE_ROOT } from '../shared/repo-paths.ts'
import {
  canRetireUpdater,
  nightlyAssetName,
  nightlyFeed,
  nightlyPrefix,
  retainedNightlyFiles,
  type NightlyFeed,
} from '../updater/nightly-assets.ts'
import {
  collectUpdaterPlatforms,
  UPDATER_TARGETS,
} from '../updater/updater-platforms.ts'
import {
  assetSchema,
  githubAssets,
  listReleaseAssets,
  replaceAssets,
  retireAssets,
  UnconfirmedPublication,
  type Asset,
} from './release-assets.ts'

const nightlyTag = 'pre-release'
const ref = 'tags/' + nightlyTag
const environment = z.object({
  GITHUB_TOKEN: z.string().min(1),
  GITHUB_REPOSITORY: z.string().regex(/^[\w.-]+\/[\w.-]+$/),
  GITHUB_SHA: z.string().regex(/^[a-f0-9]{40}$/),
})

function repository(env: z.infer<typeof environment>) {
  const [owner, repo] = env.GITHUB_REPOSITORY.split('/')
  const github = new Octokit({
    auth: env.GITHUB_TOKEN,
    retry: { enabled: false },
  })
  const readTag = async () =>
    (await github.rest.git.getRef({ owner, repo, ref })).data.object.sha

  return { github, repo: { owner, repo }, readTag }
}

export async function releaseFiles(root: string, buildId?: string) {
  const names = new Set<string>()
  const files = []
  for (const path of await filesUnder(root)) {
    const file = relative(root, path)
    const original = publicationName(file)
    const name = nightlyAssetName(original, buildId)
    if (names.has(name)) throw new Error(`Duplicate release asset ${name}`)
    names.add(name)
    const { fileSize, sha256 } = await hashFile(path)
    if (!fileSize) throw new Error(`Empty release asset ${name}`)
    files.push({
      name,
      immutable: nightlyPrefix.test(name),
      size: fileSize,
      digest: 'sha256:' + sha256,
      body: () => openAsBlob(path),
      directory: file.split(sep)[0],
      browser_download_url: path,
    })
  }

  return files
}

const report = z.object({
  target: z.string(),
  buildId: z.string(),
  channel: z.literal('nightly'),
  artifacts: z
    .array(
      z.object({
        fileName: z.string(),
        fileSize: z.int().positive(),
        sha256: z.string(),
      }),
    )
    .nonempty(),
})

export async function verifyNightly(
  files: Awaited<ReturnType<typeof releaseFiles>>,
  reports: string,
  commit: string,
  runId: string,
  expectedBuildId: string,
) {
  const packages = new Map(files.map((file) => [file.name, file]))
  const [run, attempt, sha, extra] = expectedBuildId.split('-')
  if (
    run !== runId ||
    !/^\d+$/.test(attempt) ||
    sha !== commit ||
    extra !== undefined
  )
    throw new Error('Wrong build identity for nightly publication')
  for (const target of CENTRAL_PUBLICATION_TARGETS) {
    const manifest = report.parse(
      JSON.parse(
        await readFile(join(reports, 'manifests', target + '.json'), 'utf8'),
      ),
    )
    if (
      manifest.target !== target ||
      manifest.buildId !== expectedBuildId + '-' + target
    )
      throw new Error(`Wrong build identity for ${target}`)
    for (const entry of manifest.artifacts) {
      const file = packages.get(entry.fileName)
      if (
        !file ||
        classifyPublicationArtifactDirectory(file.directory) !== target ||
        file.size !== entry.fileSize ||
        file.digest !== 'sha256:' + entry.sha256
      )
        throw new Error(`Inventory mismatch for ${entry.fileName}`)
      packages.delete(entry.fileName)
    }
  }
  // Symbols are GitHub-only. Bind them to this checkout independently.
  for (const arch of ['x86_64', 'aarch64']) {
    const symbols = [...packages.values()].filter(
      (file) => file.directory === `Clash.Nyanpasu-windows-${arch}-symbols`,
    )
    const name = symbols[0]?.name
    const hash = name?.split('_')[1]
    if (
      symbols.length !== 1 ||
      !hash ||
      hash.length < 9 ||
      !commit.startsWith(hash) ||
      name !== `Clash.Nyanpasu_${hash}_windows-${arch}_symbols.7z`
    )
      throw new Error(`Missing Clash.Nyanpasu symbols for ${arch}`)
    packages.delete(name)
  }
  if (packages.size)
    throw new Error(
      'Unexpected release assets: ' + [...packages.keys()].join(', '),
    )

  // Final verification matches each remote digest to these exact local bytes,
  // including the signature and core policy for every updater archive.
  const config = join(
    WORKSPACE_ROOT,
    'backend/tauri/overrides/nightly.conf.json',
  )
  const { version } = z
    .object({ version: z.string() })
    .parse(JSON.parse(await readFile(config, 'utf8')))
  const platforms = await collectUpdaterPlatforms(
    files,
    (path) => readFile(path, 'utf8'),
    `${version}-alpha+${commit.slice(0, 7)}`,
    'nightly',
  )
  for (const target of UPDATER_TARGETS) {
    if (!platforms[target])
      throw new Error(`Missing updater platform ${target}`)
  }
}

// Match only known build outputs. A generic extension or product prefix is
// insufficient evidence that a user-uploaded asset belongs to the publisher.
const managedNightly = [
  /^Clash\.Nyanpasu_\d+\.\d+\.\d+-alpha\+[a-f0-9]{7}_(?:(?:aarch64|x64)\.dmg|(?:x86_64|aarch64)_(?:portable\.zip|fixed-webview_portable\.7z))$/,
  /^Clash\.Nyanpasu_\d+\.\d+\.\d+-alpha\.\d{14}\.g[a-f0-9]{7}_(?:amd64|arm64)\.(?:deb|AppImage(?:\.tar\.gz(?:\.sig|\.core-compat\.json)?)?)(?:\.sha256)?$/,
  /^Clash\.Nyanpasu-\d+\.\d+\.\d+-0\.alpha\.\d{14}\.g[a-f0-9]{7}\.(?:x86_64|aarch64)\.rpm(?:\.sha256)?$/,
  /^Clash\.Nyanpasu_[a-f0-9]{9,40}_windows-(?:x86_64|aarch64)_symbols\.7z$/,
  /^Clash\.Nyanpasu_\d+\.\d+\.\d+(?:-alpha\+[a-f0-9]{7})?_(?:fixed-webview-)?(?:arm64|x64)-(?:(?:setup\.nsis|updater)\.zip|(?:installer|setup|updater)\.exe)(?:\.sig|\.core-compat\.json)?$/,
  /^Clash\.Nyanpasu\.(?:x86_64|aarch64)\.app\.tar\.gz(?:\.sig|\.core-compat\.json)?$/,
  /^linuxdeploy-[a-f0-9]{7}-x86_64\.AppImage$/,
]

function managed(asset: Asset) {
  return (
    asset.state === 'uploaded' &&
    (managedNightly.some((pattern) =>
      pattern.test(asset.name.replace(nightlyPrefix, '')),
    ) ||
      (asset.name.slice(0, -36) === 'nyanpasu-backup-' + asset.id + '-' &&
        z.uuid().safeParse(asset.name.slice(-36)).success))
  )
}

export function obsoleteAssets(
  previous: Asset[],
  published: Asset[],
  backups: Asset[],
  prior: NightlyFeed[] = [],
) {
  const names = new Set(published.map((asset) => asset.name))
  const protectedFiles = retainedNightlyFiles(prior, names)

  return [
    ...backups,
    ...previous.filter(
      (asset) =>
        !names.has(asset.name) &&
        managed(asset) &&
        canRetireUpdater(asset.name, protectedFiles),
    ),
  ]
}

async function previousFeeds(
  github: Octokit,
  repo: { owner: string; repo: string },
  token: string,
) {
  try {
    const { data } = await github.rest.repos.getReleaseByTag({
      ...repo,
      tag: 'updater',
    })
    const assets = await listReleaseAssets(github, repo, data.id)
    const feeds: NightlyFeed[] = []
    for (const name of ['update-nightly.json', 'update-nightly-proxy.json']) {
      const asset = assets.find((item) => item.name === name)
      if (!asset) return []
      const response = await fetch(asset.url, {
        headers: {
          accept: 'application/octet-stream',
          authorization: `Bearer ${token}`,
        },
        signal: AbortSignal.timeout(30_000),
      })
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      feeds.push(nightlyFeed.parse(await response.json()))
    }

    return feeds
  } catch {
    console.warn(
      'Cannot establish the previous nightly feeds. Keeping older updater files.',
    )
    return []
  }
}

export const publishAssetsCommand = defineCommand({
  name: 'publish-assets',
  summary: 'Verify and replace GitHub release assets from the current build',
  env: environment.extend({
    GITHUB_RUN_ID: z.string().regex(/^\d+$/),
    GITHUB_OUTPUT: z.string().min(1),
    RELEASE_TAG: z.string().min(1),
  }),
  positionals: [
    {
      name: 'directory',
      required: true,
      description: 'Downloaded build artifacts',
    },
  ],
  options: {
    reports: {
      type: 'string',
      description: 'Six-target publication reports for pre-release',
    },
  },
  async run({ env, options, positionals }) {
    const tag = env.RELEASE_TAG
    const nightly = tag === nightlyTag
    let files: Awaited<ReturnType<typeof releaseFiles>>
    if (nightly) {
      if (!options.reports)
        throw new Error('Missing nightly publication reports')
      const { updaterBuildId } = z
        .object({ updaterBuildId: z.string().regex(/^\d+-\d+-[a-f0-9]{40}$/) })
        .parse(
          JSON.parse(
            await readFile(
              join(options.reports, 'publication-context.json'),
              'utf8',
            ),
          ),
        )
      files = await releaseFiles(positionals[0], updaterBuildId)
      await verifyNightly(
        files,
        options.reports,
        env.GITHUB_SHA,
        env.GITHUB_RUN_ID,
        updaterBuildId,
      )
    } else {
      files = await releaseFiles(positionals[0])
    }
    const { github, repo, readTag } = repository(env)
    const { data: release } = await github.rest.repos.getReleaseByTag({
      ...repo,
      tag,
    })
    const api = githubAssets(github, repo, env.GITHUB_TOKEN, release.id)
    const original = nightly ? await readTag() : undefined
    const prior = nightly
      ? await previousFeeds(github, repo, env.GITHUB_TOKEN)
      : []
    const result = await replaceAssets(api, files, async () => {
      if (!nightly) return
      if ((await readTag()) !== original)
        throw new Error('Nightly tag changed during upload')
      if (original === env.GITHUB_SHA) return
      try {
        const { data } = await github.rest.git.updateRef({
          ...repo,
          ref,
          sha: env.GITHUB_SHA,
          force: true,
        })
        if (data.object.sha !== env.GITHUB_SHA)
          throw new Error('Unexpected nightly tag response')
      } catch (error) {
        const current = await readTag().catch(() => undefined)
        if (current === original) throw error
        if (current !== env.GITHUB_SHA)
          throw new UnconfirmedPublication(
            'Cannot confirm nightly tag. Preserving verified assets and backups.',
            { cause: error },
          )
      }
    })
    if (!nightly) {
      await retireAssets(api, result.backups)
      return
    }

    const obsolete = obsoleteAssets(
      result.previous,
      result.published,
      result.backups,
      prior,
    )
    const priorMirrors = new Set<string>()
    for (const feed of prior) {
      for (const platform of Object.values(feed.platforms)) {
        if (platform.build_id) priorMirrors.add(platform.build_id)
      }
    }
    await appendFile(
      env.GITHUB_OUTPUT,
      `published_ids=${JSON.stringify(result.published.map((asset) => asset.id))}\nobsolete=${JSON.stringify(obsolete)}\nprior_mirrors=${prior.length ? JSON.stringify([...priorMirrors]) : ''}\n`,
    )
  },
})

export const retireNightlyCommand = defineCommand({
  name: 'retire-nightly',
  summary: 'Retire obsolete nightly IDs after updater publication',
  env: environment.extend({ OBSOLETE_ASSETS: z.string().min(1) }),
  async run({ env }) {
    const obsolete = z.array(assetSchema).parse(JSON.parse(env.OBSOLETE_ASSETS))
    if (!obsolete.every(managed)) throw new Error('Refusing unmanaged cleanup')
    const { github, repo, readTag } = repository(env)
    if ((await readTag()) !== env.GITHUB_SHA)
      throw new Error('Nightly tag changed before cleanup')
    const { data: release } = await github.rest.repos.getReleaseByTag({
      ...repo,
      tag: nightlyTag,
    })

    await retireAssets(
      githubAssets(github, repo, env.GITHUB_TOKEN, release.id),
      obsolete,
    )
  },
})
