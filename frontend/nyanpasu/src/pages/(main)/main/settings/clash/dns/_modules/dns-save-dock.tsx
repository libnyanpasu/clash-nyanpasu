import { FloatingSaveDock } from '@/components/floating-save-dock'
import { m } from '@/paraglide/messages'
import { formatError } from '@/utils'
import { message } from '@/utils/notification'
import { useLockFn } from '@nyanpasu/hooks'
import { useDnsDraft } from './dns-draft'

/**
 * Saves or discards the draft as a whole. A failed save keeps the draft, so
 * the core's complaint can be fixed in place.
 */
export default function DnsSaveDock() {
  const { dirty, invalid, saving, save, discard } = useDnsDraft()

  const handleSave = useLockFn(async () => {
    try {
      await save()
    } catch (error) {
      message(`${m.settings_clash_dns_save_failed()}\n${formatError(error)}`, {
        kind: 'error',
        error,
      })
    }
  })

  return (
    <FloatingSaveDock
      slot="dns-save-dock"
      visible={dirty}
      dirty={dirty}
      saving={saving}
      saveDisabled={invalid}
      discardLabel={m.settings_clash_dns_discard()}
      saveLabel={m.settings_clash_dns_save()}
      onDiscard={discard}
      onSave={handleSave}
    />
  )
}
