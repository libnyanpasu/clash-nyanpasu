import DataObjectRounded from '~icons/material-symbols/data-object-rounded'
import { ItemAction, ItemGroup, ItemSection } from '@nyanpasu/ui/item-group'
import { m } from '@/paraglide/messages'
import { formatError } from '@/utils'
import { message } from '@/utils/notification'
import { openEditorWindow } from '@/utils/open-editor'
import { useLockFn } from '@nyanpasu/hooks'
import { useDnsDraft } from './dns-draft'

/**
 * Opens the editor window for the DNS and Hosts settings. The window edits the
 * saved settings, not this page's draft, so an edited draft comes first.
 */
export default function DnsYamlEntry() {
  const { dirty } = useDnsDraft()

  const handleOpen = useLockFn(async () => {
    if (dirty) {
      message(m.settings_clash_dns_yaml_unsaved_notice(), { kind: 'warning' })
      return
    }

    try {
      await openEditorWindow('dns-hosts', null)
    } catch (error) {
      message(formatError(error), { kind: 'error', error })
    }
  })

  return (
    <ItemSection data-slot="dns-yaml-entry">
      <ItemGroup>
        <ItemAction
          leading={<DataObjectRounded />}
          title={m.settings_clash_dns_yaml_open()}
          onClick={handleOpen}
        />
      </ItemGroup>
    </ItemSection>
  )
}
