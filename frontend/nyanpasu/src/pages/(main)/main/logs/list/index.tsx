import DeleteForeverOutlineRounded from '~icons/material-symbols/delete-forever-outline-rounded'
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
import { ContextMenuItem } from '@nyanpasu/ui/context-menu'
import {
  ScrollArea,
  useScrollArea,
  useScrollAreaViewport,
  useScrollAreaViewportElement,
} from '@nyanpasu/ui/scroll-area'
import {
  RequireCapability,
  useCapabilities,
} from '@/components/auth/capabilities'
import { RestrictedContent } from '@/components/auth/restricted-content'
import {
  RegisterContextMenu,
  RegisterContextMenuContent,
  RegisterContextMenuTrigger,
} from '@/components/providers/context-menu-provider'
import { usePageEntered } from '@/components/router/animated-outlet'
import { keepReturn } from '@/components/router/cross-navigation'
import { m } from '@/paraglide/messages'
import { useIsMobile, useLockFn } from '@nyanpasu/hooks'
import {
  isMeowCore,
  useClashLogs,
  useSettings,
  type MeowCore,
} from '@nyanpasu/query'
import type {
  CoreLogCursor,
  CoreLogRecord,
  CoreLogRow,
} from '@nyanpasu/rpc/types'
import { createFileRoute } from '@tanstack/react-router'
import { useVirtualizer } from '@tanstack/react-virtual'
import { LogLevel, logLevelLabel } from '../_modules/consts'
import { resolveLogsTab, type LogsSource } from '../_modules/log-sources'
import { useDataPageBottomInset } from '../../_modules/data-page'
import { useFilterDrawer } from '../../_modules/filter-drawer'
import NoMatchState from '../../_modules/no-match-state'
import { useScrollMargin } from '../../_modules/use-scroll-margin'
import { Route as LogsRoute } from '../route'
import FileLogs from './_modules/file-logs'
import {
  LogErrorState,
  logPanelVariants,
  LogRecord,
  LogVirtualItem,
  useEnteringRows,
  useSlowLoading,
} from './_modules/log-viewer'
import {
  LogsChromeProvider,
  useLogsSearch,
  useRegisterLogsChrome,
} from './_modules/logs-chrome'
import LogsFilterDrawer from './_modules/logs-filter-drawer'
import {
  LogsFilterContext,
  LogsLayout,
  LogsPageTitle,
} from './_modules/logs-layout'
import MeowLogbook from './_modules/meow-logbook'
import { ProcessGuide } from './_modules/process-output'

export const Route = createFileRoute('/(main)/main/logs/list/')({
  component: RouteComponent,
  staticData: {
    crumb: {
      title: ({ search }) => {
        const level = search.level

        return typeof level === 'string' &&
          Object.values(LogLevel).some((value) => value === level)
          ? logLevelLabel(level as LogLevel)
          : m.logs_all_levels()
      },
    },
  },
})

type CoreLogs = ReturnType<typeof useClashLogs>

const coreLogRowKey = (row: CoreLogRow) =>
  `${row.id.generation}:${row.id.sequence}`

const neverAdjust = () => false

const CoreRecord = memo(function CoreRecord({
  row,
  detail,
  expanded,
  onInspect,
  search,
}: {
  row: CoreLogRow
  detail: (cursor: CoreLogCursor) => Promise<CoreLogRecord>
  expanded: boolean
  onInspect: (key: string) => void
  search: string
}) {
  const loadRaw = useCallback(() => detail(row.id), [detail, row.id])
  const inspect = useCallback(
    () => onInspect(`${row.id.generation}:${row.id.sequence}`),
    [onInspect, row.id],
  )
  const timeTitle = useMemo(
    () => new Date(row.record.received_at).toLocaleString(),
    [row.record.received_at],
  )

  return (
    <LogRecord
      time={row.record.time || ''}
      timeTitle={timeTitle}
      level={row.record.type}
      message={row.record.payload}
      raw={row.record}
      loadRaw={loadRaw}
      expanded={expanded}
      incomplete={row.truncated}
      incompleteTitle={m.logs_core_preview_truncated()}
      search={search}
      onInspect={inspect}
    />
  )
})

