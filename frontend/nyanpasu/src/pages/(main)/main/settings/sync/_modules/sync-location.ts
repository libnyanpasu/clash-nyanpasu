import type { ProviderConfig } from '@nyanpasu/rpc/types'

export function displayEndpoint(endpoint?: string | null) {
  if (!endpoint || !URL.canParse(endpoint)) return ''
  const url = new URL(endpoint)
  if (!['http:', 'https:'].includes(url.protocol)) return ''
  url.username = ''
  url.password = ''
  url.search = ''
  url.hash = ''
  return url.href
}

export const describeLocation = (provider: ProviderConfig) => {
  switch (provider.kind) {
    case 'webdav':
      return [displayEndpoint(provider.endpoint), provider.root]
        .filter(Boolean)
        .join(' · ')
    case 's3': {
      const endpoint = displayEndpoint(provider.endpoint)
      return [
        endpoint ? new URL(endpoint).host : provider.region,
        provider.bucket,
        provider.root,
      ]
        .filter(Boolean)
        .join(' · ')
    }
    case 'fs':
      return provider.root
  }
}
