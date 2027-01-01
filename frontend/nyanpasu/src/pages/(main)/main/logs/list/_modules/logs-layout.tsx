import {
  createContext,
  memo,
  use,
  type ComponentProps,
  type ReactNode,
} from 'react'
import { GlassControlGroup } from '@nyanpasu/ui/glass-control-group'
import {
  SegmentedButton,
  SegmentedButtonItem,
} from '@nyanpasu/ui/segmented-button'
import { BackButton, PageTitle } from '@/components/page-title'
import { m } from '@/paraglide/messages'
import { useIsMobile } from '@nyanpasu/hooks'
import { LogLevel, logLevelLabel } from '../../_modules/consts'
import { logSourceLabel, type LogsSource } from '../../_modules/log-sources'
import {
  DataPage,
  DataPageSurface,
  DataPageToolbar,
} from '../../../_modules/data-page'
import { FilterDrawerButton } from '../../../_modules/filter-drawer'
import { Route as LogsRoute } from '../../route'

// The page re-renders for every incoming log; the tabs only change with the
// source.
export const LogsSourceTabs = memo(function LogsSourceTabs({
  source,
  showLogbook,
  showFiles,
}: {
  source: LogsSource
  showLogbook: boolean
  showFiles: boolean
}) {
  const navigate = LogsRoute.useNavigate()
  const sources: readonly LogsSource[] = [
    'core',
    ...(showLogbook ? (['logbook'] as const) : []),
    ...(showFiles ? (['app', 'service'] as const) : []),
  ]
  return (
    <SegmentedButton
      variant="glass"
      size="sm"
      aria-label={m.logs_source_label()}
      value={source}
      onValueChange={(item) => {
        // Selecting the selected segment again clears a toggle group.
        const next = sources.find((source) => source === item)
        if (next)
          navigate({
            to: '/main/logs/list',
            search: (previous) => ({
              ...previous,
              source: next,
              view: undefined,
              stream: undefined,
              at: undefined,
            }),
          })
      }}
    >
      {sources.map((item) => (
        <SegmentedButtonItem key={item} value={item}>
          {logSourceLabel(item)}
        </SegmentedButtonItem>
      ))}
    </SegmentedButton>
  )
})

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

export function LogsLayout({
  source,
  showLogbook = false,
  showFiles = true,
  search,
  actions,
  filtered = false,
  detail,
  children,
}: {
  source: LogsSource
  showLogbook?: boolean
  /** Whether the app and service log files can be opened on this host. */
  showFiles?: boolean
  search?: ReactNode
  actions: ReactNode
  /** Whether a filter narrows the listed logs. */
  filtered?: boolean
  /** What of the source is listed, such as the log file. */
  detail?: string
  children: ReactNode
}) {
  const { level } = LogsRoute.useSearch()
  const levelTitle =
    typeof level === 'string' &&
    Object.values(LogLevel).some((value) => value === level)
      ? logLevelLabel(level as LogLevel)
      : m.logs_all_levels()

  // A narrow window has the way back and the actions in the page title, and
  // the source and filters in a drawer.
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
        // Without a search, a narrow window's dock would be empty.
        isCompact && !search ? undefined : (
          <DataPageToolbar data-slot="logs-toolbar">
            {!isCompact && (
              <BackButton
                variant="glass"
                className="shrink-0"
                to="/main/logs"
                search={backSearch}
              />
            )}
            {search}
            {!isCompact && (
              <>
                <GlassControlGroup
                  className="max-w-full overflow-x-auto"
                  data-slot="data-page-controls"
                >
                  <LogsSourceTabs
                    source={source}
                    showLogbook={showLogbook}
                    showFiles={showFiles}
                  />
                </GlassControlGroup>

                <GlassControlGroup
                  className="max-w-full flex-wrap"
                  data-slot="logs-actions"
                >
                  {actions}
                </GlassControlGroup>
              </>
            )}
          </DataPageToolbar>
        )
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
                actions={
                  <>
                    {filterButtonProps && (
                      <FilterDrawerButton
                        slot="logs-filter"
                        label={
                          filtered ? m.logs_filters_active() : m.logs_filters()
                        }
                        marked={filtered}
                        {...filterButtonProps}
                      />
                    )}

                    {actions}
                  </>
                }
              />

              <p
                className="text-on-surface-variant shrink-0 truncate px-6 pb-2 text-xs"
                data-slot="logs-view-summary"
              >
                {logSourceLabel(source)}
                {detail && ` · ${detail}`}
              </p>
            </>
          )
        }
      >
        <DataPageSurface>{children}</DataPageSurface>
      </LogsPageTitleContext>
    </DataPage>
  )
}
