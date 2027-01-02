import {
  memo,
  useMemo,
  useState,
  type PropsWithChildren,
  type ReactNode,
} from 'react'
import {
  NavigationSidebar,
  NavigationSidebarContent,
  NavigationSidebarItem,
  NavigationSidebarToggle,
} from '@nyanpasu/ui/navigation-sidebar'
import { ScrollArea } from '@nyanpasu/ui/scroll-area'
import { SidebarProvider, useSidebar } from '@nyanpasu/ui/slider-sidebar'
import { BackButton, PageTitle } from '@/components/page-title'
import {
  AnimatedOutletPreset,
  usePageEntered,
} from '@/components/router/animated-outlet'
import { keepReturn } from '@/components/router/cross-navigation'
import { useMockTrafficNow } from '@/hooks/use-mock-traffic'
import { m } from '@/paraglide/messages'
import { usageAmount } from '@/utils/traffic-usage'
import { useIsMobile } from '@nyanpasu/hooks'
import { mockTrafficReport } from '@nyanpasu/mock/generators'
import { useLocalIpProbe, useSetting, useTrafficReport } from '@nyanpasu/query'
import { type ReportRequest } from '@nyanpasu/rpc/types'
import { Link, useMatches } from '@tanstack/react-router'
import {
  DataPage,
  dataPageLayoutVariants,
  DataPageSurface,
  DataPageToolbar,
  useDataPageBottomInset,
} from '../../_modules/data-page'
import {
  FilterDrawerButton,
  useFilterDrawer,
} from '../../_modules/filter-drawer'
import { rangeName } from '../../_modules/traffic-filters'
import { useUsageLabelOf } from '../../_modules/use-usage-label-of'
import Notice from './notice'
import {
  pollInterval,
  toQuery,
  toTopologyRequest,
  type TrafficSearch,
} from './search'
import {
  RANKINGS,
  TRAFFIC_PAGE_GROUPS,
  TRAFFIC_PAGES,
  TrafficPageContext,
  useMeowTrafficCore,
  withoutTrafficView,
  type TrafficView,
} from './traffic-context'
import TrafficFilterDrawer from './traffic-filter-drawer'
import TrafficToolbar, {
  METRICS,
  SCOPES,
  TrafficActions,
} from './traffic-toolbar'
import { TrafficViewSettingsProvider } from './view-settings'

const RANKING_LIMIT = 5

/**
 * Fills the scroll viewport for short animated pages and grows for long ones.
 * The content must not flex-shrink, or its bottom dock padding is lost to overflow.
 */
function TrafficSurface({
  header,
  children,
}: PropsWithChildren<{ header?: ReactNode }>) {
  const bottomInset = useDataPageBottomInset()
  const pageEntered = usePageEntered()

  return (
    <DataPageSurface>
      {/* Radix inserts a content wrapper: carry the viewport height through it
          so short routes fill the surface throughout the outlet transition.
          Defer the full-viewport mask-image until after the entrance slide so
          WebKit need not composite a Retina CALayer.mask during the slide. */}
      <ScrollArea
        fade={pageEntered ? 'bottom' : 'none'}
        fadeSize={64}
        fadeBottomOffset={12}
        viewportClassName="overscroll-none"
        className="min-h-0 flex-1 overflow-clip [&>[data-slot=scroll-area-viewport]>div]:flex! [&>[data-slot=scroll-area-viewport]>div]:min-h-full! [&>[data-slot=scroll-area-viewport]>div]:flex-col"
      >
        {header}

        <div
          className="@container relative mx-auto flex min-h-full w-full max-w-7xl flex-none flex-col gap-3 p-3 md:p-4"
          data-slot="traffic-content"
          style={{ paddingBottom: bottomInset }}
        >
          {children}
        </div>
      </ScrollArea>
    </DataPageSurface>
  )
}

// A switch re-renders only the entries it activates and leaves.
const TrafficSidebarItem = memo(function TrafficSidebarItem({
  page,
  active,
}: {
  page: (typeof TRAFFIC_PAGES)[number]
  active: boolean
}) {
  const { to, icon: Icon, title } = page

  return (
    <NavigationSidebarItem
      active={active}
      icon={<Icon />}
      renderLink={(content) => (
        <Link
          from="/main/topology"
          to={to}
          params={'params' in page ? page.params : undefined}
          search={withoutTrafficView}
          state={keepReturn}
        >
          {content}
        </Link>
      )}
    >
      {title()}
    </NavigationSidebarItem>
  )
})

