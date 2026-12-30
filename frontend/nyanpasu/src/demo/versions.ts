import packageJson from '@root/package.json'

export type DemoVersionChannel = 'nightly' | 'release' | 'prerelease'

export interface DemoVersionEntry {
  id: string
  label: string
  channel: DemoVersionChannel
  version: string
  commit: string
  publishedAt: string
  path: string
}

export interface DemoVersionsManifest {
  schemaVersion: 1
  defaultVersion: string
  versions: DemoVersionEntry[]
}

/**
 * Resolves `<root>/` regardless of whether the current page is loaded from
 * `<root>/`, `<root>/studio/`, `<root>/v/<tag>/`, or an explicit `index.html`,
 * and whether deployed under `/clash-nyanpasu/` or local `/`.
 */
export function resolveDemoSiteRoot(locationHref: string): URL {
  const url = new URL(locationHref)
  url.search = ''
  url.hash = ''
  if (!url.pathname.endsWith('/')) {
    url.pathname = url.pathname.replace(/\/[^/]*$/, '/')
  }
  if (url.pathname.endsWith('/studio/')) {
    return new URL('../', url)
  }
  if (/\/v\/[^/]+\/$/.test(url.pathname)) {
    return new URL('../../', url)
  }
  return url
}

/** Resolves a version entry's directory URL under `rootUrl` without double slashes. */
export function versionEntryUrl(
  rootUrl: URL,
  entry: Pick<DemoVersionEntry, 'path'>,
): URL {
  const relative =
    entry.path === '.' ? './' : `${entry.path.replace(/\/+$/, '')}/`
  return new URL(relative, rootUrl)
}

/** Resolves the evergreen Theme Studio URL (`<root>/studio/`). */
export function studioEntryUrl(rootUrl: URL): URL {
  return new URL('studio/', rootUrl)
}

export function formatDemoVersionLabel(entry: DemoVersionEntry): string {
  const shortSha = entry.commit.trim().slice(0, 7)
  if (
    entry.channel === 'nightly' &&
    shortSha &&
    entry.commit !== 'local' &&
    !entry.label.includes(shortSha)
  ) {
    return `${entry.label} (${shortSha})`
  }
  return entry.label
}

export function createFallbackVersionsManifest(
  currentId: string = typeof DEMO_VERSION_ID !== 'undefined'
    ? DEMO_VERSION_ID
    : 'nightly',
): DemoVersionsManifest {
  const isNightly = currentId === 'nightly'
  return {
    schemaVersion: 1,
    defaultVersion: currentId,
    versions: [
      {
        id: currentId,
        label: isNightly ? 'Nightly' : currentId,
        channel: isNightly ? 'nightly' : 'release',
        version: packageJson.version,
        commit: 'local',
        publishedAt: '',
        path: '.',
      },
    ],
  }
}

function isValidVersionEntry(value: unknown): value is DemoVersionEntry {
  if (typeof value !== 'object' || value === null) return false
  const entry = value as Record<string, unknown>
  return (
    typeof entry.id === 'string' &&
    entry.id.length > 0 &&
    typeof entry.label === 'string' &&
    (entry.channel === 'nightly' ||
      entry.channel === 'release' ||
      entry.channel === 'prerelease') &&
    typeof entry.version === 'string' &&
    typeof entry.commit === 'string' &&
    typeof entry.publishedAt === 'string' &&
    typeof entry.path === 'string' &&
    entry.path.length > 0
  )
}

/**
 * Loads `<root>/versions.json` (`cache: 'no-cache'`), falling back to a single
 * local manifest entry during `vite --mode demo` or offline previews.
 */
export async function loadDemoVersions(
  locationHref: string = window.location.href,
  fetchImpl: typeof fetch = fetch,
): Promise<DemoVersionsManifest> {
  const rootUrl = resolveDemoSiteRoot(locationHref)
  const manifestUrl = new URL('versions.json', rootUrl)
  try {
    const response = await fetchImpl(manifestUrl.href, { cache: 'no-cache' })
    if (!response.ok) return createFallbackVersionsManifest()
    const payload: unknown = await response.json()
    if (
      typeof payload === 'object' &&
      payload !== null &&
      (payload as Record<string, unknown>).schemaVersion === 1 &&
      typeof (payload as Record<string, unknown>).defaultVersion === 'string' &&
      Array.isArray((payload as Record<string, unknown>).versions)
    ) {
      const versions = (
        (payload as Record<string, unknown>).versions as unknown[]
      ).filter(isValidVersionEntry)
      if (versions.length > 0) {
        const requestedDefault = (payload as Record<string, unknown>)
          .defaultVersion as string
        const defaultVersion = versions.some((v) => v.id === requestedDefault)
          ? requestedDefault
          : versions[0].id
        return {
          schemaVersion: 1,
          defaultVersion,
          versions,
        }
      }
    }
  } catch {
    // Fall back to local build entry when versions.json is unavailable.
  }
  return createFallbackVersionsManifest()
}
