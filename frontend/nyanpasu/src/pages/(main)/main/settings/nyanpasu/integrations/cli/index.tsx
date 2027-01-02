import { RequireCapability } from '@/components/auth/capabilities'
import { RestrictedContent } from '@/components/auth/restricted-content'
import { PageTitle } from '@/components/page-title'
import { PlatformDesktop } from '@nyanpasu/platform/react'
import { useCliIntegration } from '@nyanpasu/query'
import { createFileRoute } from '@tanstack/react-router'
import CliPathCards from './_modules/cli-path-card'
import CliQuickstartCard from './_modules/cli-quickstart-card'

export const Route = createFileRoute(
  '/(main)/main/settings/nyanpasu/integrations/cli/',
)({
  component: RouteComponent,
  staticData: { crumb: { title: () => 'nyanpasu-cli' } },
})

/** The commands for the tool: setting up PATH by hand when it needs that, and some to start from. */
function CliCommands() {
  const integration = useCliIntegration()

  return (
    <div className="px-4 pb-4" data-slot="integrations-cli-page">
      <CliPathCards report={integration.data?.cli} />

      <CliQuickstartCard />
    </div>
  )
}

function RouteComponent() {
  return (
    <>
      <PageTitle />

      {/* The tool lives on the computer running the app. */}
      <PlatformDesktop>
        <RequireCapability
          permission="system:read"
          fallback={<RestrictedContent />}
        >
          <CliCommands />
        </RequireCapability>
      </PlatformDesktop>
    </>
  )
}
