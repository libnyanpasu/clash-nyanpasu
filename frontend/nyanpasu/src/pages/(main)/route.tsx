import { useReducedMotion } from 'motion/react'
import { use, useEffect, useRef, useState, type ReactNode } from 'react'
import { FloatingBoundaryProvider } from '@nyanpasu/ui/floating-boundary'
import { ActivityDrawer } from '@/components/activity/activity-entry'
import { ActivityHydrator } from '@/components/activity/activity-hydrator'
import { BlockTasks } from '@/components/activity/bridges/block-tasks'
import { CoreDownloads } from '@/components/activity/bridges/core-download'
import { TunNoticeBridge } from '@/components/activity/bridges/runtime'
import { NoticeOverlay } from '@/components/activity/notice-overlay'
import { useCapabilities } from '@/components/auth/capabilities'
import ContextMenuProvider from '@/components/providers/context-menu-provider'
import NyanpasuUpdateProvider from '@/components/providers/nyanpasu-update-provider'
import { SectionWindowsProvider } from '@/components/providers/section-windows-provider'
import { UnsavedDraftProvider } from '@/components/providers/unsaved-draft-provider'
import { AnimatedOutletPreset } from '@/components/router/animated-outlet'
import { MOBILE_TABS } from '@/components/router/mobile-tabs'
import { createTabSwipe, TabSwipeContext } from '@/components/router/tab-swipe'
import { FirstRunGate } from '@/components/usage-notice/first-run-gate'
import { MainWindow, useWindowSection } from '@/components/window/app-window'
import { useDeepLinkImport } from '@/hooks/use-deep-link-import'
import { useIsMobile } from '@nyanpasu/hooks'
import {
  PlatformDesktop,
  useMatchesPlatform,
  usePlatform,
} from '@nyanpasu/platform/react'
import { cn } from '@nyanpasu/utils'
import packageJson from '@root/package.json'
import { createFileRoute, useRouter } from '@tanstack/react-router'
import AppActions from './_modules/app-actions'
import Header from './_modules/header'
import { DefaultNavbar, MobileNavbarDock } from './_modules/navbar'
import { SectionHeader } from './_modules/section-header'

export const Route = createFileRoute('/(main)')({
  component: RouteComponent,
})

/** Lets the pages of the mobile navbar be swiped inside `container`. */
const MobileTabSwipe = ({
  container,
  children,
}: {
  container: HTMLElement | null
  children: ReactNode
}) => {
  const router = useRouter()
  const reducedMotion = useRef(false)
  reducedMotion.current = Boolean(useReducedMotion())
  const [tabs] = useState(() =>
    createTabSwipe({
      router,
      paths: MOBILE_TABS,
      reducedMotion: () => reducedMotion.current,
    }),
  )
  const isMobile = useIsMobile()
  const isMobileApp = useMatchesPlatform('mobile')
  const isEnabled = isMobile && isMobileApp

  useEffect(() => {
    if (isEnabled && container) return tabs.attach(container)
  }, [tabs, isEnabled, container])

  return (
    <TabSwipeContext value={isEnabled ? tabs : null}>
      {children}
    </TabSwipeContext>
  )
}

const AppContent = ({ hasMobileInsets }: { hasMobileInsets: boolean }) => {
  return (
    <AnimatedOutletPreset
      tabs={use(TabSwipeContext)}
      className={cn(
        'isolate flex min-h-0 flex-1 flex-col overflow-hidden',
        '[&>div]:min-h-0 [&>div]:flex-1',
        // Isolated, so no page layer can stack over the floating navbar.
        // Pages keep their content and bottom docks clear of the navbar
        // (--app-bottom-inset, set while it shows). A scrolling page instead
        // pads its scroll content, so the content scrolls on under the glass.
        // A leaving page keeps the size it had, so only the pages that stay
        // decide: the entering page then has its final size for the slide.
        // This element may leave itself, and keeps its size then as well.
        //
        // Desktop windows have neither system safe-area bars nor the bottom
        // mobile dock, so omitting the `:has(...)` rules there spares WebKit
        // full-subtree `:has()` invalidations on every navbar page switch.
        hasMobileInsets && [
          'pb-(--app-bottom-inset)',
          // A data page scrolls its rows on to the edge, under the system's
          // bar, and keeps its own dock clear of it.
          'has-[[data-slot=data-page]:not([data-slot=app-content]_[data-outlet-leaving]_*)]:pb-0',
          // A page header covers the status bar itself; a scrolling page without
          // one starts below it and scrolls on under it.
          'pt-(--safe-area-top,0px)',
          'has-[[data-safe-area=top]:not([data-slot=app-content]_[data-outlet-leaving]_*)]:pt-0',
          'has-[[data-app-content-scroll-area]:not([data-layout=fill]):not([data-slot=app-content]_[data-outlet-leaving]_*)]:pt-0',
          '[&:not(:has([data-safe-area=top]))_[data-app-content-scroll-area]:not([data-layout=fill])>[data-slot=scroll-area-viewport]>div]:pt-(--safe-area-top,0px)',
          'has-[[data-app-content-scroll-area]:not([data-layout=fill]):not([data-slot=app-content]_[data-outlet-leaving]_*)]:pb-0',
          '[&_[data-app-content-scroll-area]:not([data-layout=fill])>[data-slot=scroll-area-viewport]>div]:pb-(--app-bottom-inset)',
        ],
      )}
      data-slot="app-content"
    />
  )
}

