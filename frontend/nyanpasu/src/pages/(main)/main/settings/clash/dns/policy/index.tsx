import { PageTitle } from '@/components/page-title'
import { m } from '@/paraglide/messages'
import { createFileRoute } from '@tanstack/react-router'
import { useDnsDraft } from '../_modules/dns-draft'
import DnsFormPage from '../_modules/dns-form-page'
import { MappingField } from '../_modules/list-fields'
import {
  SettingsCard,
  SettingsCardContent,
  SettingsGroup,
} from '../../../../_modules/settings-card'
import FallbackFilterSettings from './_modules/fallback-filter-settings'

export const Route = createFileRoute('/(main)/main/settings/clash/dns/policy/')(
  {
    component: RouteComponent,
    staticData: {
      crumb: { title: () => m.settings_clash_dns_nameserver_policy_label() },
    },
  },
)

function RouteComponent() {
  const { draft, updateDns, features } = useDnsDraft()

  return (
    <>
      <PageTitle />

      <DnsFormPage>
        <SettingsGroup data-slot="dns-policy-settings">
          <SettingsCard data-slot="dns-nameserver-policy-card">
            <SettingsCardContent>
              <MappingField
                label={m.settings_clash_dns_nameserver_policy_label()}
                description={
                  features.list_values
                    ? m.settings_clash_dns_nameserver_policy_description()
                    : m.settings_clash_dns_single_value_description()
                }
                entries={draft.dns['nameserver-policy']}
                keyPlaceholder="geosite:cn"
                valuePlaceholder="223.5.5.5, 119.29.29.29"
                onChange={(entries) =>
                  updateDns({ 'nameserver-policy': entries })
                }
              />
            </SettingsCardContent>
          </SettingsCard>
        </SettingsGroup>

        {draft.dns.fallback.length > 0 && <FallbackFilterSettings />}
      </DnsFormPage>
    </>
  )
}
