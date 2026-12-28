import { useState } from 'react'
import type {
  ProviderConfig,
  ProviderKind,
  SyncNetwork,
  SyncSecrets,
  SyncSettingsView,
} from '@nyanpasu/rpc/types'

export function useSyncProviderDraft({
  settings,
  provider_kinds: kinds,
  credentials_present: viewCredentialsPresent,
}: SyncSettingsView) {
  const saved = settings.provider

  const [kind, setKind] = useState<ProviderKind>(
    saved && kinds.includes(saved.kind) ? saved.kind : (kinds[0] ?? 'webdav'),
  )
  const [endpoint, setEndpoint] = useState(
    saved?.kind === 'webdav'
      ? saved.endpoint
      : saved?.kind === 's3'
        ? (saved.endpoint ?? '')
        : '',
  )
  const [root, setRoot] = useState(saved?.root ?? '')
  const [username, setUsername] = useState(
    saved?.kind === 'webdav' ? (saved.username ?? '') : '',
  )
  const [bucket, setBucket] = useState(saved?.kind === 's3' ? saved.bucket : '')
  const [region, setRegion] = useState(
    saved?.kind === 's3' ? saved.region : 'auto',
  )
  const [accessKeyId, setAccessKeyId] = useState(
    saved?.kind === 's3' ? saved.access_key_id : '',
  )
  const [password, setPassword] = useState('')
  const [secretKey, setSecretKey] = useState('')
  const [network, setNetwork] = useState<SyncNetwork>(settings.network)

  const provider: ProviderConfig =
    kind === 'webdav'
      ? {
          kind: 'webdav',
          endpoint,
          root,
          username: username === '' ? null : username,
        }
      : kind === 's3'
        ? {
            kind: 's3',
            endpoint: endpoint === '' ? null : endpoint,
            region,
            bucket,
            root,
            access_key_id: accessKeyId,
            virtual_host_style:
              saved?.kind === 's3' && saved.virtual_host_style,
          }
        : { kind: 'fs', root }

  const savedCredentialsMatch =
    kind === 'webdav'
      ? Boolean(
          viewCredentialsPresent &&
          saved?.kind === 'webdav' &&
          saved.endpoint === endpoint &&
          (saved.username ?? '') === username &&
          username !== '',
        )
      : kind === 's3'
        ? Boolean(
            viewCredentialsPresent &&
            saved?.kind === 's3' &&
            (saved.endpoint ?? '') === endpoint &&
            saved.region === region &&
            saved.bucket === bucket &&
            saved.access_key_id === accessKeyId,
          )
        : false

  const activeSecret = kind === 'webdav' ? password : secretKey
  const secrets: SyncSecrets | null =
    kind === 'fs' || (savedCredentialsMatch && activeSecret === '')
      ? null
      : {
          password: kind === 'webdav' && password !== '' ? password : null,
          secret_access_key:
            kind === 's3' && secretKey !== '' ? secretKey : null,
        }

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
    credentialsPresent: savedCredentialsMatch,
    provider,
    secrets,
  }
}

export type SyncProviderDraft = ReturnType<typeof useSyncProviderDraft>
