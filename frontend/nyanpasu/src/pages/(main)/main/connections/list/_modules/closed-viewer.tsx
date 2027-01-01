import { memo, useCallback, useMemo, useState } from 'react'
import { m } from '@/paraglide/messages'
import { getLocale } from '@/paraglide/runtime'
import { formatRelativeTime } from '@/utils/date'
import parseTraffic from '@/utils/parse-traffic'
import { useIsMobile } from '@nyanpasu/hooks'
import { type ClosedConnection } from '@nyanpasu/rpc/types'
import { ClashReadAlert } from '../../../_modules/clash-read-alert'
import {
  ChainCell,
  RelativeTimeCell,
  RowsTickContext,
  RuleCell,
  TextCell,
  TrafficCell,
} from './cells'
import { ConnectionCard } from './connection-card'
import ConnectionsCardList from './connections-card-list'
import ConnectionsTable, {
  type ConnectionColumn,
  type RowProps,
} from './connections-table'
import TableRow, {
  closedConnectionDetail,
  ConnectionDetailModal,
  useHasConnectionDetailPane,
  type ConnectionDetail,
} from './table-row'
import {
  closedConnectionId,
  isFiltered,
  processName,
  useClosedConnectionRows,
  type ConnectionsSelection,
} from './use-connection-rows'

// A closed record never changes, so a row keyed by it always shows the same.
const sameRecord = () => true

