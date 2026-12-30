import BoxOutlineRounded from '~icons/material-symbols/box-outline-rounded'
import DirectionsRunRounded from '~icons/material-symbols/directions-run-rounded'
import { cva } from 'class-variance-authority'
import { z } from 'zod'
import { Button } from '@nyanpasu/ui/button'
import { EmptyState } from '@nyanpasu/ui/empty-state'
import { AppContentScrollArea } from '@nyanpasu/ui/scroll-area'
import { Sidebar, SidebarContent } from '@nyanpasu/ui/sidebar'
import { AnimatedOutletPreset } from '@/components/router/animated-outlet'
import { useLeafRouteLayout } from '@/components/router/route-layout'
import { m } from '@/paraglide/messages'
import { useLockFn } from '@nyanpasu/hooks'
import { ProxyMode, useClashProxies, useProxyMode } from '@nyanpasu/query'
import { cn } from '@nyanpasu/utils'
import { createFileRoute, Link } from '@tanstack/react-router'
import { ClashQueryResult } from '../_modules/clash-read-alert'
import { ProfileType } from '../profiles/_modules/consts'
import ProxiesDndProvider from './_modules/proxies-dnd-provider'
import ProxiesLayoutProvider from './_modules/proxies-layout-provider'
import ProxiesNavigate from './_modules/proxies-navigate'

const searchSchema = z.object({
  q: z.string().optional(),
})

export const Route = createFileRoute('/(main)/main/proxies')({
  component: RouteComponent,
  staticData: {
    crumb: { title: () => m.navbar_label_proxies(), hub: true, medium: true },
  },
  validateSearch: searchSchema,
})

const proxiesContentVariants = cva(
  'container mx-auto flex w-full min-w-full flex-col',
  {
    variants: {
      layout: {
        scroll: 'min-h-full',
        fill: 'h-full',
      },
    },
  },
)

const proxiesOutletVariants = cva('flex flex-1 flex-col', {
  variants: {
    layout: {
      scroll: '',
      fill: 'min-h-0',
    },
  },
})

const Empty = () => {
  const proxyMode = useProxyMode()

  const Icon = proxyMode.value.direct ? DirectionsRunRounded : BoxOutlineRounded

  const handleSwitchMode = useLockFn(async (mode: ProxyMode) => {
    await proxyMode.upsert(mode)
  })

  return (
    <EmptyState
      className="absolute inset-0"
      data-slot="proxies-no-proxies"
      icon={Icon}
      message={
        <span data-slot="proxies-no-proxies-message">
          {proxyMode.value.direct
            ? m.proxies_group_direct_message()
            : m.proxies_group_empty_message()}
        </span>
      }
    >
      {proxyMode.value.direct ? (
        <div className="flex items-center gap-2">
          <Button
            variant="raised"
            data-slot="switch-rule-mode-button"
            onClick={() => handleSwitchMode('rule')}
          >
            {m.proxies_group_direct_switch_rule_button_text()}
          </Button>

          <Button
            variant="raised"
            data-slot="switch-script-mode-button"
            onClick={() => handleSwitchMode('global')}
          >
            {m.proxies_group_direct_switch_global_button_text()}
          </Button>
        </div>
      ) : (
        <Button variant="raised" data-slot="proxies-no-proxies-button" asChild>
          <Link
            className="flex items-center gap-2"
            to="/main/profiles/$type"
            params={{
              type: ProfileType.Profile,
            }}
          >
            {m.proxies_group_empty_button_text()}
          </Link>
        </Button>
      )}
    </EmptyState>
  )
}

function RouteComponent() {
  const layout = useLeafRouteLayout() ?? 'scroll'

  const { proxies } = useClashProxies()

  const isNoProxies = !proxies.data?.groups.length

  const { value: proxyMode } = useProxyMode()

  return (
    <ProxiesLayoutProvider>
      <ProxiesDndProvider>
        <Sidebar data-slot="proxies-container">
          {!isNoProxies && proxyMode.rule && (
            <SidebarContent
              className="bg-surface-container-low dark:bg-surface border-outline-variant/30 border-r max-md:w-[clamp(240px,36%,296px)]"
              data-slot="proxies-sidebar-scroll-area"
            >
              <ProxiesNavigate />
            </SidebarContent>
          )}

          <AppContentScrollArea
            className={cn(
              // A zero basis splits the width 3:1 with the sidebar regardless of
              // the routed content, so the sidebar keeps its width across routes.
              'group/proxies-content flex-[3_1_0%] max-md:min-w-0',
              // for AnimatedOutletPreset transition to work properly,
              // the scroll area must have overflow: clip
              'overflow-clip',
              // A fill page scrolls in its own regions. Radix sets the viewport's
              // overflow inline, so only an important class overrides it.
              'data-[layout=fill]:[&>[data-slot=scroll-area-viewport]]:overflow-clip!',
              'data-[layout=fill]:[&>[data-slot=scroll-area-viewport]>div]:min-h-0!',
              'data-[layout=fill]:[&>[data-slot=scroll-area-viewport]>div]:flex-1!',
            )}
            data-layout={layout}
            data-slot="proxies-content-scroll-area"
            viewportClassName="relative z-10"
          >
            <ClashQueryResult
              inset
              query={proxies}
              message={m.proxies_load_failed()}
            >
              {isNoProxies || proxyMode.direct ? (
                <Empty />
              ) : (
                <div
                  className={proxiesContentVariants({ layout })}
                  data-slot="proxies-content"
                >
                  <AnimatedOutletPreset
                    className={proxiesOutletVariants({ layout })}
                  />
                </div>
              )}
            </ClashQueryResult>
          </AppContentScrollArea>
        </Sidebar>
      </ProxiesDndProvider>
    </ProxiesLayoutProvider>
  )
}
