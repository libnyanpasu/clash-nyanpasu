import ChevronRightRounded from '~icons/material-symbols/chevron-right-rounded'
import type { ForwardedRef, ReactNode } from 'react'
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
import { m } from '@/paraglide/messages'
import { useIsMobile } from '@nyanpasu/hooks'
import {
  createFileRoute,
  Navigate,
  useLinkProps,
  type LinkComponentProps,
  type RegisteredRouter,
} from '@tanstack/react-router'
import {
  MORE_DESTINATION_GROUPS,
  type MoreDestinationGroup,
} from '../../_modules/more-destinations'

export const Route = createFileRoute('/(main)/main/more/')({
  component: RouteComponent,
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

function RouteComponent() {
  const isMobile = useIsMobile()

  if (!isMobile) {
    return <Navigate to="/main/dashboard" replace />
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-slot="more-page">
      <h1
        className="text-on-surface shrink-0 px-6 pt-12 text-[2rem] leading-10 font-medium"
        data-slot="more-title"
      >
        {m.navbar_label_more()}
      </h1>

      <AppContentScrollArea
        className="bg-surface-container-low dark:bg-surface"
        data-slot="more-scroll-area"
      >
        <NavigationList aria-label={m.more_navigation()}>
          {MORE_DESTINATION_GROUPS.map((group) => (
            <MoreDestinationSection key={group.label()} {...group} />
          ))}
        </NavigationList>
      </AppContentScrollArea>
    </div>
  )
}
