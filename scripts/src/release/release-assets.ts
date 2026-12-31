import { randomUUID } from 'node:crypto'
import type { Octokit } from 'octokit'
import { z } from 'zod'

export const assetSchema = z.object({
  id: z.int().positive(),
  name: z.string().min(1),
  state: z.string(),
  size: z.int().nonnegative(),
  digest: z.string().nullish(),
})

export type Asset = z.infer<typeof assetSchema>
export interface LocalAsset {
  name: string
  immutable?: boolean
  size: number
  digest: string
  body: () => Promise<Blob>
}

export interface ReleaseAssets {
  list(): Promise<Asset[]>
  upload(name: string, file: LocalAsset): Promise<Asset>
  rename(id: number, name: string): Promise<void>
  remove(asset: Asset): Promise<void>
}

type Repo = { owner: string; repo: string }

export async function listReleaseAssets(
  github: Octokit,
  repo: Repo,
  releaseId: number,
  publishedIds?: string,
) {
  const assets = await github.paginate(github.rest.repos.listReleaseAssets, {
    ...repo,
    release_id: releaseId,
    per_page: 100,
  })
  const uploaded = assets.filter((asset) => asset.state === 'uploaded')
  if (publishedIds == null) return uploaded
  const ids = new Set(
    z.array(z.int().positive()).nonempty().parse(JSON.parse(publishedIds)),
  )
  const current = uploaded.filter((asset) => ids.has(asset.id))
  if (current.length !== ids.size)
    throw new Error('Published release assets changed')

  return current
}

function unchanged(actual: Asset, expected: Asset) {
  return (
    actual.id === expected.id &&
    actual.name === expected.name &&
    actual.state === 'uploaded' &&
    actual.size === expected.size &&
    actual.digest === expected.digest
  )
}

export async function deleteReleaseAsset(
  url: string,
  token: string,
  asset: Asset,
  request = fetch,
) {
  if (asset.state !== 'uploaded')
    throw new Error('Refusing to delete unfinished asset')
  const headers = {
    authorization: `Bearer ${token}`,
    accept: 'application/vnd.github+json',
  }
  for (let attempt = 1; attempt <= 3; attempt++) {
    // Do not ask an SDK to decode the DELETE body or retry a mutation blindly.
    const response = await request(url, {
      method: 'DELETE',
      headers,
      signal: AbortSignal.timeout(30000),
    }).catch(() => undefined)
    if (response?.status === 204 || response?.status === 205) return
    console.warn(
      `DELETE asset ${asset.id} attempt ${attempt} HTTP ${response?.status ?? 'unknown'} x-github-request-id=${response?.headers.get('x-github-request-id') ?? 'unknown'}`,
    )
    await response?.body?.cancel().catch(() => {})
    const probe = await request(url, {
      headers,
      signal: AbortSignal.timeout(30000),
    })
    if (probe.status === 404) return
    const confirmed =
      probe.status === 200
        ? assetSchema.safeParse(await probe.json().catch(() => null)).data
        : undefined
    if (!confirmed || !unchanged(confirmed, asset)) {
      throw new Error(
        `Cannot confirm asset ${asset.id} after DELETE (HTTP ${probe.status} x-github-request-id=${probe.headers.get('x-github-request-id') ?? 'unknown'})`,
      )
    }
  }
  throw new Error(`Asset ${asset.id} still exists after 3 deletes`)
}

export function githubAssets(
  github: Octokit,
  repo: Repo,
  token: string,
  releaseId: number,
): ReleaseAssets {
  const slug = repo.owner + '/' + repo.repo

  return {
    async list() {
      const assets = await github.paginate(
        github.rest.repos.listReleaseAssets,
        { ...repo, release_id: releaseId, per_page: 100 },
      )

      return assets.map((asset) => assetSchema.parse(asset))
    },
    async upload(name, file) {
      const url = new URL(
        `https://uploads.github.com/repos/${slug}/releases/${releaseId}/assets`,
      )
      url.searchParams.set('name', name)
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${token}`,
          'content-type': file.name.endsWith('.json')
            ? 'application/json'
            : 'application/octet-stream',
        },
        body: await file.body(),
      })
      if (response.status !== 201)
        throw new Error(
          `Upload failed for ${file.name} (HTTP ${response.status})`,
        )

      return assetSchema.parse(await response.json())
    },
    async rename(id, name) {
      const { data } = await github.rest.repos.updateReleaseAsset({
        ...repo,
        asset_id: id,
        name,
      })
      if (data.id !== id || data.name !== name)
        throw new Error(`Failed to rename asset ${id} to ${name}`)
    },
    remove: (asset) =>
      deleteReleaseAsset(
        `https://api.github.com/repos/${slug}/releases/assets/${asset.id}`,
        token,
        asset,
      ),
  }
}