// Closed connections of the selection. Memoized like the active view, so a
// keystroke's urgent render skips the table.
const ClosedViewer = memo(function ClosedViewer({
  search,
  onClearSearch,
  proxy,
  selection,
  onLocateRule,
  onViewRuleUsage,
  focusRowId,
}: {
  search: string
  onClearSearch?: () => void
  proxy?: string | null
  selection: ConnectionsSelection
  onLocateRule?: (detail: ConnectionDetail) => void
  onViewRuleUsage?: (detail: ConnectionDetail) => void
  // The row to scroll to and highlight once it appears.
  focusRowId?: string
}) {
  const { rows, total, failure, loading, hasNextPage, onEndReached } =
    useClosedConnectionRows({
      search,
      proxy,
      selection,
    })

  // A closed record never changes, so the dialog keeps the row itself.
  const [detailRow, setDetailRow] = useState<ClosedConnection | null>(null)

  const detail = useMemo(
    () =>
      detailRow === null
        ? undefined
        : closedConnectionDetail(detailRow, closedConnectionId(detailRow)),
    [detailRow],
  )

  const closeDetail = useCallback(() => setDetailRow(null), [])

  const renderRow = useCallback(
    (row: ClosedConnection, props: RowProps) => (
      <TableRow {...props} onViewDetails={() => setDetailRow(row)} />
    ),
    [],
  )

  const isCompact = useIsMobile()

  // Only a pane leaves its connection in sight to mark.
  const hasPane = useHasConnectionDetailPane()
  const selectedId = hasPane && detail ? detail.rowId : null

  const renderCard = useCallback(
    (row: ClosedConnection, focused: boolean) => (
      <ConnectionCard
        host={row.dimensions.target}
        chains={row.dimensions.chains}
        rule={row.dimensions.rule}
        process={processName(row.dimensions.process)}
        startMs={row.started_at}
        closedMs={row.closed_at}
        download={row.bytes.download}
        upload={row.bytes.upload}
        search={search}
        focused={focused}
        selected={closedConnectionId(row) === selectedId}
        onViewDetails={() => setDetailRow(row)}
      />
    ),
    [search, selectedId],
  )

  const columns = useMemo(
    () =>
      [
        {
          // ids match the active table's columns so both share column sizing
          id: 'Host',
          header: () => m.connections_column_host(),
          accessorFn: ({ dimensions }) => dimensions.target,
          size: 280,
          cell: (info) => (
            <TextCell
              value={info.row.original.dimensions.target}
              search={search}
              primary
            />
          ),
        },
        {
          id: 'Chains',
          header: () => m.connections_column_chains(),
          accessorFn: ({ dimensions }) =>
            [...dimensions.chains].reverse().join(' / '),
          size: 320,
          cell: (info) => (
            <ChainCell
              chains={info.row.original.dimensions.chains}
              search={search}
            />
          ),
        },
        {
          id: 'Downloaded',
          header: () => m.connections_column_downloaded(),
          accessorFn: ({ bytes }) => parseTraffic(bytes.download).join(' '),
          sortFn: (rowA, rowB) =>
            rowA.original.bytes.download - rowB.original.bytes.download,
          size: 110,
          meta: { align: 'end' },
          cell: (info) => (
            <TrafficCell value={info.row.original.bytes.download} />
          ),
        },
        {
          id: 'Uploaded',
          header: () => m.connections_column_uploaded(),
          accessorFn: ({ bytes }) => parseTraffic(bytes.upload).join(' '),
          sortFn: (rowA, rowB) =>
            rowA.original.bytes.upload - rowB.original.bytes.upload,
          size: 110,
          meta: { align: 'end' },
          cell: (info) => (
            <TrafficCell value={info.row.original.bytes.upload} />
          ),
        },
        {
          id: 'Process',
          header: () => m.connections_column_process(),
          accessorFn: ({ dimensions }) => processName(dimensions.process),
          size: 160,
          cell: (info) => (
            <span title={info.row.original.dimensions.process}>
              <TextCell
                value={processName(info.row.original.dimensions.process)}
                search={search}
              />
            </span>
          ),
        },
        {
          id: 'Rule',
          header: () => m.connections_column_rule(),
          accessorFn: ({ dimensions: { rule } }) =>
            rule.payload ? `${rule.kind} (${rule.payload})` : rule.kind,
          size: 200,
          cell: (info) => (
            <RuleCell
              kind={info.row.original.dimensions.rule.kind}
              payload={info.row.original.dimensions.rule.payload}
              search={search}
            />
          ),
        },
        {
          id: 'Time',
          header: () => m.connections_field_start(),
          accessorFn: ({ started_at }) =>
            formatRelativeTime(started_at, Date.now(), getLocale()),
          sortFn: (rowA, rowB) =>
            rowA.original.started_at - rowB.original.started_at,
          size: 110,
          cell: (info) => (
            <RelativeTimeCell ms={info.row.original.started_at} />
          ),
        },
        {
          id: 'Closed',
          header: () => m.connections_column_closed_time(),
          accessorFn: ({ closed_at }) =>
            formatRelativeTime(closed_at, Date.now(), getLocale()),
          sortFn: (rowA, rowB) =>
            rowA.original.closed_at - rowB.original.closed_at,
          size: 110,
          cell: (info) => <RelativeTimeCell ms={info.row.original.closed_at} />,
        },
        {
          id: 'Source',
          header: () => m.connections_column_source(),
          accessorFn: ({ dimensions }) => dimensions.source,
          size: 160,
          cell: (info) => (
            <TextCell
              value={info.row.original.dimensions.source}
              search={search}
            />
          ),
        },
        {
          id: 'Type',
          header: () => m.connections_column_type(),
          accessorFn: ({ dimensions }) => dimensions.protocol,
          size: 120,
          cell: (info) => (
            <TextCell
              value={info.row.original.dimensions.protocol}
              search={search}
            />
          ),
        },
      ] satisfies Array<ConnectionColumn<ClosedConnection>>,
    [search],
  )

  // A traffic selection narrows the history itself, so nothing loads.
  const noMatch =
    !failure &&
    !hasNextPage &&
    (isFiltered(selection) || (total > 0 && Boolean(search || proxy)))

  const emptyMessage = hasNextPage
    ? m.connections_closed_loading()
    : noMatch
      ? m.connections_no_match()
      : m.connections_empty_message()

  if (!rows.length && failure) {
    return (
      <div className="p-3">
        <ClashReadAlert {...failure} />
      </div>
    )
  }
  if (!rows.length && loading) return null

  return (
    <>
      {failure && <ClashReadAlert {...failure} />}
      {isCompact ? (
        <ConnectionsCardList
          settingsKey="connections-columns-closed"
          columns={columns}
          data={rows}
          getRowId={closedConnectionId}
          renderCard={renderCard}
          isRowEqual={sameRecord}
          emptyMessage={emptyMessage}
          emptySearch={noMatch ? search : undefined}
          onClearSearch={onClearSearch}
          onEndReached={onEndReached}
          focusRowId={focusRowId}
        />
      ) : (
        <ConnectionsTable
          settingsKey="connections-columns-closed"
          columns={columns}
          data={rows}
          getRowId={closedConnectionId}
          renderRow={renderRow}
          isRowEqual={sameRecord}
          emptyMessage={emptyMessage}
          emptySearch={noMatch ? search : undefined}
          onClearSearch={onClearSearch}
          onEndReached={onEndReached}
          focusRowId={focusRowId}
        />
      )}

      <RowsTickContext.Provider value={rows}>
        <ConnectionDetailModal
          detail={detail}
          onClose={closeDetail}
          onLocateRule={onLocateRule}
          onViewRuleUsage={onViewRuleUsage}
        />
      </RowsTickContext.Provider>
    </>
  )
})

export default ClosedViewer