function Viewer({
  logs,
  search,
  query,
  filtered,
  onClearSearch,
  following,
  setFollowing,
  errorDetail,
}: {
  logs: CoreLogs
  search: string
  /** The search the listed rows were read with. */
  query: string
  filtered: boolean
  onClearSearch: () => void
  following: boolean
  setFollowing: (value: boolean) => void
  errorDetail: string | null
}) {
  const { loadOlder } = logs
  const { at, level } = LogsRoute.useSearch()
  const located = useRef<number | undefined>(undefined)
  const oldestSeen = useRef<number | undefined>(undefined)
  const rows = useDeferredValue(logs.data)
  const deferredSearch = useDeferredValue(search)
  const bottomInset = useDataPageBottomInset()
  const reducedMotion = useReducedMotion()
  const followScrollBehavior = useRef<ScrollBehavior>('auto')
  const [inspected, setInspected] = useState<string | null>(null)
  const inspect = useCallback(
    (key: string) => {
      setFollowing(false)
      setInspected((current) => (current === key ? null : key))
    },
    [setFollowing],
  )
  const { isBottom, scrollDirection, isTop } = useScrollArea()
  const { viewportRef } = useScrollAreaViewport()
  const viewportElement = useScrollAreaViewportElement()
  const anchor = useRef<{
    id: CoreLogCursor
    delta: number
    firstId: CoreLogCursor | undefined
  } | null>(null)
  // A narrow window's page title scrolls above the rows.
  const { ref: list, scrollMargin } = useScrollMargin(viewportElement)
  const rowVirtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => viewportElement,
    getItemKey: (index) => coreLogRowKey(rows[index]),
    estimateSize: () => 110,
    scrollMargin,
    paddingEnd: bottomInset,
    scrollPaddingEnd: bottomInset,
    overscan: 5,
    useFlushSync: false,
    useAnimationFrameWithResizeObserver: true,
  })
  // Following, the list scrolls to the newest row once its rows are measured.
  // Keeping the scroll position for each row measured above it would write
  // it between their measurements, so every row would lay out the page.
  rowVirtualizer.shouldAdjustScrollPositionOnItemSizeChange = following
    ? neverAdjust
    : undefined
  const totalSize = rowVirtualizer.getTotalSize()
  const pageEntered = usePageEntered()
  const showRows = useDeferredValue(pageEntered, false)
  const isEntering = useEnteringRows(rows, coreLogRowKey)

  useEffect(() => {
    rowVirtualizer.measure()
  }, [rowVirtualizer])
  useEffect(() => {
    if (scrollDirection === 'up' && !isBottom) setFollowing(false)
  }, [scrollDirection, isBottom, setFollowing])
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      // Start instantly; resuming follow mode animates, including size corrections.
      if (!following) followScrollBehavior.current = 'smooth'
      if (at && located.current !== at && rows.length && rows === logs.data) {
        if (logs.loadingOlder) return
        const oldest = rows[0].record.received_at
        if (
          logs.more &&
          oldest > at &&
          oldest !== oldestSeen.current &&
          !logs.error &&
          !logs.status?.error
        ) {
          oldestSeen.current = oldest
          loadOlder()
          return
        }
        located.current = at
        const next = rows.findIndex((row) => row.record.received_at >= at)
        rowVirtualizer.scrollToIndex(next < 0 ? rows.length - 1 : next, {
          align: 'center',
        })
        return
      }
      if (following) anchor.current = null
      if (anchor.current) {
        if (rows !== logs.data) return
        if (rows[0]?.id === anchor.current.firstId && logs.more) return
        const index = rows.findIndex(
          (row) =>
            row.id.generation === anchor.current?.id.generation &&
            row.id.sequence === anchor.current?.id.sequence,
        )
        if (index >= 0) {
          const offset = rowVirtualizer.getOffsetForIndex(index, 'start')
          if (offset)
            rowVirtualizer.scrollToOffset(offset[0] + anchor.current.delta)
        }
        anchor.current = null
      } else if (following && rows.length) {
        rowVirtualizer.scrollToIndex(rows.length - 1, {
          align: 'end',
          behavior: reducedMotion ? 'auto' : followScrollBehavior.current,
        })
      }
    })
    return () => cancelAnimationFrame(frame)
  }, [
    rows,
    logs.data,
    logs.more,
    logs.loadingOlder,
    logs.error,
    logs.status?.error,
    at,
    loadOlder,
    following,
    rowVirtualizer,
    totalSize,
    reducedMotion,
  ])
  useEffect(() => {
    if (
      logs.isLoading ||
      logs.loadingOlder ||
      logs.error ||
      logs.status?.error ||
      !logs.more ||
      rows !== logs.data
    )
      return
    const viewport = viewportRef.current
    const fitsViewport =
      viewport && viewport.scrollHeight <= viewport.clientHeight
    if (
      rows.length &&
      !fitsViewport &&
      (following || !isTop || (viewport?.scrollTop ?? 0) > 0)
    )
      return

    // Continue short or empty filtered pages even without a scrollbar.
    const timer = setTimeout(() => {
      const first = rowVirtualizer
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
      loadOlder()
    }, 100)
    return () => clearTimeout(timer)
  }, [
    logs.isLoading,
    logs.loadingOlder,
    logs.error,
    logs.status?.error,
    logs.more,
    logs.data,
    loadOlder,
    rows,
    following,
    isTop,
    rowVirtualizer,
    viewportRef,
    setFollowing,
  ])

  const { canCall } = useCapabilities()
  const showGuide =
    canCall('open_log_session') &&
    !search &&
    !level &&
    !logs.isLoading &&
    ((!logs.more && !logs.data.length) || logs.error || logs.status?.error)
  const showCenteredError =
    !showGuide && !logs.data.length && !logs.isLoading && Boolean(errorDetail)

  return (
    <div data-slot="core-logs-viewer">
      {showGuide && <ProcessGuide />}
      {showCenteredError && errorDetail && (
        <LogErrorState
          title={m.logs_source_unavailable_title()}
          message={errorDetail}
          onRetry={() => logs.retry()}
        />
      )}
      {/* The deferred rows lag behind the loaded ones. */}
      {!showGuide &&
        !showCenteredError &&
        !logs.data.length &&
        !logs.isLoading && (
          <NoMatchState
            className="py-16"
            data-slot="logs-no-logs"
            message={
              logs.more
                ? m.logs_search_incomplete()
                : filtered
                  ? m.logs_no_match()
                  : m.logs_empty_message()
            }
            search={logs.more ? undefined : query}
            onClearSearch={onClearSearch}
          />
        )}
      <div
        ref={list}
        className="relative"
        data-slot="logs-virtual-list"
        style={{ height: totalSize }}
      >
        {showRows &&
          rowVirtualizer.getVirtualItems().map((item) => {
            const row = rows[item.index]
            if (!row) return null
            const key = String(item.key)
            return (
              <LogVirtualItem
                key={item.key}
                ref={rowVirtualizer.measureElement}
                data-index={item.index}
                entering={isEntering(row)}
                style={{
                  transform: `translateY(${item.start - scrollMargin}px)`,
                }}
              >
                <CoreRecord
                  row={row}
                  detail={logs.detail}
                  expanded={inspected === key}
                  search={deferredSearch}
                  onInspect={inspect}
                />
              </LogVirtualItem>
            )
          })}
      </div>
    </div>
  )
}

