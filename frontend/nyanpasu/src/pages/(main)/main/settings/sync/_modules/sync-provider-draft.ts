import { useState } from 'react'
import type {
  ProviderConfig,
  ProviderConfig_Serialize,
  ProviderKind,
  SyncSecrets,
  SyncSettingsView,
} from '@nyanpasu/rpc/types'

function resolveProvider(
  kind: ProviderKind,
  fields: {
    endpoint: string
    root: string
    username: string
    bucket: string
    region: string
    accessKeyId: string
    virtualHostStyle: boolean
  },
): ProviderConfig_Serialize {
  switch (kind) {
    case 'webdav':
      return {
        kind,
        endpoint: fields.endpoint,
        root: fields.root,
        username: fields.username || null,
      }
    case 's3':
      return {
        kind,
        endpoint: fields.endpoint || null,
        region: fields.region,
        bucket: fields.bucket,
        root: fields.root,
        access_key_id: fields.accessKeyId,
        virtual_host_style: fields.virtualHostStyle,
      }
    case 'fs':
      return { kind, root: fields.root }
  }
}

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

function resolveSecrets(
  provider: ProviderConfig_Serialize,
  credentialsPresent: boolean,
  typedPassword: string,
  typedSecretKey: string,
): SyncSecrets | null {
  if (provider.kind === 'fs') return null

  const password =
    provider.kind === 'webdav' && provider.username !== null
      ? typedPassword || null
      : null
  const secretAccessKey = provider.kind === 's3' ? typedSecretKey || null : null

  if (credentialsPresent && password === null && secretAccessKey === null) {
    return null
  }
  return { password, secret_access_key: secretAccessKey }
}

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

  const provider = resolveProvider(kind, {
    endpoint,
    root,
    username,
    bucket,
    region,
    accessKeyId,
    virtualHostStyle: s3?.virtual_host_style ?? false,
  })
  const credentialsPresent =
    viewCredentialsPresent && matchesSavedCredentials(provider, saved)
  const secrets = resolveSecrets(
    provider,
    credentialsPresent,
    password,
    secretKey,
  )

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
