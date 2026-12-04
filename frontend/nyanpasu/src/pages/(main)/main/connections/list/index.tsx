import CloseRounded from '~icons/material-symbols/close-rounded'
import { useCallback, useDeferredValue, useMemo } from 'react'
import { Button } from '@nyanpasu/ui/button'
import { ContextMenuItem } from '@nyanpasu/ui/context-menu'
import { Modal } from '@nyanpasu/ui/modal'
import { ScrollArea } from '@nyanpasu/ui/scroll-area'
import { Tooltip, TooltipContent, TooltipTrigger } from '@nyanpasu/ui/tooltip'
import { useCapabilities } from '@/components/auth/capabilities'
import { BackButton, PageTitle } from '@/components/page-title'
import {
  RegisterContextMenu,
  RegisterContextMenuContent,
  RegisterContextMenuTrigger,
} from '@/components/providers/context-menu-provider'
import { keepReturn } from '@/components/router/cross-navigation'
import { ReturnButton } from '@/components/router/return-button'
import {
  useCrossNavigate,
  useEntryFocus,
} from '@/components/router/use-cross-navigate'
import { m } from '@/paraglide/messages'
import { useIsMobile, useLockFn } from '@nyanpasu/hooks'
import { useDeleteClashConnections } from '@nyanpasu/query'
import { cn } from '@nyanpasu/utils'
import { createFileRoute } from '@tanstack/react-router'
import { DataPage, DataPageSurface } from '../../_modules/data-page'
import type { SearchFilter } from '../../_modules/traffic-filters'
import { useSearchTerm } from '../../_modules/use-search-term'
import ActiveViewer from './_modules/active-viewer'
import AllViewer from './_modules/all-viewer'
import ClosedViewer from './_modules/closed-viewer'
import ConnectionsToolbar from './_modules/connections-toolbar'
import ConnectionsStatusTabs from './_modules/status-tabs'
import type { ConnectionDetail } from './_modules/table-row'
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

  // Filtering, highlighting and re-sorting every connection is heavy; typing
  // stays responsive while the table catches up with the latest term.
  const deferredSearch = useDeferredValue(search)

  // Building the table from every connection and mounting its rows is the
  // bulk of opening the page. Router updates render synchronously, so the
  // table mounts in a deferred render instead: the page commits at once and
  // the rows render right after.
  const showTable = useDeferredValue(true, false)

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

  const deleteConnections = useDeleteClashConnections()

  const handleCloseAllConnections = useLockFn(async () => {
    await deleteConnections.mutateAsync(null)
  })

  const canCloseAll = scope !== 'closed' && canProxy

  // A narrow window has the way back and the page actions in the page title,
  // which scrolls with the cards.
  const isCompact = useIsMobile()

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
    >
      {isCompact && (
        <PageTitle
          title={title}
          // Back to the hub, not to a selected list it would redirect back
          // to; a link keeps the current search by default.
          backSearch={{}}
          start={<ReturnButton variant="raised" />}
          actions={
            canCloseAll && (
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    onClick={handleCloseAllConnections}
                    aria-label={m.connections_close_all_connections()}
                    icon
                  >
                    <CloseRounded />
                  </Button>
                </TooltipTrigger>

                <TooltipContent>
                  {m.connections_close_all_connections()}
                </TooltipContent>
              </Tooltip>
            )
          }
        />
      )}

      {showTable &&
        (scope === 'all' ? (
          <AllViewer
            search={deferredSearch}
            proxy={proxy}
            selection={selection}
            onLocateRule={handleLocateRule}
            onViewRuleUsage={handleViewRuleUsage}
            focusRowId={focusRowId}
          />
        ) : scope === 'closed' ? (
          <ClosedViewer
            search={deferredSearch}
            proxy={proxy}
            selection={selection}
            onLocateRule={handleLocateRule}
            onViewRuleUsage={handleViewRuleUsage}
            focusRowId={focusRowId}
          />
        ) : (
          <ActiveViewer
            search={deferredSearch}
            proxy={proxy}
            filters={filters}
            onLocateRule={handleLocateRule}
            onViewRuleUsage={handleViewRuleUsage}
            focusRowId={focusRowId}
          />
        ))}
    </ScrollArea>
  )

  return (
    <Modal>
      <DataPage
        title={title}
        toolbar={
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
            tabs={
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
            }
            selection={selection}
            onSelectionChange={handleSelectionChange}
            search={search}
            onSearchChange={setSearch}
            onCloseAll={
              canCloseAll && !isCompact ? handleCloseAllConnections : undefined
            }
          />
        }
      >
        <DataPageSurface>
          {!canCloseAll ? (
            scrollArea
          ) : (
            <RegisterContextMenu>
              <RegisterContextMenuTrigger asChild>
                {scrollArea}
              </RegisterContextMenuTrigger>

              <RegisterContextMenuContent>
                <ContextMenuItem onSelect={() => handleCloseAllConnections()}>
                  <CloseRounded className="size-4" />
                  <span>{m.connections_close_all_connections()}</span>
                </ContextMenuItem>
              </RegisterContextMenuContent>
            </RegisterContextMenu>
          )}
        </DataPageSurface>
      </DataPage>
    </Modal>
  )
}
