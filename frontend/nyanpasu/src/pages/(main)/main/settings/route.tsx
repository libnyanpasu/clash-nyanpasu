import { cva } from 'class-variance-authority'
import { AppContentScrollArea } from '@nyanpasu/ui/scroll-area'
import { Sidebar, SidebarContent } from '@nyanpasu/ui/sidebar'
import { AnimatedOutletPreset } from '@/components/router/animated-outlet'
import { useLeafRouteLayout } from '@/components/router/route-layout'
import { m } from '@/paraglide/messages'
import { useMatchesPlatform } from '@nyanpasu/platform/react'
import { cn } from '@nyanpasu/utils'
import { createFileRoute, Navigate, useLocation } from '@tanstack/react-router'
import { isAbsentOnOpenwrt } from './_modules/openwrt-settings'
import SettingsNavigate from './_modules/settings-navigate'
import { SyncSetupDraftProvider } from './_modules/sync-setup-draft'

export const Route = createFileRoute('/(main)/main/settings')({
  component: RouteComponent,
  staticData: {
    crumb: { title: () => m.navbar_label_settings(), hub: true, medium: true },
  },
})

const settingsContentVariants = cva(
  [
    'container mx-auto w-full max-w-7xl',
    'flex flex-col [&>div]:flex [&>div]:flex-1 [&>div]:flex-col',
  ],
  {
    variants: {
      layout: {
        scroll: 'min-h-full',
        fill: 'h-full',
      },
    },
  },
)

const settingsOutletVariants = cva('flex flex-1 flex-col', {
  variants: {
    layout: {
      scroll: '',
      fill: 'min-h-0',
    },
  },
})

function RouteComponent() {
  const layout = useLeafRouteLayout() ?? 'scroll'
  const isAbsent = useLocation({
    select: ({ pathname }) => isAbsentOnOpenwrt(pathname),
  })
  const isOpenwrt = useMatchesPlatform('openwrt')

  if (isOpenwrt && isAbsent) {
    return <Navigate to="/main/settings/system/proxy" replace />
  }

  return (
    <SyncSetupDraftProvider>
      <Sidebar data-slot="settings-container">
        <SidebarContent
          className="bg-surface-container-low dark:bg-surface border-outline-variant/30 min-w-72 border-r [&>div>div]:block!"
          data-slot="settings-sidebar-scroll-area"
        >
          <SettingsNavigate />
        </SidebarContent>

        <AppContentScrollArea
          className={cn(
            // A zero basis splits the width 2.5:1 with the sidebar regardless of
            // the routed content, so the sidebar keeps its width across routes.
            'group/settings-content flex-[2.5_1_0%] max-md:min-w-0',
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
          data-slot="settings-content-scroll-area"
          viewportClassName="overscroll-none"
        >
          <div
            className={settingsContentVariants({ layout })}
            data-slot="settings-content"
          >
            <AnimatedOutletPreset
              className={settingsOutletVariants({ layout })}
            />
          </div>
        </AppContentScrollArea>
      </Sidebar>
    </SyncSetupDraftProvider>
  )
}
