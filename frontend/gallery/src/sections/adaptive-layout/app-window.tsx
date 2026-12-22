import CloseRounded from '~icons/material-symbols/close-rounded'
import CropSquareOutlineRounded from '~icons/material-symbols/crop-square-outline-rounded'
import DashboardRounded from '~icons/material-symbols/dashboard-rounded'
import KeepOutlineRounded from '~icons/material-symbols/keep-outline-rounded'
import MenuRounded from '~icons/material-symbols/menu-rounded'
import NotificationsOutlineRounded from '~icons/material-symbols/notifications-outline-rounded'
import PublicRounded from '~icons/material-symbols/public'
import RemoveRounded from '~icons/material-symbols/remove-rounded'
import SettingsEthernetRounded from '~icons/material-symbols/settings-ethernet-rounded'
import SettingsRounded from '~icons/material-symbols/settings-rounded'
import { motion, useReducedMotion } from 'motion/react'
import type { ReactNode } from 'react'
import {
  AnimatedTabs,
  AnimatedTabsItem,
  glassSurfaceVariants,
  M3E_MOTION,
} from '@nyanpasu/ui'
import { cn } from '@nyanpasu/utils'
import { ConnectionsScreen } from './connections-screen'
import { DashboardScreen } from './dashboard-screen'
import { MoreScreen } from './more-screen'
import { ProxiesScreen } from './proxies-screen'
import { SettingsScreen } from './settings-screen'
import { useSpecimen, type ScreenId } from './specimen-context'

const DESTINATIONS: readonly {
  id: ScreenId
  label: string
  icon: ReactNode
}[] = [
  { id: 'dashboard', label: 'Dashboard', icon: <DashboardRounded /> },
  { id: 'proxies', label: 'Proxies', icon: <PublicRounded /> },
  {
    id: 'connections',
    label: 'Connections',
    icon: <SettingsEthernetRounded />,
  },
  { id: 'settings', label: 'Settings', icon: <SettingsRounded /> },
  { id: 'more', label: 'More', icon: <MenuRounded /> },
]

// The wide navbar lists the app's pages in its own order. The ones this
// specimen does not mock are shown but cannot be opened.
const TOP_NAVBAR: readonly (ScreenId | string)[] = [
  'dashboard',
  'proxies',
  'Profiles',
  'connections',
  'Traffic',
  'Rules',
  'Logs',
  'settings',
  'Providers',
]

const SCREENS: Record<ScreenId, () => ReactNode> = {
  dashboard: DashboardScreen,
  proxies: ProxiesScreen,
  connections: ConnectionsScreen,
  settings: SettingsScreen,
  more: MoreScreen,
}

function TitleBar() {
  const { preset } = useSpecimen()

  const actions = preset?.touch
    ? [NotificationsOutlineRounded]
    : [
        NotificationsOutlineRounded,
        KeepOutlineRounded,
        RemoveRounded,
        CropSquareOutlineRounded,
        CloseRounded,
      ]

  return (
    <div
      data-slot="adaptive-layout-titlebar"
      className="bg-primary-container text-on-primary-container flex h-10 shrink-0 items-center justify-between gap-2 pr-2 pl-5"
    >
      <span className="truncate text-base font-bold">Clash Nyanpasu</span>

      <span aria-hidden className="flex shrink-0">
        {actions.map((Icon, index) => (
          <span key={index} className="grid size-9 place-items-center">
            <Icon className="size-5" />
          </span>
        ))}
      </span>
    </div>
  )
}

function TopNavbar() {
  const { screen, setScreen } = useSpecimen()

  return (
    <nav
      aria-label="Main navigation"
      data-slot="adaptive-layout-top-navbar"
      className="bg-secondary-container flex h-12 shrink-0 items-center px-2"
    >
      <AnimatedTabs
        size="sm"
        className={cn(
          'bg-transparent!',
          '**:data-[slot=animated-tabs-indicator]:bg-primary-fixed-dim',
          'dark:**:data-[slot=animated-tabs-indicator]:bg-primary-container',
        )}
        activeTab={screen}
        onChange={(next) => setScreen(next as ScreenId)}
      >
        {TOP_NAVBAR.map((id) => {
          const destination = DESTINATIONS.find((item) => item.id === id)

          // Not a tab, so arrow keys cannot select it.
          return destination ? (
            <AnimatedTabsItem
              key={id}
              value={id}
              aria-current={screen === id ? 'page' : undefined}
              className={cn(
                'text-on-secondary-container/80 flex-none px-3 text-sm',
                'aria-selected:text-on-primary-fixed dark:aria-selected:text-on-primary-container',
              )}
            >
              {destination.label}
            </AnimatedTabsItem>
          ) : (
            <span
              key={id}
              className="text-on-secondary-container/50 flex items-center px-3 text-sm font-medium"
            >
              {id}
            </span>
          )
        })}
      </AnimatedTabs>
    </nav>
  )
}

/** Mirrors the app's `MobileNavbarDock`, adding the width cap and centering. */
function BottomBar() {
  const { screen, setScreen, barVisible, tier } = useSpecimen()
  const reducedMotion = useReducedMotion()

  if (tier === 'expanded') return null

  return (
    <motion.nav
      aria-label="Main navigation"
      data-slot="adaptive-layout-bottom-bar"
      inert={!barVisible}
      className={cn(
        'absolute inset-x-4 bottom-4 z-20 mx-auto h-16 max-w-110 p-2',
        glassSurfaceVariants(),
      )}
      initial={false}
      animate={{ y: barVisible ? 0 : 88, opacity: barVisible ? 1 : 0 }}
      transition={
        reducedMotion
          ? M3E_MOTION.instant
          : {
              y: M3E_MOTION.expressive.defaultSpatial,
              opacity: M3E_MOTION.expressive.defaultEffects,
            }
      }
    >
      <AnimatedTabs
        className={cn(
          'h-full w-full bg-transparent!',
          '**:data-[slot=animated-tabs-indicator]:bg-primary-container',
          '[&_[data-slot=animated-tabs-item]_svg]:size-6',
        )}
        activeTab={screen}
        onChange={(next) => setScreen(next as ScreenId)}
      >
        {DESTINATIONS.map((destination) => (
          <AnimatedTabsItem
            key={destination.id}
            value={destination.id}
            aria-label={destination.label}
            aria-current={screen === destination.id ? 'page' : undefined}
            className="text-on-secondary-container/80 aria-selected:text-on-primary-container"
          >
            {destination.icon}
          </AnimatedTabsItem>
        ))}
      </AnimatedTabs>
    </motion.nav>
  )
}

export function AppWindow() {
  const { width, height, tier, screen, presetId, showHinge } = useSpecimen()
  const Screen = SCREENS[screen]

  return (
    <div
      data-slot="adaptive-layout-window"
      data-tier={tier}
      className={cn(
        'relative flex shrink-0 flex-col overflow-clip',
        'bg-surface-container-low dark:bg-surface text-on-surface',
        'rounded-large ring-outline-variant ring-1',
      )}
      style={{ width, height }}
    >
      <TitleBar />

      {tier === 'expanded' && <TopNavbar />}

      <div data-slot="adaptive-layout-screen" className="min-h-0 flex-1">
        <Screen />
      </div>

      <BottomBar />

      {presetId === 'foldable' && showHinge && (
        <div
          aria-hidden
          data-slot="adaptive-layout-hinge"
          className="bg-tertiary/20 border-tertiary pointer-events-none absolute inset-y-0 left-1/2 z-30 w-6 -translate-x-1/2 border-x border-dashed"
        />
      )}
    </div>
  )
}
