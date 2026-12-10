import type { DnsValues } from '@/hooks/use-dns-settings'
import { useDnsDraft } from '../../_modules/dns-draft'
import { StringListField } from '../../_modules/list-fields'
import {
  SettingsCard,
  SettingsCardContent,
} from '../../../../../_modules/settings-card'

type ServerListKey =
  | 'default-nameserver'
  | 'nameserver'
  | 'proxy-server-nameserver'
  | 'direct-nameserver'
  | 'fallback'

/** One upstream server list, shown only when the core reads its key. */
export default function ServerList({
  field,
  label,
  description,
}: {
  field: ServerListKey
  label: string
  description: string
}) {
  const { draft, updateDns, reads } = useDnsDraft()

  if (!reads(field)) {
    return null
  }

  return (
    <SettingsCard data-slot="dns-server-list-card">
      <SettingsCardContent>
        <StringListField
          label={label}
          description={description}
          values={draft.dns[field]}
          placeholder="https://dns.alidns.com/dns-query"
          onChange={(values) =>
            updateDns({ [field]: values } as Partial<DnsValues>)
          }
        />
      </SettingsCardContent>
    </SettingsCard>
  )
}
