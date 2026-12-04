import { useCallback, useMemo } from 'react'
import { keepReturn } from '@/components/router/cross-navigation'
import { ReturnButton } from '@/components/router/return-button'
import { useCrossNavigate } from '@/components/router/use-cross-navigate'
import { m } from '@/paraglide/messages'
import { createFileRoute, redirect, useNavigate } from '@tanstack/react-router'
import { trafficSearchSchema, type TrafficSearch } from './_modules/search'
import { RANKINGS } from './_modules/traffic-context'
import TrafficLayout from './_modules/traffic-layout'

export const Route = createFileRoute('/(main)/main/topology')({
  component: RouteComponent,
  validateSearch: trafficSearchSchema,
  staticData: {
    crumb: { title: () => m.topology_title(), hub: true },
  },
  beforeLoad: ({ location, search }) => {
    // Existing shared URLs choose a child route through their view. Traffic
    // search alone stays on the hub, which keeps it for the page opened next.
    const { view } = search
    if (
      location.pathname.replace(/\/$/, '') !== '/main/topology' ||
      view === undefined
    ) {
      return
    }
    const ranking = RANKINGS.find(({ dimension }) => dimension === view)
    throw redirect({
      from: '/main/topology',
      ...(ranking
        ? {
            to: '/main/topology/$dimension',
            params: { dimension: ranking.dimension },
          }
        : view === 'overview'
          ? { to: '/main/topology/overview' }
          : {
              to:
                view === 'flow' ? '/main/topology/flow' : '/main/topology/map',
            }),
      search: { ...search, view: undefined },
      state: keepReturn,
      replace: true,
    })
  },
})

function RouteComponent() {
  const search = Route.useSearch()
  const navigate = useNavigate()
  const crossNavigate = useCrossNavigate()
  const { scope, range, filters } = search

  // Stable, so switching between the pages leaves the page context alone.
  const handleSearchChange = useCallback(
    (update: Partial<TrafficSearch>) =>
      navigate({
        // The current child page, whichever it is.
        to: '.',
        search: (previous) => ({
          ...previous,
          ...update,
          view: undefined,
        }),
        state: keepReturn,
      }),
    [navigate],
  )
  const handleViewConnections = useCallback(
    () =>
      crossNavigate({
        from: 'traffic',
        to: {
          to: '/main/connections/list',
          search: { scope, range, filters },
        },
      }),
    [crossNavigate, scope, range, filters],
  )
  const toolbarStart = useMemo(() => <ReturnButton variant="raised" />, [])

  return (
    <TrafficLayout
      search={search}
      onSearchChange={handleSearchChange}
      onViewConnections={handleViewConnections}
      toolbarStart={toolbarStart}
    />
  )
}
