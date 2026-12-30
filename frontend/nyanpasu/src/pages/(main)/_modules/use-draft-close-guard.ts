import { useHasUnsavedDraftState } from '@/components/providers/unsaved-draft-provider'
import { useCloseGuard } from '@/hooks/use-close-guard'
import { m } from '@/paraglide/messages'
import { ask } from '@/utils/notification'
import { useLockFn } from '@nyanpasu/hooks'
import { useSetting } from '@nyanpasu/query'

/**
 * Asks before a close of this window discards a draft, whether it comes from
 * the title bar or from the system. Returns the title bar's `beforeClose`.
 */
function useDraftCloseGuard(losesDraft: boolean) {
  const confirmClose = useLockFn(async () => {
    if (await ask(m.section_window_unsaved_message(), { kind: 'warning' })) {
      await appWindow?.close()
    }
  })
  const appWindow = useCloseGuard(losesDraft, confirmClose)

  return async () => {
    if (!losesDraft) return true
    await confirmClose()
    return false
  }
}

/** A page's own window asks whenever it holds a draft. */
export function useSectionCloseGuard() {
  return useDraftCloseGuard(useHasUnsavedDraftState())
}

/**
 * The main window asks only when closing destroys it: a hidden window keeps its
 * page, and so the draft.
 */
export function useMainCloseGuard() {
  const hasUnsavedDraft = useHasUnsavedDraftState()
  const { value: windowClose } = useSetting('window_close')

  const behavior =
    windowClose?.main === 'inherit' ? windowClose.global : windowClose?.main

  return useDraftCloseGuard(hasUnsavedDraft && behavior !== 'hide')
}
