import { useState } from 'react'
import type {
  ProviderConfig,
  ProviderConfig_Serialize,
  ProviderKind,
  SyncNetwork,
  SyncSecrets,
  SyncSettingsView,
} from '@nyanpasu/rpc/types'
import { displayEndpoint } from './sync-location'

export type SyncProviderValues = {
  kind: ProviderKind
  endpoint: string
  root: string
  username: string
  bucket: string
  region: string
  accessKeyId: string
  password: string
  secretKey: string
  network: SyncNetwork
}

/**
 * The editable connection: provider fields, secrets and network, seeded once
 * from the saved settings. Blank secrets retain stored credentials only for the
 * saved credential target.
 */
export function useSyncProviderDraft(
  {
    settings,
    provider_kinds: kinds,
    credentials_present: viewCredentialsPresent,
  }: SyncSettingsView,
  /** What the user had typed before, if the form kept it. */
  initial?: SyncProviderValues | null,
) {
  const saved = settings.provider
  const requiresRepair = settings.primary_requires_repair === true
  const webdav = saved?.kind === 'webdav' ? saved : undefined
  const s3 = saved?.kind === 's3' ? saved : undefined

  const [kind, setKind] = useState<ProviderKind>(
    initial?.kind ??
      (saved && kinds.includes(saved.kind)
        ? saved.kind
        : (kinds[0] ?? 'webdav')),
  )
  const [endpoint, setEndpoint] = useState(
    initial?.endpoint ??
      (requiresRepair && webdav
        ? ''
        : displayEndpoint(webdav?.endpoint ?? s3?.endpoint)),
  )
  const [root, setRoot] = useState(initial?.root ?? saved?.root ?? '')
  const [username, setUsername] = useState(
    initial?.username ?? webdav?.username ?? '',
  )
  const [bucket, setBucket] = useState(initial?.bucket ?? s3?.bucket ?? '')
  const [region, setRegion] = useState(initial?.region ?? s3?.region ?? 'auto')
  const [accessKeyId, setAccessKeyId] = useState(
    initial?.accessKeyId ?? s3?.access_key_id ?? '',
  )
  const [password, setPassword] = useState(initial?.password ?? '')
  const [secretKey, setSecretKey] = useState(initial?.secretKey ?? '')
  const [network, setNetwork] = useState(initial?.network ?? settings.network)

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
    !requiresRepair &&
    viewCredentialsPresent &&
    matchesSavedCredentials(provider, saved)
  const webdavPassword = kind === 'webdav' && username ? password || null : null
  const s3Secret = kind === 's3' ? secretKey || null : null
  const secrets: SyncSecrets | null =
    kind === 'fs' || (credentialsPresent && !webdavPassword && !s3Secret)
      ? null
      : { password: webdavPassword, secret_access_key: s3Secret }

  const values: SyncProviderValues = {
    kind,
    endpoint,
    root,
    username,
    bucket,
    region,
    accessKeyId,
    password,
    secretKey,
    network,
  }

  return {
    values,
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
    requiresRepair,
    needsCredentials:
      requiresRepair &&
      ((kind === 'webdav' && !!username && !password) ||
        (kind === 's3' && !secretKey)),
    provider,
    secrets,
  }
}

export type SyncProviderDraft = ReturnType<typeof useSyncProviderDraft>

export type SyncFieldProblem = 'required' | 'address'

export type SyncProblemField =
  'endpoint' | 'bucket' | 'region' | 'accessKeyId' | 'root'

export type SyncProviderProblems = Partial<
  Record<SyncProblemField, SyncFieldProblem>
>

const isHttpAddress = (value: string) => {
  if (!/^https?:\/\//i.test(value) || !URL.canParse(value)) return false
  const url = new URL(value)
  return (
    !url.username &&
    !url.password &&
    !url.href.includes('?') &&
    !url.href.includes('#')
  )
}

/**
 * What the chosen kind still lacks to be able to connect. A blank secret is
 * left to the connection, which knows whether one is stored or needed.
 */
export function findProviderProblems({ values }: SyncProviderDraft) {
  const problems: SyncProviderProblems = {}
  const require = (field: SyncProblemField) => {
    if (values[field].trim() === '') problems[field] = 'required'
  }

  switch (values.kind) {
    case 'webdav':
      require('endpoint')
      break
    case 's3':
      require('bucket')
      require('region')
      require('accessKeyId')
      break
    case 'fs':
      require('root')
      break
  }

  // S3 may go without an endpoint, which selects the region's own.
  if (
    values.kind !== 'fs' &&
    values.endpoint.trim() !== '' &&
    !isHttpAddress(values.endpoint.trim())
  ) {
    problems.endpoint = 'address'
  }

  return problems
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