function KernelLogs() {
  const { level, at } = LogsRoute.useSearch()
  const [search, setSearch] = useLogsSearch()
  const [following, setFollowing] = useState(!at)
  const [debounced, setDebounced] = useState(search)

  useEffect(() => {
    const timer = setTimeout(() => setDebounced(search), 250)
    return () => clearTimeout(timer)
  }, [search])
  useEffect(() => setFollowing(!at), [level, debounced, at])

  const logs = useClashLogs(level ?? null, debounced, following)
  const clear = useLockFn(async () => {
    await logs.clean.mutateAsync()
  })
  const canClear = Boolean(logs.status?.head)
  const error = logs.error || logs.status?.error
  const errorDetail = error
    ? typeof error === 'string'
      ? error
      : error.kind === 'unavailable'
        ? error.message
        : m.logs_source_unavailable()
    : null
  const slowLoading = useSlowLoading(logs.isLoading || logs.loadingOlder)
  const hasRows = logs.data.length > 0

  useRegisterLogsChrome({
    searchPlaceholder: m.logs_search_placeholder(),
    loading: slowLoading,
    loadingMessage: slowLoading
      ? logs.loadingOlder
        ? `${m.logs_load_older()}…`
        : m.logs_loading()
      : undefined,
    searchError:
      errorDetail && hasRows
        ? {
            title: m.logs_source_unavailable_title(),
            message: errorDetail,
            onRetry: () => logs.retry(),
          }
        : null,
    tools: null,
    follow:
      !following && hasRows
        ? {
            unseen: 0,
            onFollow: () => setFollowing(true),
          }
        : null,
    clear: {
      disabled: !canClear,
      label: m.logs_core_clear_history(),
      onClick: clear,
    },
    filtered: Boolean(level),
  })

  return (
    <div className={logPanelVariants()} data-slot="core-logs">
      <RegisterContextMenu>
        <RegisterContextMenuTrigger asChild>
          <ScrollArea className="min-h-0 flex-1">
            <LogsPageTitle />
            {Boolean(logs.status?.discarded) && (
              <p
                role="status"
                data-slot="core-logs-discarded"
                className="text-on-surface-variant px-4 py-2 text-xs"
              >
                {m.logs_core_discarded({
                  count: String(logs.status?.discarded),
                })}
              </p>
            )}
            <Viewer
              key={`${level}:${debounced}`}
              logs={logs}
              search={search}
              query={debounced}
              filtered={Boolean(level || debounced)}
              onClearSearch={() => setSearch('')}
              following={following}
              setFollowing={setFollowing}
              errorDetail={errorDetail}
            />
          </ScrollArea>
        </RegisterContextMenuTrigger>
        <RegisterContextMenuContent>
          <ContextMenuItem disabled={!canClear} onClick={clear}>
            <DeleteForeverOutlineRounded />
            <span>{m.logs_core_clear_history()}</span>
          </ContextMenuItem>
        </RegisterContextMenuContent>
      </RegisterContextMenu>
    </div>
  )
}

