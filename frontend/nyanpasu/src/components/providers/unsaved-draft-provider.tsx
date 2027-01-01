import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  useSyncExternalStore,
  type PropsWithChildren,
} from 'react'

type Drafts = {
  dirty: Set<symbol>
  listeners: Set<() => void>
}

const UnsavedDraftContext = createContext<Drafts | null>(null)

/**
 * Knows whether a page of this window holds a draft that was not saved, so
 * that closing the window, or moving the page to another one, can ask first.
 */
export function UnsavedDraftProvider({ children }: PropsWithChildren) {
  const [drafts] = useState<Drafts>(() => ({
    dirty: new Set(),
    listeners: new Set(),
  }))

  return <UnsavedDraftContext value={drafts}>{children}</UnsavedDraftContext>
}

/** Reports a draft while `isDirty`; a page without the provider reports nothing. */
export function useUnsavedDraft(isDirty: boolean) {
  const drafts = useContext(UnsavedDraftContext)

  useEffect(() => {
    if (!isDirty || !drafts) return

    const draft = Symbol('unsaved draft')
    const notify = () => drafts.listeners.forEach((listener) => listener())
    drafts.dirty.add(draft)
    notify()
    return () => {
      drafts.dirty.delete(draft)
      notify()
    }
  }, [drafts, isDirty])
}

/** Whether there is a draft; the caller renders when that changes. */
export function useHasUnsavedDraftState() {
  const drafts = useContext(UnsavedDraftContext)

  const subscribe = useCallback(
    (listener: () => void) => {
      drafts?.listeners.add(listener)
      return () => {
        drafts?.listeners.delete(listener)
      }
    },
    [drafts],
  )

  return useSyncExternalStore(subscribe, () => Boolean(drafts?.dirty.size))
}

/** Reads the drafts when called, so the caller does not render on each edit. */
export function useHasUnsavedDraft() {
  const drafts = useContext(UnsavedDraftContext)

  return useCallback(() => Boolean(drafts?.dirty.size), [drafts])
}
