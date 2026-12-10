import DataObjectRounded from '~icons/material-symbols/data-object-rounded'
import { Button } from '@nyanpasu/ui/button'
import { m } from '@/paraglide/messages'
import { rpc } from '@/services/rpc'
import { formatError } from '@/utils'
import { message } from '@/utils/notification'
import { useLockFn } from '@nyanpasu/hooks'
import { useDnsDraft } from './dns-draft'

/**
 * Opens the editor window for the DNS and Hosts settings. The window edits the
 * saved settings, not this page's draft, so an edited draft comes first.
 */
export default function DnsYamlButton() {
  const { dirty } = useDnsDraft()

  const handleOpen = useLockFn(async () => {
    if (dirty) {
      message(m.settings_clash_dns_yaml_unsaved_notice(), { kind: 'warning' })
      return
    }

    try {
      await rpc.createEditorWindow('dns-hosts', null)
    } catch (error) {
      message(formatError(error), { title: 'Error', kind: 'error', error })
    }
  })

  return (
    <Button
      className="flex items-center gap-1 px-4"
      variant="stroked"
      onClick={handleOpen}
    >
      <DataObjectRounded className="size-5" />
      <span>{m.settings_clash_dns_yaml_open()}</span>
    </Button>
  )
}
