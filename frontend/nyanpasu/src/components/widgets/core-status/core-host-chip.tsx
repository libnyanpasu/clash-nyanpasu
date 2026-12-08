import ComputerRounded from '~icons/material-symbols/computer-rounded'
import ShieldRounded from '~icons/material-symbols/shield-rounded'
import WarningRounded from '~icons/material-symbols/warning-rounded'
import { Badge } from '@nyanpasu/ui/badge'
import { Skeleton } from '@nyanpasu/ui/skeleton'
import { m } from '@/paraglide/messages'
import type { CoreView } from '@nyanpasu/query'

export function CoreHostChip({ view }: { view: CoreView }) {
  if (view.kind === 'loading') {
    return (
      <Skeleton
        variant="rounded"
        className="h-6 w-20 rounded-full"
        data-slot="core-status-badge"
      />
    )
  }

  if (view.kind === 'host_unreachable' && view.host === 'service') {
    return (
      <Badge variant="error" size="md" data-slot="core-status-badge">
        <ShieldRounded aria-hidden="true" />
        <span>{m.dashboard_widget_core_status_host_unreachable()}</span>
      </Badge>
    )
  }

  if (
    view.service.fallback &&
    view.service.kind !== 'loading' &&
    view.host === 'local'
  ) {
    return (
      <Badge
        variant="tertiary"
        size="md"
        className="dark:bg-tertiary/18 dark:text-tertiary"
        data-slot="core-status-badge"
      >
        <WarningRounded aria-hidden="true" />
        <span>{m.dashboard_widget_core_status_host_fallback()}</span>
      </Badge>
    )
  }

  if (view.host === 'service') {
    return (
      <Badge variant="neutral" size="md" data-slot="core-status-badge">
        <ShieldRounded aria-hidden="true" />
        <span>{m.dashboard_widget_core_status_host_service()}</span>
      </Badge>
    )
  }

  if (view.host === 'local') {
    return (
      <Badge variant="neutral" size="md" data-slot="core-status-badge">
        <ComputerRounded aria-hidden="true" />
        <span>{m.dashboard_widget_core_status_host_local()}</span>
      </Badge>
    )
  }

  return null
}
