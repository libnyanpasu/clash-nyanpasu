import ListRounded from '~icons/material-symbols/lists-rounded'
import { useMemo, type PropsWithChildren, type ReactNode } from 'react'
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
import {
  useClashProxies,
  useClashRules,
  useProxyGroupIcons,
} from '@nyanpasu/query'
import { createFileRoute, Link, redirect } from '@tanstack/react-router'
import { dataPageLayoutVariants } from '../_modules/data-page'
import ProxyIcon from './_modules/proxy-icon'
import { RULE_SORTS } from './list/_modules/rule-row'

const searchSchema = z.object({
  proxy: z.string().optional().nullable(),
  q: z.string().optional(),
  // The rule order is the default, so it is never written.
  sort: z.enum(RULE_SORTS).exclude(['index']).optional(),
})

export const Route = createFileRoute('/(main)/main/rules')({
  component: RouteComponent,
  validateSearch: searchSchema,
  staticData: {
    crumb: { title: () => m.navbar_label_rules(), hub: true },
  },
  beforeLoad: ({ location, search }) => {
    // Existing shared URLs choose the list page through their selection.
    if (
      location.pathname.replace(/\/$/, '') !== '/main/rules' ||
      (search.proxy == null && search.q === undefined && !search.sort)
    ) {
      return
    }

    throw redirect({
      to: '/main/rules/list',
      search,
      state: keepReturn,
      replace: true,
    })
  },
})

const Item = ({
  item,
  children,
  icon,
}: PropsWithChildren<{
  item?: string
  icon: ReactNode
}>) => {
  const { proxy } = Route.useSearch()

  return (
    <NavigationSidebarItem
      active={(item ?? null) === (proxy ?? null)}
      icon={icon}
      renderLink={(content) => (
        <Link
          from={Route.fullPath}
          to="/main/rules/list"
          search={(previous) => ({
            ...previous,
            proxy: item,
          })}
          state={keepReturn}
        >
          {content}
        </Link>
      )}
    >
      {children}
    </NavigationSidebarItem>
  )
}

const ProxySelector = () => {
  const { data } = useClashRules()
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

  const allProxy = useMemo(() => {
    const proxies =
      data?.rules
        .map((rule) => rule.proxy)
        .filter((proxy): proxy is string => !!proxy) ?? []

    return [...new Set(proxies)]
  }, [data])

  return (
    <NavigationSidebarContent className="pb-16">
      <Item icon={<ListRounded />}>{m.rules_list_all_proxies()}</Item>

      {allProxy.map((item) => (
        <Item
          key={item}
          item={item}
          icon={
            <ProxyIcon groupName={item} icon={groupIcons.get(item) ?? null} />
          }
        >
          {item}
        </Item>
      ))}
    </NavigationSidebarContent>
  )
}

function RouteComponent() {
  const isMobile = useIsMobile()

  return (
    <SidebarProvider defaultOpen={false}>
      <div className={dataPageLayoutVariants()}>
        {!isMobile && (
          <NavigationSidebar>
            <ScrollArea className="min-h-0 w-full flex-1 [&>div>div]:block!">
              <ProxySelector />
            </ScrollArea>

            <NavigationSidebarToggle aria-label={m.rules_list_all_proxies()}>
              {m.navigation_sidebar_collapse()}
            </NavigationSidebarToggle>
          </NavigationSidebar>
        )}

        <AnimatedOutletPreset className="flex min-h-0 flex-1 flex-col" />
      </div>
    </SidebarProvider>
  )
}
