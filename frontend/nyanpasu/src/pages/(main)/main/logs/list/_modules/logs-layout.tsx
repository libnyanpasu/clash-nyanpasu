import ArrowBackRounded from '~icons/material-symbols/arrow-back-rounded'
import ArrowForwardRounded from '~icons/material-symbols/arrow-forward-rounded'
import { AnimatePresence, motion } from 'motion/react'
import {
  createContext,
  memo,
  use,
  type ComponentProps,
  type ReactNode,
} from 'react'
import { Button } from '@nyanpasu/ui/button'
import { GlassControlGroup } from '@nyanpasu/ui/glass-control-group'
import {
  SegmentedButton,
  SegmentedButtonItem,
} from '@nyanpasu/ui/segmented-button'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@nyanpasu/ui/select'
import { PageTitle } from '@/components/page-title'
import { keepReturn } from '@/components/router/cross-navigation'
import { m } from '@/paraglide/messages'
import { useIsMobile } from '@nyanpasu/hooks'
import { M3E_MOTION } from '@nyanpasu/ui'
import { LogLevel, logLevelLabel } from '../../_modules/consts'
import {
  logTabLabel,
  type LogsSource,
  type LogsTab,
} from '../../_modules/log-sources'
import {
  DataPage,
  DataPageSurface,
  DataPageToolbar,
} from '../../../_modules/data-page'
import { FilterDrawerButton } from '../../../_modules/filter-drawer'
import { Route as LogsRoute } from '../../route'
import { LogFileMenu } from './log-file-menu'
import { LogFilterPopover } from './log-filter-fields'
import { LogClearButton, LogFollowButton, LogSearch } from './log-viewer'
import {
  LogsDockSlot,
  useLogsChrome,
  useLogsSearch,
  type LogsLogbookToolsData,
  type LogsToolsData,
} from './logs-chrome'

// The page re-renders for every incoming log; the tabs only change with the
// active tab and host capabilities.
export const LogsSourceTabs = memo(function LogsSourceTabs({
  tab,
  showLogbook,
  showFiles,
}: {
  tab: LogsTab
  showLogbook: boolean
  showFiles: boolean
}) {
  const navigate = LogsRoute.useNavigate()
  const tabs: readonly LogsTab[] = [
    'core',
    ...(showFiles ? (['process'] as const) : []),
    ...(showLogbook ? (['logbook'] as const) : []),
    ...(showFiles ? (['app', 'service'] as const) : []),
  ]

  return (
    <SegmentedButton
      variant="glass"
      size="sm"
      aria-label={m.logs_source_label()}
      value={tab}
      onValueChange={(item) => {
        // Selecting the selected segment again clears a toggle group.
        const next = tabs.find((candidate) => candidate === item)
        if (!next) return

        navigate({
          to: '/main/logs/list',
          search: (previous) => ({
            ...previous,
            source: next === 'process' ? 'core' : next,
            view: next === 'process' ? 'process' : undefined,
            stream: undefined,
            at: undefined,
          }),
          state: keepReturn,
        })
      }}
    >
      {tabs.map((item) => (
        <SegmentedButtonItem
          key={item}
          value={item}
          className="@max-[880px]/dock:px-3"
        >
          {logTabLabel(item)}
        </SegmentedButtonItem>
      ))}
    </SegmentedButton>
  )
})

