import { m } from '@/paraglide/messages'
import type {
  ConflictPolicy,
  ProviderKind,
  SyncError,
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

/** A classified sync failure in the user's language. */
export const describeSyncError = (error: SyncError) => {
  switch (error.kind) {
    case 'unauthorized':
      return m.settings_sync_error_unauthorized()
    case 'unreachable':
      return m.settings_sync_error_unreachable()
    case 'quota_exceeded':
      return m.settings_sync_error_quota_exceeded()
    case 'vault_too_new':
      return m.settings_sync_error_vault_too_new({
        found: error.found,
        supported: error.supported,
      })
    case 'plan_changed':
      return m.settings_sync_plan_changed()
    case 'vault_cleared':
      return m.settings_sync_error_vault_cleared()
    case 'mass_deletion':
      return m.settings_sync_error_mass_deletion({
        count: error.items.length,
        total: error.total_files,
      })
    case 'vault_mismatch':
      return m.settings_sync_error_vault_mismatch()
    case 'provider_lacks_conditional_create':
      return m.settings_sync_error_provider_lacks_conditional_create()
    case 'storage':
      return m.settings_sync_error_storage({ reason: error.reason })
  }
}
