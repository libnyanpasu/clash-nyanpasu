import { z } from 'zod'

export const nightlyPrefix = /^nightly-(\d+)-(\d+)-([0-9a-f]{40})-/
const updaterFile =
  /(?:\.nsis\.zip|-updater\.zip|\.app\.tar\.gz|\.AppImage\.tar\.gz)(?:\.sig|\.core-compat\.json)?$/

export function nightlyAssetName(name: string, buildId?: string) {
  if (!buildId) return name
  // GitHub normalizes the product's space. Mirror URLs must use the same basename.
  const normalized = name.replace(/^Clash Nyanpasu(?=[_.-])/, 'Clash.Nyanpasu')

  return updaterFile.test(normalized)
    ? `nightly-${buildId}-${normalized}`
    : normalized
}

// Manual regeneration lacks the workflow's verified IDs. Select one whole
// generation for the tagged commit, never a mixture of available platforms.
export function assetsForCommit<T extends { name: string }>(
  assets: T[],
  commit: string,
) {
  const generations = assets
    .map((asset) => nightlyPrefix.exec(asset.name))
    .filter((match): match is RegExpExecArray => match?.[3] === commit)
  const current = generations.sort(
    (a, b) => Number(b[1]) - Number(a[1]) || Number(b[2]) - Number(a[2]),
  )[0]
  if (!current) return assets.filter((asset) => !nightlyPrefix.test(asset.name))

  return assets.filter((asset) => asset.name.startsWith(current[0]))
}

export const nightlyFeed = z.object({
  platforms: z
    .record(
      z.string(),
      z.object({ url: z.url(), build_id: z.string().optional() }),
    )
    .refine((platforms) => Object.keys(platforms).length > 0),
})
export type NightlyFeed = z.infer<typeof nightlyFeed>

// A failed run may have moved the tag without publishing a feed. Retain
// the actual previous URLs, including any legacy unversioned packages.
export function retainedNightlyFiles(
  feeds: NightlyFeed[],
  current: Set<string>,
) {
  const keep = new Set<string>()
  for (const feed of feeds) {
    for (const platform of Object.values(feed.platforms)) {
      let name: string
      try {
        const url = new URL(platform.url)
        name = decodeURIComponent(url.pathname.split('/').at(-1)!)
      } catch {
        // A malformed escape in a prior feed must never abort tag promotion.
        return undefined
      }
      // Replaying the same publication gives no evidence about N-1.
      if (!updaterFile.test(name) || current.has(name)) return undefined
      keep.add(name)
      keep.add(name + '.sig')
      keep.add(name + '.core-compat.json')
    }
  }

  return keep.size ? keep : undefined
}

export function canRetireUpdater(
  name: string,
  protectedFiles: Set<string> | undefined,
) {
  return (
    !updaterFile.test(name) ||
    (protectedFiles !== undefined && !protectedFiles.has(name))
  )
}
