import Apps from '~icons/material-symbols/apps'
import ArrowOutwardRounded from '~icons/material-symbols/arrow-outward-rounded'
import DashboardRounded from '~icons/material-symbols/dashboard-rounded'
import DesignServicesRounded from '~icons/material-symbols/design-services-rounded'
import GridViewOutlineRounded from '~icons/material-symbols/grid-view-outline-rounded'
import MenuRounded from '~icons/material-symbols/menu-rounded'
import Public from '~icons/material-symbols/public'
import SchemaRounded from '~icons/material-symbols/schema-rounded'
import SettingsEthernetRounded from '~icons/material-symbols/settings-ethernet-rounded'
import SettingsRounded from '~icons/material-symbols/settings-rounded'
import TerminalRounded from '~icons/material-symbols/terminal-rounded'
import { ComponentProps, ReactElement, ReactNode, useMemo, useRef } from 'react'
import AnimatedTabs, { AnimatedTabsItem } from '@nyanpasu/ui/animated-tabs'
import { BadgeDot } from '@nyanpasu/ui/badge'
import { useFloatingObstacle } from '@nyanpasu/ui/floating-inset'
import {
  useActivityAttention,
  useRunningTasks,
} from '@/components/activity/activity-entry'
import {
  RegisterContextMenu,
  RegisterContextMenuContent,
  RegisterContextMenuTrigger,
} from '@/components/providers/context-menu-provider'
import { useSectionWindows } from '@/components/providers/section-windows-provider'
import { useCrumbParent } from '@/components/router/route-crumbs'
import { useHeldTab } from '@/components/router/tab-swipe'
import { m } from '@/paraglide/messages'
import type { FileRoutesByTo } from '@/route-tree.gen'
import { sectionOfPath, sectionOpenMode } from '@/utils/sections'
import { useMatchesPlatform } from '@nyanpasu/platform/react'
import { useClashProxies } from '@nyanpasu/query'
import { glassSurfaceVariants } from '@nyanpasu/ui'
import { cn } from '@nyanpasu/utils'
import {
  Link,
  useRouterState,
  type LinkComponentProps,
  type RegisteredRouter,
} from '@tanstack/react-router'
import { MORE_SECTIONS } from './more-destinations'
import { SectionMenuItems } from './section-menu-items'

/** The badge marks a page that a click opens in a window of its own. */
function NavbarIcon({
  opensInWindow,
  children,
}: {
  opensInWindow: boolean
  children: ReactNode
}) {
  return (
    <span className="relative inline-flex" data-slot="navbar-icon">
      {children}

      {opensInWindow && (
        <span
          className={cn(
            'absolute -right-1 -bottom-1 size-3.25 rounded-full',
            'flex items-center justify-center',
            'bg-primary text-on-primary',
          )}
          data-slot="navbar-icon-window-badge"
          aria-hidden
        >
          <ArrowOutwardRounded className="size-2.5!" />
        </span>
      )}
    </span>
  )
}

function matchesPathPrefix(pathname: string, prefix: string): boolean {
  const normalized = prefix.length > 1 ? prefix.replace(/\/$/, '') : prefix
  if (normalized === '/') return true
  return pathname === normalized || pathname.startsWith(`${normalized}/`)
}

function NavbarButton<
  const TFrom extends string = string,
  const TTo extends string | undefined = undefined,
  const TMaskFrom extends string = TFrom,
  const TMaskTo extends string = '',
