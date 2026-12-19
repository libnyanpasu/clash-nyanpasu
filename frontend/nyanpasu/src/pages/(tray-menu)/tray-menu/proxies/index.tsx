import KeepRounded from '~icons/material-symbols/keep-rounded'
import { useMemo } from 'react'
import { EmptyState } from '@nyanpasu/ui/empty-state'
import { ScrollArea } from '@nyanpasu/ui/scroll-area'
import TextMarquee from '@nyanpasu/ui/text-marquee'
import { CacheImage } from '@/components/ui/image'
import { m } from '@/paraglide/messages'
import {
  ClashProxiesQuery,
  ClashProxiesQueryGroupItem,
  memberDelay,
  useClashProxies,
  useProxyGroupIcons,
  useProxyMode,
} from '@nyanpasu/query'
import { createFileRoute, Link } from '@tanstack/react-router'
import { ActionButton } from '../_modules/action-button'
import BackButton from './_modules/back-button'
import DelayValue from './_modules/delay-value'

export const Route = createFileRoute('/(tray-menu)/tray-menu/proxies/')({
  component: RouteComponent,
})

const ProxyButton = ({
  group,
  proxies,
}: {
  group: ClashProxiesQueryGroupItem
  proxies: ClashProxiesQuery
}) => {
  const icon = useProxyGroupIcons()[group.name]

  const currentDelay = useMemo(
    () => (group.now ? memberDelay(group.now, group, proxies) : undefined),
    [group, proxies],
  )

  return (
    <ActionButton className="h-auto min-h-10 py-2" disableClose asChild>
      <Link
        to="/tray-menu/proxies/group/$name"
        params={{
          name: group.name,
        }}
      >
        {group.iconConfigured && icon && (
          <CacheImage
            icon={icon}
            className="size-4.5 shrink-0"
            loadingClassName="rounded-full"
          />
        )}

        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <div className="flex min-w-0 items-center gap-1.5">
            <TextMarquee className="min-w-0 flex-1 leading-tight">
              {group.name}
            </TextMarquee>

            {group.now && group.fixed && (
              <span
                className="text-primary shrink-0"
                title={group.fixed}
                data-slot="group-summary-fixed-icon"
              >
                <KeepRounded className="size-3.5" aria-hidden="true" />
              </span>
            )}
          </div>

          {group.now && (
            <span className="text-on-surface-variant truncate text-[11px] leading-tight font-normal">
              {group.now}
            </span>
          )}
        </div>

        <DelayValue delay={currentDelay} />
      </Link>
    </ActionButton>
  )
}

function RouteComponent() {
  const {
    proxies: { data: proxies, isLoading },
  } = useClashProxies()

  const { value: proxyMode } = useProxyMode()

  const groups = useMemo(() => {
    if (!proxies) {
      return []
    }

    if (proxyMode.global) {
      return proxies.global ? [proxies.global] : []
    }

    return proxies.groups
  }, [proxies, proxyMode.global])

  return (
    <ScrollArea className="h-dvh w-dvw">
      <div className="flex w-dvw flex-col gap-3 p-3">
        <BackButton>
          <span>{m.tray_menu_back_to_tray_menu()}</span>
        </BackButton>

        {proxyMode.direct ? (
          <EmptyState
            size="compact"
            tone="normal"
            message={m.proxies_group_direct_message()}
          />
        ) : !isLoading && groups.length === 0 ? (
          <EmptyState
            size="compact"
            tone="normal"
            message={m.proxies_group_empty_message()}
          />
        ) : (
          proxies &&
          groups.map((group) => (
            <ProxyButton key={group.name} group={group} proxies={proxies} />
          ))
        )}
      </div>
    </ScrollArea>
  )
}