function LogsContent({
  core,
  coreSettled = true,
}: {
  core?: MeowCore
  /** Whether the core selection finished loading; a pending one may still name a Meow core. */
  coreSettled?: boolean
}) {
  const { source = 'core', at, view } = LogsRoute.useSearch()
  const navigate = LogsRoute.useNavigate()
  const showLogbook = core !== undefined
  // File logs are viewed through a stateful session; some hosts offer none.
  const showFiles = useCapabilities().canCall('open_log_session')

  // A logbook view needs a running Meow core; once the core selection settles
  // without one, stop promising it in the URL.
  useEffect(() => {
    if (source === 'logbook' && !core && coreSettled) {
      navigate({
        to: '/main/logs/list',
        search: (previous) => ({ ...previous, source: 'core' }),
        replace: true,
        state: keepReturn,
      })
    }
  }, [source, core, coreSettled, navigate])

  const isCompact = useIsMobile()
  const filterDrawer = useFilterDrawer(isCompact)
  const tab = resolveLogsTab({ source, view, showLogbook, showFiles })
  const shown: LogsSource = tab === 'process' ? 'core' : tab

  let viewer = <KernelLogs key={at} />
  if (tab === 'logbook' && core) {
    viewer = <MeowLogbook key={core} core={core} />
  } else if (tab === 'process') {
    viewer = <FileLogs key={at} source="core_process" />
  } else if (tab === 'app' || tab === 'service') {
    viewer = <FileLogs key={`${tab}:${at}`} source={tab} />
  }

  return (
    <LogsChromeProvider tab={tab}>
      <LogsFilterContext value={filterDrawer.buttonProps}>
        <LogsLayout
          source={shown}
          tab={tab}
          showLogbook={showLogbook}
          showFiles={showFiles}
        >
          {viewer}
        </LogsLayout>
      </LogsFilterContext>

      {isCompact && (
        <LogsFilterDrawer
          tab={tab}
          showLogbook={showLogbook}
          showFiles={showFiles}
          {...filterDrawer.drawerProps}
        />
      )}
    </LogsChromeProvider>
  )
}

function LogsWithMeowSupport() {
  const { query } = useSettings()
  const core = query.data?.core

  return (
    <LogsContent
      core={isMeowCore(core) ? core : undefined}
      coreSettled={!query.isPending}
    />
  )
}

function RouteComponent() {
  const { canCall } = useCapabilities()

  // Log lines and files hold URLs, hosts and paths: `sensitive_read`.
  return (
    <RequireCapability permission="logs:read" fallback={<RestrictedContent />}>
      {canCall('query_meow_logbook') && canCall('get_app_settings') ? (
        <LogsWithMeowSupport />
      ) : (
        <LogsContent />
      )}
    </RequireCapability>
  )
}
