import { m } from '@/paraglide/messages'
import { useClashSetting } from '@nyanpasu/query'
import { useDnsDraft } from '../../_modules/dns-draft'
import { MappingField } from '../../_modules/list-fields'
import {
  SettingsCard,
  SettingsCardContent,
  SettingsGroup,
} from '../../../../../_modules/settings-card'

export default function HostsSection() {
  const { mappings, setMapping, features } = useDnsDraft()

  const hostsControl = useClashSetting('hosts_control')

  return (
    <div data-slot="dns-hosts-settings">
      <SettingsGroup>
        <SettingsCard data-slot="dns-hosts-card">
          <SettingsCardContent>
            <MappingField
              label={m.settings_clash_dns_hosts_label()}
              description={
                hostsControl.value === 'nyanpasu'
                  ? features.list_values
                    ? m.settings_clash_dns_hosts_description()
                    : m.settings_clash_dns_single_value_description()
                  : m.settings_clash_dns_hosts_profile_description()
              }
              rows={mappings.hosts}
              keyPlaceholder="router.lan"
              valuePlaceholder="192.168.1.1"
              onChange={(rows) => setMapping('hosts', rows)}
            />
          </SettingsCardContent>
        </SettingsCard>
      </SettingsGroup>
    </div>
  )
}
