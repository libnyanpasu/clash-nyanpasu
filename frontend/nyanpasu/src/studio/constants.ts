import { m } from '@/paraglide/messages'

/** Pages the preview can show, in the application's navigation order. */
export const STUDIO_ROUTES = [
  { path: '/main/dashboard', label: () => m.navbar_label_dashboard() },
  { path: '/main/proxies', label: () => m.navbar_label_proxies() },
  { path: '/main/profiles', label: () => m.navbar_label_profiles() },
  { path: '/main/connections', label: () => m.navbar_label_connections() },
  { path: '/main/topology', label: () => m.topology_title() },
  { path: '/main/rules', label: () => m.navbar_label_rules() },
  { path: '/main/logs', label: () => m.navbar_label_logs() },
  { path: '/main/providers', label: () => m.navbar_label_providers() },
  {
    path: '/main/settings/nyanpasu/interface',
    label: () => m.navbar_label_settings(),
  },
] as const

export type StudioRoute = (typeof STUDIO_ROUTES)[number]['path']

/** Window sizes for the preview frame; `fit` fills the preview area. */
export const PREVIEW_SIZES = {
  fit: null,
  desktop: { width: 1280, height: 800 },
  compact: { width: 960, height: 640 },
  mobile: { width: 390, height: 844 },
} as const

export type PreviewSize = keyof typeof PREVIEW_SIZES

/** Debounce interval before compiling and applying LESS/CSS to the preview. */
export const APPLY_DELAY_MS = 300

export const STARTER_CSS = `/* Edit the Clash Nyanpasu interface with CSS or LESS. */
/* Bare data-slot names work as selectors, for example: */

/*
app-navbar {
  border-radius: 0 0 24px 24px;
}
*/
`
