import './core-status.css'
import { useServiceManagement } from '@/hooks/use-service-management'
import type { CoreView } from '@nyanpasu/query'
import { cn } from '@nyanpasu/utils'
import { Widget, WidgetContent, WidgetHeader, WidgetTitle } from '../core'
import type { WidgetConfigs, WidgetId } from '../widget-config'
import { CoreChannelRow } from './core-channel-row'
import { CoreHostChip } from './core-host-chip'
import { CoreIdentity } from './core-identity'
import { CoreIssueRow } from './core-issue-row'
import { resolveCoreIssue } from './core-presentation'

export interface CoreStatusCardProps {
  view: CoreView
  config: WidgetConfigs[WidgetId.CoreShortcuts]
  coreName: string | undefined
  coreVersion: string | undefined
  coreIcon: string
  now: number
  interactive: boolean
  canRestartCore?: boolean
  summaryError?: unknown
  restartPending?: boolean
  restartFailed?: boolean
  retryPending?: boolean
  onRestartCore?: () => void
  onRetryStatus?: () => void
}

function CoreTileFooter({
  view,
  showChannel,
  interactive,
  canRestartCore,
  summaryError,
  restartPending,
  restartFailed,
  retryPending,
  onRestartCore,
  onRetryStatus,
}: {
  view: CoreView
  showChannel: boolean
  interactive: boolean
  canRestartCore: boolean
  summaryError: unknown
  restartPending: boolean
  restartFailed: boolean
  retryPending: boolean
  onRestartCore?: () => void
  onRetryStatus?: () => void
}) {
  const serviceManagement = useServiceManagement()

  if (view.kind === 'loading') {
    return null
  }

  if (view.kind === 'running') {
    if (!showChannel) {
      return null
    }

    return (
      <CoreChannelRow controller={view.controller} interactive={interactive} />
    )
  }

  const issue = resolveCoreIssue(view, {
    summaryError,
    restartFailed,
    serviceManagement,
  })

  if (!issue) {
    return null
  }

  return (
    <CoreIssueRow
      issue={issue}
      interactive={interactive}
      canRestartCore={canRestartCore}
      restartPending={restartPending}
      retryPending={retryPending}
      onRestartCore={onRestartCore}
      onRetryStatus={onRetryStatus}
    />
  )
}

export function CoreStatusCard({
  view,
  config,
  coreName,
  coreVersion,
  coreIcon,
  now,
  interactive,
  canRestartCore = true,
  summaryError = null,
  restartPending = false,
  restartFailed = false,
  retryPending = false,
  onRestartCore,
  onRetryStatus,
}: CoreStatusCardProps) {
  const isRunning = view.kind === 'running' || view.kind === 'fallback'

  return (
    <Widget scaling="proportional" data-widget-kind="core-shortcuts">
      <WidgetHeader>
        <WidgetTitle />

        <CoreHostChip view={view} />
      </WidgetHeader>

      <WidgetContent className="pt-2 pb-3">
        <div
          className={cn(
            'flex min-h-0 flex-1 flex-col gap-1.5 overflow-hidden rounded-[20px] p-2',
            'bg-surface-container-high text-on-surface',
          )}
          data-running={String(isRunning)}
          data-core-kind={view.kind}
          data-slot="current-core-card"
        >
          <CoreIdentity
            view={view}
            coreName={coreName}
            coreVersion={coreVersion}
            coreIcon={coreIcon}
            showVersion={config.showVersion}
            now={now}
            interactive={interactive}
          />

          <CoreTileFooter
            view={view}
            showChannel={config.showChannel}
            interactive={interactive}
            canRestartCore={canRestartCore}
            summaryError={summaryError}
            restartPending={restartPending}
            restartFailed={restartFailed}
            retryPending={retryPending}
            onRestartCore={onRestartCore}
            onRetryStatus={onRetryStatus}
          />
        </div>
      </WidgetContent>
    </Widget>
  )
}
