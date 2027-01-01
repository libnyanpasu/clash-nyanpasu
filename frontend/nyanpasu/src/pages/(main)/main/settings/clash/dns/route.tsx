import { RequireCapability } from '@/components/auth/capabilities'
import { RestrictedContent } from '@/components/auth/restricted-content'
import { AnimatedOutletPreset } from '@/components/router/animated-outlet'
import { useSavedDns } from '@/hooks/use-dns-settings'
import { m } from '@/paraglide/messages'
import { createFileRoute } from '@tanstack/react-router'
import { DnsDraftProvider } from './_modules/dns-draft'
import DnsLeaveGuard from './_modules/dns-leave-guard'

export const Route = createFileRoute('/(main)/main/settings/clash/dns')({
  component: RouteComponent,
  staticData: { crumb: { title: () => m.settings_label_dns() } },
})

/** Owns the draft, so edits survive moving between the subpages. */
function DnsDraftLayout() {
  const { saved, features } = useSavedDns()

  if (!saved || !features) {
    return null
  }

  return (
    <DnsDraftProvider saved={saved} features={features}>
      <AnimatedOutletPreset className="flex flex-1 flex-col" />

      <DnsLeaveGuard />
    </DnsDraftProvider>
  )
}

function RouteComponent() {
  return (
    <RequireCapability
      permission="settings:read"
      fallback={<RestrictedContent />}
    >
      <DnsDraftLayout />
    </RequireCapability>
  )
}
