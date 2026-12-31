import { mkdir, readFile, writeFile } from 'node:fs/promises'
import * as path from 'node:path'
import { parseArgs } from 'node:util'
import { Octokit } from 'octokit'
import { listReleaseAssets } from '../release/release-assets.ts'
import { execText } from '../shared/command.ts'
import { colorize, consola } from '../shared/logger.ts'
import { assetsForCommit } from './nightly-assets.ts'
import { latestBuild, publishUpdater } from './publish-updater.ts'
import {
  attachNightlySourceforgeMirrors,
  mapUpdaterPlatformUrls,
  parseSourceforgeMirrorManifest,
} from './sourceforge-mirrors.ts'
import {
  collectUpdaterPlatforms,
  UPDATER_TARGETS,
} from './updater-platforms.ts'

const GITHUB_PROXY = 'https://nyanpasu-script.majokeiko.com/'
const UPDATE_JSON_FILE = 'update-nightly.json'
const UPDATE_JSON_PROXY = 'update-nightly-proxy.json'

const { values: argv } = parseArgs({
  options: { 'cache-path': { type: 'string' } },
  strict: false,
})

function getGithubUrl(url: string): string {
  // The proxy expects the GitHub path without the github.com host, e.g.
  // https://nyanpasu-script.majokeiko.com/<owner>/<repo>/releases/download/...
  return new URL(
    url.replace(/^https?:\/\/github\.com\//, ''),
    GITHUB_PROXY,
  ).toString()
}

function getRepoContext() {
  const token = process.env['GITHUB_TOKEN']
  if (!token) throw new Error('GITHUB_TOKEN is required')
  const repoStr = process.env['GITHUB_REPOSITORY'] ?? ''
  const [owner, repo] = repoStr.split('/')
  if (!owner || !repo) throw new Error('GITHUB_REPOSITORY must be owner/repo')
  return { token, owner, repo }
}

async function getSignature(url: string) {
  const response = await fetch(url, {
    method: 'GET',
    headers: { 'Content-Type': 'application/octet-stream' },
  })
  if (!response.ok) {
    throw new Error(`Failed to fetch signature: HTTP ${response.status}`)
  }
  return response.text()
}

async function saveToCache(fileName: string, content: string) {
  const cachePath = argv['cache-path']
  if (typeof cachePath !== 'string' || !cachePath) return
  try {
    await mkdir(cachePath, { recursive: true })
    const filePath = path.join(cachePath, fileName)
    await writeFile(filePath, content)
    consola.success(colorize`cached file saved to: {gray.bold ${filePath}}`)
  } catch (err) {
    throw new Error(`Failed to save cache file: ${err}`)
  }
}

async function resolveUpdater() {
  if (!process.env['GITHUB_TOKEN']) {
    throw new Error('GITHUB_TOKEN is required')
  }
  consola.start('start to generate updater files')

  const { token, owner, repo } = getRepoContext()
  const github = new Octokit({ auth: token })
  const options = { owner, repo }

  const tauriNightlyPath = path.join(
    process.cwd(),
    'backend/tauri/overrides/nightly.conf.json',
  )
  const tauriNightly = JSON.parse(await readFile(tauriNightlyPath, 'utf8'))

  consola.debug('resolve latest pre-release files...')
  const { data: latestPreRelease } = await github.rest.repos.getReleaseByTag({
    ...options,
    tag: 'pre-release',
  })

  const publishedIds = process.env['PUBLISHED_ASSET_IDS'] || undefined
  const inventory = await listReleaseAssets(
    github,
    options,
    latestPreRelease.id,
    publishedIds,
  )
  const commit = await execText('git', {
    args: ['rev-parse', '--verify', 'refs/tags/pre-release^{commit}'],
  })
  const assets = publishedIds ? inventory : assetsForCommit(inventory, commit)
  const latestContent = assets.find((asset) => asset.name === 'latest.json')
  let shortHash = latestContent
    ? await latestBuild(latestContent.browser_download_url)
    : undefined

  if (!shortHash) {
    // Must match the fixed-length hash prepare-nightly.ts signs into the build.
    shortHash = commit.slice(0, 7)
  }

  consola.info(`latest pre-release short hash: ${shortHash}`)

  const collectedPlatforms = await collectUpdaterPlatforms(
    assets,
    getSignature,
    `${tauriNightly.version}-alpha+${shortHash}`,
    'nightly',
  )
  const sourceforgeJson = process.env['SOURCEFORGE_MIRRORS_JSON']?.trim()
  const sourceforgeManifest = sourceforgeJson
    ? parseSourceforgeMirrorManifest(sourceforgeJson)
    : undefined
  const sourceforgeMirrors = sourceforgeManifest
    ? attachNightlySourceforgeMirrors(
        collectedPlatforms,
        assets,
        sourceforgeManifest,
        process.env['GITHUB_SHA'] ?? '',
        shortHash,
        process.env['GITHUB_RUN_ID'] ?? '',
        process.env['GITHUB_RUN_ATTEMPT'] ?? '',
      )
    : collectedPlatforms
  const updateData = {
    name: `v${tauriNightly.version}-alpha+${shortHash}`,
    notes: 'Nightly build. Full changes see commit history.',
    pub_date: sourceforgeManifest?.publishedAt ?? new Date().toISOString(),
    platforms: sourceforgeMirrors,
  }

  consola.info(updateData)
  for (const target of UPDATER_TARGETS) {
    if (!updateData.platforms[target]) {
      throw new Error(`failed to parse release for "${target}"`)
    }
  }

  const updateDataNew = {
    ...updateData,
    platforms: mapUpdaterPlatformUrls(updateData.platforms, getGithubUrl),
  }

  consola.debug('update updater files...')
  const mainContent = JSON.stringify(updateData, null, 2)
  const proxyContent = JSON.stringify(updateDataNew, null, 2)

  await publishUpdater(github, options, token, {
    [UPDATE_JSON_FILE]: mainContent,
    [UPDATE_JSON_PROXY]: proxyContent,
  })
  await saveToCache(UPDATE_JSON_FILE, mainContent)
  await saveToCache(UPDATE_JSON_PROXY, proxyContent)

  consola.success('updater files updated')
}

resolveUpdater().catch((err) => {
  consola.fatal(err)
  process.exit(1)
})
