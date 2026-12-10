import {
  Item,
  ItemContent,
  ItemGroup,
  ItemSection,
  ItemTitle,
  ItemTrailing,
} from '@nyanpasu/ui/item-group'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@nyanpasu/ui/select'
import { m } from '@/paraglide/messages'
import type { FakeIpFilterMode } from '@nyanpasu/rpc/types'
import { useDnsDraft } from '../../_modules/dns-draft'
import { DnsTextField } from '../../_modules/dns-fields'
import { StringListField } from '../../_modules/list-fields'
import {
  SettingsCard,
  SettingsCardContent,
} from '../../../../../_modules/settings-card'

const FAKE_IP_FILTER_MODE_LABELS: Record<FakeIpFilterMode, () => string> = {
  blacklist: m.settings_clash_dns_fake_ip_filter_mode_blacklist,
  whitelist: m.settings_clash_dns_fake_ip_filter_mode_whitelist,
  rule: m.settings_clash_dns_fake_ip_filter_mode_rule,
}

export default function FakeIpSettings() {
  const { draft, updateDns, features, reads } = useDnsDraft()

  const filterModes =
    features.fake_ip_filter_mode.kind === 'values'
      ? features.fake_ip_filter_mode.value
      : []

  const filterMode = draft.dns['fake-ip-filter-mode']

  return (
    <ItemSection data-slot="dns-fake-ip-settings">
      <ItemGroup>
        <DnsTextField
          field="fake-ip-range"
          label={m.settings_clash_dns_fake_ip_range_label()}
          placeholder="198.18.0.1/16"
        />

        <DnsTextField
          field="fake-ip-range6"
          label={m.settings_clash_dns_fake_ip_range6_label()}
          placeholder="fdfe:dcba:9876::1/64"
        />

        {reads('fake-ip-filter-mode') && (
          <Item data-slot="dns-fake-ip-filter-mode-card">
            <ItemContent>
              <ItemTitle>
                {m.settings_clash_dns_fake_ip_filter_mode_label()}
              </ItemTitle>
            </ItemContent>

            <ItemTrailing>
              <Select
                variant="chip"
                value={filterMode}
                onValueChange={(value) =>
                  updateDns({
                    'fake-ip-filter-mode': value as FakeIpFilterMode,
                  })
                }
              >
                <SelectTrigger
                  aria-label={m.settings_clash_dns_fake_ip_filter_mode_label()}
                >
                  <SelectValue>
                    {FAKE_IP_FILTER_MODE_LABELS[filterMode]()}
                  </SelectValue>
                </SelectTrigger>

                <SelectContent>
                  {filterModes.map((mode) => (
                    <SelectItem key={mode} value={mode}>
                      {FAKE_IP_FILTER_MODE_LABELS[mode]()}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </ItemTrailing>
          </Item>
        )}

        <SettingsCard data-slot="dns-fake-ip-filter-card">
          <SettingsCardContent>
            <StringListField
              label={m.settings_clash_dns_fake_ip_filter_label()}
              description={
                filterMode === 'rule'
                  ? m.settings_clash_dns_fake_ip_filter_rule_description()
                  : m.settings_clash_dns_fake_ip_filter_description()
              }
              values={draft.dns['fake-ip-filter']}
              placeholder={
                filterMode === 'rule' ? 'DOMAIN-SUFFIX,lan,real-ip' : '+.lan'
              }
              onChange={(values) => updateDns({ 'fake-ip-filter': values })}
            />
          </SettingsCardContent>
        </SettingsCard>
      </ItemGroup>
    </ItemSection>
  )
}
