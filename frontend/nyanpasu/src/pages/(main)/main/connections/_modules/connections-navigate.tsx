import ListRounded from '~icons/material-symbols/lists-rounded'
import { useMemo, type ReactNode } from 'react'
import {
  NavigationList,
  NavigationListGroup,
  NavigationListItem,
  NavigationListItemIcon,
  NavigationListItemText,
} from '@nyanpasu/ui/navigation-list'
import { keepReturn } from '@/components/router/cross-navigation'
import { m } from '@/paraglide/messages'
import { useClashConnectionDetails } from '@nyanpasu/query'
import { linkOptions, useLinkProps } from '@tanstack/react-router'
import { useOutbounds } from '../../_modules/use-outbounds'
import ProxyIcon from '../../rules/_modules/proxy-icon'

const allConnectionsLink = linkOptions({
  to: '/main/connections/list',
  search: { proxy: undefined },
})

const outboundLink = (proxy: string) =>
  linkOptions({
    to: '/main/connections/list',
    search: { proxy },
  })

function OutboundItem({
  item,
  icon,
  image,
  supporting,
}: {
  /** The outbound's name; absent for the all-connections entry. */
  item?: string
  icon: ReactNode
  /** The icon is a picture rather than a glyph with a tonal shape. */
  image?: boolean
  supporting?: string
}) {
  const linkProps = useLinkProps({
    ...(item === undefined ? allConnectionsLink : outboundLink(item)),
    state: keepReturn,
  })

  return (
    <NavigationListItem
      active={linkProps['aria-current'] === 'page'}
      asChild
      className="min-h-20"
    >
      <a {...linkProps}>
        {image ? (
          <NavigationListItemIcon image>{icon}</NavigationListItemIcon>
        ) : (
          <NavigationListItemIcon color="neutral">
            {icon}
          </NavigationListItemIcon>
        )}

        <NavigationListItemText
          headline={item ?? m.connections_all_connections()}
          supporting={supporting ?? ''}
        />
      </a>
    </NavigationListItem>
  )
}

export default function ConnectionsNavigate() {
  const outbounds = useOutbounds()
  const { data: details } = useClashConnectionDetails()

  const activeCounts = useMemo(() => {
    const counts = new Map<string, number>()

    for (const connection of details?.connections ?? []) {
      for (const chain of new Set(connection.chains ?? [])) {
        counts.set(chain, (counts.get(chain) ?? 0) + 1)
      }
    }

    return counts
  }, [details])

  const allSupporting =
    details === null
      ? m.connections_nav_all_description()
      : m.connections_nav_active_count({ count: details.connections.length })

  return (
    <NavigationList aria-label={m.connections_nav_label()}>
      <OutboundItem icon={<ListRounded />} supporting={allSupporting} />

      <NavigationListGroup label={m.connections_nav_outbound()}>
        {outbounds.map((item) => (
          <OutboundItem
            key={item}
            item={item}
            icon={<ProxyIcon groupName={item} />}
            image
            supporting={
              details === null
                ? undefined
                : m.connections_nav_active_count({
                    count: activeCounts.get(item) ?? 0,
                  })
            }
          />
        ))}
      </NavigationListGroup>
    </NavigationList>
  )
}
