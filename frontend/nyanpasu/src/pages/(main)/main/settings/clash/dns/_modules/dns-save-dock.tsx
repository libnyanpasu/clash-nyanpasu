import { FloatingSaveDock } from '@/components/floating-save-dock'
import { m } from '@/paraglide/messages'
import { useDnsDraft } from './dns-draft'
import { useSaveDnsDraft } from './use-save-dns-draft'

/** Saves or discards the draft as a whole. */
export default function DnsSaveDock() {
  const { dirty, invalid, saving, discard } = useDnsDraft()

  const handleSave = useSaveDnsDraft()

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
