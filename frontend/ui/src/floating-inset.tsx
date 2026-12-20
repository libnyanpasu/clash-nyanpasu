import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from 'react'

/** Canonical stacking order for viewport-level floating chrome and feedback. */
export const FLOATING_LAYER_Z = {
  bar: 30,
  fab: 35,
  dock: 40,
  toast: 50,
} as const

/** Default vertical clearance (px) kept above each floating obstacle tier. */
export const FLOATING_LAYER_GAPS = {
  bar: 12,
  dock: 12,
  fab: 12,
  toast: 12,
} as const

export type FloatingObstacleTier = 'bar' | 'dock' | 'fab'
export type FloatingConsumerTier = 'dock' | 'fab' | 'toast'

export interface FloatingObstacleOptions {
  /** Whether the obstacle currently occupies space (defaults to `true`). */
  active?: boolean
  /** Structural tier determining which higher layers must clear it. */
  tier?: FloatingObstacleTier
  /** Extra vertical gap (px) kept above this obstacle's top edge. */
  gap?: number
}

export interface FloatingObstacleRecord {
  id: string
  tier: FloatingObstacleTier
  /** Occupied distance from the viewport bottom edge (`innerHeight - rect.top`). */
  occupiedBottomPx: number
  /** Extra vertical gap (px) kept above this obstacle. */
  gap: number
}

interface FloatingInsetActions {
  register: (record: FloatingObstacleRecord) => void
  unregister: (id: string) => void
}

interface FloatingInsetState {
  obstacles: readonly FloatingObstacleRecord[]
  isCompactViewport: boolean
}

const COMPACT_BREAKPOINT_PX = 640

const FloatingInsetActionsContext = createContext<FloatingInsetActions | null>(
  null,
)
const FloatingInsetStateContext = createContext<FloatingInsetState | null>(null)

function sameRecord(
  a: FloatingObstacleRecord | undefined,
  b: FloatingObstacleRecord,
): boolean {
  return (
    a !== undefined &&
    a.tier === b.tier &&
    a.gap === b.gap &&
    Math.abs(a.occupiedBottomPx - b.occupiedBottomPx) < 0.5
  )
}

/**
 * Tracks active viewport-level bottom floating elements (`bar`, `dock`, `fab`)
 * so higher layers like `Toast` automatically elevate above whatever is
 * currently mounted and visible — even when docks wrap or resize.
 */
export function FloatingInsetProvider({ children }: { children: ReactNode }) {
  const [obstacles, setObstacles] = useState<readonly FloatingObstacleRecord[]>(
    [],
  )
  const [isCompactViewport, setIsCompactViewport] = useState<boolean>(() =>
    typeof window !== 'undefined'
      ? window.innerWidth < COMPACT_BREAKPOINT_PX
      : false,
  )
  const registryRef = useRef(new Map<string, FloatingObstacleRecord>())

  useEffect(() => {
    if (typeof window === 'undefined') return
    const handleResize = () => {
      setIsCompactViewport(window.innerWidth < COMPACT_BREAKPOINT_PX)
    }
    handleResize()
    window.addEventListener('resize', handleResize)
    return () => window.removeEventListener('resize', handleResize)
  }, [])

  const commit = useCallback(() => {
    setObstacles(Array.from(registryRef.current.values()))
  }, [])

  const register = useCallback(
    (record: FloatingObstacleRecord) => {
      const existing = registryRef.current.get(record.id)
      if (sameRecord(existing, record)) return
      registryRef.current.set(record.id, record)
      commit()
    },
    [commit],
  )

  const unregister = useCallback(
    (id: string) => {
      if (!registryRef.current.delete(id)) return
      commit()
    },
    [commit],
  )

  const actions = useMemo<FloatingInsetActions>(
    () => ({
      register,
      unregister,
    }),
    [register, unregister],
  )

  const state = useMemo<FloatingInsetState>(
    () => ({
      obstacles,
      isCompactViewport,
    }),
    [obstacles, isCompactViewport],
  )

  return (
    <FloatingInsetActionsContext.Provider value={actions}>
      <FloatingInsetStateContext.Provider value={state}>
        {children}
      </FloatingInsetStateContext.Provider>
    </FloatingInsetActionsContext.Provider>
  )
}

