import ArrowBackRounded from '~icons/material-symbols/arrow-back-rounded'
import BuildRounded from '~icons/material-symbols/build-rounded'
import CheckCircleRounded from '~icons/material-symbols/check-circle-rounded'
import { AnimatePresence } from 'motion/react'
import {
  Alert,
  AlertAction,
  AlertContent,
  AlertDescription,
} from '@nyanpasu/ui/alert'
import { AnimatedItem } from '@nyanpasu/ui/animated-item'
import { Button } from '@nyanpasu/ui/button'
import { useCapabilities } from '@/components/auth/capabilities'
import { ReadOnlyScope } from '@/components/auth/read-only-scope'
import { RestrictedContent } from '@/components/auth/restricted-content'
import { PageTitle } from '@/components/page-title'
import { useNyanpasuUpdate } from '@/components/providers/nyanpasu-update-provider'
import { m } from '@/paraglide/messages'
import type { BlockReason } from '@nyanpasu/rpc/types'
import { createFileRoute, Link, useLocation } from '@tanstack/react-router'
import CoreManagerCard from './_modules/core-manager-card'

export const Route = createFileRoute(
  '/(main)/main/settings/clash/core-manager/',
)({
  component: RouteComponent,
})

function CoreRepairBanner({ blocked }: { blocked?: BlockReason | null }) {
  if (!blocked) {
    return (
      <Alert
        id="core-repair"
        data-slot="core-repair"
        variant="tonal"
        tone="success"
        icon={<CheckCircleRounded />}
        className="flex-wrap items-center gap-3"
      >
        <AlertContent>
          <AlertDescription>
            {m.settings_clash_core_manager_repair_resolved()}
          </AlertDescription>
        </AlertContent>

        <AlertAction>
          <Button asChild variant="flat" size="sm">
            <Link to="/main/settings/about/updates">
              <ArrowBackRounded className="size-4" aria-hidden />
              {m.settings_clash_core_manager_return()}
            </Link>
          </Button>
        </AlertAction>
      </Alert>
    )
  }

  return (
    <Alert
      id="core-repair"
      data-slot="core-repair"
      variant="tonal"
      tone="info"
      icon={<BuildRounded />}
      className="flex-wrap items-center gap-3"
    >
      <AlertContent>
        <AlertDescription>
          {m.settings_clash_core_manager_repair_banner_hint()}
        </AlertDescription>
      </AlertContent>

      <AlertAction>
        <Button asChild variant="tonal" size="sm">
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

  if (!canManage) {
    return (
      <>
        <PageTitle />
        <RestrictedContent />
      </>
    )
  }

  return (
    <>
      <PageTitle />

      <ReadOnlyScope
        permissions={['system:write']}
        commands={['change_clash_core']}
      >
        <div className="px-4 pb-4">
          <AnimatePresence initial={false}>
            {repair && (
              <AnimatedItem
                key={blocked ? 'repair-blocked' : 'repair-resolved'}
              >
                <div className="pb-4">
                  <CoreRepairBanner blocked={blocked} />
                </div>
              </AnimatedItem>
            )}
          </AnimatePresence>

          <div data-slot="core-manager-settings-container">
            <CoreManagerCard />
          </div>
        </div>
      </ReadOnlyScope>
    </>
  )
}
