import { RequireCapability } from '@/components/auth/capabilities'
import { PageTitle } from '@/components/page-title'
import { m } from '@/paraglide/messages'
import { createFileRoute } from '@tanstack/react-router'
import DnsTools from './_modules/dns-tools'

export const Route = createFileRoute('/(main)/main/settings/clash/dns/tools/')({
  component: RouteComponent,
  staticData: { crumb: { title: () => m.settings_clash_dns_tools_label() } },
})

function RouteComponent() {
  return (
    <>
      <PageTitle />

      {/* The tools act on the running core, under `proxy`, not the settings. */}
      <RequireCapability command="clash_api_query_dns">
        <div className="px-4 pb-4">
          <DnsTools />
        </div>
      </RequireCapability>
    </>
  )
}