function LogbookDesktopTools({ tools }: { tools: LogsLogbookToolsData }) {
  const kindName =
    tools.eventKind === 'all' ? m.logs_logbook_all_events() : tools.eventKind

  return (
    <>
      <Select
        variant="chip"
        value={tools.eventKind}
        onValueChange={(value) => tools.onEventKindChange(value)}
      >
        <SelectTrigger
          aria-label={m.logs_logbook_event_type()}
          className="h-9 border-0 bg-transparent px-3 text-xs shadow-none"
        >
          <SelectValue>{kindName}</SelectValue>
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="all">{m.logs_logbook_all_events()}</SelectItem>
          {tools.categories.map((category) => (
            <SelectItem key={category} value={category}>
              {category}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>

      <Button
        icon
        variant="basic"
        disabled={!tools.canNewer}
        aria-label={m.logs_logbook_newer()}
        title={m.logs_logbook_newer()}
        className="text-on-surface-variant focus-visible:ring-primary size-9 shrink-0 focus-visible:ring-2"
        onClick={() => tools.onNewer()}
      >
        <ArrowBackRounded aria-hidden className="size-4.5" />
      </Button>

      <Button
        icon
        variant="basic"
        disabled={!tools.canOlder}
        aria-label={m.logs_load_older()}
        title={m.logs_load_older()}
        className="text-on-surface-variant focus-visible:ring-primary size-9 shrink-0 focus-visible:ring-2"
        onClick={() => tools.onOlder()}
      >
        <ArrowForwardRounded aria-hidden className="size-4.5" />
      </Button>
    </>
  )
}

function LogbookCompactPager({ tools }: { tools: LogsLogbookToolsData }) {
  return (
    <GlassControlGroup
      className="h-11 min-w-0 flex-1"
      data-slot="logs-logbook-pager"
    >
      <Button
        variant="basic"
        disabled={!tools.canNewer}
        className="text-on-surface-variant h-9 min-w-0 flex-1 rounded-full px-3 text-xs font-medium"
        onClick={() => tools.onNewer()}
      >
        <span className="truncate">{m.logs_logbook_newer()}</span>
      </Button>
      <Button
        variant="basic"
        disabled={!tools.canOlder}
        className="text-on-surface-variant h-9 min-w-0 flex-1 rounded-full px-3 text-xs font-medium"
        onClick={() => tools.onOlder()}
      >
        <span className="truncate">{m.logs_load_older()}</span>
      </Button>
    </GlassControlGroup>
  )
}

function SourceToolsContent({ tools }: { tools: LogsToolsData }) {
  if (tools.kind === 'logbook') {
    return <LogbookDesktopTools tools={tools} />
  }

  return (
    <>
      <LogFileMenu
        file={tools.file}
        files={tools.files}
        processInfo={tools.processInfo}
        isProcess={tools.isProcess}
        onValueChange={(file) => tools.onSelectFile(file)}
        onRefresh={() => tools.onRefresh()}
        partial={tools.partial}
        malformed={tools.malformed}
        truncated={tools.truncated}
      />

      <LogFilterPopover
        isProcess={tools.isProcess}
        stream={tools.stream}
        onStreamChange={(stream) => tools.onStreamChange(stream)}
        applied={tools.appliedFilter}
        onApply={(filter) => tools.onApplyFilter(filter)}
      />
    </>
  )
}

/** What the current source's filter button does; it opens the page's drawer. */
export const LogsFilterContext = createContext<Pick<
  ComponentProps<typeof FilterDrawerButton>,
  'ref' | 'onClick'
> | null>(null)

// The page title of a narrow window, which scrolls with the logs, so each
// source places it at the top of its own scroll area.
const LogsPageTitleContext = createContext<ReactNode>(null)

/** The narrow-window page title; nothing on a wide window. */
export function LogsPageTitle() {
  return use(LogsPageTitleContext)
}

function LogsSummaryLine({ tab }: { tab: LogsTab }) {
  const { detail } = useLogsChrome()

  return (
    <p
      className="text-on-surface-variant shrink-0 truncate px-6 pb-2 text-xs"
      data-slot="logs-view-summary"
    >
      {logTabLabel(tab)}
      {detail && ` · ${detail}`}
    </p>
  )
}

/** The flexible leading cell, which fades between search and paging. */
function LogsDockLead({
  leadKey,
  children,
}: {
  leadKey: string
  children: ReactNode
}) {
  return (
    <div className="relative min-w-0 flex-1">
      <AnimatePresence initial={false} mode="popLayout">
        <motion.div
          key={leadKey}
          className="flex w-full min-w-0"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={M3E_MOTION.expressive.defaultEffects}
        >
          {children}
        </motion.div>
      </AnimatePresence>
    </div>
  )
}

function LogsChromeDock({
  tab,
  showLogbook,
  showFiles,
  isCompact,
  filterButtonProps,
}: {
  tab: LogsTab
  showLogbook: boolean
  showFiles: boolean
  isCompact: boolean
  filterButtonProps: Pick<
    ComponentProps<typeof FilterDrawerButton>,
    'ref' | 'onClick'
  > | null
}) {
  const chrome = useLogsChrome()
  const [search, setSearch] = useLogsSearch()

  // Known from the tab alone, so a direct visit never flashes the search field.
  const hasSearch = tab !== 'logbook'
  const pager =
    isCompact && chrome.tools?.kind === 'logbook' ? chrome.tools : null
  const lead = (
    <LogsDockLead leadKey={hasSearch ? 'search' : pager ? 'pager' : 'none'}>
      {hasSearch ? (
        <LogSearch
          value={search}
          onChange={setSearch}
          placeholder={chrome.searchPlaceholder}
          loading={chrome.loading}
          loadingMessage={chrome.loadingMessage}
          error={chrome.searchError}
        />
      ) : pager ? (
        <LogbookCompactPager tools={pager} />
      ) : null}
    </LogsDockLead>
  )

  if (isCompact) {
    return (
      <DataPageToolbar
        className="flex-nowrap items-center gap-0"
        data-slot="logs-toolbar"
      >
        {lead}

        <LogsDockSlot slotKey="follow" visible={chrome.follow !== null}>
          {chrome.follow && (
            <LogFollowButton
              unseen={chrome.follow.unseen}
              onClick={() => chrome.follow?.onFollow()}
            />
          )}
        </LogsDockSlot>

        {filterButtonProps && (
          <div className="ml-2 shrink-0">
            <FilterDrawerButton
              variant="glass"
              className="size-11"
              slot="logs-filter"
              label={
                chrome.filtered ? m.logs_filters_active() : m.logs_filters()
              }
              marked={chrome.filtered}
              {...filterButtonProps}
            />
          </div>
        )}
      </DataPageToolbar>
    )
  }

  return (
    <DataPageToolbar
      className="@container/dock flex-nowrap items-center gap-0"
      data-slot="logs-toolbar"
    >
      {lead}

      <LogsDockSlot
        slotKey={chrome.tools?.kind ?? 'tools'}
        visible={chrome.tools !== null}
      >
        {chrome.tools && (
          <GlassControlGroup
            role="toolbar"
            aria-label={logTabLabel(tab)}
            data-slot="logs-source-tools"
            className="h-11 shrink-0"
          >
            <SourceToolsContent tools={chrome.tools} />
          </GlassControlGroup>
        )}
      </LogsDockSlot>

      <LogsDockSlot slotKey="follow" visible={chrome.follow !== null}>
        {chrome.follow && (
          <LogFollowButton
            unseen={chrome.follow.unseen}
            onClick={() => chrome.follow?.onFollow()}
          />
        )}
      </LogsDockSlot>

      <GlassControlGroup
        className="ml-2 h-11 shrink-0"
        data-slot="data-page-controls"
      >
        <LogsSourceTabs
          tab={tab}
          showLogbook={showLogbook}
          showFiles={showFiles}
        />
      </GlassControlGroup>

      <GlassControlGroup
        className="ml-2 h-11 shrink-0"
        data-slot="logs-actions"
      >
        <LogClearButton
          disabled={chrome.clear.disabled}
          onClick={() => chrome.clear.onClick()}
          label={chrome.clear.label}
        />
      </GlassControlGroup>
    </DataPageToolbar>
  )
}

export function LogsLayout({
  source,
  tab: tabProp,
  showLogbook = false,
  showFiles = true,
  children,
}: {
  source: LogsSource
  tab?: LogsTab
  showLogbook?: boolean
  /** Whether process, app, and service log files can be opened on this host. */
  showFiles?: boolean
  children: ReactNode
}) {
  const { level } = LogsRoute.useSearch()
  const tab = tabProp ?? source
  const levelTitle =
    typeof level === 'string' &&
    Object.values(LogLevel).some((value) => value === level)
      ? logLevelLabel(level as LogLevel)
      : m.logs_all_levels()

  const isCompact = useIsMobile()
  const filterButtonProps = use(LogsFilterContext)

  // The hub keeps the source; a level would redirect back here.
  const backSearch = (previous: { source?: LogsSource }) => ({
    source: previous.source,
  })

  return (
    <DataPage
      title={levelTitle}
      toolbar={
        <LogsChromeDock
          tab={tab}
          showLogbook={showLogbook}
          showFiles={showFiles}
          isCompact={isCompact}
          filterButtonProps={filterButtonProps}
        />
      }
    >
      <LogsPageTitleContext
        value={
          isCompact && (
            <>
              <PageTitle
                title={levelTitle}
                backTo="/main/logs"
                backSearch={backSearch}
              />

              <LogsSummaryLine tab={tab} />
            </>
          )
        }
      >
        <DataPageSurface>{children}</DataPageSurface>
      </LogsPageTitleContext>
    </DataPage>
  )
}
