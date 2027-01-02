import { m } from '@/paraglide/messages'
import type { SyncError } from '@nyanpasu/rpc/types'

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
    case 'unsafe_endpoint':
      return m.settings_sync_field_address()
    case 'duplicate_storage':
      return m.settings_sync_duplicate_storage()
    case 'replica_incomplete':
      return m.settings_sync_replica_incomplete()
    case 'replica_diverged':
      return m.settings_sync_replica_diverged()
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