function TrafficSidebarGroup({
  title,
  isFirst,
  items,
  view,
}: {
  title: string
  isFirst: boolean
  items: readonly (typeof TRAFFIC_PAGES)[number][]
  view: TrafficView
}) {
  const { open } = useSidebar()

  if (items.length === 0) return null

  return (
    <div className="flex flex-col gap-0.5">
      {!isFirst &&
        (open ? (
          <div className="text-on-surface-variant px-3 pt-3 pb-1 text-[10px] font-semibold tracking-wider uppercase">
            {title}
          </div>
        ) : (
          <div aria-hidden className="bg-outline-variant/45 mx-4 my-1.5 h-px" />
        ))}

      {items.map((page) => (
        <TrafficSidebarItem
          key={page.view}
          page={page}
          active={view === page.view}
        />
      ))}
    </div>
  )
}

/** The traffic pages' navigation, which only changes with the page shown. */
const TrafficSidebar = memo(function TrafficSidebar({
  view,
  showMeow,
}: {
  view: TrafficView
  showMeow: boolean
}) {
  return (
    <NavigationSidebar aria-label={m.traffic_sidebar()}>
      <ScrollArea
        hideScrollbar
        viewportClassName="overscroll-none"
        className="min-h-0 w-full flex-1 [&>div>div]:block!"
      >
        <NavigationSidebarContent className="pb-16">
          {TRAFFIC_PAGE_GROUPS.map(({ group, title }, index) => (
            <TrafficSidebarGroup
              key={group}
              title={title()}
              isFirst={index === 0}
              items={TRAFFIC_PAGES.filter(
                (page) =>
                  page.group === group && (page.view !== 'meow' || showMeow),
              )}
              view={view}
            />
          ))}
        </NavigationSidebarContent>
      </ScrollArea>
      <NavigationSidebarToggle aria-label={m.traffic_sidebar()}>
        {m.navigation_sidebar_collapse()}
      </NavigationSidebarToggle>
    </NavigationSidebar>
  )
})

