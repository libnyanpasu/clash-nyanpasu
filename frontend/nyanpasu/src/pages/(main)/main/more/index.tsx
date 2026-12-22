import ChevronRightRounded from '~icons/material-symbols/chevron-right-rounded'
import type { ForwardedRef, ReactNode } from 'react'
import {
  Item,
  ItemSection,
  ItemSectionHeader,
  ItemSectionTitle,
} from '@nyanpasu/ui/item-group'
import {
  NavigationList,
  NavigationListGroup,
  NavigationListItem,
  NavigationListItemIcon,
  NavigationListItemText,
  NavigationListItemTrailing,
  type NavigationListItemColor,
} from '@nyanpasu/ui/navigation-list'
import { AppContentScrollArea } from '@nyanpasu/ui/scroll-area'
import { PageTitle } from '@/components/page-title'
import { m } from '@/paraglide/messages'
import { useIsCompact, useIsMobile } from '@nyanpasu/hooks'
import { useMatchesPlatform } from '@nyanpasu/platform/react'
import { cn } from '@nyanpasu/utils'
import {
  createFileRoute,
  Link,
  Navigate,
  useLinkProps,
  type LinkComponentProps,
  type RegisteredRouter,
} from '@tanstack/react-router'
import AppActions from '../../_modules/app-actions'
import {
  useMoreDestinationGroups,
  type MoreDestinationGroup,
} from '../../_modules/more-destinations'

export const Route = createFileRoute('/(main)/main/more/')({
  component: RouteComponent,
  staticData: {
    crumb: { title: () => m.navbar_label_more() },
  },
})

function MoreNavigationItem<
  const TFrom extends string = string,
  const TTo extends string | undefined = undefined,
  const TMaskFrom extends string = TFrom,
  const TMaskTo extends string = '',
>({
  icon,
  color,
  label,
  description,
  ref,
  ...props
}: LinkComponentProps<'a', RegisteredRouter, TFrom, TTo, TMaskFrom, TMaskTo> & {
  icon: ReactNode
  color: NavigationListItemColor
  label: string
  description: string
}) {
  const linkProps = useLinkProps(
    {
      ...props,
      activeOptions: { ...props.activeOptions, includeSearch: false },
    } as Parameters<typeof useLinkProps>[0],
    ref as ForwardedRef<Element>,
  )

  return (
    <NavigationListItem active={linkProps['aria-current'] === 'page'} asChild>
      <a {...linkProps}>
        <NavigationListItemIcon color={color}>{icon}</NavigationListItemIcon>

        <NavigationListItemText headline={label} supporting={description} />

        <NavigationListItemTrailing>
          <ChevronRightRounded className="text-on-surface-variant size-5" />
        </NavigationListItemTrailing>
      </a>
    </NavigationListItem>
  )
}

function MoreDestinationSection({ label, destinations }: MoreDestinationGroup) {
  return (
    <NavigationListGroup label={label()}>
      {destinations.map(
        ({ icon, color, label, description, section, ...link }) => (
          <MoreNavigationItem
            key={section}
            icon={icon}
            color={color}
            label={label()}
            description={description()}
            {...link}
          />
        ),
      )}
    </NavigationListGroup>
  )
}

function MoreCardSection({ label, destinations }: MoreDestinationGroup) {
  return (
    <ItemSection>
      <ItemSectionHeader>
        <ItemSectionTitle>{label()}</ItemSectionTitle>
      </ItemSectionHeader>

      <div className="grid grid-cols-3 gap-2" data-slot="more-card-grid">
        {destinations.map(
          ({ icon, color, label, description, section, ...link }) => (
            <Item
              key={section}
              asChild
              interactive
              className="min-h-33 flex-col items-start justify-between gap-3"
            >
              <Link {...link}>
                <NavigationListItemIcon color={color} className="size-10">
                  {icon}
                </NavigationListItemIcon>

                <span className="flex flex-col">
                  <span className="text-base font-semibold">{label()}</span>
                  <span className="text-on-surface-variant text-xs leading-4">
                    {description()}
                  </span>
                </span>
              </Link>
            </Item>
          ),
        )}
      </div>
    </ItemSection>
  )
}

function RouteComponent() {
  const isCompact = useIsCompact()
  const isMobile = useIsMobile()
  const groups = useMoreDestinationGroups()
  const isMobileApp = useMatchesPlatform('mobile')

  if (!isMobile) {
    return <Navigate to="/main/dashboard" replace />
  }

  return (
    <AppContentScrollArea
      className={cn(
        // Opaque, unlike the desktop sidebar: route transitions overlap pages.
        'bg-surface-container-low dark:bg-surface',
        'z-50 w-full flex-1 [&>div>div]:block!',
      )}
      data-slot="more-scroll-area"
    >
      <PageTitle actions={isMobileApp && <AppActions />} />

      {isCompact ? (
        <NavigationList aria-label={m.more_navigation()}>
          {groups.map((group) => (
            <MoreDestinationSection key={group.label()} {...group} />
          ))}
        </NavigationList>
      ) : (
        <nav
          className="flex flex-col gap-3 px-3 pb-3"
          aria-label={m.more_navigation()}
        >
          {groups.map((group) => (
            <MoreCardSection key={group.label()} {...group} />
          ))}
        </nav>
      )}
    </AppContentScrollArea>
  )
}
