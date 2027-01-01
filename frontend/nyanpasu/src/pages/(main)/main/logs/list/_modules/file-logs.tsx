import FilterListRounded from '~icons/material-symbols/filter-list-rounded'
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
import { createPortal } from 'react-dom'
import { Button } from '@nyanpasu/ui/button'
import {
  Dialog,
  DialogBody,
  DialogClose,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  useDialog,
} from '@nyanpasu/ui/dialog'
import {
  ScrollArea,
  useScrollArea,
  useScrollAreaViewport,
  useScrollAreaViewportElement,
} from '@nyanpasu/ui/scroll-area'
import { m } from '@/paraglide/messages'
import { byteUnitLabel } from '@/utils/information-unit'
import { useIsMobile } from '@nyanpasu/hooks'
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
import {
  FilterRadioSection,
  useFilterSlot,
} from '../../../_modules/filter-drawer'
import NoMatchState from '../../../_modules/no-match-state'
import { useScrollMargin } from '../../../_modules/use-scroll-margin'
import { Route as LogsRoute } from '../../route'
import { LogFileMenu } from './log-file-menu'
import {
  LogFilterFields,
  LogFilterSection,
  NO_LOG_FILE_FILTER,
  type LogFileFilter,
} from './log-filter-fields'
import {
  LogClearButton,
  LogFollowButton,
  logPanelVariants,
  LogRecord,
  LogSearch,
  LogVirtualItem,
  useEnteringRows,
  useSlowLoading,
} from './log-viewer'
import { LogsLayout, LogsPageTitle } from './logs-layout'
import { ProcessBar, processFileLabel, StreamFilter } from './process-output'

