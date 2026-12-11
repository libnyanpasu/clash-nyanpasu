import { ReactElement, ReactNode } from 'react'
import { EmptyState } from '@nyanpasu/ui/empty-state'
import {
  SharedTooltip,
  SharedTooltipTrigger,
} from '@nyanpasu/ui/shared-tooltip'
import { m } from '@/paraglide/messages'
import { getLocale } from '@/paraglide/runtime'
import type { DelayHistory as DelayHistorySample } from '@nyanpasu/rpc/types'
import { cn } from '@nyanpasu/utils'
import DelayChip from './delay-chip'

const HISTORY_LIMIT = 10

export type DelayHistoryMeta = {
  type: string
  provider?: string | null
  dialerProxy?: string | null
  leaf?: string
}

export function DelayHistoryBar({
  history,
}: {
  history: DelayHistorySample[]
}) {
  return (
    <span
      className="flex h-1 w-12 shrink-0 gap-px overflow-hidden rounded-full"
      aria-hidden="true"
    >
      {history.slice(-HISTORY_LIMIT).map(({ delay }, index) => (
        <span
          key={index}
          className={cn(
            'h-full flex-1 bg-green-500',
            delay > 100 && 'bg-yellow-500',
            delay > 300 && 'bg-orange-500',
            (delay > 500 || delay <= 0) && 'bg-red-500',
          )}
        />
      ))}
    </span>
  )
}

// Rendered only while the tooltip is open, so the nodes of a grid do no
// history formatting when they re-render.
function DelayHistoryContent({
  history,
  meta,
  showInspectHint = false,
}: {
  history: DelayHistorySample[]
  meta?: DelayHistoryMeta
  showInspectHint?: boolean
}) {
  const recent = history.slice(-HISTORY_LIMIT).reverse()
  const formatTime = (time: string) => {
    const date = new Date(time)
    return Number.isNaN(date.getTime())
      ? time
      : date.toLocaleString(getLocale(), { hour12: false })
  }

  return (
    <div className="max-w-72 space-y-2 py-1" data-slot="proxy-delay-history">
      {meta && (
        <div
          className="border-outline-variant/50 flex flex-wrap items-center gap-1.5 border-b pb-2"
          data-slot="proxy-delay-history-meta"
        >
          <span className="bg-primary/10 text-primary shrink-0 rounded-full px-1.5 py-0.5 text-[10px] leading-none font-medium uppercase">
            {meta.type}
          </span>

          {meta.provider && (
            <span className="text-on-surface-variant truncate text-[11px]">
              {m.proxies_node_tooltip_provider({ provider: meta.provider })}
            </span>
          )}

          {meta.dialerProxy && (
            <span className="text-on-surface-variant truncate text-[11px]">
              {m.proxies_node_tooltip_dialer({ dialer: meta.dialerProxy })}
            </span>
          )}

          {meta.leaf && (
            <span className="text-on-surface-variant truncate text-[11px]">
              → {meta.leaf}
            </span>
          )}
        </div>
      )}

      <div className="font-medium">{m.proxies_delay_history_title()}</div>
      {recent.length === 0 ? (
        <EmptyState
          size="compact"
          tone="normal"
          message={m.proxies_delay_history_empty()}
        />
      ) : (
        <>
          <div className="text-on-surface-variant">
            {m.proxies_delay_history_recent({ count: recent.length })}
          </div>
          <ol className="space-y-1">
            {recent.map(({ time, delay }, index) => (
              <li
                key={`${time}-${index}`}
                className="flex items-center justify-between gap-4 tabular-nums"
              >
                <time dateTime={time}>{formatTime(time)}</time>
                {delay > 0 ? (
                  <DelayChip delay={delay} />
                ) : (
                  <span className="text-error">
                    {m.proxies_delay_history_failed()}
                  </span>
                )}
              </li>
            ))}
          </ol>
        </>
      )}

      {showInspectHint && (
        <div
          className="text-on-surface-variant/80 border-outline-variant/50 border-t pt-1.5 text-[11px]"
          data-slot="proxy-delay-history-hint"
        >
          {m.proxies_node_tooltip_hint()}
        </div>
      )}
    </div>
  )
}

/**
 * The one tooltip that shows the delay history of the node under the pointer,
 * for every `DelayHistory` inside it. A tooltip per node mounted a popper
 * with each card of a group.
 */
export function DelayHistoryTooltip({ children }: { children: ReactNode }) {
  return (
    <SharedTooltip
      openDelay={300}
      className="bg-surface text-on-surface rounded-medium max-w-[calc(100vw-2rem)] px-3 py-2 text-xs shadow-lg"
    >
      {children}
    </SharedTooltip>
  )
}

export default function DelayHistory({
  history = [],
  meta,
  showInspectHint = false,
  children,
}: {
  history?: DelayHistorySample[]
  meta?: DelayHistoryMeta
  showInspectHint?: boolean
  children: ReactElement
}) {
  return (
    <SharedTooltipTrigger
      content={
        <DelayHistoryContent
          history={history}
          meta={meta}
          showInspectHint={showInspectHint}
        />
      }
    >
      {children}
    </SharedTooltipTrigger>
  )
}