function RouteComponent() {
  const { surface } = usePlatform()
  if (surface !== 'desktop') return <MainLayout />
  return (
    <FirstRunGate>
      <UnsavedDraftProvider>
        <SectionWindowsProvider>
          <MainLayout />
        </SectionWindowsProvider>
      </UnsavedDraftProvider>
    </FirstRunGate>
  )
}

function DeepLinkImport() {
  useDeepLinkImport()
  return null
}

function MainLayout() {
  const { hasPermissions } = useCapabilities()
  const isMobile = useIsMobile()
  const windowSection = useWindowSection()
  const isSectionWindow = windowSection !== null
  // The mobile app has no titlebar, whatever the width of its window.
  const isMobileApp = useMatchesPlatform('mobile')
  const [floatingBoundary, setFloatingBoundary] =
    useState<HTMLDivElement | null>(null)

  return (
    <NyanpasuUpdateProvider>
      {/* Outside the hydrator it sees only this window's own notices: the main
          window shows the shared ones. */}
      {isSectionWindow && <NoticeOverlay />}
      <ActivityHydrator>
        <CoreDownloads>
          <PlatformDesktop>
            <MainWindow>
              <DeepLinkImport />
            </MainWindow>
          </PlatformDesktop>
          <ContextMenuProvider>
            <div
              className={cn(
                'flex max-h-dvh min-h-dvh flex-col overflow-hidden',
                'pr-(--safe-area-right,0px) pl-(--safe-area-left,0px)',
                'bg-surface-container-low dark:bg-surface',
              )}
              data-slot="app-root"
              data-app-version={packageJson.version}
            >
              {isSectionWindow ? (
                <SectionHeader section={windowSection} className="shrink-0" />
              ) : (
                <>
                  {!isMobileApp && <Header className="shrink-0" />}
                  <NoticeOverlay />
                </>
              )}
              <BlockTasks />
              {!isSectionWindow &&
                hasPermissions(['system:read', 'settings:read']) && (
                  <TunNoticeBridge />
                )}

              <MobileTabSwipe container={floatingBoundary}>
                <div
                  className="relative flex min-h-0 flex-1 flex-col"
                  data-slot="app-content-container"
                >
                  {!isMobile && !isSectionWindow && (
                    <div
                      className={cn(
                        'flex shrink-0 items-center gap-2',
                        'h-[calc(3rem+var(--safe-area-top,0px))] pt-(--safe-area-top,0px)',
                        // The colour runs under a side cutout; the content
                        // stays clear of it.
                        '-mr-(--safe-area-right,0px) -ml-(--safe-area-left,0px)',
                        'pr-[calc(0.75rem+var(--safe-area-right,0px))]',
                        'pl-[calc(0.75rem+var(--safe-area-left,0px))]',
                        'dark:bg-on-primary bg-primary-container',
                        'text-on-secondary-container',
                      )}
                      data-slot="app-navbar"
                    >
                      <DefaultNavbar />

                      {isMobileApp && (
                        <div className="ml-auto">
                          <AppActions />
                        </div>
                      )}
                    </div>
                  )}

                  <div
                    ref={setFloatingBoundary}
                    className={cn(
                      'relative flex min-h-0 flex-1 flex-col',
                      // The navbar above already covers the status bar.
                      !isMobile && '[--safe-area-top:0px]',
                    )}
                    data-slot="app-floating-boundary"
                  >
                    <FloatingBoundaryProvider boundary={floatingBoundary}>
                      <AppContent hasMobileInsets={isMobile || isMobileApp} />
                    </FloatingBoundaryProvider>
                  </div>

                  {isMobile && !isSectionWindow && <MobileNavbarDock />}
                </div>
              </MobileTabSwipe>

              {isMobileApp && <ActivityDrawer />}
            </div>
          </ContextMenuProvider>
        </CoreDownloads>
      </ActivityHydrator>
    </NyanpasuUpdateProvider>
  )
}