export default function TrafficLayout({
  search,
  onSearchChange,
  onViewConnections,
  toolbarStart,
}: {
  search: TrafficSearch
  onSearchChange: (update: Partial<TrafficSearch>) => void
  onViewConnections?: () => void
  toolbarStart?: ReactNode
}) {
  const isMobile = useIsMobile()
  // The routed page, not the location: the location changes a render before
  // the outlet switches pages, and the page sliding out must keep its frame.
  const pathname = useMatches({
    select: (matches) => matches.at(-1)?.pathname ?? '',
  })
  const normalizedPathname = pathname.replace(/\/$/, '')
  const index = normalizedPathname === '/main/topology'
  const ranking = RANKINGS.find(
    ({ dimension }) => normalizedPathname === `/main/topology/${dimension}`,
  )
  const page =
    TRAFFIC_PAGES.find((item) => item.to === normalizedPathname) ??
    TRAFFIC_PAGES.find((item) => ranking && item.view === ranking.dimension) ??
    (index ? undefined : TRAFFIC_PAGES[0])
  const view = page?.view ?? 'overview'

  // The parent layout stays mounted across child routes, preserving pause state.
  const [paused, setPaused] = useState(false)
  const filterDrawer = useFilterDrawer(isMobile)
  const { value: retention } = useSetting('traffic_retention')
  const meowCore = useMeowTrafficCore()
  const meowView = page?.view === 'meow'
  const labelOf = useUsageLabelOf()
  const { range, scope, filters, layers, metric, limit } = search

  const query = useMemo(
    () => toQuery({ range, scope, filters }),
    [range, scope, filters],
  )
  const request = useMemo<ReportRequest>(
    () => ({
      query,
      metric,
      rankings: RANKINGS.map(({ dimension }) => dimension),
      ranking_limit: RANKING_LIMIT,
      topology: toTopologyRequest({ view, layers, limit }),
    }),
    [query, metric, view, layers, limit],
  )

  const mockNow = useMockTrafficNow(paused || meowView || index)
  useLocalIpProbe(!index && !meowView && mockNow === null)

  const { data: recorded, isError: failed } = useTrafficReport(request, {
    refetchInterval: paused ? false : pollInterval(range),
    enabled: !index && !meowView && mockNow === null,
  })
  const mocked = useMemo(
    () =>
      meowView || mockNow === null
        ? undefined
        : mockTrafficReport(request, mockNow),
    [meowView, request, mockNow],
  )
  const report = mocked ?? recorded
  const isError = !meowView && !mocked && failed
  const empty =
    !!report &&
    report.total.connections === 0 &&
    report.total.bytes.upload + report.total.bytes.download === 0
  const title = page?.title() ?? m.topology_title()
  // Kept across renders, so a switch between pages re-renders only what reads
  // the view.
  const pageContext = useMemo(
    () => ({
      search,
      report,
      query,
      labelOf,
      onSearchChange,
      empty,
      retention,
      paused,
      onPausedChange: setPaused,
      onViewConnections,
      meowCore,
    }),
    [
      search,
      report,
      query,
      labelOf,
      onSearchChange,
      empty,
      retention,
      paused,
      onViewConnections,
      meowCore,
    ],
  )

  // A subpage of the hub, with the routed page's content in it.
  const renderSubpage = (content: ReactNode) => (
    <DataPage
      title={title}
      toolbar={
        // A narrow window has the way back in the page title, and a dock only
        // for filter chips.
        isMobile &&
        (meowView || filters.length === 0) ? undefined : meowView ? (
          <DataPageToolbar>
            <BackButton variant="glass" search={withoutTrafficView} />
            {toolbarStart}
          </DataPageToolbar>
        ) : (
          <TrafficToolbar>
            {!isMobile && (
              <>
                <BackButton variant="glass" search={withoutTrafficView} />
                {toolbarStart}
              </>
            )}
          </TrafficToolbar>
        )
      }
    >
      <TrafficSurface
        header={
          isMobile && (
            <PageTitle
              title={title}
              backSearch={withoutTrafficView}
              start={toolbarStart}
              actions={
                !meowView && (
                  <>
                    <FilterDrawerButton
                      slot="traffic-filter"
                      label={m.common_filter_and_sort()}
                      {...filterDrawer.buttonProps}
                    />

                    <TrafficActions />
                  </>
                )
              }
            />
          )
        }
      >
        <div className="flex flex-wrap items-center justify-between gap-2 px-1 empty:hidden">
          {!isMobile && <h1 className="m-0! text-lg! font-medium">{title}</h1>}
          {isMobile && !meowView && (
            <p
              className="text-on-surface-variant text-xs"
              data-slot="traffic-view-summary"
            >
              {SCOPES[scope]()} · {METRICS[metric]()} · {rangeName(range)}
            </p>
          )}
          {view !== 'overview' && !meowView && report && !isError && (
            <p className="text-on-surface-variant text-xs tabular-nums">
              {usageAmount(report.total, 'bytes')} ·{' '}
              {usageAmount(report.total, 'connections')}
            </p>
          )}
        </div>
        {isError ? <Notice error>{m.traffic_unavailable()}</Notice> : content}
      </TrafficSurface>
    </DataPage>
  )

  return (
    <TrafficPageContext value={pageContext}>
      <TrafficViewSettingsProvider>
        <SidebarProvider defaultOpen={false}>
          <div className={dataPageLayoutVariants()} data-slot="traffic-page">
            {!isMobile && (
              <TrafficSidebar view={view} showMeow={meowCore !== undefined} />
            )}
            {isMobile ? (
              // The hub and its pages slide as whole pages, the way back
              // included; each keeps the frame it had while it slides.
              <AnimatedOutletPreset
                className="relative flex min-h-0 min-w-0 flex-1 flex-col"
                renderOutlet={(outlet) => (
                  <TrafficPageContext value={pageContext}>
                    {index
                      ? outlet
                      : renderSubpage(
                          <div className="relative flex min-w-0 flex-1 flex-col gap-3">
                            {outlet}
                          </div>,
                        )}
                  </TrafficPageContext>
                )}
              />
            ) : index ? (
              <div className="flex min-h-0 min-w-0 flex-1 flex-col">
                <AnimatedOutletPreset className="relative flex min-h-0 min-w-0 flex-1 flex-col" />
              </div>
            ) : (
              renderSubpage(
                <AnimatedOutletPreset
                  className="relative flex min-w-0 flex-1 flex-col gap-3"
                  // A page sliding out keeps the report it showed, rather than
                  // re-rendering with the next page's.
                  renderOutlet={(outlet) => (
                    <TrafficPageContext value={pageContext}>
                      {outlet}
                    </TrafficPageContext>
                  )}
                />,
              )
            )}
          </div>
        </SidebarProvider>

        {isMobile && (
          <TrafficFilterDrawer
            search={search}
            retention={retention}
            onSearchChange={onSearchChange}
            {...filterDrawer.drawerProps}
          />
        )}
      </TrafficViewSettingsProvider>
    </TrafficPageContext>
  )
}
