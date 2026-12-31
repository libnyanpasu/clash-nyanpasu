import { selectDeclaration, type UpdateChannel } from './core-compat.ts'
import type { ReleaseAsset, UpdaterPlatform } from './sourceforge-mirrors.ts'

export type { ReleaseAsset, UpdaterPlatform } from './sourceforge-mirrors.ts'

export const UPDATER_TARGETS = [
  'win64',
  'linux',
  'darwin',
  'darwin-aarch64',
  'darwin-intel',
  'darwin-x86_64',
  'linux-x86_64',
  'windows-x86_64',
  'windows-aarch64',
  'windows-x86_64-fixed-webview',
  'windows-aarch64-fixed-webview',
] as const

export function targetsForArchive(name: string): string[] {
  const windows = /_(fixed-webview-)?(x64|arm64)-updater\.zip$/.exec(name)
  if (windows) {
    const fixed = Boolean(windows[1])
    if (windows[2] === 'x64') {
      return fixed
        ? ['windows-x86_64-fixed-webview']
        : ['win64', 'windows-x86_64']
    }
    return [fixed ? 'windows-aarch64-fixed-webview' : 'windows-aarch64']
  }
  if (name.endsWith('aarch64.app.tar.gz')) return ['darwin-aarch64']
  if (name.endsWith('.app.tar.gz') && !name.includes('aarch')) {
    return ['darwin', 'darwin-intel', 'darwin-x86_64']
  }
  if (name.endsWith('.AppImage.tar.gz')) return ['linux', 'linux-x86_64']
  return []
}

// Local rehearsals may contain just one architecture. Public feeds must
// never replace a working manifest with only a subset of its platforms.
export function requireCompletePlatforms(
  platforms: Record<string, UpdaterPlatform>,
) {
  for (const target of UPDATER_TARGETS) {
    if (!platforms[target]) throw new Error(`Missing updater target: ${target}`)
  }
}

export async function collectUpdaterPlatforms(
  assets: readonly ReleaseAsset[],
  loadSignature: (url: string) => Promise<string>,
  announcedVersion: string,
  channel?: UpdateChannel,
): Promise<Record<string, UpdaterPlatform>> {
  const byName = new Map(assets.map((asset) => [asset.name, asset]))
  const platforms: Record<string, UpdaterPlatform> = {}
  for (const asset of assets) {
    const targets = targetsForArchive(asset.name)
    if (targets.length === 0) continue
    const signatureAsset = byName.get(`${asset.name}.sig`)
    if (!signatureAsset) throw new Error(`Missing signature for ${asset.name}`)
    const signature = (
      await loadSignature(signatureAsset.browser_download_url)
    ).trim()
    if (!signature) throw new Error(`Empty signature for ${asset.name}`)
    // Publication check only; the updater verifies the trusted comment's signature.
    const trustedComment = atob(signature).split('\n')[2] ?? ''
    const signedVersion = trustedComment
      .replace(/^trusted comment: /, '')
      .split('\t')
      .find((field) => field.startsWith('version:'))
      ?.slice('version:'.length)
      .trim()
    if (!signedVersion)
      throw new Error('Missing signed version for ' + asset.name)
    if (
      signedVersion.replace(/^v+/, '') !== announcedVersion.replace(/^v+/, '')
    ) {
      throw new Error(
        `Signed version mismatch for ${asset.name}: ${signedVersion} != ${announcedVersion}`,
      )
    }
    const declarations = byName.get(`${asset.name}.core-compat.json`)
    if (channel && !declarations)
      throw new Error(`Missing core policy for ${asset.name}`)
    const policies: unknown =
      channel && declarations
        ? JSON.parse(await loadSignature(declarations.browser_download_url))
        : undefined
    for (const target of targets) {
      if (platforms[target]) {
        throw new Error(`Multiple updater archives for ${target}`)
      }
      platforms[target] = { signature, url: asset.browser_download_url }
      if (channel) {
        platforms[target].core_compat = selectDeclaration(
          policies,
          announcedVersion,
          channel,
          target,
          asset.digest,
        )
      }
    }
  }
  return platforms
}
