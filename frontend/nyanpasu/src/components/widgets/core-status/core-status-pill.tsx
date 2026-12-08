import CheckCircleRounded from '~icons/material-symbols/check-circle-rounded'
import ErrorRounded from '~icons/material-symbols/error-rounded'
import HelpRounded from '~icons/material-symbols/help-rounded'
import PauseCircleRounded from '~icons/material-symbols/pause-circle-rounded'
import { Badge } from '@nyanpasu/ui/badge'
import { CircularProgress } from '@nyanpasu/ui/progress'
import { Skeleton } from '@nyanpasu/ui/skeleton'
import type { CoreViewKind } from '@nyanpasu/query'
import { cn } from '@nyanpasu/utils'
import { CORE_PRESENTATION, type CorePillIcon } from './core-presentation'

function PillIcon({ icon }: { icon: CorePillIcon }) {
  switch (icon) {
    case 'check':
      return (
        <CheckCircleRounded
          aria-hidden="true"
          data-slot="core-status-indicator"
        />
      )
    case 'spinner':
      return (
        <CircularProgress
          indeterminate
          className="size-3.5"
          aria-hidden="true"
          data-slot="core-status-indicator"
        />
      )
    case 'error':
      return (
        <ErrorRounded aria-hidden="true" data-slot="core-status-indicator" />
      )
    case 'pause':
      return (
        <PauseCircleRounded
          aria-hidden="true"
          data-slot="core-status-indicator"
        />
      )
    case 'help':
      return (
        <HelpRounded aria-hidden="true" data-slot="core-status-indicator" />
      )
    default:
      return null
  }
}

export function CoreStatusPill({ kind }: { kind: CoreViewKind }) {
  if (kind === 'loading') {
    return (
      <Skeleton
        variant="rounded"
        className="h-6 w-16 shrink-0 rounded-full"
        data-slot="core-status"
      />
    )
  }

  const spec = CORE_PRESENTATION[kind]

  return (
    <Badge
      variant={spec.pillTone}
      size="md"
      className={cn(
        spec.pillTone === 'neutral' && 'bg-surface text-on-surface-variant',
        spec.pillTone === 'tertiary' &&
          'dark:bg-tertiary/18 dark:text-tertiary',
      )}
      data-slot="core-status"
    >
      <PillIcon icon={spec.pillIcon} />
      <span data-slot="core-status-text">{spec.pillLabel()}</span>
    </Badge>
  )
}
