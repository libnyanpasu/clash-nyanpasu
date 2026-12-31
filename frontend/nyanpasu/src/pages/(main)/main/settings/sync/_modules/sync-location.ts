import type { ProviderConfig } from '@nyanpasu/rpc/types'

export const describeLocation = (provider: ProviderConfig) => {
  switch (provider.kind) {
    case 'webdav':
      return [provider.endpoint, provider.root].filter(Boolean).join(' · ')
    case 's3':
      return [provider.bucket, provider.root].filter(Boolean).join(' · ')
    case 'fs':
      return provider.root
  }
}
