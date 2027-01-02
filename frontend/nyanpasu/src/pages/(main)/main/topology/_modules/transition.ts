import { useSyncExternalStore } from 'react'

const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)'

const NORMAL_TRANSITION = {
  duration: 0.32,
  ease: [0.2, 0, 0, 1] as const,
}

const REDUCED_TRANSITION = {
  duration: 0,
  ease: [0.2, 0, 0, 1] as const,
}

let mediaQueryList: MediaQueryList | null = null
const listeners = new Set<() => void>()

function getMediaQueryList(): MediaQueryList | null {
  if (
    typeof window === 'undefined' ||
    typeof window.matchMedia !== 'function'
  ) {
    return null
  }
  if (!mediaQueryList) {
    mediaQueryList = window.matchMedia(REDUCED_MOTION_QUERY)
    mediaQueryList.addEventListener('change', () => {
      for (const listener of listeners) {
        listener()
      }
    })
  }
  return mediaQueryList
}

function subscribeReducedMotion(listener: () => void) {
  getMediaQueryList()
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

function getReducedMotionSnapshot() {
  return getMediaQueryList()?.matches ?? false
}

/**
 * The traffic page's transition: the standard easing, and none at all when
 * the system asks for reduced motion. Shares one `matchMedia` listener across
 * all rows instead of registering a listener per row.
 */
export function usePageTransition() {
  const reducedMotion = useSyncExternalStore(
    subscribeReducedMotion,
    getReducedMotionSnapshot,
    () => false,
  )

  return {
    reducedMotion,
    transition: reducedMotion ? REDUCED_TRANSITION : NORMAL_TRANSITION,
  }
}
