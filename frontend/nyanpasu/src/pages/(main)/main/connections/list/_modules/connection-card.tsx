import ChatInfoRounded from '~icons/material-symbols/chat-info-rounded'
import CloseRounded from '~icons/material-symbols/close-rounded'
import MoreVertRounded from '~icons/material-symbols/more-vert-rounded'
import { cva } from 'class-variance-authority'
import { memo, type ReactNode } from 'react'
import { Badge } from '@nyanpasu/ui/badge'
import { Button } from '@nyanpasu/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@nyanpasu/ui/dropdown-menu'
import HighlightText from '@nyanpasu/ui/highlight-text'
import { m } from '@/paraglide/messages'
import { cn } from '@nyanpasu/utils'
import { focusHighlightStyle } from '../../../_modules/focus-highlight'
import { ChainCell, RelativeTimeCell, TextCell, TrafficCell } from './cells'

const metricLabelVariants = cva(
  'text-on-surface-variant text-[11px] leading-4 tracking-wide uppercase',
)

function Metric({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0" data-slot="connection-card-metric">
      <div className={metricLabelVariants()}>{label}</div>

      {children}
    </div>
  )
}

function TrafficPair({
  download,
  upload,
  rate,
}: {
  download: number
  upload: number
  rate?: boolean
}) {
  return (
    <>
      <div className="truncate">
        <span className="text-outline mr-1">↓</span>
        <TrafficCell value={download} rate={rate} />
      </div>

      <div className="truncate">
        <span className="text-outline mr-1">↑</span>
        <TrafficCell value={upload} rate={rate} />
      </div>
    </>
  )
}

/**
 * One connection of a narrow list: what a table row shows in its most used
 * columns. The rest of its fields are in the details the card opens.
 */
export const ConnectionCard = memo(function ConnectionCard({
  host,
  chains,
  rule,
  process,
  startMs,
  closedMs,
  download,
  upload,
  downloadSpeed,
  uploadSpeed,
  search,
  focused,
  selected,
  onViewDetails,
  onCloseConnection,
}: {
  host: string
  /** In wire order: the exit first, the outermost group last. */
  chains: readonly string[]
  rule: { kind: string; payload: string }
  process: string
  startMs: number
  /** Only a closed connection has it. */
  closedMs?: number
  download: number
  upload: number
  /** Only a live connection has its speeds. */
  downloadSpeed?: number
  uploadSpeed?: number
  search: string
  /** Highlighted as the connection the page was returned to. */
  focused?: boolean
  /** Its details show beside the list. */
  selected?: boolean
  onViewDetails: () => void
  /** Absent for a connection that is already closed. */
  onCloseConnection?: () => void
}) {
  const live = downloadSpeed !== undefined && uploadSpeed !== undefined

  const total = (
    <Metric label={m.connections_card_total()}>
      <TrafficPair download={download} upload={upload} />
    </Metric>
  )

  return (
    <article
      className={cn(
        'relative flex flex-col gap-2 py-3 pr-2 pl-4',
        'rounded-large-increased bg-surface-container-lowest dark:bg-surface-container',
        'data-selected:bg-secondary-container dark:data-selected:bg-secondary-container',
      )}
      style={focused ? focusHighlightStyle : undefined}
      data-slot="connection-card"
      data-focused={focused}
      data-selected={selected ? '' : undefined}
    >
      {/* The whole card opens the details; the menu stays above it. */}
      <button
        type="button"
        className={cn(
          'absolute inset-0 rounded-[inherit] outline-none',
          'hover:bg-on-surface/4 active:bg-on-surface/8',
          'focus-visible:ring-primary focus-visible:ring-2',
          'transition-colors',
        )}
        aria-label={host}
        aria-current={selected ? 'true' : undefined}
        data-slot="connection-card-open"
        onClick={onViewDetails}
      />

      <div className="pointer-events-none relative flex items-center gap-1">
        <div className="min-w-0 flex-1">
          <div className="text-on-surface truncate text-[15px] leading-5 font-medium">
            <TextCell value={host} search={search} primary />
          </div>

          <div className="text-on-surface-variant truncate text-xs leading-4">
            <ChainCell chains={chains} search={search} />
          </div>
        </div>

        <DropdownMenu align="end">
          <DropdownMenuTrigger asChild>
            <Button
              icon
              className="pointer-events-auto -my-2 size-12 shrink-0"
              aria-label={m.connections_card_more_actions()}
              data-slot="connection-card-actions"
            >
              <MoreVertRounded className="size-5" aria-hidden />
            </Button>
          </DropdownMenuTrigger>

          <DropdownMenuContent align="end">
            <DropdownMenuItem onSelect={onViewDetails}>
              <ChatInfoRounded className="size-4" aria-hidden />
              <span>{m.connections_view_details()}</span>
            </DropdownMenuItem>

            {onCloseConnection && (
              <DropdownMenuItem onSelect={onCloseConnection}>
                <CloseRounded className="size-4" aria-hidden />
                <span>{m.connections_close_connection()}</span>
              </DropdownMenuItem>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      <div className="pointer-events-none relative flex min-w-0 items-center gap-1.5 pr-2">
        <Badge
          variant="secondary"
          size="md"
          shape="rounded"
          className="min-w-0 shrink justify-start"
        >
          <span className="truncate">
            {rule.payload && (
              <HighlightText searchText={search} className="mr-1.5 font-medium">
                {rule.payload}
              </HighlightText>
            )}

            <HighlightText searchText={search} className="opacity-72">
              {rule.kind}
            </HighlightText>
          </span>
        </Badge>

        {process && (
          <Badge variant="outline" size="md" shape="rounded">
            {process}
          </Badge>
        )}

        <span className="text-on-surface-variant ml-auto shrink-0 text-xs tabular-nums">
          <RelativeTimeCell ms={startMs} />
        </span>
      </div>

      <div
        className={cn(
          'pointer-events-none relative mr-2 grid grid-cols-2 gap-3',
          'rounded-small bg-surface-container dark:bg-surface-container-high px-3 py-2',
          'text-[13px] leading-5 tabular-nums',
        )}
        data-slot="connection-card-traffic"
      >
        {live ? (
          <>
            <Metric label={m.connections_card_speed()}>
              <TrafficPair download={downloadSpeed} upload={uploadSpeed} rate />
            </Metric>

            {total}
          </>
        ) : (
          <>
            {total}

            {closedMs !== undefined && (
              <Metric label={m.connections_column_closed_time()}>
                <div className="truncate">
                  <RelativeTimeCell ms={closedMs} />
                </div>
              </Metric>
            )}
          </>
        )}
      </div>
    </article>
  )
})
