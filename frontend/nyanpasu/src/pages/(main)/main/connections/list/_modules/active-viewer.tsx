import { memo, useCallback, useMemo, useRef, useState } from 'react'
import { useCapabilities } from '@/components/auth/capabilities'
import { m } from '@/paraglide/messages'
import { getLocale } from '@/paraglide/runtime'
import { formatRelativeTime } from '@/utils/date'
import parseTraffic from '@/utils/parse-traffic'
import { useIsMobile } from '@nyanpasu/hooks'
import { useDeleteClashConnections } from '@nyanpasu/query'
import { ClashReadAlert } from '../../../_modules/clash-read-alert'
import type { SearchFilter } from '../../../_modules/traffic-filters'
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
  ConnectionDetailModal,
  useHasConnectionDetailPane,
  type ConnectionDetail,
} from './table-row'
import {
  sameTraffic,
  useActiveConnectionDetail,
  useActiveConnectionRows,
  type ConnectionRow,
} from './use-connection-rows'

const connectionId = (row: ConnectionRow) => row.id

// Memoized so a keystroke's urgent render skips the table; it re-renders
// with the deferred search term, or on its own stream and prop updates.
const ActiveViewer = memo(function ActiveViewer({
  search,
  onClearSearch,
  proxy,
  filters,
  onLocateRule,
  onViewRuleUsage,
  focusRowId,
}: {
  search: string
  onClearSearch?: () => void
  proxy?: string | null
  filters: SearchFilter[]
  onLocateRule?: (detail: ConnectionDetail) => void
  onViewRuleUsage?: (detail: ConnectionDetail) => void
  // The row to scroll to and highlight once it appears.
  focusRowId?: string
}) {
  const { connections, rows, total, loading, failure } =
    useActiveConnectionRows({
      search,
      proxy,
      filters,
    })

  const deleteConnections = useDeleteClashConnections()

  // `mutateAsync` is a new function on every render; the row renderer stays
  // the same and calls the latest one, so rows can skip re-rendering.
  // Closing a connection changes the core: `proxy` scope.
  const canProxy = useCapabilities().hasPermission('proxy:write')

  const deleteConnectionsRef = useRef(deleteConnections.mutateAsync)
  deleteConnectionsRef.current = deleteConnections.mutateAsync

  const [detailId, setDetailId] = useState<string | null>(null)

  const renderRow = useCallback(
    (row: ConnectionRow, props: RowProps) => (
      <TableRow
        {...props}
        onViewDetails={() => setDetailId(row.id)}
        onCloseConnection={
          canProxy ? () => deleteConnectionsRef.current(row.id) : undefined
        }
      />
    ),
    [canProxy],
  )

  const isCompact = useIsMobile()

  // Only a pane leaves its connection in sight to mark.
  const selectedId = useHasConnectionDetailPane() ? detailId : null

  const renderCard = useCallback(
    (row: ConnectionRow, focused: boolean) => (
      <ConnectionCard
        host={row.metadata?.host || row.metadata?.destinationIP || ''}
        chains={row.chains}
        rule={{ kind: row.rule, payload: row.rulePayload }}
        process={row.metadata?.process || ''}
        startMs={row.startMs}
        download={row.download}
        upload={row.upload}
        downloadSpeed={row.downloadSpeed}
        uploadSpeed={row.uploadSpeed}
        search={search}
        focused={focused}
        selected={row.id === selectedId}
        onViewDetails={() => setDetailId(row.id)}
        onCloseConnection={
          canProxy ? () => deleteConnectionsRef.current(row.id) : undefined
        }
      />
    ),
    [canProxy, search, selectedId],
  )

  const detail = useActiveConnectionDetail(connections, detailId)

  const closeDetail = useCallback(() => setDetailId(null), [])

  const closeDetailConnection = useMemo(
    () =>
      detailId === null || !canProxy
        ? undefined
        : () => deleteConnectionsRef.current(detailId),
    [detailId, canProxy],
  )

  const columns = useMemo(
    () =>
      [
        {
          // ids keep the former English headers so persisted column sizing still applies
          id: 'Host',
          header: () => m.connections_column_host(),
          accessorFn: ({ metadata }) =>
            metadata?.host || metadata?.destinationIP,
          size: 280,
          cell: (info) => (
            <TextCell
              value={
                info.row.original.metadata?.host ||
                info.row.original.metadata?.destinationIP ||
                ''
              }
              search={search}
              primary
            />
          ),
        },
        {
          id: 'Chains',
          header: () => m.connections_column_chains(),
          accessorFn: ({ chains }) => [...chains].reverse().join(' / '),
          size: 320,
          cell: (info) => (
            <ChainCell chains={info.row.original.chains} search={search} />
          ),
        },
        {
          id: 'Downloaded',
          header: () => m.connections_column_downloaded(),
          accessorFn: ({ download }) => parseTraffic(download).join(' '),
          sortFn: (rowA, rowB) =>
            rowA.original.download - rowB.original.download,
          size: 110,
          meta: { align: 'end' },
          cell: (info) => <TrafficCell value={info.row.original.download} />,
        },
        {
          id: 'Uploaded',
          header: () => m.connections_column_uploaded(),
          accessorFn: ({ upload }) => parseTraffic(upload).join(' '),
          sortFn: (rowA, rowB) => rowA.original.upload - rowB.original.upload,
          size: 110,
          meta: { align: 'end' },
          cell: (info) => <TrafficCell value={info.row.original.upload} />,
        },
        {
          id: 'DL Speed',
          header: () => m.connections_column_download_speed(),
          accessorFn: ({ downloadSpeed }) =>
            parseTraffic(downloadSpeed).join(' ') + '/s',
          sortFn: (rowA, rowB) =>
            rowA.original.downloadSpeed - rowB.original.downloadSpeed,
          size: 110,
          meta: { align: 'end' },
          cell: (info) => (
            <TrafficCell value={info.row.original.downloadSpeed} rate />
          ),
        },
        {
          id: 'UL Speed',
          header: () => m.connections_column_upload_speed(),
          accessorFn: ({ uploadSpeed }) =>
            parseTraffic(uploadSpeed).join(' ') + '/s',
          sortFn: (rowA, rowB) =>
            rowA.original.uploadSpeed - rowB.original.uploadSpeed,
          size: 110,
          meta: { align: 'end' },
          cell: (info) => (
            <TrafficCell value={info.row.original.uploadSpeed} rate />
          ),
        },
        {
          id: 'Process',
          header: () => m.connections_column_process(),
          accessorFn: ({ metadata }) => metadata?.process,
          size: 160,
          cell: (info) => (
            <TextCell
              value={info.row.original.metadata?.process || ''}
              search={search}
            />
          ),
        },
        {
          id: 'Rule',
          header: () => m.connections_column_rule(),
          accessorFn: ({ rule, rulePayload }) =>
            rulePayload ? `${rule} (${rulePayload})` : rule,
          size: 200,
          cell: (info) => (
            <RuleCell
              kind={info.row.original.rule}
              payload={info.row.original.rulePayload}
              search={search}
            />
          ),
        },
        {
          id: 'Time',
          header: () => m.connections_column_time(),
          accessorFn: ({ start }) =>
            formatRelativeTime(start, Date.now(), getLocale()),
          sortFn: (rowA, rowB) => rowA.original.startMs - rowB.original.startMs,
          size: 110,
          cell: (info) => <RelativeTimeCell ms={info.row.original.startMs} />,
        },
        {
          id: 'Source',
          header: () => m.connections_column_source(),
          accessorFn: ({ metadata }) =>
            `${metadata?.sourceIP ?? ''}:${metadata?.sourcePort ?? ''}`,
          size: 160,
          cell: (info) => (
            <TextCell
              value={`${info.row.original.metadata?.sourceIP ?? ''}:${info.row.original.metadata?.sourcePort ?? ''}`}
              search={search}
            />
          ),
        },
        {
          id: 'Destination IP',
          header: () => m.connections_column_destination(),
          accessorFn: ({ metadata }) =>
            `${metadata?.destinationIP ?? ''}:${metadata?.destinationPort ?? ''}`,
          size: 160,
          cell: (info) => (
            <TextCell
              value={`${info.row.original.metadata?.destinationIP || ''}:${info.row.original.metadata?.destinationPort || ''}`}
              search={search}
            />
          ),
        },
        {
          id: 'Type',
          header: () => m.connections_column_type(),
          accessorFn: ({ metadata }) =>
            `${metadata?.type ?? ''} (${metadata?.network ?? ''})`,
          size: 120,
          cell: (info) => (
            <TextCell
              value={`${info.row.original.metadata?.type ?? ''} (${info.row.original.metadata?.network ?? ''})`}
              search={search}
            />
          ),
        },
      ] satisfies Array<ConnectionColumn<ConnectionRow>>,
    [search],
  )

  const noMatch =
    !failure &&
    !loading &&
    total > 0 &&
    Boolean(search || proxy || filters.length > 0)

  const emptyMessage = noMatch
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
      {isCompact ? (
        <ConnectionsCardList
          settingsKey="connections-columns-active"
          columns={columns}
          data={rows}
          getRowId={connectionId}
          renderCard={renderCard}
          isRowEqual={sameTraffic}
          emptyMessage={emptyMessage}
          emptySearch={noMatch ? search : undefined}
          onClearSearch={onClearSearch}
          focusRowId={focusRowId}
        />
      ) : (
        <ConnectionsTable
          settingsKey="connections-columns-active"
          columns={columns}
          data={rows}
          getRowId={connectionId}
          renderRow={renderRow}
          isRowEqual={sameTraffic}
          emptyMessage={emptyMessage}
          emptySearch={noMatch ? search : undefined}
          onClearSearch={onClearSearch}
          focusRowId={focusRowId}
        />
      )}

      <RowsTickContext.Provider value={connections}>
        <ConnectionDetailModal
          detail={detail}
          onClose={closeDetail}
          onCloseConnection={closeDetailConnection}
          onLocateRule={onLocateRule}
          onViewRuleUsage={onViewRuleUsage}
        />
      </RowsTickContext.Provider>
    </>
  )
})

export default ActiveViewer