export async function retireAssets(api: ReleaseAssets, obsolete: Asset[]) {
  if (!obsolete.length) return
  const current = new Map((await api.list()).map((asset) => [asset.id, asset]))
  for (const old of obsolete) {
    const asset = current.get(old.id)
    if (!asset) continue
    if (!unchanged(asset, old))
      throw new Error(`Retired asset ${old.id} changed`)
    await api.remove(asset)
  }
}

function matches(asset: Asset, file: LocalAsset) {
  return (
    asset.state === 'uploaded' &&
    asset.size === file.size &&
    asset.digest === file.digest
  )
}

export class UnconfirmedPublication extends Error {}

// A failed PATCH may already have taken effect. Record the inverse by ID
// before sending it and unwind all changes in reverse order.
export async function replaceAssets(
  api: ReleaseAssets,
  files: LocalAsset[],
  commit?: (published: Asset[]) => Promise<void>,
) {
  const names = new Set(files.map((file) => file.name))
  if (!files.length || names.size !== files.length)
    throw new Error('Empty or duplicate release asset names')
  const previous = await api.list()
  const byName = new Map(previous.map((asset) => [asset.name, asset]))
  if (
    previous.some(
      (asset) => names.has(asset.name) && asset.state !== 'uploaded',
    )
  )
    throw new Error('Unfinished asset conflicts with publication')

  const staged: { file: LocalAsset; asset: Asset; old?: Asset }[] = []
  const backups: Asset[] = []
  const undo: Array<() => Promise<void>> = []
  const expected = new Map<string, number>()
  const pending = new Map<string, number | undefined>()
  try {
    for (const file of files) {
      const old = byName.get(file.name)
      if (old && matches(old, file)) {
        expected.set(file.name, old.id)
        continue
      }
      if (old && file.immutable)
        throw new Error(`Cannot replace immutable asset ${file.name}`)
      const name = 'nyanpasu-stage-' + randomUUID()
      pending.set(name, undefined)
      const asset = await api.upload(name, file)
      pending.set(name, asset.id)
      if (asset.name !== name || !matches(asset, file))
        throw new Error(`Staged asset mismatch for ${file.name}`)
      staged.push({ file, asset, old })
      expected.set(file.name, asset.id)
    }

    for (const { file, asset, old } of staged) {
      if (old) {
        const backup = {
          ...old,
          name: `nyanpasu-backup-${old.id}-${randomUUID()}`,
        }
        undo.push(() => api.rename(old.id, old.name))
        await api.rename(old.id, backup.name)
        backups.push(backup)
      }
      undo.push(() => api.rename(asset.id, asset.name))
      await api.rename(asset.id, file.name)
    }

    const final = new Map(
      (await api.list()).map((asset) => [asset.name, asset]),
    )
    const published = files.map((file) => {
      const asset = final.get(file.name)
      if (
        !asset ||
        asset.id !== expected.get(file.name) ||
        !matches(asset, file)
      )
        throw new Error(`Final asset mismatch for ${file.name}`)

      return asset
    })
    await commit?.(published)

    return { previous, backups, published }
  } catch (error) {
    if (error instanceof UnconfirmedPublication) throw error
    const failures = [error]
    for (const restore of undo.reverse()) {
      try {
        await restore()
      } catch (failure) {
        failures.push(failure)
      }
    }
    try {
      // A lost upload response may have left a completed temporary asset.
      for (const asset of await api.list()) {
        const id = pending.get(asset.name)
        if (
          pending.has(asset.name) &&
          (id === undefined || id === asset.id) &&
          asset.state === 'uploaded'
        )
          await api.remove(asset)
      }
    } catch (failure) {
      failures.push(failure)
    }
    if (failures.length > 1)
      throw new AggregateError(failures, 'Release rollback incomplete')
    throw error
  }
}
