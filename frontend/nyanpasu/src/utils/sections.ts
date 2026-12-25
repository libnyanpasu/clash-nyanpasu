import { m } from '@/paraglide/messages'
import type {
  NavigationSection,
  SectionOpenBehavior,
  SectionOpenSettings,
} from '@nyanpasu/rpc/types'

/** The pages of the navigation bar, in its order. */
export const NAVIGATION_SECTIONS = [
  'dashboard',
  'proxies',
  'profiles',
  'connections',
  'topology',
  'rules',
  'logs',
  'settings',
  'providers',
] as const satisfies readonly NavigationSection[]

/** Message functions, called at render, so they follow the current locale. */
export const SECTION_LABELS: Record<NavigationSection, () => string> = {
  dashboard: m.navbar_label_dashboard,
  proxies: m.navbar_label_proxies,
  profiles: m.navbar_label_profiles,
  connections: m.navbar_label_connections,
  topology: m.topology_title,
  rules: m.navbar_label_rules,
  logs: m.navbar_label_logs,
  settings: m.navbar_label_settings,
  providers: m.navbar_label_providers,
}

export const DEFAULT_SECTION_OPEN_SETTINGS = {
  global: 'main',
  dashboard: 'inherit',
  proxies: 'inherit',
  profiles: 'inherit',
  connections: 'inherit',
  topology: 'inherit',
  rules: 'inherit',
  logs: 'inherit',
  settings: 'inherit',
  providers: 'inherit',
} satisfies SectionOpenSettings

/** How a page opens, once "follow the global behavior" is resolved. */
export type SectionOpenMode = SectionOpenBehavior | 'window'

export function sectionOpenMode(
  settings: SectionOpenSettings,
  section: NavigationSection,
): SectionOpenMode {
  const complete = { ...DEFAULT_SECTION_OPEN_SETTINGS, ...settings }
  const choice = complete[section]
  return choice === 'inherit' ? complete.global : choice
}

/** The page a path belongs to: `/main/<section>` and what is under it. */
export function sectionOfPath(path: string): NavigationSection | null {
  const name = /^\/main\/([^/?#]+)/.exec(path)?.[1]
  return NAVIGATION_SECTIONS.find((section) => section === name) ?? null
}

export const sectionPath = (section: NavigationSection) =>
  `/main/${section}` as const

/** Where a navigation goes: this window, the page's own, or the main one. */
export type NavigationTarget = 'here' | 'section-window' | 'main-window'

/**
 * Decides where a navigation goes. `windowSection` is the page the current
 * window shows, or null in the main window; `inPlace` names a page the user
 * asked for in this window whatever its default.
 */
export function navigationTarget({
  next,
  current,
  windowSection,
  detached,
  settings,
  inPlace,
}: {
  next: NavigationSection | null
  current: NavigationSection | null
  windowSection: NavigationSection | null
  detached: readonly NavigationSection[]
  settings: SectionOpenSettings
  inPlace: NavigationSection | null
}): NavigationTarget {
  if (next === null || next === windowSection) return 'here'
  if (detached.includes(next)) return 'section-window'

  const isMainWindow = windowSection === null
  if (isMainWindow && (next === current || next === inPlace)) return 'here'

  // The main window keeps at least one page.
  const canDetach = NAVIGATION_SECTIONS.length - detached.length > 1
  if (canDetach && sectionOpenMode(settings, next) === 'window') {
    return 'section-window'
  }

  return isMainWindow ? 'here' : 'main-window'
}
