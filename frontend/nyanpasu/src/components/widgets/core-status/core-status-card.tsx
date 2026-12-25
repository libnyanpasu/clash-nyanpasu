import './core-status.css'
import { StatusShape } from '@nyanpasu/ui/status-shape'
import TextMarquee from '@nyanpasu/ui/text-marquee'
import type { CoreView } from '@nyanpasu/query'
import { useWidgetContext, Widget, WidgetContent, WidgetHeader } from '../core'
import type { WidgetConfigs, WidgetId } from '../widget-config'
import { CoreHostChip } from './core-host-chip'
import { CoreIdentity, formatCoreUptime } from './core-identity'
import { CoreIssueRow } from './core-issue-row'
import { CORE_PRESENTATION, resolveCoreIssue } from './core-presentation'
import { CoreRunningRow } from './core-running-row'

export interface CoreStatusCardProps {
  view: CoreView
  config: WidgetConfigs[WidgetId.CoreShortcuts]
  coreName: string | undefined
  coreVersion: string | undefined
  now: number
  interactive: boolean
  canRestartCore?: boolean
  summaryError?: unknown
  /** The selected core's binary could not be run to read its version. */
  notInstalled?: boolean
  restartPending?: boolean
  restartFailed?: boolean
  retryPending?: boolean
  onRestartCore?: () => void
  onRetryStatus?: () => void
}

function CoreTileFooter({
  view,
  now,
  interactive,
  canRestartCore,
  summaryError,
  notInstalled,
  restartPending,
  restartFailed,
  retryPending,
  onRestartCore,
  onRetryStatus,
}: {
  view: CoreView
  now: number
  interactive: boolean
  canRestartCore: boolean
  summaryError: unknown
  notInstalled: boolean
  restartPending: boolean
  restartFailed: boolean
  retryPending: boolean
  onRestartCore?: () => void
  onRetryStatus?: () => void
}) {
  if (view.kind === 'loading') {
    return null
  }

  if (view.kind === 'running') {
    return (
      <CoreRunningRow
        uptime={formatCoreUptime(view, now)}
        interactive={interactive}
        canRestartCore={canRestartCore}
        restartPending={restartPending}
        restartFailed={restartFailed}
        onRestartCore={onRestartCore}
      />
    )
  }

  const issue = resolveCoreIssue(view, {
    summaryError,
    restartFailed,
    notInstalled,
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
  now,
  interactive,
  canRestartCore = true,
  summaryError = null,
  notInstalled = false,
  restartPending = false,
  restartFailed = false,
  retryPending = false,
  onRestartCore,
  onRetryStatus,
}: CoreStatusCardProps) {
  const isRunning = view.kind === 'running' || view.kind === 'fallback'
  const { definition } = useWidgetContext()

  const shapeState = restartPending
    ? 'running'
    : restartFailed
      ? 'error'
      : CORE_PRESENTATION[view.kind].shapeState

  return (
    <Widget scaling="proportional" data-widget-kind="core-shortcuts">
      <StatusShape
        state={shapeState}
        className={shapeState === 'error' ? 'text-error' : 'text-primary'}
      />

      <WidgetHeader>
        <div
          className="text-on-surface-variant min-w-0 flex-1 text-[13px] leading-4 font-medium"
          data-slot="widget-title"
        >
          <TextMarquee className="min-w-0">{definition.title()}</TextMarquee>
        </div>

        <CoreHostChip view={view} />
      </WidgetHeader>

      <WidgetContent className="gap-0.5 pt-0.5">
        <div
          className="text-on-surface flex min-h-0 flex-1 flex-col gap-0.5 overflow-hidden"
          data-running={String(isRunning)}
          data-core-kind={view.kind}
          data-slot="current-core-card"
        >
          <CoreIdentity
            view={view}
            coreName={coreName}
            coreVersion={coreVersion}
            showVersion={config.showVersion}
            showChannel={config.showChannel}
            now={now}
            interactive={interactive}
          />

          <CoreTileFooter
            view={view}
            now={now}
            interactive={interactive}
            canRestartCore={canRestartCore}
            summaryError={summaryError}
            notInstalled={notInstalled}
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
