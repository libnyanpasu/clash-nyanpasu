import { RequireCapability } from '@/components/auth/capabilities'
import { PageTitle } from '@/components/page-title'
import { m } from '@/paraglide/messages'
import { PlatformDesktop } from '@nyanpasu/platform/react'
import { createFileRoute } from '@tanstack/react-router'
import AgentSection from './_modules/agent-section'
import CliSection from './_modules/cli-section'
import HttpSection from './_modules/http-section'

export const Route = createFileRoute(
  '/(main)/main/settings/nyanpasu/integrations/',
)({
  component: RouteComponent,
  staticData: { crumb: { title: () => m.settings_label_integrations() } },
})

function RouteComponent() {
  return (
    <>
      <PageTitle />

      <div className="space-y-4 px-4 pb-4" data-slot="integrations-page">
        {/* The tool, its connection and the agents' folders live on the computer running the app. */}
        <PlatformDesktop>
          <RequireCapability permission="system:read">
            <CliSection />

            <AgentSection />
          </RequireCapability>
        </PlatformDesktop>

        <RequireCapability permission="system:read">
          <HttpSection />
        </RequireCapability>
      </div>
    </>
  )
}
