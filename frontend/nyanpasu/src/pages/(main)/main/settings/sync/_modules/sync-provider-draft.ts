import { useState } from 'react'
import type {
  ProviderConfig,
  ProviderKind,
  SyncNetwork,
  SyncSecrets,
  SyncSettings,
} from '@nyanpasu/rpc/types'

/**
 * The editable connection: provider fields, secrets and network, seeded once
 * from the saved settings. Secrets start empty; leaving them empty keeps the
 * stored ones.
 */
export function useSyncProviderDraft(
  settings: SyncSettings,
  kinds: ProviderKind[],
) {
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
            virtual_host_style: false,
          }
        : { kind: 'fs', root }

  const secrets: SyncSecrets | null =
    password === '' && secretKey === ''
      ? null
      : {
          password: password === '' ? null : password,
          secret_access_key: secretKey === '' ? null : secretKey,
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
    provider,
    secrets,
  }
}

export type SyncProviderDraft = ReturnType<typeof useSyncProviderDraft>
