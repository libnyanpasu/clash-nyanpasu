import { createHash } from 'node:crypto'
import type { Octokit } from 'octokit'
import semver from 'semver'
import { z } from 'zod'
import {
  githubAssets,
  replaceAssets,
  retireAssets,
} from '../release/release-assets.ts'

export async function latestBuild(url: string, request = fetch) {
  const response = await request(url, { signal: AbortSignal.timeout(30000) })
  if (response.status === 404) return undefined
  if (!response.ok) throw new Error(`latest.json HTTP ${response.status}`)
  const text = (await response.text()).trim()
  if (!text) throw new Error('Empty latest.json')
  const { version } = z
    .object({ version: z.string().min(1) })
    .parse(JSON.parse(text))

  return semver.parse(version)?.build[0]
}

export async function updaterReleaseId(
  github: Octokit,
  repo: { owner: string; repo: string },
) {
  try {
    const { data } = await github.rest.repos.getReleaseByTag({
      ...repo,
      tag: 'updater',
    })

    return data.id
  } catch (error) {
    if (!(error instanceof Error && 'status' in error && error.status === 404))
      throw error
    const { data } = await github.rest.repos.createRelease({
      ...repo,
      tag_name: 'updater',
      name: 'Updater',
      body: 'files for programs to check for updates',
      prerelease: true,
    })

    return data.id
  }
}

export async function publishUpdater(
  github: Octokit,
  repo: { owner: string; repo: string },
  token: string,
  feeds: Record<string, string>,
) {
  const releaseId = await updaterReleaseId(github, repo)
  const api = githubAssets(github, repo, token, releaseId)
  const files = Object.entries(feeds).map(([name, content]) => ({
    name,
    size: Buffer.byteLength(content),
    digest: 'sha256:' + createHash('sha256').update(content).digest('hex'),
    body: async () => new Blob([content]),
  }))

  const { backups } = await replaceAssets(api, files)
  await retireAssets(api, backups)
}
