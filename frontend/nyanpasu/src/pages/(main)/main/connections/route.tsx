import ListRounded from '~icons/material-symbols/lists-rounded'
import { useMemo, type ReactNode } from 'react'
import z from 'zod'
import {
  NavigationSidebar,
  NavigationSidebarContent,
  NavigationSidebarItem,
  NavigationSidebarToggle,
} from '@nyanpasu/ui/navigation-sidebar'
import { ScrollArea } from '@nyanpasu/ui/scroll-area'
import { SidebarProvider } from '@nyanpasu/ui/slider-sidebar'
import { AnimatedOutletPreset } from '@/components/router/animated-outlet'
import { keepReturn } from '@/components/router/cross-navigation'
import { m } from '@/paraglide/messages'
import { useIsMobile } from '@nyanpasu/hooks'
import { useClashProxies, useProxyGroupIcons } from '@nyanpasu/query'
import { createFileRoute, Link, redirect } from '@tanstack/react-router'
import { dataPageLayoutVariants } from '../_modules/data-page'
import { RANGES, searchFilterSchema } from '../_modules/traffic-filters'
import { useOutbounds } from '../_modules/use-outbounds'
import ProxyIcon from '../rules/_modules/proxy-icon'

export const Route = createFileRoute('/(main)/main/connections')({
  component: RouteComponent,
  beforeLoad: ({ location, search }) => {
    // Existing shared URLs choose the list page through their selection.
    const { proxy, scope, range, filters, q } = search
    const selected =
      proxy != null ||
      scope !== undefined ||
      range !== undefined ||
      filters !== undefined ||
      q !== undefined

    if (
      location.pathname.replace(/\/$/, '') !== '/main/connections' ||
      !selected
    ) {
      return
    }

    throw redirect({
      to: '/main/connections/list',
      search,
      state: keepReturn,
      replace: true,
    })
  },
  staticData: {
    crumb: {
      title: () => m.navbar_label_connections(),
      hub: true,
      medium: true,
    },
  },
  validateSearch: z.object({
    proxy: z.string().optional().nullable(),
    scope: z.enum(['all', 'active', 'closed']).optional(),
    range: z.enum(RANGES).optional(),
    filters: z.array(searchFilterSchema).optional(),
    q: z.string().optional(),
  }),
})

const OutboundItem = ({ item, icon }: { item?: string; icon: ReactNode }) => {
  const { proxy } = Route.useSearch()

  return (
    <NavigationSidebarItem
      active={(item ?? null) === (proxy ?? null)}
      icon={icon}
      renderLink={(content) => (
        <Link
          to="/main/connections/list"
          search={(previous) => ({ ...previous, proxy: item })}
          state={keepReturn}
        >
          {content}
        </Link>
      )}
    >
      {item ?? m.connections_all_connections()}
    </NavigationSidebarItem>
  )
}

function OutboundSidebar() {
  const outbounds = useOutbounds()
  const {
    proxies: { data: proxies },
  } = useClashProxies()
  const iconsByGroup = useProxyGroupIcons()

  const groupIcons = useMemo(
    () =>
      new Map(
        proxies?.groups.map((group) => [
          group.name,
          group.iconConfigured ? (iconsByGroup[group.name] ?? null) : null,
        ]),
      ),
    [proxies, iconsByGroup],
  )

  return (
    <NavigationSidebar aria-label={m.connections_nav_label()}>
      <ScrollArea className="min-h-0 w-full flex-1 [&>div>div]:block!">
        <NavigationSidebarContent className="pb-16">
          <OutboundItem icon={<ListRounded />} />

          {outbounds.map((item) => (
            <OutboundItem
              key={item}
              item={item}
              icon={
                <ProxyIcon
                  groupName={item}
                  icon={groupIcons.get(item) ?? null}
                />
              }
            />
          ))}
        </NavigationSidebarContent>
      </ScrollArea>

      <NavigationSidebarToggle aria-label={m.connections_nav_label()}>
        {m.navigation_sidebar_collapse()}
      </NavigationSidebarToggle>
    </NavigationSidebar>
  )
}

function RouteComponent() {
  const isMobile = useIsMobile()

  return (
    <SidebarProvider defaultOpen={false}>
      <div className={dataPageLayoutVariants()} data-slot="connections-page">
        {!isMobile && <OutboundSidebar />}

        <AnimatedOutletPreset className="flex min-h-0 flex-1 flex-col" />
      </div>
    </SidebarProvider>
  )
}
