import ErrorRounded from '~icons/material-symbols/error-rounded'
import HelpRounded from '~icons/material-symbols/help-rounded'
import PauseCircleRounded from '~icons/material-symbols/pause-circle-rounded'
import WarningRounded from '~icons/material-symbols/warning-rounded'
import { cva } from 'class-variance-authority'
import { CircularProgress } from '@nyanpasu/ui/progress'
import { Tooltip, TooltipContent, TooltipTrigger } from '@nyanpasu/ui/tooltip'
import { CoreIssueActions } from './core-issue-actions'
import type { CoreIssueIcon, ResolvedCoreIssue } from './core-presentation'

const issueRowVariants = cva(
  [
    'mt-auto flex min-h-9 w-full min-w-0 shrink-0 items-center gap-2',
    'rounded-medium py-1.5 pr-1.5 pl-2.5 text-xs',
  ],
  {
    variants: {
      tone: {
        error: 'bg-error-container text-on-error-container',
        tertiary:
          'bg-tertiary-container text-on-tertiary-container dark:bg-tertiary/18 dark:text-tertiary',
        secondary: 'bg-secondary-container/70 text-on-secondary-container',
        neutral: 'bg-surface-container-highest text-on-surface',
        primary: 'bg-primary-container text-on-primary-container',
      },
    },
    defaultVariants: {
      tone: 'neutral',
    },
  },
)

function IssueIcon({ icon }: { icon: CoreIssueIcon }) {
  switch (icon) {
    case 'spinner':
      return (
        <CircularProgress
          indeterminate
          className="size-4 shrink-0"
          aria-hidden="true"
        />
      )
    case 'warning':
      return <WarningRounded className="size-4.5 shrink-0" aria-hidden="true" />
    case 'error':
      return <ErrorRounded className="size-4.5 shrink-0" aria-hidden="true" />
    case 'pause':
      return (
        <PauseCircleRounded className="size-4.5 shrink-0" aria-hidden="true" />
      )
    case 'help':
      return <HelpRounded className="size-4.5 shrink-0" aria-hidden="true" />
  }
}

export interface CoreIssueRowProps {
  issue: ResolvedCoreIssue
  interactive: boolean
  canRestartCore: boolean
  restartPending: boolean
  retryPending: boolean
  onRestartCore?: () => void
  onRetryStatus?: () => void
}

export function CoreIssueRow({
  issue,
  interactive,
  canRestartCore,
  restartPending,
  retryPending,
  onRestartCore,
  onRetryStatus,
}: CoreIssueRowProps) {
  const fullTooltip = issue.detail
    ? `${issue.headline} — ${issue.detail}`
    : issue.headline

  return (
    <div
      className={issueRowVariants({ tone: issue.tone })}
      data-slot="core-issue-row"
      data-tone={issue.tone}
    >
      <IssueIcon icon={issue.icon} />

      <Tooltip>
        <TooltipTrigger asChild>
          <div className="min-w-0 flex-1" data-slot="core-issue-text">
            <div
              className="truncate leading-4 font-semibold"
              aria-live={issue.announce ? 'polite' : undefined}
              title={issue.headline}
              data-slot="core-issue-headline"
            >
              {issue.headline}
            </div>

            {issue.detail && (
              <div
                className="text-[11px] leading-4 opacity-90"
                title={issue.detail}
                data-slot="core-issue-detail"
              >
                {issue.detail}
              </div>
            )}
          </div>
        </TooltipTrigger>

        <TooltipContent>
          <span>{fullTooltip}</span>
        </TooltipContent>
      </Tooltip>

      <CoreIssueActions
        tone={issue.tone}
        primaryAction={issue.primaryAction}
        secondaryAction={issue.secondaryAction}
        interactive={interactive}
        canRestartCore={canRestartCore}
        restartPending={restartPending}
        retryPending={retryPending}
        onRestartCore={onRestartCore}
        onRetryStatus={onRetryStatus}
      />
    </div>
  )
}
