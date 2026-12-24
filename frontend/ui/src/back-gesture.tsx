import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  type ReactNode,
} from 'react'

export interface BackGestureLayer {
  /** Follows the finger; `progress` runs from 0 to 1. Absent for overlays that only close (menus). */
  progress?: (progress: number) => void
  /** The gesture was given up: return to rest. */
  cancel?: () => void
  /**
   * The gesture completed. The app has already sent Escape to close the overlay;
   * `handled` tells whether something took it.
   */
  commit?: (handled: boolean) => void
}

export interface BackGestureRegistry {
  /** Returns the matching unregister. */
  register: (layer: BackGestureLayer) => () => void
  /** The latest registered layer which is still open. */
  top: () => BackGestureLayer | undefined
  /** Called when the set of layers changes. */
  subscribe: (listener: () => void) => () => void
}

export function createBackGestureRegistry(): BackGestureRegistry {
  // Entries are wrappers so that unregistering removes exactly one registration.
  let entries: { layer: BackGestureLayer }[] = []
  const listeners = new Set<() => void>()

  const notify = () => listeners.forEach((listener) => listener())

  return {
    register: (layer) => {
      const entry = { layer }
      entries = [...entries, entry]
      notify()

      return () => {
        if (!entries.includes(entry)) return
        entries = entries.filter((other) => other !== entry)
        notify()
      }
    },
    top: () => entries.at(-1)?.layer,
    subscribe: (listener) => {
      listeners.add(listener)

      return () => {
        listeners.delete(listener)
      }
    },
  }
}

const BackGestureContext = createContext<BackGestureRegistry | null>(null)

export function BackGestureProvider({
  registry,
  children,
}: {
  registry: BackGestureRegistry
  children: ReactNode
}) {
  return (
    <BackGestureContext.Provider value={registry}>
      {children}
    </BackGestureContext.Provider>
  )
}

/**
 * Registers an overlay while `active`; without a provider nothing happens.
 * Content which is mounted only while open passes `true`.
 */
export function useBackGestureLayer(active: boolean, layer?: BackGestureLayer) {
  const registry = useContext(BackGestureContext)
  const layerRef = useRef(layer)

  // Callbacks are read through the ref, so a new identity neither re-registers
  // the overlay nor moves it above the ones opened after it.
  useLayoutEffect(() => {
    layerRef.current = layer
  })

  useEffect(() => {
    if (!registry || !active) return

    const current = layerRef.current

    return registry.register({
      progress:
        current?.progress &&
        ((progress) => layerRef.current?.progress?.(progress)),
      cancel: current?.cancel && (() => layerRef.current?.cancel?.()),
      commit:
        current?.commit && ((handled) => layerRef.current?.commit?.(handled)),
    })
  }, [active, registry])
}
