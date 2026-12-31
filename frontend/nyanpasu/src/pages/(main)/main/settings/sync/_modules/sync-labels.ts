import { m } from '@/paraglide/messages'
import type {
  ConflictPolicy,
  ProviderKind,
  SyncNetwork,
} from '@nyanpasu/rpc/types'

export const SYNC_PROVIDER_LABELS = {
  webdav: m.settings_sync_provider_webdav,
  s3: m.settings_sync_provider_s3,
  fs: m.settings_sync_provider_fs,
} satisfies Record<ProviderKind, () => string>

export const SYNC_NETWORKS = [
  'direct',
  'system',
  'through_core',
] as const satisfies SyncNetwork[]

export const SYNC_NETWORK_LABELS = {
  direct: m.settings_sync_network_direct,
  system: m.settings_sync_network_system,
  through_core: m.settings_sync_network_through_core,
} satisfies Record<SyncNetwork, () => string>

export const SYNC_POLICIES = [
  'manual',
  'local_wins',
  'remote_wins',
] as const satisfies ConflictPolicy[]

export const SYNC_POLICY_LABELS = {
  manual: m.settings_sync_policy_manual,
  local_wins: m.settings_sync_policy_local_wins,
  remote_wins: m.settings_sync_policy_remote_wins,
} satisfies Record<ConflictPolicy, () => string>
