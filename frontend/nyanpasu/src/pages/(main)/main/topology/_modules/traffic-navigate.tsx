import {
  NavigationList,
  NavigationListGroup,
  NavigationListItem,
  NavigationListItemIcon,
  type NavigationListItemColor,
} from '@nyanpasu/ui/navigation-list'
import { AppContentScrollArea } from '@nyanpasu/ui/scroll-area'
import { PageTitle } from '@/components/page-title'
import { keepReturn } from '@/components/router/cross-navigation'
import { m } from '@/paraglide/messages'
import { useLinkProps } from '@tanstack/react-router'
import {
  TRAFFIC_PAGE_GROUPS,
  TRAFFIC_PAGES,
  withoutTrafficView,
  type TrafficPageGroup,
} from './traffic-context'

const ITEM_COLORS: Record<TrafficPageGroup, NavigationListItemColor> = {
  primary: 'blue',
  analysis: 'purple',
  rankings: 'cyan',
}

function TrafficNavigationLabel({ children }: { children: string }) {
  return (
    <span className="flex min-w-0 flex-1 flex-col gap-0.5">
      <span className="truncate text-sm leading-5 font-medium">{children}</span>
    </span>
  )
}

function TrafficNavigationItem({
  page,
}: {
  page: (typeof TRAFFIC_PAGES)[number]
}) {
  const { to, icon: Icon, title, group } = page
  const linkProps = useLinkProps(
    {
      from: '/main/topology',
      to,
      params: 'params' in page ? page.params : undefined,
      search: withoutTrafficView,
      state: keepReturn,
      activeOptions: { includeSearch: false },
    } as Parameters<typeof useLinkProps>[0],
    undefined,
  )

  return (
    <NavigationListItem asChild active={linkProps['aria-current'] === 'page'}>
      <a {...linkProps}>
        <NavigationListItemIcon color={ITEM_COLORS[group]}>
          <Icon />
        </NavigationListItemIcon>
        <TrafficNavigationLabel>{title()}</TrafficNavigationLabel>
      </a>
    </NavigationListItem>
  )
}

export default function TrafficNavigate({ showMeow }: { showMeow: boolean }) {
  return (
    <AppContentScrollArea
      className="bg-surface-container-low dark:bg-surface z-50 w-full flex-1 [&>div>div]:block!"
      data-slot="traffic-navigation"
    >
      <PageTitle
        backTo="/main/more"
        backLabel={m.navigation_return_to({ page: m.navbar_label_more() })}
      />

      <NavigationList aria-label={m.traffic_sidebar()}>
        {TRAFFIC_PAGE_GROUPS.map(({ group, title }) => {
          const pages = TRAFFIC_PAGES.filter(
            (page) =>
              page.group === group && (page.view !== 'meow' || showMeow),
          )

          return (
            pages.length > 0 && (
              <NavigationListGroup key={group} label={title()}>
                {pages.map((page) => (
                  <TrafficNavigationItem key={page.view} page={page} />
                ))}
              </NavigationListGroup>
            )
          )
        })}
      </NavigationList>
    </AppContentScrollArea>
  )
}
