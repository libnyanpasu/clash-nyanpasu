import ArrowBackRounded from '~icons/material-symbols/arrow-back-rounded'
import BuildRounded from '~icons/material-symbols/build-rounded'
import WarningRounded from '~icons/material-symbols/warning-rounded'
import {
  Alert,
  AlertAction,
  AlertContent,
  AlertDescription,
} from '@nyanpasu/ui/alert'
import { Button } from '@nyanpasu/ui/button'
import { useCapabilities } from '@/components/auth/capabilities'
import { ReadOnlyScope } from '@/components/auth/read-only-scope'
import { RestrictedContent } from '@/components/auth/restricted-content'
import { PageTitle } from '@/components/page-title'
import { useNyanpasuUpdate } from '@/components/providers/nyanpasu-update-provider'
import { m } from '@/paraglide/messages'
import { coreBlockMessage } from '@/utils/core-compatibility'
import type { BlockReason } from '@nyanpasu/rpc/types'
import { createFileRoute, Link, useLocation } from '@tanstack/react-router'
import CoreManagerCard from './_modules/core-manager-card'

export const Route = createFileRoute(
  '/(main)/main/settings/clash/core-manager/',
)({
  component: RouteComponent,
  staticData: { crumb: { title: () => m.settings_label_core_manager() } },
})

function CoreRepairBanner({ blocked }: { blocked?: BlockReason | null }) {
  return (
    <Alert
      id="core-repair"
      data-slot="core-repair"
      variant="tonal"
      tone={blocked ? 'warning' : 'info'}
      icon={blocked ? <WarningRounded /> : <BuildRounded />}
      className="flex-wrap items-center gap-3"
    >
      <AlertContent>
        {blocked && (
          <AlertDescription>{coreBlockMessage(blocked)}</AlertDescription>
        )}
      </AlertContent>

      <AlertAction>
        <Button asChild variant="raised" size="sm">
          <Link to="/main/settings/about/updates">
            <ArrowBackRounded className="size-4" aria-hidden />
            {m.settings_clash_core_manager_return()}
          </Link>
        </Button>
      </AlertAction>
    </Alert>
  )
}

function RouteComponent() {
  const { snapshot } = useNyanpasuUpdate()
  const repair = useLocation({
    select: (location) => location.hash === 'core-repair',
  })
  const blocked = snapshot?.core_compatibility
  const { canCall } = useCapabilities()
  // Remote versions are optional: switching the core alone is enough to manage.
  const canManage =
    canCall('change_clash_core') || canCall('list_core_slots_summary')

  return (
    <>
      <PageTitle />

      {canManage ? (
        <ReadOnlyScope
          permissions={['system:write']}
          commands={['change_clash_core']}
        >
          <div className="space-y-4 px-4 pb-4">
            {repair && <CoreRepairBanner blocked={blocked} />}

            <div data-slot="core-manager-settings-container">
              <CoreManagerCard repair={repair || !!blocked} />
            </div>
          </div>
        </ReadOnlyScope>
      ) : (
        <RestrictedContent />
      )}
    </>
  )
}
