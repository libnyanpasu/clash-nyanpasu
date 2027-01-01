import { m } from '@/paraglide/messages'
import { formatError } from '@/utils'
import { message } from '@/utils/notification'
import { useLockFn } from '@nyanpasu/hooks'
import { useDnsDraft } from './dns-draft'

/**
 * Saves the draft and resolves whether it was saved. A failed save is reported
 * and keeps the draft, so the core's complaint can be fixed in place.
 */
export const useSaveDnsDraft = () => {
  const { save } = useDnsDraft()

  return useLockFn(async () => {
    try {
      await save()

      return true
    } catch (error) {
      message(`${m.settings_clash_dns_save_failed()}\n${formatError(error)}`, {
        kind: 'error',
        error,
      })

      return false
    }
  })
}
