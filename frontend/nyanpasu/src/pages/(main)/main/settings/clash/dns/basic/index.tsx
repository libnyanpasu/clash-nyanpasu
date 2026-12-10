import { ItemGroup, ItemSection } from '@nyanpasu/ui/item-group'
import { PageTitle } from '@/components/page-title'
import { m } from '@/paraglide/messages'
import { useClashSetting } from '@nyanpasu/query'
import { createFileRoute } from '@tanstack/react-router'
import { DnsSwitch, DnsTextField } from '../_modules/dns-fields'
import DnsFormPage from '../_modules/dns-form-page'
import EnhancedModeSelect from './_modules/enhanced-mode-select'

export const Route = createFileRoute('/(main)/main/settings/clash/dns/basic/')({
  component: RouteComponent,
  staticData: { crumb: { title: () => m.settings_clash_dns_basic_label() } },
})

function RouteComponent() {
  const enableTunMode = useClashSetting('enable_tun_mode')

  return (
    <>
      <PageTitle />

      <DnsFormPage>
        <ItemSection data-slot="dns-general-settings">
          <ItemGroup>
            <DnsSwitch
              field="enable"
              label={m.settings_clash_dns_enable_label()}
              description={
                enableTunMode.value
                  ? m.settings_clash_dns_enable_tun_description()
                  : undefined
              }
              locked={Boolean(enableTunMode.value)}
            />

            <EnhancedModeSelect />

            <DnsTextField
              field="listen"
              label={m.settings_clash_dns_listen_label()}
              placeholder="127.0.0.1:1053"
            />

            <DnsSwitch field="ipv6" label={m.settings_clash_dns_ipv6_label()} />

            <DnsSwitch
              field="respect-rules"
              label={m.settings_clash_dns_respect_rules_label()}
              description={m.settings_clash_dns_respect_rules_description()}
            />

            <DnsSwitch
              field="prefer-h3"
              label={m.settings_clash_dns_prefer_h3_label()}
            />
          </ItemGroup>
        </ItemSection>
      </DnsFormPage>
    </>
  )
}
