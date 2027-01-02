import { format } from 'date-fns'
import { useReducedMotion } from 'motion/react'
import {
  memo,
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { CopyButton } from '@nyanpasu/ui/copy-button'
import {
  ScrollArea,
  useScrollArea,
  useScrollAreaViewport,
  useScrollAreaViewportElement,
} from '@nyanpasu/ui/scroll-area'
import { keepReturn } from '@/components/router/cross-navigation'
import { m } from '@/paraglide/messages'
import { writeClipboardText } from '@/utils/clipboard'
import { byteUnitLabel } from '@/utils/information-unit'
import { useFileLogs } from '@nyanpasu/query'
import {
  type Filter,
  type Level,
  type LogError,
  type LogRow,
  type LogSource,
} from '@nyanpasu/rpc/types'
import { useVirtualizer } from '@tanstack/react-virtual'
import { useDataPageBottomInset } from '../../../_modules/data-page'
import NoMatchState from '../../../_modules/no-match-state'
import { useScrollMargin } from '../../../_modules/use-scroll-margin'
import { Route as LogsRoute } from '../../route'
import { type LogFileFilter, type LogStreamChannel } from './log-filter-fields'
import {
  LogErrorState,
  logPanelVariants,
  LogRecord,
  LogVirtualItem,
  useEnteringRows,
  useSlowLoading,
} from './log-viewer'
import { useLogsSearch, useRegisterLogsChrome } from './logs-chrome'
import { LogsPageTitle } from './logs-layout'
import { processFileLabel } from './process-output'

function errorMessage(error: LogError, process: boolean) {
  switch (error) {
    case 'unsupported':
      return process
        ? m.logs_process_unsupported()
        : m.logs_service_unsupported()
    case 'file_gone':
      return m.logs_file_gone()
    case 'limit':
      return m.logs_resource_limit()
    case 'invalid_request':
      return m.logs_invalid_filter()
    default:
      return m.logs_source_unavailable()
  }
}

const logRowKey = (row: LogRow) => row.id

// A row formats its time once when it mounts, not on every list render.
const FileLogRecord = memo(function FileLogRecord({
  row,
  process,
  search,
  onInspect,
}: {
  row: LogRow
  process: boolean
  search: string
  onInspect: () => void
}) {
  const time = row.timestamp
    ? new Date(Number(row.timestamp)).toLocaleString()
    : undefined
  let stderr = false
  let target = row.target
  if (process) {
    try {
      const frame = JSON.parse(row.raw)
      if (frame?.t === 'gap' && Number.isSafeInteger(frame.dropped))
        return (
          <div
            data-slot="process-gap"
            className="bg-surface-container dark:bg-surface-container-high text-on-surface-variant rounded-medium mx-3 my-2 px-3 py-2 text-center text-xs"
          >
            {m.logs_process_gap({ count: String(frame.dropped) })} · {time}
          </div>
        )
      stderr = frame?.stream === 'stderr'
      target = [
        typeof frame?.kind === 'string' && frame.kind,
        Number.isSafeInteger(frame?.epoch) && 'epoch ' + frame.epoch,
        row.target,
      ]
        .filter(Boolean)
        .join(' · ')
    } catch {
      // Keep the raw preview available for malformed or oversized lines.
    }
  }
  return (
    <LogRecord
      time={time ?? '—'}
      timeTitle={time}
      level={row.level}
      target={target}
      stderr={stderr}
      message={row.message}
      raw={row.raw}
      search={search}
      incomplete={row.unparsed || row.truncated}
      onInspect={onInspect}
    />
  )
})

export default function FileLogs({ source }: { source: LogSource }) {
  const process = source === 'core_process'
  const { level, at, stream } = LogsRoute.useSearch()
  const navigate = LogsRoute.useNavigate()
  const [search, setSearch] = useLogsSearch()
  const [following, setFollowing] = useState(true)
  const [unseen, setUnseen] = useState(0)
  const [file, setFile] = useState<string | null>(null)
  const [target, setTarget] = useState('')
  const [from, setFrom] = useState(() =>
    at ? format(at - 60_000, "yyyy-MM-dd'T'HH:mm:ss") : '',
  )
  const [to, setTo] = useState(() =>
    at ? format(at + 60_000, "yyyy-MM-dd'T'HH:mm:ss") : '',
  )
  const [debounced, setDebounced] = useState(search)

  useEffect(() => {
    const timer = setTimeout(() => setDebounced(search), 250)
    return () => clearTimeout(timer)
  }, [search])

  const filter = useMemo<Filter>(
    () => ({
      levels: level ? [level === 'warning' ? 'warn' : (level as Level)] : [],
      target: target || null,
      text: debounced || null,
      from_ms: from ? Date.parse(from) : null,
      to_ms: to ? Date.parse(to) : null,
    }),
    [level, debounced, target, from, to],
  )

  useEffect(() => setFollowing(true), [file, filter])

  const logs = useFileLogs(source, file, filter, process ? stream : undefined)
  const slowLoading = useSlowLoading(logs.loading || logs.loadingOlder)
  const filterCount = [target, from, to].filter(Boolean).length

  const selectFile = (value: string | null) => {
    setFollowing(true)
    setFile(value)
    if (process && at) {
      setFrom('')
      setTo('')
    }
  }

  const applyFilter = (next: LogFileFilter) => {
    setTarget(next.target)
    setFrom(next.from)
    setTo(next.to)
    setFollowing(true)
  }

  const handleStreamChange = (next: LogStreamChannel | undefined) => {
    setFollowing(true)
    navigate({
      to: '/main/logs/list',
      search: (previous) => ({ ...previous, stream: next }),
      state: keepReturn,
    })
  }

  const latest = logs.processInfo?.files[0]
  const current = latest
    ? [m.logs_current_file(), processFileLabel(latest)].join(' · ')
    : m.logs_current_file()
  const fileName = file
    ? (logs.files.find((entry) => entry.id === file)?.name ?? file)
    : current

  const loadingMessage = logs.loadingOlder
    ? `${m.logs_load_older()}…`
    : logs.page
      ? `${m.logs_loading()} ${(Number(logs.page.indexed_bytes) / 1048576).toFixed(1)} / ${(Number(logs.page.file_bytes) / 1048576).toFixed(1)} ${byteUnitLabel('MiB')}`
      : m.logs_loading()

  const fullError = logs.error ? errorMessage(logs.error, process) : null
  const hasRows = logs.rows.length > 0
  const showCenteredError = Boolean(fullError && !hasRows)
  const hideSourceTools = Boolean(
    showCenteredError && !file && filterCount === 0 && !(process && stream),
  )

  useRegisterLogsChrome({
    searchPlaceholder: m.logs_filter_placeholder(),
    loading: slowLoading,
    loadingMessage: slowLoading ? loadingMessage : undefined,
    searchError:
      fullError && hasRows
        ? {
            title: m.logs_source_unavailable_title(),
            message: fullError,
            onRetry: () => logs.retry(),
          }
        : null,
    tools: hideSourceTools
      ? null
      : {
          kind: 'file',
          file,
          files: logs.files,
          processInfo: logs.processInfo,
          isProcess: process,
          stream: process ? stream : undefined,
          appliedFilter: { target, from, to },
          partial: logs.page?.partial,
          malformed: logs.page?.malformed,
          truncated: logs.page?.truncated,
          onSelectFile: selectFile,
          onRefresh: () => logs.retry(),
          onStreamChange: handleStreamChange,
          onApplyFilter: applyFilter,
        },
    follow:
      !following && hasRows
        ? {
            unseen,
            onFollow: () => {
              setFollowing(true)
              logs.latest()
            },
          }
        : null,
    clear: {
      disabled: logs.loading || !hasRows,
      label: m.logs_clear_display(),
      onClick: () => logs.clear(),
    },
    filtered: Boolean(level) || filterCount > 0 || Boolean(process && stream),
    detail: fileName,
  })

  const serviceDirectory =
    process && logs.processInfo?.service ? logs.processInfo.directory : null

  return (
    <div className={logPanelVariants()} data-slot="file-logs">
      <ScrollArea className="min-h-0 flex-1">
        <LogsPageTitle />

        {showCenteredError && fullError ? (
          <LogErrorState
            title={m.logs_source_unavailable_title()}
            message={fullError}
            onRetry={() => logs.retry()}
            actions={
              serviceDirectory ? (
                <CopyButton
                  variant="basic"
                  copyLabel={m.settings_storage_location_copy_path()}
                  copiedLabel={m.logs_copied()}
                  onCopy={async () => {
                    await writeClipboardText(serviceDirectory)
                  }}
                />
              ) : undefined
            }
          />
        ) : (
          <FileRows
            process={process}
            key={`${file}:${JSON.stringify(filter)}`}
            logs={logs}
            search={debounced}
            filtered={
              Boolean(level || debounced) ||
              filterCount > 0 ||
              Boolean(process && stream)
            }
            onClearSearch={() => setSearch('')}
            following={following}
            setFollowing={setFollowing}
            setUnseen={setUnseen}
          />
        )}
      </ScrollArea>
    </div>
  )
}

function FileRows({
  process,
  logs,
  search,
  filtered,
  onClearSearch,
  following,
  setFollowing,
  setUnseen,
}: {
  process: boolean
  logs: ReturnType<typeof useFileLogs>
  search: string
  filtered: boolean
  onClearSearch: () => void
  following: boolean
  setFollowing: (value: boolean) => void
  setUnseen: React.Dispatch<React.SetStateAction<number>>
}) {
  const { isBottom, scrollDirection, isTop } = useScrollArea()
  const { viewportRef } = useScrollAreaViewport()
  const viewportElement = useScrollAreaViewportElement()
  // A page from IPC, or a tail poll, mounts and measures new rows; deferring
  // the rows keeps that render from blocking scrolling and input. Everything
  // indexing the virtual list reads this one array so the indexes agree.
  const rows = useDeferredValue(logs.rows)
  const emptyMessage = process ? m.logs_process_empty() : m.logs_empty_message()
  const bottomInset = useDataPageBottomInset()
  const reducedMotion = useReducedMotion()
  const followScrollBehavior = useRef<ScrollBehavior>('auto')
  // Rows mount in a deferred render, so a remount for another file or
  // filter commits at once instead of rendering the previous rows first.
  const showRows = useDeferredValue(true, false)
  const isEntering = useEnteringRows(rows, logRowKey)
  const stopFollowing = useCallback(() => setFollowing(false), [setFollowing])
  const lastId = useRef<string | undefined>(undefined)
  const anchor = useRef<{
    id: string
    delta: number
    firstId: string | undefined
  } | null>(null)
  // A narrow window's page title scrolls above the rows.
  const { ref: list, scrollMargin } = useScrollMargin(viewportElement)
  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => viewportElement,
    estimateSize: () => 110,
    scrollMargin,
    paddingEnd: bottomInset,
    scrollPaddingEnd: bottomInset,
    overscan: 5,
    useFlushSync: false,
    useAnimationFrameWithResizeObserver: true,
    getItemKey: (index) => rows[index]?.id ?? index,
  })
  const totalSize = virtualizer.getTotalSize()
  useEffect(() => {
    // Reconnect after ScrollArea has attached its viewport ref.
    virtualizer.measure()
  }, [virtualizer])
  useEffect(() => {
    if (scrollDirection === 'up' && !isBottom) setFollowing(false)
  }, [scrollDirection, isBottom, setFollowing])
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      // Start instantly; resuming follow mode animates, including size corrections.
      if (!following) followScrollBehavior.current = 'smooth'
      if (following) anchor.current = null
      if (anchor.current) {
        if (rows !== logs.rows) return
        if (rows[0]?.id === anchor.current.firstId && logs.more) return
        const index = rows.findIndex((row) => row.id === anchor.current?.id)
        if (index >= 0) {
          const offset = virtualizer.getOffsetForIndex(index, 'start')
          if (offset)
            virtualizer.scrollToOffset(offset[0] + anchor.current.delta)
        }
        anchor.current = null
      } else if (following && rows.length) {
        virtualizer.scrollToIndex(rows.length - 1, {
          align: 'end',
          behavior: reducedMotion ? 'auto' : followScrollBehavior.current,
        })
      }
    })
    return () => cancelAnimationFrame(frame)
  }, [
    rows,
    logs.rows,
    logs.more,
    following,
    virtualizer,
    totalSize,
    reducedMotion,
  ])
  useEffect(() => {
    const latest = rows.at(-1)?.id
    if (!following && latest && lastId.current && latest !== lastId.current) {
      const previous = rows.findIndex((row) => row.id === lastId.current)
      setUnseen(
        (count) => count + (previous < 0 ? 1 : rows.length - previous - 1),
      )
    }
    lastId.current = latest
    if (following) setUnseen(0)
  }, [rows, following, setUnseen])
  useEffect(() => {
    if (logs.loading || logs.loadingOlder || logs.error || !logs.more) return
    // Judge the page by rows on screen, not ones still rendering.
    if (rows !== logs.rows) return
    const viewport = viewportRef.current
    const fitsViewport =
      viewport && viewport.scrollHeight <= viewport.clientHeight
    if (
      rows.length &&
      !fitsViewport &&
      (following || !isTop || (viewportRef.current?.scrollTop ?? 0) > 0)
    )
      return
    // Fill short filtered pages so history remains reachable without a scrollbar.
    const timer = setTimeout(() => {
      const first = virtualizer
        .getVirtualItems()
        .find((item) => item.end > (viewportRef.current?.scrollTop ?? 0))
      const row = first && rows[first.index]
      if (row && first)
        anchor.current = {
          id: row.id,
          delta: (viewportRef.current?.scrollTop ?? 0) - first.start,
          firstId: rows[0]?.id,
        }
      setFollowing(false)
      logs.loadOlder()
    }, 100)
    return () => clearTimeout(timer)
  }, [logs, rows, following, isTop, virtualizer, viewportRef, setFollowing])

  return (
    <div>
      {!logs.rows.length && !logs.loading && !logs.error && (
        <NoMatchState
          className="py-16"
          data-slot="logs-no-logs"
          message={
            logs.more
              ? m.logs_search_incomplete()
              : filtered
                ? m.logs_no_match()
                : emptyMessage
          }
          search={logs.more ? undefined : search}
          onClearSearch={onClearSearch}
        />
      )}
      <div ref={list} className="relative" style={{ height: totalSize }}>
        {showRows &&
          virtualizer.getVirtualItems().map((item) => {
            const row = rows[item.index]
            if (!row) return null
            return (
              <LogVirtualItem
                key={row.id}
                ref={virtualizer.measureElement}
                data-index={item.index}
                entering={isEntering(row)}
                style={{
                  transform: `translateY(${item.start - scrollMargin}px)`,
                }}
              >
                <FileLogRecord
                  process={process}
                  row={row}
                  search={search}
                  onInspect={stopFollowing}
                />
              </LogVirtualItem>
            )
          })}
      </div>
    </div>
  )
}
