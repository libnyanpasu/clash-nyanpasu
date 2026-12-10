import { ItemGroup, ItemSection } from '@nyanpasu/ui/item-group'
import { PageTitle } from '@/components/page-title'
import { m } from '@/paraglide/messages'
import { createFileRoute } from '@tanstack/react-router'
import { DnsSwitch } from '../_modules/dns-fields'
import DnsFormPage from '../_modules/dns-form-page'
import HostsSection from './_modules/hosts-section'

export const Route = createFileRoute('/(main)/main/settings/clash/dns/hosts/')({
  component: RouteComponent,
  staticData: { crumb: { title: () => m.settings_clash_dns_hosts_label() } },
})

function RouteComponent() {
  return (
    <>
      <PageTitle />

      <DnsFormPage profileNotice={false}>
        <ItemSection data-slot="dns-hosts-source-settings">
          <ItemGroup>
            <DnsSwitch
              field="use-hosts"
              label={m.settings_clash_dns_use_hosts_label()}
            />

            <DnsSwitch
              field="use-system-hosts"
              label={m.settings_clash_dns_use_system_hosts_label()}
            />
          </ItemGroup>
        </ItemSection>

        <HostsSection />
      </DnsFormPage>
    </>
  )
}
