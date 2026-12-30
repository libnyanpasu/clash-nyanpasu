import { cva } from 'class-variance-authority'
import { Button } from '@nyanpasu/ui/button'
import { m } from '@/paraglide/messages'
import { Platform } from '@nyanpasu/platform/react'
import { Link } from '@tanstack/react-router'
import type { CoreActionId, CoreTone } from './core-presentation'

const primaryButtonVariants = cva(
  ['h-7 min-w-0 shrink-0 px-3 text-xs font-semibold'],
  {
    variants: {
      tone: {
        error: 'bg-error text-on-error hover:brightness-95',
        tertiary: '',
        secondary: '',
        neutral: '',
        primary: '',
      },
    },
    defaultVariants: {
      tone: 'neutral',
    },
  },
)

const secondaryButtonVariants = cva([
  'h-7 min-w-0 shrink-0 px-1.5 text-xs font-medium text-current',
  'underline underline-offset-2 hover:bg-on-surface/8',
])

const ACTION_LABELS: Record<CoreActionId, () => string> = {
  retry_status: m.settings_system_proxy_system_service_ctrl_action_retry,
  start_core: m.dashboard_widget_core_action_start,
  restart_core: m.settings_clash_core_manager_card_restart_sidecar,
  restart_core_again: m.dashboard_widget_core_action_restart_again,
  open_core_logs: m.logs_process_view,
  open_service_logs: m.dashboard_widget_core_action_service_logs,
  open_service_settings: m.dashboard_widget_core_action_service_settings,
  open_channel_settings: m.dashboard_widget_core_action_channel_settings,
  open_core_manager: m.dashboard_widget_core_action_go_install,
  service_install: m.dashboard_widget_core_action_go_install,
  service_start: m.dashboard_widget_core_action_go_start,
  service_restart: m.dashboard_widget_core_action_go_restart,
  service_update: m.dashboard_widget_core_action_go_update,
}

export interface CoreIssueActionsProps {
  tone: CoreTone
  primaryAction: CoreActionId | null
  secondaryAction: CoreActionId | null
  interactive: boolean
  canRestartCore: boolean
  restartPending: boolean
  retryPending: boolean
  onRestartCore?: () => void
  onRetryStatus?: () => void
}

function ActionControl({
  actionId,
  tone,
  role,
  interactive,
  canRestartCore,
  restartPending,
  retryPending,
  onRestartCore,
  onRetryStatus,
}: {
  actionId: CoreActionId
  tone: CoreTone
  role: 'primary' | 'secondary'
  interactive: boolean
  canRestartCore: boolean
  restartPending: boolean
  retryPending: boolean
  onRestartCore?: () => void
  onRetryStatus?: () => void
}) {
  const label = ACTION_LABELS[actionId]()
  const slot =
    role === 'primary'
      ? 'core-issue-primary-action'
      : 'core-issue-secondary-action'
  const buttonClass =
    role === 'primary'
      ? primaryButtonVariants({ tone })
      : secondaryButtonVariants()
  const buttonVariant = role === 'primary' ? 'tonal' : 'basic'

  if (actionId === 'retry_status') {
    return (
      <Button
        type="button"
        variant={buttonVariant}
        size="xs"
        loading={retryPending}
        disabled={!interactive || retryPending}
        onClick={onRetryStatus}
        className={buttonClass}
        data-slot={slot}
      >
        {label}
      </Button>
    )
  }

  if (
    actionId === 'start_core' ||
    actionId === 'restart_core' ||
    actionId === 'restart_core_again'
  ) {
    return (
      <Button
        type="button"
        variant={buttonVariant}
        size="xs"
        loading={restartPending}
        disabled={!interactive || !canRestartCore || restartPending}
        onClick={onRestartCore}
        className={buttonClass}
        data-slot={slot}
      >
        {label}
      </Button>
    )
  }

  if (!interactive) {
    return (
      <Button
        type="button"
        variant={buttonVariant}
        size="xs"
        disabled
        className={buttonClass}
        data-slot={slot}
      >
        {label}
      </Button>
    )
  }

  if (actionId === 'open_core_logs' || actionId === 'open_service_logs') {
    const source = actionId === 'open_service_logs' ? 'service' : 'core'

    return (
      <Button
        variant={buttonVariant}
        size="xs"
        className={buttonClass}
        data-slot={slot}
        asChild
      >
        <Link
          to="/main/logs/list"
          search={{ source, view: source === 'core' ? 'process' : undefined }}
        >
          {label}
        </Link>
      </Button>
    )
  }

  if (actionId === 'open_channel_settings') {
    return (
      <Button
        variant={buttonVariant}
        size="xs"
        className={buttonClass}
        data-slot={slot}
        asChild
      >
        <Link to="/main/settings/clash/control">{label}</Link>
      </Button>
    )
  }

  if (actionId === 'open_core_manager') {
    return (
      <Button
        variant={buttonVariant}
        size="xs"
        className={buttonClass}
        data-slot={slot}
        asChild
      >
        <Link to="/main/settings/clash/core-manager">{label}</Link>
      </Button>
    )
  }

  // Service actions (install/start/restart/update/settings) navigate to the
  // Service & Startup page so elevation prompts and progress stay in one place.
  // A router has no such page: `procd` owns the service.
  return (
    <Platform unless="openwrt">
      <Button
        variant={buttonVariant}
        size="xs"
        className={buttonClass}
        data-slot={slot}
        asChild
      >
        <Link to="/main/settings/system/service">{label}</Link>
      </Button>
    </Platform>
  )
}

export function CoreIssueActions({
  tone,
  primaryAction,
  secondaryAction,
  interactive,
  canRestartCore,
  restartPending,
  retryPending,
  onRestartCore,
  onRetryStatus,
}: CoreIssueActionsProps) {
  if (!primaryAction && !secondaryAction) {
    return null
  }

  return (
    <div
      className="flex shrink-0 items-center gap-1"
      data-slot="core-issue-actions"
    >
      {primaryAction && (
        <ActionControl
          actionId={primaryAction}
          tone={tone}
          role="primary"
          interactive={interactive}
          canRestartCore={canRestartCore}
          restartPending={restartPending}
          retryPending={retryPending}
          onRestartCore={onRestartCore}
          onRetryStatus={onRetryStatus}
        />
      )}

      {secondaryAction && (
        <ActionControl
          actionId={secondaryAction}
          tone={tone}
          role="secondary"
          interactive={interactive}
          canRestartCore={canRestartCore}
          restartPending={restartPending}
          retryPending={retryPending}
          onRestartCore={onRestartCore}
          onRetryStatus={onRetryStatus}
        />
      )}
    </div>
  )
}
