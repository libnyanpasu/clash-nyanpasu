import { Input } from '@nyanpasu/ui/input'
import { Switch } from '@nyanpasu/ui/switch'
import type { DnsValues } from '@/hooks/use-dns-settings'
import { m } from '@/paraglide/messages'
import { useDnsDraft } from '../../_modules/dns-draft'
import { StringListField } from '../../_modules/list-fields'
import {
  ItemContainer,
  ItemLabel,
  ItemLabelText,
  SettingsCard,
  SettingsCardContent,
  SettingsGroup,
  SettingsLabel,
} from '../../../../../_modules/settings-card'

export default function FallbackFilterSettings() {
  const { draft, updateDns, features } = useDnsDraft()

  const filter = draft.dns['fallback-filter']

  const updateFilter = (patch: Partial<DnsValues['fallback-filter']>) =>
    updateDns({ 'fallback-filter': { ...filter, ...patch } })

  return (
    <div data-slot="dns-fallback-filter-settings">
      <SettingsLabel>
        {m.settings_clash_dns_fallback_filter_label()}
      </SettingsLabel>

      <SettingsGroup>
        <SettingsCard>
          <SettingsCardContent>
            <ItemContainer>
              <ItemLabel>
                <ItemLabelText>
                  {m.settings_clash_dns_fallback_filter_geoip_label()}
                </ItemLabelText>
              </ItemLabel>

              <Switch
                aria-label={m.settings_clash_dns_fallback_filter_geoip_label()}
                checked={filter.geoip}
                onCheckedChange={(geoip) => updateFilter({ geoip })}
              />
            </ItemContainer>
          </SettingsCardContent>
        </SettingsCard>

        <SettingsCard>
          <SettingsCardContent>
            <Input
              label={m.settings_clash_dns_fallback_filter_geoip_code_label()}
              value={filter['geoip-code']}
              onChange={(event) =>
                updateFilter({ 'geoip-code': event.target.value.trim() })
              }
            />
          </SettingsCardContent>
        </SettingsCard>

        <SettingsCard>
          <SettingsCardContent>
            <StringListField
              label={m.settings_clash_dns_fallback_filter_ipcidr_label()}
              values={filter.ipcidr}
              placeholder="240.0.0.0/4"
              onChange={(ipcidr) => updateFilter({ ipcidr })}
            />
          </SettingsCardContent>
        </SettingsCard>

        <SettingsCard>
          <SettingsCardContent>
            <StringListField
              label={m.settings_clash_dns_fallback_filter_domain_label()}
              values={filter.domain}
              placeholder="+.google.com"
              onChange={(domain) => updateFilter({ domain })}
            />
          </SettingsCardContent>
        </SettingsCard>

        {features.fallback_filter_geosite && (
          <SettingsCard>
            <SettingsCardContent>
              <StringListField
                label={m.settings_clash_dns_fallback_filter_geosite_label()}
                values={filter.geosite}
                placeholder="gfw"
                onChange={(geosite) => updateFilter({ geosite })}
              />
            </SettingsCardContent>
          </SettingsCard>
        )}
      </SettingsGroup>
    </div>
  )
}
