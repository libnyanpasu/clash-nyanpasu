import type { RouterHistory } from '@tanstack/react-router'

/**
 * The router's navigation, registered by the application entry so utilities can
 * move within the page without importing the router: `main.tsx` imports the
 * route tree, which imports those utilities, and a direct import would be a cycle.
 */
export interface InAppNavigator {
  push: (href: string) => void
  /**
   * Steps back in the app's history, or goes to `fallback` when it has none. The
   * caller has already settled unsaved changes, so no blocker asks again.
   */
  back: (fallback: string) => void
  currentPath: () => string
}

/** Adapts a router's history, whichever kind it uses, to the app's navigator. */
export function routerNavigator(router: {
  history: RouterHistory
  state: { location: { pathname: string } }
}): InAppNavigator {
  return {
    push: (href) => router.history.push(href),
    back: (fallback) => {
      if (router.history.canGoBack())
        router.history.back({ ignoreBlocker: true })
      else router.history.replace(fallback, undefined, { ignoreBlocker: true })
    },
    currentPath: () => router.state.location.pathname,
  }
}

let activeNavigator: InAppNavigator | null = null

/** Installs the router's navigator; the returned function removes it. */
export function registerInAppNavigator(next: InAppNavigator): () => void {
  activeNavigator = next
  return () => {
    if (activeNavigator === next) activeNavigator = null
  }
}

export function getInAppNavigator(): InAppNavigator | null {
  return activeNavigator
}
