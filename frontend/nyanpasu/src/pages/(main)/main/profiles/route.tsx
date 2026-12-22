import { cva } from 'class-variance-authority'
import { AppContentScrollArea } from '@nyanpasu/ui/scroll-area'
import { SharedTooltip } from '@nyanpasu/ui/shared-tooltip'
import { Sidebar, SidebarContent } from '@nyanpasu/ui/sidebar'
import { RequireCapability } from '@/components/auth/capabilities'
import { ReadOnlyScope } from '@/components/auth/read-only-scope'
import { RestrictedContent } from '@/components/auth/restricted-content'
import { AnimatedOutletPreset } from '@/components/router/animated-outlet'
import { useLeafRouteLayout } from '@/components/router/route-layout'
import { m } from '@/paraglide/messages'
import { cn } from '@nyanpasu/utils'
import { createFileRoute } from '@tanstack/react-router'
import ProfilesDndProvider from './_modules/profiles-dnd-provider'
import ProfilesLayoutProvider from './_modules/profiles-layout-provider'
import ProfilesNavigate from './_modules/profiles-navigate'

export const Route = createFileRoute('/(main)/main/profiles')({
  component: RouteComponent,
  staticData: {
    crumb: { title: () => m.navbar_label_profiles(), hub: true, sidebar: true },
  },
})

// A scroll page grows with its content and the viewport scrolls. A fill page
// is exactly as tall as the viewport and uses its full width; its regions
// scroll internally.
const profilesContentVariants = cva('mx-auto flex w-full flex-col', {
  variants: {
    layout: {
      scroll: 'container max-w-7xl min-h-full',
      fill: 'h-full',
    },
  },
})

const profilesOutletVariants = cva('flex flex-1 flex-col', {
  variants: {
    layout: {
      scroll: '',
      fill: 'min-h-0',
    },
  },
})

// The profile editors read whole profile documents, which hold the subscription
// URLs and headers, so a caller that may not read secrets gets no profile pages
// instead of a burst of rejected requests.
function RouteComponent() {
  return (
    <RequireCapability
      permission="profile:read"
      fallback={<RestrictedContent />}
    >
      <ProfilesLayout />
    </RequireCapability>
  )
}

function ProfilesLayout() {
  const layout = useLeafRouteLayout() ?? 'scroll'

  return (
    <ProfilesLayoutProvider>
      <ProfilesDndProvider>
        <Sidebar data-slot="profiles-container">
          <SidebarContent
            className="bg-surface-container-low dark:bg-surface border-outline-variant/30 min-w-72 border-r [&>div>div]:block!"
            data-slot="profiles-sidebar-scroll-area"
          >
            <ReadOnlyScope permissions={['profile:write']} banner={false}>
              <ProfilesNavigate />
            </ReadOnlyScope>
          </SidebarContent>

          <AppContentScrollArea
            className={cn(
              // A zero basis splits the width 2.5:1 with the sidebar regardless of
              // the routed content, so the sidebar keeps its width across routes.
              'group/profiles-content flex-[2.5_1_0%] max-md:min-w-0',
              // for AnimatedOutletPreset transition to work properly,
              // the scroll area must have overflow: clip
              'overflow-clip',
              // A fill page scrolls in its own regions. Radix sets the viewport's
              // overflow inline, so only an important class overrides it.
              'data-[layout=fill]:[&>[data-slot=scroll-area-viewport]]:overflow-clip!',
              'data-[layout=fill]:[&>[data-slot=scroll-area-viewport]>div]:min-h-0!',
              'data-[layout=fill]:[&>[data-slot=scroll-area-viewport]>div]:flex-1!',
              // The tool pages sit on the darker ground so their grouped rows
              // read as raised surfaces.
              'data-[layout=fill]:dark:bg-surface',
              // A tool page shown beside the sidebar keeps clear of the navbar:
              // the sidebar's scroll area stops the layout from doing it.
              'sm:max-md:data-[layout=fill]:pb-(--app-bottom-inset)',
            )}
            data-layout={layout}
            data-slot="profiles-content-scroll-area"
          >
            <div
              className={profilesContentVariants({ layout })}
              data-slot="profiles-content"
            >
              {/* One tooltip for the labels of every card and its actions;
                  a tooltip per trigger mounts a popper with each. */}
              <SharedTooltip>
                <ReadOnlyScope permissions={['profile:write']}>
                  <AnimatedOutletPreset
                    className={profilesOutletVariants({ layout })}
                  />
                </ReadOnlyScope>
              </SharedTooltip>
            </div>
          </AppContentScrollArea>
        </Sidebar>
      </ProfilesDndProvider>
    </ProfilesLayoutProvider>
  )
}
