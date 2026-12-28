import { useState } from 'react'
import type {
  ProviderConfig,
  ProviderConfig_Serialize,
  ProviderKind,
  SyncSecrets,
  SyncSettingsView,
} from '@nyanpasu/rpc/types'

/**
 * The editable connection: provider fields, secrets and network, seeded once
 * from the saved settings. Blank secrets retain stored credentials only for the
 * saved credential target.
 */
export function useSyncProviderDraft({
  settings,
  provider_kinds: kinds,
  credentials_present: viewCredentialsPresent,
}: SyncSettingsView) {
  const saved = settings.provider
  const webdav = saved?.kind === 'webdav' ? saved : undefined
  const s3 = saved?.kind === 's3' ? saved : undefined

  const [kind, setKind] = useState<ProviderKind>(
    saved && kinds.includes(saved.kind) ? saved.kind : (kinds[0] ?? 'webdav'),
  )
  const [endpoint, setEndpoint] = useState(
    webdav?.endpoint ?? s3?.endpoint ?? '',
  )
  const [root, setRoot] = useState(saved?.root ?? '')
  const [username, setUsername] = useState(webdav?.username ?? '')
  const [bucket, setBucket] = useState(s3?.bucket ?? '')
  const [region, setRegion] = useState(s3?.region ?? 'auto')
  const [accessKeyId, setAccessKeyId] = useState(s3?.access_key_id ?? '')
  const [password, setPassword] = useState('')
  const [secretKey, setSecretKey] = useState('')
  const [network, setNetwork] = useState(settings.network)

  const provider: ProviderConfig_Serialize =
    kind === 'webdav'
      ? { kind, endpoint, root, username: username || null }
      : kind === 's3'
        ? {
            kind,
            endpoint: endpoint || null,
            region,
            bucket,
            root,
            access_key_id: accessKeyId,
            virtual_host_style: s3?.virtual_host_style ?? false,
          }
        : { kind, root }

  const credentialsPresent =
    viewCredentialsPresent && matchesSavedCredentials(provider, saved)
  const webdavPassword = kind === 'webdav' && username ? password || null : null
  const s3Secret = kind === 's3' ? secretKey || null : null
  const secrets: SyncSecrets | null =
    kind === 'fs' || (credentialsPresent && !webdavPassword && !s3Secret)
      ? null
      : { password: webdavPassword, secret_access_key: s3Secret }

  return {
    kind,
    setKind,
    endpoint,
    setEndpoint,
    root,
    setRoot,
    username,
    setUsername,
    bucket,
    setBucket,
    region,
    setRegion,
    accessKeyId,
    setAccessKeyId,
    password,
    setPassword,
    secretKey,
    setSecretKey,
    network,
    setNetwork,
    credentialsPresent,
    provider,
    secrets,
  }
}

export type SyncProviderDraft = ReturnType<typeof useSyncProviderDraft>

function sameEndpoint(
  endpoint: string | null,
  savedEndpoint: string | null | undefined,
): boolean {
  if (endpoint === null) return (savedEndpoint ?? null) === null
  if (!savedEndpoint) return false

  try {
    return new URL(endpoint).href === new URL(savedEndpoint).href
  } catch {
    return false
  }
}

function matchesSavedCredentials(
  provider: ProviderConfig_Serialize,
  saved: ProviderConfig | null | undefined,
): boolean {
  switch (provider.kind) {
    case 'webdav':
      return (
        saved?.kind === 'webdav' &&
        provider.username !== null &&
        provider.username === saved.username &&
        sameEndpoint(provider.endpoint, saved.endpoint)
      )
    case 's3':
      return (
        saved?.kind === 's3' &&
        sameEndpoint(provider.endpoint, saved.endpoint) &&
        provider.region === saved.region &&
        provider.bucket === saved.bucket &&
        provider.access_key_id === saved.access_key_id &&
        provider.virtual_host_style === saved.virtual_host_style
      )
    case 'fs':
      return false
  }
}
