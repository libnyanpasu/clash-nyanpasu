import {
  SegmentedButton,
  SegmentedButtonItem,
} from '@nyanpasu/ui/segmented-button'
import { useMockConnectionsNow } from '@/hooks/use-mock-connections'
import { m } from '@/paraglide/messages'
import {
  useClashConnections,
  useTrafficActiveConnectionIds,
  useTrafficReport,
  useTrafficSummary,
} from '@nyanpasu/query'
import type { TrafficScope } from '@nyanpasu/rpc/types'
import { cn } from '@nyanpasu/utils'
import { toTrafficFilters } from '../../../_modules/traffic-filters'
import {
  isFiltered,
  mockActiveRows,
  mockClosedRows,
  type ConnectionsSelection,
} from './use-connection-rows'

export type ConnectionsScope = TrafficScope

function CountBadge({ count }: { count?: number }) {
  if (count === undefined) {
    return null
  }

  return (
    <span
      className={cn(
        'ml-1.5 inline-block rounded-full px-1.5 text-[11px] leading-4 tabular-nums',
        'bg-on-surface/8 text-on-surface-variant',
        'group-data-[state=on]:bg-on-secondary-container/12',
        'group-data-[state=on]:text-on-secondary-container',
      )}
    >
      {count.toLocaleString()}
    </span>
  )
}

export function StatusTabs({
  value,
  onValueChange,
  activeCount,
  closedCount,
}: {
  value: ConnectionsScope
  onValueChange: (value: ConnectionsScope) => void
  activeCount?: number
  closedCount?: number
}) {
  return (
    <SegmentedButton
      size="sm"
      variant="glass"
      value={value}
      onValueChange={(next) => {
        // Selecting the selected segment again clears a toggle group.
        if (next === 'all' || next === 'active' || next === 'closed') {
          onValueChange(next)
        }
      }}
    >
      <SegmentedButtonItem value="all">
        {m.connections_tab_all()}
      </SegmentedButtonItem>

      <SegmentedButtonItem value="active">
        {m.connections_tab_active()}
        <CountBadge count={activeCount} />
      </SegmentedButtonItem>

      <SegmentedButtonItem value="closed">
        {m.connections_tab_closed()}
        <CountBadge count={closedCount} />
      </SegmentedButtonItem>
    </SegmentedButton>
  )
}

// Unfiltered, counts cover everything kept, whatever the search or proxy filter
// shows; filtered, they count the selection as the traffic report does.
function useStatusCounts(selection: ConnectionsSelection) {
  const { data: samples } = useClashConnections()

  const { data: summary } = useTrafficSummary()

  const mockNow = useMockConnectionsNow()

  const filtered = isFiltered(selection)

  const filters = toTrafficFilters(selection.filters)

  const { data: ids } = useTrafficActiveConnectionIds(filters, {
    enabled: filtered && mockNow === null,
  })

  const { data: report } = useTrafficReport(
    {
      query: { range: selection.range ?? 'all', scope: 'closed', filters },
      metric: 'connections',
      rankings: [],
      ranking_limit: 1,
      topology: null,
    },
    { enabled: filtered && mockNow === null },
  )

  const counts =
    mockNow !== null
      ? {
          active: mockActiveRows(mockNow, selection.filters).length,
          closed: mockClosedRows(mockNow, selection).length,
        }
      : filtered
        ? { active: ids?.length, closed: report?.total.connections }
        : {
            active: samples?.at(-1)?.connectionCount,
            closed: summary?.closed_connections,
          }

  return counts
}

// Reads the counts on its own, so each sample re-renders the tabs alone and
// not the page around them.
export default function ConnectionsStatusTabs({
  selection,
  ...props
}: Omit<Parameters<typeof StatusTabs>[0], 'activeCount' | 'closedCount'> & {
  selection: ConnectionsSelection
}) {
  const counts = useStatusCounts(selection)

  return (
    <StatusTabs
      {...props}
      activeCount={counts.active}
      closedCount={counts.closed}
    />
  )
}

/**
 * The listed status and how many it holds, for a header without the tabs.
 * It reads the counts on its own, like the tabs.
 */
export function ConnectionsStatusSummary({
  scope,
  selection,
  className,
}: {
  scope: ConnectionsScope
  selection: ConnectionsSelection
  className?: string
}) {
  const { active, closed } = useStatusCounts(selection)

  const label = {
    all: m.connections_tab_all,
    active: m.connections_tab_active,
    closed: m.connections_tab_closed,
  }[scope]()

  const count =
    scope === 'active'
      ? active
      : scope === 'closed'
        ? closed
        : active === undefined || closed === undefined
          ? undefined
          : active + closed

  return (
    <p
      className={cn(
        'text-on-surface-variant truncate text-xs leading-4 tabular-nums',
        className,
      )}
      data-slot="connections-status-summary"
    >
      {label} {count?.toLocaleString()}
    </p>
  )
}
