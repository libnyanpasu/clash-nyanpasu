import CloseRounded from '~icons/material-symbols/close-rounded'
import { useCallback, useDeferredValue, useMemo, useRef, useState } from 'react'
import { ContextMenuItem } from '@nyanpasu/ui/context-menu'
import { Modal } from '@nyanpasu/ui/modal'
import { ScrollArea } from '@nyanpasu/ui/scroll-area'
import { useCapabilities } from '@/components/auth/capabilities'
import { BackButton, PageTitle } from '@/components/page-title'
import {
  RegisterContextMenu,
  RegisterContextMenuContent,
  RegisterContextMenuTrigger,
} from '@/components/providers/context-menu-provider'
import { usePageEntered } from '@/components/router/animated-outlet'
import { keepReturn } from '@/components/router/cross-navigation'
import { ReturnButton } from '@/components/router/return-button'
import {
  useCrossNavigate,
  useEntryFocus,
} from '@/components/router/use-cross-navigate'
import { m } from '@/paraglide/messages'
import { useIsCompact, useIsMobile } from '@nyanpasu/hooks'
import { cn } from '@nyanpasu/utils'
import { createFileRoute } from '@tanstack/react-router'
import { DataPage, DataPageSurface } from '../../_modules/data-page'
import {
  FilterDrawerButton,
  FilterSlotProvider,
  useFilterDrawer,
} from '../../_modules/filter-drawer'
import type { SearchFilter } from '../../_modules/traffic-filters'
import { useSearchTerm } from '../../_modules/use-search-term'
import ActiveViewer from './_modules/active-viewer'
import AllViewer from './_modules/all-viewer'
import CloseConnections, {
  type CloseConnectionsHandle,
} from './_modules/close-connections'
import ClosedViewer from './_modules/closed-viewer'
import ConnectionsFilterDrawer from './_modules/connections-filter-drawer'
import ConnectionsToolbar from './_modules/connections-toolbar'
import ConnectionsStatusTabs, {
  ConnectionsStatusSummary,
} from './_modules/status-tabs'
import {
  ConnectionDetailPaneContext,
  type ConnectionDetail,
} from './_modules/table-row'
import {
  useTabFocus,
  type ConnectionsSelection,
} from './_modules/use-connection-rows'

export const Route = createFileRoute('/(main)/main/connections/list/')({
  component: RouteComponent,
  // The crumb only reaches path params, so a proxy selection in the search
  // shows the generic label.
  staticData: { crumb: { title: () => m.connections_all_connections() } },
})

const NO_FILTERS: SearchFilter[] = []

