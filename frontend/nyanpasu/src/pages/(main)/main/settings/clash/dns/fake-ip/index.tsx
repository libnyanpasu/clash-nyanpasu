import { PageTitle } from '@/components/page-title'
import { m } from '@/paraglide/messages'
import { createFileRoute } from '@tanstack/react-router'
import DnsFormPage from '../_modules/dns-form-page'
import FakeIpSettings from './_modules/fake-ip-settings'

export const Route = createFileRoute(
  '/(main)/main/settings/clash/dns/fake-ip/',
)({
  component: RouteComponent,
  staticData: { crumb: { title: () => m.settings_clash_dns_fake_ip_label() } },
})

function RouteComponent() {
  return (
    <>
      <PageTitle />

      <DnsFormPage>
        <FakeIpSettings />
      </DnsFormPage>
    </>
  )
}
