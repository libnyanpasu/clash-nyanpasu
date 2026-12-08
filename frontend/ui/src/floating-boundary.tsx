import { createContext, useContext, type ReactNode } from 'react'

export type FloatingBoundary = Element | null | Array<Element | null>

const FloatingBoundaryContext = createContext<FloatingBoundary | undefined>(
  undefined,
)

/**
 * Defines the collision boundary for descendant floating overlays (tooltips,
 * hover cards, popovers, selects, comboboxes, dropdown/context/FAB menus).
 *
 * Mount this around the content region below persistent top chrome (window
 * titlebar and desktop navbar) so content-anchored overlays flip or clamp
 * within the content area instead of covering chrome. Chrome-owned menus such
 * as `Menubar` render outside this boundary and remain exempt.
 */
export function FloatingBoundaryProvider({
  boundary,
  children,
}: {
  boundary: FloatingBoundary | undefined
  children: ReactNode
}) {
  return (
    <FloatingBoundaryContext.Provider value={boundary}>
      {children}
    </FloatingBoundaryContext.Provider>
  )
}

/**
 * Returns the nearest enclosing floating collision boundary, or `undefined`
 * when overlays should collide against the viewport.
 */
export function useFloatingBoundary(): FloatingBoundary | undefined {
  return useContext(FloatingBoundaryContext)
}