function errorMessage(error: LogError) {
  switch (error) {
    case 'unsupported':
      return m.logs_service_unsupported()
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

type FileLogsProps = { source: LogSource; showLogbook: boolean }

export default function FileLogs(props: FileLogsProps) {
  return (
    <Dialog>
      <FileLogsContent {...props} />
    </Dialog>
  )
}

function FileLogsContent({ source, showLogbook }: FileLogsProps) {
  const { setOpen } = useDialog()
  const process = source === 'core_process'
  const { level, at, stream } = LogsRoute.useSearch()
  const filterForm = useRef<HTMLFormElement>(null)
  const [following, setFollowing] = useState(true)
  const [unseen, setUnseen] = useState(0)
  const [draft, setDraft] = useState(NO_LOG_FILE_FILTER)
  const [file, setFile] = useState<string | null>(null)
  const [search, setSearch] = useState('')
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
  const choices = process
    ? (logs.processInfo?.files.slice(1).map((entry) => ({
        value: entry.id,
        label: processFileLabel(entry),
      })) ?? [])
    : logs.files.map((entry) => ({ value: entry.id, label: entry.name }))
  const slowLoading = useSlowLoading(logs.loading)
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
  // A narrow window has the file and these filters in the drawer.
  const isCompact = useIsMobile()
  const filterSlot = useFilterSlot()
  const latest = logs.processInfo?.files[0]
  const current = latest
    ? [m.logs_current_file(), processFileLabel(latest)].join(' · ')
    : m.logs_current_file()
  const fileName = file
    ? (logs.files.find((entry) => entry.id === file)?.name ?? file)
    : current
  return (
    <LogsLayout
      source={source === 'core_process' ? 'core' : source}
      showLogbook={showLogbook}
      filtered={Boolean(level) || filterCount > 0 || Boolean(process && stream)}
      detail={fileName}
      search={
        <LogSearch
          value={search}
          onChange={(value) => {
            setSearch(value)
            setFollowing(true)
          }}
          placeholder={m.logs_filter_placeholder()}
        />
      }
      actions={
        <>
          {!isCompact && (
            <>
              {!process && (
                <LogFileMenu
                  file={file}
                  files={logs.files}
                  onValueChange={selectFile}
                />
              )}
              <>
                <DialogTrigger
                  asChild
                  onClick={() => setDraft({ target, from, to })}
                >
                  <Button
                    icon
                    aria-label={m.logs_filters()}
                    title={m.logs_filters()}
                    className="focus-visible:ring-primary shrink-0 focus-visible:ring-2"
                  >
                    <FilterListRounded aria-hidden className="size-5" />
                    {filterCount > 0 && (
                      <span className="bg-secondary-container text-on-secondary-container absolute top-0 right-0 rounded-full px-1 text-[10px]">
                        {filterCount}
                      </span>
                    )}
                  </Button>
                </DialogTrigger>
                <DialogContent
                  onEscapeKeyDown={(event) => {
                    // The calendar portal stays inside this dialog's focus scope.
                    // Let its own Escape handler close it before dismissing the filters.
                    if (
                      filterForm.current?.querySelector(
                        '[data-slot="date-picker-popover"]',
                      )
                    )
                      event.preventDefault()
                  }}
                >
                  <DialogHeader>
                    <DialogTitle>{m.logs_filters()}</DialogTitle>
                  </DialogHeader>

                  <form
                    ref={filterForm}
                    className="flex min-h-0 flex-1 flex-col"
                    onSubmit={(event) => {
                      event.preventDefault()
                      applyFilter(draft)
                      setOpen(false)
                    }}
                  >
                    <DialogBody>
                      <LogFilterFields draft={draft} onDraftChange={setDraft} />
                    </DialogBody>

                    <DialogFooter>
                      <Button
                        type="button"
                        onClick={() => setDraft(NO_LOG_FILE_FILTER)}
                      >
                        {m.common_reset()}
                      </Button>
                      <DialogClose type="button">
                        {m.common_cancel()}
                      </DialogClose>
                      <Button type="submit" variant="flat">
                        {m.common_apply()}
                      </Button>
                    </DialogFooter>
                  </form>
                </DialogContent>
              </>
            </>
          )}
          <LogClearButton
            disabled={logs.loading || !logs.rows.length}
            onClick={() => logs.clear()}
          />
        </>
      }
    >
      {filterSlot &&
        createPortal(
          <>
            {process && <StreamFilter compact />}
            <LogFilterSection
              applied={{ target, from, to }}
              onApply={applyFilter}
            />

            {/* Last, because rotated files can make a long list. */}
            <FilterRadioSection
              heading={m.logs_file_label()}
              // The current file is named by the empty string.
              value={file ?? ''}
              choices={[{ value: '', label: current }, ...choices]}
              onValueChange={(next) => selectFile(next || null)}
            />
          </>,
          filterSlot,
        )}

      <div className={logPanelVariants()} data-slot="file-logs">
        {process && (
          <ProcessBar
            info={logs.processInfo}
            file={file}
            selectFile={selectFile}
            refresh={logs.retry}
          />
        )}
        {(slowLoading ||
          logs.loadingOlder ||
          logs.error ||
          logs.page?.partial ||
          (logs.page &&
            (logs.page.malformed !== '0' || logs.page.truncated !== '0'))) && (
          <div
            className="text-on-surface-variant flex flex-wrap items-center gap-2 px-4 py-2 text-xs"
            role="status"
          >
            {logs.loadingOlder && <span>{m.logs_load_older()}…</span>}
            {slowLoading && (
              <span>
                {m.logs_loading()}
                {logs.page &&
                  ` ${(Number(logs.page.indexed_bytes) / 1048576).toFixed(1)} / ${(Number(logs.page.file_bytes) / 1048576).toFixed(1)} ${byteUnitLabel('MiB')}`}
              </span>
            )}
            {logs.error && (
              <>
                <span className="text-error">
                  {process && logs.error === 'unsupported'
                    ? m.logs_process_unsupported()
                    : errorMessage(logs.error)}
                </span>
                <Button onClick={() => logs.retry()}>{m.logs_retry()}</Button>
              </>
            )}
            {logs.page?.partial && <span>{m.logs_partial_coverage()}</span>}
            {logs.page &&
              (logs.page.malformed !== '0' || logs.page.truncated !== '0') && (
                <span>
                  {m.logs_parse_diagnostics({
                    malformed: logs.page.malformed,
                    truncated: logs.page.truncated,
                  })}
                </span>
              )}
          </div>
        )}
        <ScrollArea fade="top" className="min-h-0 flex-1">
          <LogsPageTitle />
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
        </ScrollArea>
        {!following && (
          <LogFollowButton
            unseen={unseen}
            onClick={() => {
              setFollowing(true)
              logs.latest()
            }}
          />
        )}
      </div>
    </LogsLayout>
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
