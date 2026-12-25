import type { FileRoutesByTo } from '@/route-tree.gen'
import type { HistoryLocation } from '@tanstack/react-router'

/** The pages of the mobile navbar, in the order of its buttons. */
export const MOBILE_TABS: readonly string[] = [
  '/main/dashboard',
  '/main/proxies',
  '/main/connections',
  '/main/settings',
  '/main/more',
] satisfies (keyof FileRoutesByTo)[]

/**
 * Whether going back leaves the app here: the tabs are its top level, and do not
 * lead back to each other. One that was jumped to still leads back to its origin.
 */
export const isTopLevel = ({
  pathname,
  state,
}: Pick<HistoryLocation, 'pathname' | 'state'>) =>
  state.returnTo === undefined && MOBILE_TABS.includes(pathname)
