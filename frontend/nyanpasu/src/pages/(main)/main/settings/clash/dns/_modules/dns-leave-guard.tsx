import { UnsavedLeaveGuard } from '@/components/unsaved-leave-guard'
import { m } from '@/paraglide/messages'
import { useDnsDraft } from './dns-draft'
import { useSaveDnsDraft } from './use-save-dns-draft'

const DNS_PATH = '/main/settings/clash/dns'

/** Asks before leaving the DNS pages, which all share the draft. */
export default function DnsLeaveGuard() {
  const { dirty, invalid, saving } = useDnsDraft()

  const handleSave = useSaveDnsDraft()

  return (
    <UnsavedLeaveGuard
      dirty={dirty}
      saving={saving}
      saveDisabled={invalid}
      title={m.settings_clash_dns_leave_title()}
      description={
        invalid
          ? m.settings_clash_dns_leave_duplicate_description()
          : m.settings_clash_dns_leave_description()
      }
      saveLabel={m.settings_clash_dns_save()}
      keeps={(pathname) =>
        pathname === DNS_PATH || pathname.startsWith(`${DNS_PATH}/`)
      }
      onSave={handleSave}
    />
  )
}
