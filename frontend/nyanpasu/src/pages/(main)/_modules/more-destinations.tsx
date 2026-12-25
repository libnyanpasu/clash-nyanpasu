import Apps from '~icons/material-symbols/apps'
import DesignServicesRounded from '~icons/material-symbols/design-services-rounded'
import GridViewOutlineRounded from '~icons/material-symbols/grid-view-outline-rounded'
import SchemaRounded from '~icons/material-symbols/schema-rounded'
import TerminalRounded from '~icons/material-symbols/terminal-rounded'
import type { ReactNode } from 'react'
import type { NavigationListItemColor } from '@nyanpasu/ui/navigation-list'
import { useSectionWindows } from '@/components/providers/section-windows-provider'
import { m } from '@/paraglide/messages'
import type { FileRoutesByTo } from '@/route-tree.gen'
import { sectionOfPath } from '@/utils/sections'
import type { LinkProps } from '@tanstack/react-router'

export type MoreDestination = {
  icon: ReactNode
  color: NavigationListItemColor
  label: () => string
  description: () => string
  section: keyof FileRoutesByTo
} & Pick<LinkProps, 'to' | 'params'>

// Labels are message functions, called at render, so they follow the current
// locale instead of the one active when this module loaded.
export type MoreDestinationGroup = {
  label: () => string
  destinations: MoreDestination[]
}

export const MORE_DESTINATION_GROUPS: MoreDestinationGroup[] = [
  {
    label: m.more_group_proxy,
    destinations: [
      {
        to: '/main/profiles',
        section: '/main/profiles',
        color: 'blue',
        icon: <GridViewOutlineRounded />,
        label: m.navbar_label_profiles,
        description: m.more_profiles_description,
      },
      {
        to: '/main/providers',
        section: '/main/providers',
        color: 'purple',
        icon: <Apps />,
        label: m.navbar_label_providers,
        description: m.more_providers_description,
      },
      {
        to: '/main/rules',
        section: '/main/rules',
        color: 'orange',
        icon: <DesignServicesRounded />,
        label: m.navbar_label_rules,
        description: m.more_rules_description,
      },
    ],
  },
  {
    label: m.more_group_monitor,
    destinations: [
      {
        to: '/main/topology',
        section: '/main/topology',
        color: 'cyan',
        icon: <SchemaRounded />,
        label: m.topology_title,
        description: m.more_topology_description,
      },
      {
        to: '/main/logs',
        section: '/main/logs',
        color: 'green',
        icon: <TerminalRounded />,
        label: m.navbar_label_logs,
        description: m.more_logs_description,
      },
    ],
  },
]

/** The destinations that are not in a window of their own, in their groups. */
export function useMoreDestinationGroups(): MoreDestinationGroup[] {
  const sectionWindows = useSectionWindows()
  if (!sectionWindows) return MORE_DESTINATION_GROUPS

  const isAttached = ({ section }: MoreDestination) => {
    const page = sectionOfPath(section)
    return page === null || !sectionWindows.detached.includes(page)
  }

  return MORE_DESTINATION_GROUPS.map((group) => ({
    ...group,
    destinations: group.destinations.filter(isAttached),
  })).filter(({ destinations }) => destinations.length > 0)
}

export const MORE_SECTIONS = MORE_DESTINATION_GROUPS.flatMap((group) =>
  group.destinations.map(({ section }) => section),
)
