import { m } from '@/paraglide/messages'
import type { BlockReason } from '@nyanpasu/rpc/types'

export function coreBlockMessage(reason: BlockReason): string {
  switch (reason) {
    case 'busy':
      return m.error_runtime_core_reason_operation_conflict()
    case 'missing':
      return m.error_runtime_core_reason_binary_not_found()
    case 'invalid_record':
      return m.error_runtime_core_invalid_record()
    case 'service_not_ready':
      return m.error_runtime_core_service_not_ready()
    case 'unknown_build':
      return m.error_runtime_core_unknown_build()
    case 'too_old':
      return m.error_runtime_core_too_old()
    case 'too_new':
      return m.error_runtime_core_too_new()
    case 'unsupported_slot':
      return m.error_runtime_core_unsupported_slot()
    case 'invalid_policy':
      return m.error_runtime_core_invalid_policy()
    case 'no_common_release':
      return m.error_runtime_core_no_common_release()
  }
}