/**
 * Registers a viewport-fixed bottom element so higher floating layers
 * (e.g. `Toast`) automatically clear its live measured height.
 *
 * Safe no-op when rendered outside `FloatingInsetProvider`.
 */
export function useFloatingObstacle(
  id: string,
  ref: RefObject<HTMLElement | null>,
  options: FloatingObstacleOptions = {},
): void {
  const actions = useContext(FloatingInsetActionsContext)
  const active = options.active ?? true
  const tier = options.tier ?? 'dock'
  const gap = options.gap ?? FLOATING_LAYER_GAPS[tier]

  useEffect(() => {
    if (!actions) return
    if (!active) {
      actions.unregister(id)
      return
    }

    const element = ref.current
    if (!element) {
      actions.unregister(id)
      return
    }

    let rafId: number | null = null

    const measure = () => {
      rafId = null
      const el = ref.current
      if (!el || !el.isConnected) {
        actions.unregister(id)
        return
      }
      const rect = el.getBoundingClientRect()
      const occupiedBottomPx =
        rect.height > 0 && rect.bottom > 0
          ? Math.max(0, Math.round(window.innerHeight - rect.top))
          : 0

      if (occupiedBottomPx <= 0) {
        actions.unregister(id)
        return
      }

      actions.register({
        id,
        tier,
        occupiedBottomPx,
        gap,
      })
    }

    const scheduleMeasure = () => {
      if (rafId !== null) return
      rafId = window.requestAnimationFrame(measure)
    }

    measure()

    const observer =
      typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(scheduleMeasure)
        : null
    observer?.observe(element)
    window.addEventListener('resize', scheduleMeasure)

    return () => {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId)
      }
      observer?.disconnect()
      window.removeEventListener('resize', scheduleMeasure)
      actions.unregister(id)
    }
  }, [actions, id, ref, active, tier, gap])
}

/**
 * Registers a virtual/manual obstacle height (useful for fixed CSS bars or
 * gallery simulations where no DOM ref is needed).
 */
export function useManualFloatingObstacle(
  id: string,
  occupiedBottomPx: number,
  options: FloatingObstacleOptions = {},
): void {
  const actions = useContext(FloatingInsetActionsContext)
  const active = options.active ?? occupiedBottomPx > 0
  const tier = options.tier ?? 'dock'
  const gap = options.gap ?? FLOATING_LAYER_GAPS[tier]

  useEffect(() => {
    if (!actions) return
    if (!active || occupiedBottomPx <= 0) {
      actions.unregister(id)
      return
    }
    actions.register({
      id,
      tier,
      occupiedBottomPx: Math.round(occupiedBottomPx),
      gap,
    })
    return () => {
      actions.unregister(id)
    }
  }, [actions, id, active, occupiedBottomPx, tier, gap])
}

/**
 * Returns the bottom clearance (px) that a floating consumer tier must respect
 * to avoid overlapping currently active lower-tier obstacles.
 */
export function useFloatingBottomInset(consumer: FloatingConsumerTier): {
  insetPx: number
  obstacles: readonly FloatingObstacleRecord[]
} {
  const state = useContext(FloatingInsetStateContext)

  return useMemo(() => {
    if (!state || state.obstacles.length === 0) {
      return { insetPx: 0, obstacles: [] }
    }

    const relevant = state.obstacles.filter((record) => {
      if (consumer === 'dock' || consumer === 'fab') {
        return record.tier === 'bar'
      }
      // Toasts always clear bars and centered docks; only clear corner FABs on
      // compact viewports where a centered toast can collide horizontally.
      if (record.tier === 'fab') {
        return state.isCompactViewport
      }
      return record.tier === 'bar' || record.tier === 'dock'
    })

    let maxInset = 0
    for (const record of relevant) {
      const candidate = record.occupiedBottomPx + record.gap
      if (candidate > maxInset) {
        maxInset = candidate
      }
    }

    return { insetPx: maxInset, obstacles: relevant }
  }, [state, consumer])
}
