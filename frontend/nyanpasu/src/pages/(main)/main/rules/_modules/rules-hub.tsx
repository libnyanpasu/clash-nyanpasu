import ListRounded from '~icons/material-symbols/lists-rounded'
import { useMemo, type ReactNode } from 'react'
import {
  NavigationList,
  NavigationListGroup,
  NavigationListItem,
  NavigationListItemIcon,
  NavigationListItemText,
} from '@nyanpasu/ui/navigation-list'
import { AppContentScrollArea } from '@nyanpasu/ui/scroll-area'
import { PageTitle } from '@/components/page-title'
import { m } from '@/paraglide/messages'
import { useClashRules } from '@nyanpasu/query'
import { cn } from '@nyanpasu/utils'
import { linkOptions, useLinkProps } from '@tanstack/react-router'
import { ClashQueryResult } from '../../_modules/clash-read-alert'
import ProxyIcon from './proxy-icon'

const allRulesLink = linkOptions({
  to: '/main/rules/list',
  search: { proxy: undefined },
})

const outboundRulesLink = (proxy: string) =>
  linkOptions({
    to: '/main/rules/list',
    search: { proxy },
  })

function RulesHubItem({
  proxy,
  label,
  icon,
  count,
}: {
  /** The outbound to filter by; undefined for every rule. */
  proxy?: string
  label: string
  icon: ReactNode
  count: number
}) {
  const linkProps = useLinkProps(
    proxy === undefined ? allRulesLink : outboundRulesLink(proxy),
  )
  return (
    <NavigationListItem active={linkProps['aria-current'] === 'page'} asChild>
      <a {...linkProps}>
        {proxy === undefined ? (
          <NavigationListItemIcon color="neutral">
            {icon}
          </NavigationListItemIcon>
        ) : (
          <NavigationListItemIcon image>{icon}</NavigationListItemIcon>
        )}

        <NavigationListItemText
          headline={label}
          supporting={m.rules_hub_rule_count({ count })}
        />
      </a>
    </NavigationListItem>
  )
}

export function RulesHub() {
  const query = useClashRules()
  const { data } = query

  const rules = useMemo(() => data?.rules ?? [], [data])

  const proxies = useMemo(() => {
    const counts = new Map<string, number>()

    for (const rule of rules) {
      if (rule.proxy) {
        counts.set(rule.proxy, (counts.get(rule.proxy) ?? 0) + 1)
      }
    }

    return [...counts]
  }, [rules])

  return (
    <AppContentScrollArea
      className={cn(
        // Opaque, unlike the desktop sidebar: route transitions overlap pages.
        'bg-surface-container-low dark:bg-surface',
        'z-50 w-full flex-1 [&>div>div]:block!',
      )}
      data-slot="rules-hub-scroll-area"
    >
      <PageTitle
        backTo="/main/more"
        backLabel={m.navigation_return_to({ page: m.navbar_label_more() })}
      />

      <ClashQueryResult inset query={query} message={m.rules_load_failed()}>
        <NavigationList aria-label={m.rules_navigation()}>
          <RulesHubItem
            label={m.rules_list_all_proxies()}
            icon={<ListRounded />}
            count={rules.length}
          />

          {proxies.length > 0 && (
            <NavigationListGroup label={m.rules_group_outbound()}>
              {proxies.map(([proxy, count]) => (
                <RulesHubItem
                  key={proxy}
                  proxy={proxy}
                  label={proxy}
                  icon={<ProxyIcon groupName={proxy} />}
                  count={count}
                />
              ))}
            </NavigationListGroup>
          )}
        </NavigationList>
      </ClashQueryResult>
    </AppContentScrollArea>
  )
}
