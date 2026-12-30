import {
  createContext,
  useCallback,
  useContext,
  useRef,
  useState,
  type PropsWithChildren,
} from 'react'
import type { ProfileId } from '@nyanpasu/rpc/types'
import ImportUrlDialog, { type ImportUrlRequest } from './import-url-dialog'

type ImportUrl = (request: ImportUrlRequest) => Promise<ProfileId | null>

type Entry = {
  id: number
  request: ImportUrlRequest
  resolve: (uid: ProfileId | null) => void
}

const ImportUrlContext = createContext<ImportUrl | null>(null)

/**
 * Hosts the one import-from-URL dialog every entry shares: the quick import,
 * the create dialog and deep links. Requests queue: the dialog shows the first,
 * and the next one opens once it has closed.
 */
export function ImportUrlProvider({ children }: PropsWithChildren) {
  // The first entry is the one shown, also while the dialog closes.
  const [{ queue, open }, setState] = useState<{
    queue: Entry[]
    open: boolean
  }>({ queue: [], open: false })
  const lastId = useRef(0)

  const nextId = useCallback(() => ++lastId.current, [])

  const importUrl = useCallback<ImportUrl>(
    (request) =>
      new Promise((resolve) => {
        const entry = { id: nextId(), request, resolve }

        setState((state) => ({
          queue: [...state.queue, entry],
          open: state.open || state.queue.length === 0,
        }))
      }),
    [nextId],
  )

  const handleClose = (id: number, uid: ProfileId | null) => {
    queue.find((entry) => entry.id === id)?.resolve(uid)

    setState((state) =>
      state.queue[0]?.id === id ? { ...state, open: false } : state,
    )
  }

  const handleExitComplete = () => {
    setState((state) => {
      if (state.open) {
        return state
      }

      const queue = state.queue.slice(1)
      return { queue, open: queue.length > 0 }
    })
  }

  return (
    <ImportUrlContext.Provider value={importUrl}>
      {children}

      <ImportUrlDialog
        open={open}
        entry={queue[0]}
        nextAttempt={nextId}
        onClose={handleClose}
        onExitComplete={handleExitComplete}
      />
    </ImportUrlContext.Provider>
  )
}

/** Opens the import-from-URL dialog; resolves with the new profile, or `null`. */
export function useImportUrl() {
  const importUrl = useContext(ImportUrlContext)
  if (!importUrl) {
    throw new Error('useImportUrl must be used within ImportUrlProvider')
  }
  return importUrl
}
