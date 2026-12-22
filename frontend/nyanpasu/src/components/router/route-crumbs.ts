import { useIsCompact, useIsMobile } from '@nyanpasu/hooks'
import { useMatches } from '@tanstack/react-router'

export type CrumbMatch = {
  params: Record<string, string>
  search: Record<string, unknown>
}

/**
 * A route the crumb chain navigates to. A string keeps this type independent
 * of the route tree, which the crumb augmentation is part of; link call sites
 * check the static targets.
 */
export type CrumbTarget = {
  to: string
  params?: Record<string, string>
}

export type RouteCrumb = {
  /** Lazy and localized, so a locale change does not recreate the route. */
  title: (match: CrumbMatch) => string
  /** The route is a navigation hub whose sidebar stays visible on desktop. */
  hub?: true
  /**
   * From 600px up, not only on desktop, what the hub offers stays on its pages:
   * a list beside them, or a control on them.
   */
  medium?: true
  /** The semantic parent when the nearest crumb is not the navigation parent. */
  parent?: (match: CrumbMatch) => CrumbTarget
}

declare module '@tanstack/react-router' {
  interface StaticDataRouteOption {
    crumb?: RouteCrumb
  }
}

export type ResolvedCrumb = {
  crumb: RouteCrumb
  params: Record<string, string>
  search: Record<string, unknown>
  fullPath: string
}

export type ResolvedCrumbTarget = CrumbTarget & {
  hub: boolean
  medium: boolean
  title: string
}

/** The matches that declare a crumb, outermost first. */
export const useRouteCrumbs = () =>
  useMatches({
    select: (matches): ResolvedCrumb[] =>
      matches.flatMap((match) => {
        const crumb = match.staticData.crumb

        return crumb
          ? [
              {
                crumb,
                params: match.params,
                search: match.search,
                fullPath: match.fullPath,
              },
            ]
          : []
      }),
  })

const normalizePath = (path: string) =>
  path.length > 1 ? path.replace(/\/$/, '') : path

/**
 * The semantic parent of the leaf crumb: its explicit `parent`, or else the
 * nearest earlier crumb. The target is the match's own URL, so it includes
 * the dynamic parameters.
 */
export function resolveCrumbParent(
  crumbs: ResolvedCrumb[],
): ResolvedCrumbTarget | undefined {
  const leaf = crumbs.at(-1)

  if (!leaf) {
    return undefined
  }

  const override = leaf.crumb.parent?.({
    params: leaf.params,
    search: leaf.search,
  })

  if (override) {
    const target = crumbs.find(
      (crumb) => normalizePath(crumb.fullPath) === normalizePath(override.to),
    )
    const params = override.params ?? target?.params ?? {}
    const search = target?.search ?? leaf.search

    return {
      ...override,
      params,
      hub: Boolean(target?.crumb.hub),
      medium: Boolean(target?.crumb.medium),
      title: target?.crumb.title({ params, search }) ?? '',
    }
  }

  const parent = crumbs.at(-2)

  if (!parent) {
    return undefined
  }

  return {
    to: parent.fullPath,
    params: parent.params,
    hub: Boolean(parent.crumb.hub),
    medium: Boolean(parent.crumb.medium),
    title: parent.crumb.title({ params: parent.params, search: parent.search }),
  }
}

/** Tells whether a hub's choices show with its pages at this width. */
const useHubVisibility = () => {
  const isCompact = useIsCompact()
  const isMobile = useIsMobile()

  return ({ hub, medium }: { hub?: boolean; medium?: boolean }) =>
    Boolean(hub) && !(medium ? isCompact : isMobile)
}

/** Whether `path` is a hub the current page already shows the choices of. */
export const useIsHubOnScreen = (path: string | undefined) => {
  const crumbs = useRouteCrumbs()
  const isVisible = useHubVisibility()

  return (
    path !== undefined &&
    crumbs.some(
      ({ crumb, fullPath }) =>
        normalizePath(fullPath) === normalizePath(path) && isVisible(crumb),
    )
  )
}

/**
 * The crumb parent, with `onScreen` set when it is a hub whose choices show
 * with the page, which then needs no way back to it.
 */
export const useCrumbParent = () => {
  const crumbs = useRouteCrumbs()
  const isVisible = useHubVisibility()

  const parent = resolveCrumbParent(crumbs)

  return parent && { ...parent, onScreen: isVisible(parent) }
}

export const useLeafCrumb = () => useRouteCrumbs().at(-1)