function RouteComponent() {
  const {
    proxy,
    scope = 'active',
    range,
    filters = NO_FILTERS,
    q,
  } = Route.useSearch()

  const navigate = Route.useNavigate()

  // One object while the URL keeps it, so the memoized viewers skip renders.
  const selection = useMemo<ConnectionsSelection>(
    () => ({ range, filters }),
    [range, filters],
  )

  const handleSelectionChange = (next: ConnectionsSelection) =>
    navigate({
      search: (previous) => ({
        ...previous,
        range: next.range,
        filters: next.filters.length > 0 ? next.filters : undefined,
      }),
      replace: true,
      state: keepReturn,
    })

  const writeQuery = useCallback(
    (next: string | undefined) =>
      navigate({
        search: (previous) => ({ ...previous, q: next }),
        replace: true,
        state: keepReturn,
      }),
    [navigate],
  )

  const [search, setSearch] = useSearchTerm(q, writeQuery)

  const clearSearch = useCallback(() => setSearch(''), [setSearch])

  // Filtering, highlighting and re-sorting every connection is heavy; typing
  // stays responsive while the table catches up with the latest term.
  const deferredSearch = useDeferredValue(search)

  // Building the table from every connection and mounting its rows is the
  // bulk of opening the page. Wait for any active page slide to complete
  // (`usePageEntered`) before committing the rows so transitions never drop frames.
  const pageEntered = usePageEntered()
  const showTable = useDeferredValue(pageEntered, false)

  const crossNavigate = useCrossNavigate()

  // No proxy or search on the rules page, so nothing hides the rule.
  const handleLocateRule = useCallback(
    (detail: ConnectionDetail) =>
      crossNavigate({
        from: 'connections',
        originFocus: detail.rowId,
        targetFocus: detail.ruleLabel,
        to: { to: '/main/rules/list', search: {} },
      }),
    [crossNavigate],
  )

  const handleViewRuleUsage = useCallback(
    (detail: ConnectionDetail) =>
      crossNavigate({
        from: 'connections',
        originFocus: detail.rowId,
        to: {
          to: '/main/topology/overview',
          search: { filters: [{ d: 'rule', v: detail.ruleLabel }] },
        },
      }),
    [crossNavigate],
  )

  const entryFocus = useEntryFocus()

  // The row a jump left from, highlighted when returning to it.
  const focusRowId = useTabFocus(scope, entryFocus)

  // Closing connections changes the core: `proxy` scope.
  const canProxy = useCapabilities().hasPermission('proxy:write')

  // The list's context menu asks through the toolbar's button.
  const closeConnectionsRef = useRef<CloseConnectionsHandle>(null)

  const canCloseAll = scope !== 'closed' && canProxy

  // A narrow window has the way back and the page actions in the page title,
  // which scrolls with the cards.
  const isCompact = useIsMobile()

  // From 600px to the desktop layout, the list and the details share the page.
  const isSinglePane = useIsCompact()
  const hasDetailPane = isCompact && !isSinglePane

  const [detailPane, setDetailPane] = useState<HTMLElement | null>(null)

  const filterDrawer = useFilterDrawer(isCompact)

  const filterButton = (
    <FilterDrawerButton
      slot="connections-filter"
      label={
        proxy
          ? m.common_filter_and_sort_outbound({ outbound: proxy })
          : m.common_filter_and_sort()
      }
      marked={Boolean(proxy)}
      {...filterDrawer.buttonProps}
    />
  )

  const statusTabs = (
    <ConnectionsStatusTabs
      value={scope}
      onValueChange={(next) =>
        navigate({
          search: (previous) => ({ ...previous, scope: next }),
          state: keepReturn,
        })
      }
      selection={selection}
    />
  )

  const title = proxy ?? m.connections_all_connections()

  // Keyed by tab so switching starts the other table at the top.
  const scrollArea = (
    <ScrollArea
      key={scope}
      className={cn(
        'min-h-0 flex-1',
        // Start the vertical scrollbar below the sticky h-10 table header;
        // Radix pins it to the top with an inline style.
        '[&>[data-slot=scroll-area-scrollbar][data-orientation=vertical]]:top-10!',
        '[&>[data-slot=scroll-area-scrollbar][data-orientation=vertical]]:h-auto',
      )}
      scrollbars="both"
      type="hover"
      // Beside the pane the navbar stays, and the cards scroll under it.
      data-app-content-scroll-area={hasDetailPane ? '' : undefined}
    >
      {isSinglePane && (
        <>
          <PageTitle
            title={title}
            // Back to the hub, not to a selected list it would redirect back
            // to; a link keeps the current search by default.
            backSearch={{}}
            start={<ReturnButton variant="raised" />}
            actions={filterButton}
          />

          <ConnectionsStatusSummary
            className="px-6 pb-2"
            scope={scope}
            selection={selection}
          />
        </>
      )}

      {showTable &&
        (scope === 'all' ? (
          <AllViewer
            search={deferredSearch}
            onClearSearch={clearSearch}
            proxy={proxy}
            selection={selection}
            onLocateRule={handleLocateRule}
            onViewRuleUsage={handleViewRuleUsage}
            focusRowId={focusRowId}
          />
        ) : scope === 'closed' ? (
          <ClosedViewer
            search={deferredSearch}
            onClearSearch={clearSearch}
            proxy={proxy}
            selection={selection}
            onLocateRule={handleLocateRule}
            onViewRuleUsage={handleViewRuleUsage}
            focusRowId={focusRowId}
          />
        ) : (
          <ActiveViewer
            search={deferredSearch}
            onClearSearch={clearSearch}
            proxy={proxy}
            filters={filters}
            onLocateRule={handleLocateRule}
            onViewRuleUsage={handleViewRuleUsage}
            focusRowId={focusRowId}
          />
        ))}
    </ScrollArea>
  )

  const toolbar = (
    <ConnectionsToolbar
      start={
        !isCompact && (
          <>
            {/* Back to the hub, not to a selected list it would
              redirect back to; a link keeps the current search by
              default. */}
            <BackButton variant="glass" search={{}} />
            <ReturnButton />
          </>
        )
      }
      // Below the desktop layout the tabs are in the filter drawer.
      tabs={isCompact ? undefined : statusTabs}
      selection={selection}
      onSelectionChange={handleSelectionChange}
      search={search}
      onSearchChange={setSearch}
      closeAction={
        canCloseAll && (
          <CloseConnections
            ref={closeConnectionsRef}
            search={deferredSearch}
            proxy={proxy}
            filters={filters}
          />
        )
      }
    />
  )

  return (
    <Modal>
      <FilterSlotProvider>
        <ConnectionDetailPaneContext.Provider
          value={hasDetailPane ? detailPane : undefined}
        >
          <DataPage title={title} toolbar={hasDetailPane ? undefined : toolbar}>
            <div className="flex min-h-0 flex-1">
              <div
                className={cn(
                  'flex min-h-0 min-w-0 flex-col',
                  hasDetailPane ? 'w-[clamp(312px,48%,414px)]' : 'flex-1',
                )}
                data-slot="connections-list-pane"
              >
                {hasDetailPane && (
                  <div
                    className="flex shrink-0 flex-col gap-2 px-3 pb-2"
                    data-slot="connections-list-header"
                  >
                    <header className="flex min-h-16 items-center gap-1">
                      <ReturnButton />

                      <div className="min-w-0 flex-1 pl-1">
                        <h1 className="m-0! truncate text-lg! leading-6! font-medium">
                          {m.navbar_label_connections()}
                        </h1>

                        <ConnectionsStatusSummary
                          scope={scope}
                          selection={selection}
                        />
                      </div>

                      {filterButton}
                    </header>

                    {toolbar}
                  </div>
                )}

                <DataPageSurface>
                  {!canCloseAll ? (
                    scrollArea
                  ) : (
                    <RegisterContextMenu>
                      <RegisterContextMenuTrigger asChild>
                        {scrollArea}
                      </RegisterContextMenuTrigger>

                      <RegisterContextMenuContent>
                        <ContextMenuItem
                          onSelect={() => closeConnectionsRef.current?.ask()}
                        >
                          <CloseRounded />
                          <span>
                            {deferredSearch || proxy || filters.length > 0
                              ? m.connections_close_filtered()
                              : m.connections_close_all_connections()}
                          </span>
                        </ContextMenuItem>
                      </RegisterContextMenuContent>
                    </RegisterContextMenu>
                  )}
                </DataPageSurface>
              </div>

              {hasDetailPane && (
                <aside
                  ref={setDetailPane}
                  className="border-outline-variant/30 flex min-h-0 min-w-0 flex-1 flex-col border-l"
                  data-slot="connections-detail-pane"
                  // The list's menu closes every connection, not this one.
                  onContextMenu={(event) => event.stopPropagation()}
                />
              )}
            </div>
          </DataPage>
        </ConnectionDetailPaneContext.Provider>

        {isCompact && (
          <ConnectionsFilterDrawer
            {...filterDrawer.drawerProps}
            status={statusTabs}
            outbound={proxy}
            onOutboundChange={(next) =>
              navigate({
                search: (previous) => ({ ...previous, proxy: next }),
                state: keepReturn,
              })
            }
          />
        )}
      </FilterSlotProvider>
    </Modal>
  )
}
