import {
  createContext,
  useContext,
  useRef,
  type PropsWithChildren,
  type RefObject,
} from 'react'
import type { ConflictPolicy } from '@nyanpasu/rpc/types'
import type { SyncProviderValues } from '../sync/_modules/sync-provider-draft'

/** What the first sync setup form holds before sync is on. */
export type SyncSetupDraft = SyncProviderValues & {
  primaryId?: string
  deviceName: string
  policy: ConflictPolicy
}

const SyncSetupDraftContext =
  createContext<RefObject<SyncSetupDraft | null> | null>(null)

/**
 * Keeps the unfinished setup while the settings layout is mounted, so going
 * back a page does not lose what was typed, the credentials included. It lives
 * in memory only.
 */
export function SyncSetupDraftProvider({ children }: PropsWithChildren) {
  const draft = useRef<SyncSetupDraft>(null)

  return (
    <SyncSetupDraftContext.Provider value={draft}>
      {children}
    </SyncSetupDraftContext.Provider>
  )
}

export const useKeptSyncSetupDraft = () => useContext(SyncSetupDraftContext)
