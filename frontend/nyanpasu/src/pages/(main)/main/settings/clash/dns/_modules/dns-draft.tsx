import {
  createContext,
  PropsWithChildren,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react'
import type { DnsDraft, DnsValues, Hosts } from '@/hooks/use-dns-settings'
import { useClashSystemSettings } from '@nyanpasu/query'
import type { DnsFeatures, DnsKey } from '@nyanpasu/rpc/types'
import { dirtyDnsPages, type DnsPage } from './dns-pages'

type DnsDraftContextValue = {
  draft: DnsDraft
  features: DnsFeatures
  /** Whether the draft differs from the saved settings. */
  dirty: boolean
  /** The subpages whose settings differ from the saved ones. */
  dirtyPages: DnsPage[]
  saving: boolean
  updateDns: (patch: Partial<DnsValues>) => void
  setHosts: (hosts: Hosts) => void
  replaceDraft: (draft: DnsDraft) => void
  discard: () => void
  save: () => Promise<void>
  /** Whether the selected core reads `key`. */
  reads: (key: DnsKey) => boolean
}

const DnsDraftContext = createContext<DnsDraftContextValue | null>(null)

export const useDnsDraft = () => {
  const context = useContext(DnsDraftContext)

  if (!context) {
    throw new Error('useDnsDraft must be used within DnsDraftProvider')
  }

  return context
}

/**
 * The DNS page edits `dns` and `hosts` as one draft and saves them together,
 * so a half-edited table never reaches the core.
 */
export function DnsDraftProvider({
  saved,
  features,
  children,
}: PropsWithChildren<{ saved: DnsDraft; features: DnsFeatures }>) {
  const { upsert } = useClashSystemSettings()

  const [draft, setDraft] = useState(saved)

  // A save or another window changed the settings: show what is saved.
  useEffect(() => {
    setDraft(saved)
  }, [saved])

  const dirty = useMemo(
    () => JSON.stringify(draft) !== JSON.stringify(saved),
    [draft, saved],
  )

  const dirtyPages = useMemo(() => dirtyDnsPages(draft, saved), [draft, saved])

  const updateDns = useCallback(
    (patch: Partial<DnsValues>) =>
      setDraft((current) => ({
        ...current,
        dns: { ...current.dns, ...patch },
      })),
    [],
  )

  const setHosts = useCallback(
    (hosts: Hosts) => setDraft((current) => ({ ...current, hosts })),
    [],
  )

  const discard = useCallback(() => setDraft(saved), [saved])

  const save = useCallback(async () => {
    await upsert.mutateAsync({ dns: draft.dns, hosts: draft.hosts })
  }, [upsert, draft])

  const reads = useCallback(
    (key: DnsKey) =>
      features.keys.kind === 'values' && features.keys.value.includes(key),
    [features],
  )

  const value = useMemo(
    () => ({
      draft,
      features,
      dirty,
      dirtyPages,
      saving: upsert.isPending,
      updateDns,
      setHosts,
      replaceDraft: setDraft,
      discard,
      save,
      reads,
    }),
    [
      draft,
      features,
      dirty,
      dirtyPages,
      upsert.isPending,
      updateDns,
      setHosts,
      discard,
      save,
      reads,
    ],
  )

  return (
    <DnsDraftContext.Provider value={value}>
      {children}
    </DnsDraftContext.Provider>
  )
}
