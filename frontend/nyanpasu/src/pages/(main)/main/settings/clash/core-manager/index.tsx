import { useCapabilities } from '@/components/auth/capabilities'
import { ReadOnlyScope } from '@/components/auth/read-only-scope'
import { RestrictedContent } from '@/components/auth/restricted-content'
import { PageTitle } from '@/components/page-title'
import { m } from '@/paraglide/messages'
import { createFileRoute } from '@tanstack/react-router'
import CoreManagerCard from './_modules/core-manager-card'

export const Route = createFileRoute(
  '/(main)/main/settings/clash/core-manager/',
)({
  component: RouteComponent,
  staticData: { crumb: { title: () => m.settings_label_core_manager() } },
})

function RouteComponent() {
  const { canCall } = useCapabilities()
  // Remote versions are optional: switching the core alone is enough to manage.
  const canManage =
    canCall('change_clash_core') || canCall('fetch_latest_core_versions')

  return (
    <>
      <PageTitle />

      {canManage ? (
        <ReadOnlyScope
          permissions={['system:write']}
          commands={['change_clash_core']}
        >
          <div className="space-y-4 px-4 pb-4">
            <div data-slot="core-manager-settings-container">
              <CoreManagerCard />
            </div>
          </div>
        </ReadOnlyScope>
      ) : (
        <RestrictedContent />
      )}
    </>
  )
}
