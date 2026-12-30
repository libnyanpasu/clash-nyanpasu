import { cp, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import semver from 'semver'
import { CliUsageError, defineCommand, runCliCommand } from '../shared/cli.ts'

export const RELEASE_TAG_PATTERN = /^v\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/
export const DEFAULT_MAX_STABLE = 8
export const DEFAULT_MAX_NEWER_PRERELEASES = 4

export interface ArchivedSnapshotEntry {
  tag: string
  version: string
  commit: string
  prerelease: boolean
  publishedAt: string
}

export interface SnapshotsArchiveIndex {
  schemaVersion: 1
  snapshots: ArchivedSnapshotEntry[]
}

export interface DeployedVersionEntry {
  id: string
  label: string
  channel: 'nightly' | 'release' | 'prerelease'
  version: string
  commit: string
  publishedAt: string
  path: string
}

export interface DeployedVersionsManifest {
  schemaVersion: 1
  defaultVersion: string
  versions: DeployedVersionEntry[]
}

export function validateReleaseTag(tag: string): string {
  if (!RELEASE_TAG_PATTERN.test(tag)) {
    throw new CliUsageError(
      `Invalid release tag "${tag}": expected SemVer tag matching ${RELEASE_TAG_PATTERN}`,
    )
  }
  const parsed = semver.parse(tag.slice(1))
  if (!parsed) {
    throw new CliUsageError(`Invalid SemVer in release tag "${tag}"`)
  }
  return parsed.version
}

export function compareSnapshotsDescending(
  a: ArchivedSnapshotEntry,
  b: ArchivedSnapshotEntry,
): number {
  const verA = semver.valid(a.tag.slice(1)) ?? a.version
  const verB = semver.valid(b.tag.slice(1)) ?? b.version
  if (semver.valid(verA) && semver.valid(verB)) {
    return semver.rcompare(verA, verB)
  }
  return b.publishedAt.localeCompare(a.publishedAt)
}

export function pruneSnapshots(
  entries: readonly ArchivedSnapshotEntry[],
  limits: { maxStable?: number; maxNewerPrereleases?: number } = {},
): {
  retained: ArchivedSnapshotEntry[]
  pruned: ArchivedSnapshotEntry[]
} {
  const maxStable = limits.maxStable ?? DEFAULT_MAX_STABLE
  const maxNewerPrereleases =
    limits.maxNewerPrereleases ?? DEFAULT_MAX_NEWER_PRERELEASES

  const sorted = [...entries].sort(compareSnapshotsDescending)
  const stables = sorted.filter((entry) => !entry.prerelease)
  const retainedStables = stables.slice(0, maxStable)
  const highestStableSemver =
    retainedStables.length > 0
      ? semver.valid(retainedStables[0].tag.slice(1))
      : null

  const retainedPrereleases = sorted
    .filter((entry) => {
      if (!entry.prerelease) return false
      const ver = semver.valid(entry.tag.slice(1))
      if (!ver) return false
      return !highestStableSemver || semver.gt(ver, highestStableSemver)
    })
    .slice(0, maxNewerPrereleases)

  const retainedTags = new Set([
    ...retainedStables.map((e) => e.tag),
    ...retainedPrereleases.map((e) => e.tag),
  ])
  const retained = sorted.filter((e) => retainedTags.has(e.tag))
  const pruned = sorted.filter((e) => !retainedTags.has(e.tag))
  return { retained, pruned }
}

async function pathExists(target: string): Promise<boolean> {
  return Boolean(await stat(target).catch(() => null))
}

async function readArchiveIndex(
  archiveDir: string,
): Promise<SnapshotsArchiveIndex> {
  const indexPath = join(archiveDir, 'snapshots.json')
  if (!(await pathExists(indexPath))) {
    return { schemaVersion: 1, snapshots: [] }
  }
  const raw = JSON.parse(
    await readFile(indexPath, 'utf8'),
  ) as Partial<SnapshotsArchiveIndex>
  if (raw.schemaVersion !== 1 || !Array.isArray(raw.snapshots)) {
    throw new CliUsageError(`Corrupt snapshots.json in ${archiveDir}`, 1)
  }
  return { schemaVersion: 1, snapshots: raw.snapshots }
}

async function writeArchiveIndex(
  archiveDir: string,
  snapshots: ArchivedSnapshotEntry[],
): Promise<void> {
  await mkdir(archiveDir, { recursive: true })
  const payload: SnapshotsArchiveIndex = {
    schemaVersion: 1,
    snapshots: [...snapshots].sort(compareSnapshotsDescending),
  }
  await writeFile(
    join(archiveDir, 'snapshots.json'),
    `${JSON.stringify(payload, null, 2)}\n`,
    'utf8',
  )
}

export async function snapshotReleaseDemo(params: {
  distDir: string
  archiveDir: string
  tag: string
  version?: string
  commit: string
  prerelease?: boolean
  publishedAt?: string
}): Promise<{ retained: ArchivedSnapshotEntry[]; prunedTags: string[] }> {
  const normalizedVersion = validateReleaseTag(params.tag)
  const entryHtml = join(params.distDir, 'index.html')
  if (!(await pathExists(entryHtml))) {
    throw new CliUsageError(
      `Snapshot dist is missing index.html: ${params.distDir}`,
      1,
    )
  }

  const versionDir = join(params.archiveDir, 'versions', params.tag)
  await rm(versionDir, { recursive: true, force: true })
  await mkdir(join(params.archiveDir, 'versions'), { recursive: true })
  await cp(params.distDir, versionDir, { recursive: true })
  // Archived snapshots are strictly app-only; Theme Studio stays evergreen at /studio/.
  await rm(join(versionDir, 'studio'), { recursive: true, force: true })

  const index = await readArchiveIndex(params.archiveDir)
  const inferredPrerelease =
    params.prerelease ?? semver.prerelease(normalizedVersion) !== null
  const nextEntry: ArchivedSnapshotEntry = {
    tag: params.tag,
    version: params.version || normalizedVersion,
    commit: params.commit,
    prerelease: inferredPrerelease,
    publishedAt: params.publishedAt || new Date().toISOString(),
  }

  const merged = [
    nextEntry,
    ...index.snapshots.filter((existing) => existing.tag !== params.tag),
  ]
  const { retained, pruned } = pruneSnapshots(merged)

  const prunedTags: string[] = []
  for (const dropped of pruned) {
    prunedTags.push(dropped.tag)
    await rm(join(params.archiveDir, 'versions', dropped.tag), {
      recursive: true,
      force: true,
    })
  }

  await writeArchiveIndex(params.archiveDir, retained)
  return { retained, prunedTags }
}

export async function deleteReleaseDemoSnapshot(params: {
  archiveDir: string
  tag: string
}): Promise<{ removed: boolean; remaining: number }> {
  validateReleaseTag(params.tag)
  const index = await readArchiveIndex(params.archiveDir)
  const filtered = index.snapshots.filter((entry) => entry.tag !== params.tag)
  const versionDir = join(params.archiveDir, 'versions', params.tag)
  const dirExisted = await pathExists(versionDir)
  await rm(versionDir, { recursive: true, force: true })
  await writeArchiveIndex(params.archiveDir, filtered)
  return {
    removed: dirExisted || filtered.length !== index.snapshots.length,
    remaining: filtered.length,
  }
}

export async function assembleWebDemoSite(params: {
  distDir: string
  outDir: string
  archiveDir?: string
  version: string
  commit: string
  publishedAt?: string
}): Promise<DeployedVersionsManifest> {
  if (!(await pathExists(join(params.distDir, 'index.html')))) {
    throw new CliUsageError(
      `Nightly demo dist is missing index.html: ${params.distDir}`,
      1,
    )
  }
  if (!(await pathExists(join(params.distDir, 'studio', 'index.html')))) {
    throw new CliUsageError(
      `Nightly demo dist is missing studio/index.html: ${params.distDir}`,
      1,
    )
  }

  await rm(params.outDir, { recursive: true, force: true })
  await mkdir(params.outDir, { recursive: true })
  await cp(params.distDir, params.outDir, { recursive: true })

  const versions: DeployedVersionEntry[] = [
    {
      id: 'nightly',
      label: 'Nightly',
      channel: 'nightly',
      version: params.version,
      commit: params.commit,
      publishedAt: params.publishedAt || new Date().toISOString(),
      path: '.',
    },
  ]

  if (params.archiveDir && (await pathExists(params.archiveDir))) {
    const index = await readArchiveIndex(params.archiveDir)
    const { retained } = pruneSnapshots(index.snapshots)
    for (const snapshot of retained) {
      validateReleaseTag(snapshot.tag)
      const snapshotSource = join(params.archiveDir, 'versions', snapshot.tag)
      if (!(await pathExists(join(snapshotSource, 'index.html')))) {
        continue
      }
      const targetDir = join(params.outDir, 'v', snapshot.tag)
      await mkdir(join(params.outDir, 'v'), { recursive: true })
      await cp(snapshotSource, targetDir, { recursive: true })
      versions.push({
        id: snapshot.tag,
        label: snapshot.tag,
        channel: snapshot.prerelease ? 'prerelease' : 'release',
        version: snapshot.version,
        commit: snapshot.commit,
        publishedAt: snapshot.publishedAt,
        path: `v/${snapshot.tag}`,
      })
    }
  }

  const manifest: DeployedVersionsManifest = {
    schemaVersion: 1,
    defaultVersion: 'nightly',
    versions,
  }
  await writeFile(
    join(params.outDir, 'versions.json'),
    `${JSON.stringify(manifest, null, 2)}\n`,
    'utf8',
  )
  await writeFile(join(params.outDir, '.nojekyll'), '', 'utf8')
  return manifest
}

function requireOption(value: string | undefined, flag: string): string {
  if (!value || !value.trim()) {
    throw new CliUsageError(`Missing required option --${flag}`)
  }
  return value.trim()
}

export const webDemoCommand = defineCommand({
  name: 'pnpm run ops release web-demo',
  summary:
    'Snapshot, prune, delete, and assemble multi-version web demo deployments',
  options: {
    mode: {
      type: 'string',
      placeholder: 'snapshot|delete|assemble',
      description: 'Operation mode: snapshot, delete, or assemble',
    },
    dist: {
      type: 'string',
      placeholder: 'dir',
      description: 'Built dist-demo directory',
    },
    archive: {
      type: 'string',
      placeholder: 'dir',
      description: 'Checked-out refs/web-demo/snapshots archive directory',
    },
    out: {
      type: 'string',
      placeholder: 'dir',
      description: 'Output _site directory for GitHub Pages (assemble mode)',
    },
    tag: {
      type: 'string',
      placeholder: 'vX.Y.Z',
      description: 'Release tag for snapshot or delete mode',
    },
    version: {
      type: 'string',
      placeholder: 'X.Y.Z',
      description: 'Semantic version string for metadata',
    },
    commit: {
      type: 'string',
      placeholder: 'sha',
      description: 'Git commit SHA for metadata',
    },
    'published-at': {
      type: 'string',
      placeholder: 'iso8601',
      description: 'UTC ISO-8601 publication timestamp',
    },
    prerelease: {
      type: 'boolean',
      default: false,
      description: 'Force marking the snapshot as a prerelease',
    },
  },
  async run({ options, stdout }) {
    const mode = requireOption(options.mode, 'mode')
    if (mode === 'snapshot') {
      const distDir = requireOption(options.dist, 'dist')
      const archiveDir = requireOption(options.archive, 'archive')
      const tag = requireOption(options.tag, 'tag')
      const commit = requireOption(options.commit, 'commit')
      const { retained, prunedTags } = await snapshotReleaseDemo({
        distDir,
        archiveDir,
        tag,
        version: options.version,
        commit,
        prerelease: options.prerelease ? true : undefined,
        publishedAt: options['published-at'],
      })
      stdout(
        `Snapshotted ${tag} (${retained.length} retained, ${prunedTags.length} pruned${prunedTags.length ? `: ${prunedTags.join(', ')}` : ''}).`,
      )
      return
    }

    if (mode === 'delete') {
      const archiveDir = requireOption(options.archive, 'archive')
      const tag = requireOption(options.tag, 'tag')
      const { removed, remaining } = await deleteReleaseDemoSnapshot({
        archiveDir,
        tag,
      })
      stdout(
        `${removed ? 'Deleted' : 'No snapshot found for'} ${tag} (${remaining} remaining).`,
      )
      return
    }

    if (mode === 'assemble') {
      const distDir = requireOption(options.dist, 'dist')
      const outDir = requireOption(options.out, 'out')
      const version = requireOption(options.version, 'version')
      const commit = requireOption(options.commit, 'commit')
      const manifest = await assembleWebDemoSite({
        distDir,
        outDir,
        archiveDir: options.archive,
        version,
        commit,
        publishedAt: options['published-at'],
      })
      stdout(
        `Assembled GitHub Pages site at ${outDir} (${manifest.versions.length} versions: ${manifest.versions.map((v) => v.id).join(', ')}).`,
      )
      return
    }

    throw new CliUsageError(
      `Unknown --mode "${mode}": expected snapshot, delete, or assemble`,
    )
  },
})

if (import.meta.main) {
  await runCliCommand(webDemoCommand)
}
