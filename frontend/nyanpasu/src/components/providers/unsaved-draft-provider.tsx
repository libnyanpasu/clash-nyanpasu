import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type PropsWithChildren,
} from 'react'

const UnsavedDraftContext = createContext<Set<symbol> | null>(null)

/**
 * Knows whether a page of this window holds a draft that was not saved, so
 * that closing the window, or moving the page to another one, can ask first.
 */
export function UnsavedDraftProvider({ children }: PropsWithChildren) {
  const [drafts] = useState(() => new Set<symbol>())

  return <UnsavedDraftContext value={drafts}>{children}</UnsavedDraftContext>
}

/** Reports a draft while `isDirty`; a page without the provider reports nothing. */
export function useUnsavedDraft(isDirty: boolean) {
  const drafts = useContext(UnsavedDraftContext)

  useEffect(() => {
    if (!isDirty || !drafts) return

    const draft = Symbol('unsaved draft')
    drafts.add(draft)
    return () => {
      drafts.delete(draft)
    }
  }, [drafts, isDirty])
}

/** Reads the drafts when called, so the caller does not render on each edit. */
export function useHasUnsavedDraft() {
  const drafts = useContext(UnsavedDraftContext)

  return useCallback(() => Boolean(drafts?.size), [drafts])
}
