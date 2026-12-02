import { useSyncExternalStore } from 'react'
import { getDebugBuildEnv, type DebugBuildEnv } from './debug-build-env'

export const DEBUG_PAGE_UNLOCKED_STORAGE_KEY = 'nyanpasu_debug_page_unlocked'
export const DEBUG_UNLOCK_TAP_COUNT = 5
export const DEBUG_UNLOCK_TAP_WINDOW_MS = 1500

export interface TapSequenceState {
  count: number
  lastTapAt: number | null
}

const listeners = new Set<() => void>()

const notify = () => {
  for (const listener of listeners) {
    listener()
  }
}

export function isDebugVisibleByDefault(
  env: DebugBuildEnv = getDebugBuildEnv(),
): boolean {
  return env.isDev || env.isNightly
}

export function readDebugPageUnlocked(): boolean {
  if (typeof window === 'undefined') {
    return false
  }

  try {
    return (
      window.localStorage.getItem(DEBUG_PAGE_UNLOCKED_STORAGE_KEY) === 'true'
    )
  } catch {
    return false
  }
}

export function isDebugPageVisible(
  env: DebugBuildEnv = getDebugBuildEnv(),
): boolean {
  return isDebugVisibleByDefault(env) || readDebugPageUnlocked()
}

export function unlockDebugPage(): void {
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(DEBUG_PAGE_UNLOCKED_STORAGE_KEY, 'true')
    } catch {
      // Ignore storage write errors (e.g. private browsing quota).
    }
  }

  notify()
}

export function hideDebugPage(): void {
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.removeItem(DEBUG_PAGE_UNLOCKED_STORAGE_KEY)
    } catch {
      // Ignore storage removal errors.
    }
  }

  notify()
}

export function advanceDebugUnlockTap(
  state: TapSequenceState,
  now: number,
): { next: TapSequenceState; unlocked: boolean } {
  const withinWindow =
    state.lastTapAt !== null &&
    now - state.lastTapAt <= DEBUG_UNLOCK_TAP_WINDOW_MS
  const count = withinWindow ? state.count + 1 : 1

  if (count >= DEBUG_UNLOCK_TAP_COUNT) {
    return {
      next: { count: 0, lastTapAt: null },
      unlocked: true,
    }
  }

  return {
    next: { count, lastTapAt: now },
    unlocked: false,
  }
}

const subscribe = (listener: () => void) => {
  listeners.add(listener)

  if (typeof window === 'undefined') {
    return () => {
      listeners.delete(listener)
    }
  }

  const handleStorage = (event: StorageEvent) => {
    if (event.key === null || event.key === DEBUG_PAGE_UNLOCKED_STORAGE_KEY) {
      listener()
    }
  }

  window.addEventListener('storage', handleStorage)

  return () => {
    listeners.delete(listener)
    window.removeEventListener('storage', handleStorage)
  }
}

export function useDebugPageVisibility() {
  const unlocked = useSyncExternalStore(
    subscribe,
    readDebugPageUnlocked,
    () => false,
  )
  const visibleByDefault = isDebugVisibleByDefault()

  return {
    visible: visibleByDefault || unlocked,
    visibleByDefault,
    unlocked,
    unlock: unlockDebugPage,
    hide: hideDebugPage,
  }
}