>({
  section,
  icon,
  children,
  ...props
}: LinkComponentProps<'a', RegisteredRouter, TFrom, TTo, TMaskFrom, TMaskTo> & {
  // Keeps the button active on every subpage of this route, not only the
  // subpage the link opens.
  section?: keyof FileRoutesByTo | (keyof FileRoutesByTo)[]
  icon: ReactNode
  children?: ReactNode
}) {
  const sectionWindows = useSectionWindows()
  const toPath = String(props.to)
  const page = sectionOfPath(toPath)
  const heldTab = useHeldTab()

  const linkProps = props as LinkComponentProps<
    'a',
    RegisteredRouter,
    TFrom,
    TTo,
    TMaskFrom,
    TMaskTo
  >

  // Subscribe to a primitive boolean so inactive buttons bail out in the store
  // selector instead of re-rendering all 9 tabs on every route switch.
  const matches = useRouterState({
    select: (state) => {
      const { pathname } = state.location
      if (!toPath.includes('$') && matchesPathPrefix(pathname, toPath)) {
        return true
      }
      if (!section) {
        return false
      }
      return Array.isArray(section)
        ? section.some((target) => matchesPathPrefix(pathname, target))
        : matchesPathPrefix(pathname, section)
    },
  })
  // The swipe that has brought another tab's page may still be given up.
  const isActive = heldTab === undefined ? matches : heldTab === props.to

  if (page && sectionWindows?.detached.includes(page)) return null

  const opensInWindow =
    page !== null &&
    sectionWindows !== null &&
    sectionOpenMode(sectionWindows.settings, page) === 'window'

  const button = (
    <AnimatedTabsItem
      className={cn(
        'text-on-secondary-container/80 hover:text-on-secondary-container data-[active=true]:text-on-primary-container md:min-w-max md:flex-none [&_svg]:size-5',
      )}
      data-active={String(isActive)}
      data-slot="animated-tabs-item"
      isActive={isActive}
      asChild
    >
      <Link {...linkProps}>
        <NavbarIcon opensInWindow={opensInWindow}>{icon}</NavbarIcon>
        {children}
      </Link>
    </AnimatedTabsItem>
  )

  if (!page || !sectionWindows) return button

  return (
    <RegisterContextMenu>
      <RegisterContextMenuTrigger asChild>{button}</RegisterContextMenuTrigger>

      <RegisterContextMenuContent>
        {() => <SectionMenuItems section={page} />}
      </RegisterContextMenuContent>
    </RegisterContextMenu>
  )
}

const NavbarLabel = ({ className, ...props }: ComponentProps<'span'>) => {
  return (
    <span
      className={cn('text-sm font-medium text-nowrap', className)}
      data-slot="navbar-label"
      {...props}
    />
  )
}

// The proxies query changes with every delay result, so it is read here
// rather than in the navbar: only this button renders on such a change, and
// the memoized element skips even that unless the first group changes.
// The explicit return type keeps the route tree, which imports this module,
// from depending on the inferred type of the memoized element.
const ProxiesNavbarButton = (): ReactElement => {
  const {
    proxies: { data: proxies },
  } = useClashProxies()

  const fristGroup = proxies?.groups[0]?.name

  return useMemo(
    () =>
      fristGroup ? (
        <NavbarButton
          to="/main/proxies/group/$name"
          params={{ name: fristGroup }}
          section="/main/proxies"
          icon={<Public />}
        >
          <NavbarLabel>{m.navbar_label_proxies()}</NavbarLabel>
        </NavbarButton>
      ) : (
        <NavbarButton to="/main/proxies" icon={<Public />}>
          <NavbarLabel>{m.navbar_label_proxies()}</NavbarLabel>
        </NavbarButton>
      ),
    [fristGroup],
  )
}

export const DefaultNavbar = () => {
  const isMobileApp = useMatchesPlatform('mobile')

  return (
    <AnimatedTabs
      className={cn(
        'bg-transparent!',
        // The app actions share this row in the mobile app, so a landscape
        // phone only has room for the icons.
        isMobileApp && 'max-xl:**:data-[slot=navbar-label]:sr-only',
        '**:data-[slot=animated-tabs-indicator]:bg-primary-fixed-dim',
        '**:data-[slot=animated-tabs-indicator]:dark:bg-primary-container',
      )}
      data-slot="app-navbar"
      variant="pill"
      size="sm"
    >
      <NavbarButton to="/main/dashboard" icon={<DashboardRounded />}>
        <NavbarLabel>{m.navbar_label_dashboard()}</NavbarLabel>
      </NavbarButton>

      <ProxiesNavbarButton />

      <NavbarButton
        to="/main/profiles/$type"
        params={{
          type: 'profile',
        }}
        section="/main/profiles"
        icon={<GridViewOutlineRounded />}
      >
        <NavbarLabel>{m.navbar_label_profiles()}</NavbarLabel>
      </NavbarButton>

      <NavbarButton
        to="/main/connections/list"
        section="/main/connections"
        icon={<SettingsEthernetRounded />}
      >
        <NavbarLabel>{m.navbar_label_connections()}</NavbarLabel>
      </NavbarButton>

      <NavbarButton
        to="/main/topology/overview"
        section="/main/topology"
        icon={<SchemaRounded />}
      >
        <NavbarLabel>{m.topology_title()}</NavbarLabel>
      </NavbarButton>

      <NavbarButton
        to="/main/rules/list"
        section="/main/rules"
        icon={<DesignServicesRounded />}
      >
        <NavbarLabel>{m.navbar_label_rules()}</NavbarLabel>
      </NavbarButton>

      <NavbarButton
        to="/main/logs/list"
        section="/main/logs"
        icon={<TerminalRounded />}
      >
        <NavbarLabel>{m.navbar_label_logs()}</NavbarLabel>
      </NavbarButton>

      <NavbarButton
        to="/main/settings/system/proxy"
        section="/main/settings"
        icon={<SettingsRounded />}
      >
        <NavbarLabel>{m.navbar_label_settings()}</NavbarLabel>
      </NavbarButton>

      <NavbarButton to="/main/providers" icon={<Apps />}>
        <NavbarLabel>{m.navbar_label_providers()}</NavbarLabel>
      </NavbarButton>
    </AnimatedTabs>
  )
}

