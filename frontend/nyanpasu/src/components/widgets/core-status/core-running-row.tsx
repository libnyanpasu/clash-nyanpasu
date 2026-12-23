import RestartAltRounded from '~icons/material-symbols/restart-alt-rounded'
import { BadgeDot } from '@nyanpasu/ui/badge'
import { Button } from '@nyanpasu/ui/button'
import { m } from '@/paraglide/messages'
import { cn } from '@nyanpasu/utils'

export interface CoreRunningRowProps {
  uptime: string | null
  interactive: boolean
  canRestartCore: boolean
  restartPending: boolean
  restartFailed: boolean
  onRestartCore?: () => void
}

/** The bottom line of a healthy core: its uptime and the restart action. */
export function CoreRunningRow({
  uptime,
  interactive,
  canRestartCore,
  restartPending,
  restartFailed,
  onRestartCore,
}: CoreRunningRowProps) {
  const running = m.dashboard_widget_core_status_running()
  const failure = restartFailed
    ? m.dashboard_widget_core_issue_restart_failed()
    : null
  const text = failure ?? uptime

  return (
    <div
      className="mt-auto flex min-w-0 shrink-0 items-center gap-2"
      data-slot="core-running-row"
    >
      <div
        className={cn(
          'flex min-w-0 flex-1 items-center gap-2 text-[13px] leading-4',
          failure ? 'text-error' : 'text-on-surface-variant',
        )}
        title={text ?? running}
        data-slot="core-status"
      >
        <BadgeDot variant={failure ? 'error' : 'primary'} />

        {/* Assistive technology reads the state even when uptime is shown. */}
        <span
          className={cn(text ? 'sr-only' : 'truncate')}
          data-slot="core-status-text"
        >
          {running}
        </span>

        {text && (
          <span
            className="truncate"
            aria-live={failure ? 'polite' : undefined}
            data-slot={failure ? 'core-restart-error' : 'core-uptime-text'}
          >
            {text}
          </span>
        )}
      </div>

      <Button
        type="button"
        variant="tonal"
        size="xs"
        className="flex shrink-0 items-center gap-1 text-xs font-medium"
        loading={restartPending}
        disabled={!interactive || !canRestartCore || restartPending}
        onClick={onRestartCore}
        data-slot="core-restart"
      >
        <RestartAltRounded className="size-4" aria-hidden="true" />
        <span>{m.dashboard_widget_core_action_restart_again()}</span>
      </Button>
    </div>
  )
}