// The mobile app reaches activity through the More page, so its button carries
// the unread mark.
const MoreNavbarButton = () => {
  const { count, unread } = useActivityAttention()
  const running = useRunningTasks()
  const hasAttention = count > 0 || unread

  return (
    <NavbarButton
      to="/main/more"
      section={MORE_SECTIONS}
      aria-label={m.navbar_label_more()}
      aria-description={
        hasAttention
          ? m.activity_entry({ attention: count, running: running.length })
          : undefined
      }
      icon={
        <span className="relative" data-slot="navbar-more-icon">
          <MenuRounded />

          {hasAttention && (
            <BadgeDot
              variant="primary"
              className="absolute -top-0.5 -right-0.5"
            />
          )}
        </span>
      }
    />
  )
}

export const MobileNavbar = () => {
  const isMobileApp = useMatchesPlatform('mobile')

  return (
    <AnimatedTabs
      className={cn(
        'h-full w-full bg-transparent!',
        '**:data-[slot=animated-tabs-indicator]:bg-primary-container',
        '[&_[data-slot=animated-tabs-item]_svg]:size-6',
      )}
      variant="pill"
    >
      <NavbarButton
        to="/main/dashboard"
        aria-label={m.navbar_label_dashboard()}
        icon={<DashboardRounded />}
      />

      <NavbarButton
        to="/main/proxies"
        aria-label={m.navbar_label_proxies()}
        icon={<Public />}
      />

      <NavbarButton
        to="/main/connections"
        aria-label={m.navbar_label_connections()}
        icon={<SettingsEthernetRounded />}
      />

      <NavbarButton
        to="/main/settings"
        aria-label={m.navbar_label_settings()}
        icon={<SettingsRounded />}
      />

      {isMobileApp ? (
        <MoreNavbarButton />
      ) : (
        <NavbarButton
          to="/main/more"
          section={MORE_SECTIONS}
          aria-label={m.navbar_label_more()}
          icon={<MenuRounded />}
        />
      )}
    </AnimatedTabs>
  )
}

/**
 * The floating narrow-window navbar. A subpage has a way back to its parent,
 * so the navbar slides away there and leaves the bottom of the window to the
 * page's own controls. A page beside its hub's sidebar is not such a subpage.
 */
export const MobileNavbarDock = () => {
  const parent = useCrumbParent()
  const isSubpage = parent !== undefined && !parent.onScreen
  const dockRef = useRef<HTMLDivElement>(null)

  useFloatingObstacle('mobile-navbar-dock', dockRef, {
    active: !isSubpage,
    tier: 'bar',
    gap: 12,
  })

  return (
    <div
      ref={dockRef}
      className={cn(
        'absolute inset-x-4 bottom-[calc(1rem+var(--safe-area-bottom,0px))] z-40',
        'mx-auto h-16 max-w-110 p-2',
        glassSurfaceVariants(),
        'transition-[translate,opacity] duration-300 ease-out motion-reduce:transition-none',
        'data-hidden:translate-y-[calc(100%+1rem+var(--safe-area-bottom,0px))] data-hidden:opacity-0',
      )}
      data-slot="app-navbar-mobile"
      // Kept mounted so it slides away and back.
      data-hidden={isSubpage ? '' : undefined}
      inert={isSubpage}
    >
      <MobileNavbar />
    </div>
  )
}
