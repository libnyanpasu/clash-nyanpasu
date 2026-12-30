import {
  createContext,
  PropsWithChildren,
  useCallback,
  useContext,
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

const isSame = (a: DnsDraft, b: DnsDraft) =>
  JSON.stringify(a) === JSON.stringify(b)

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

  // `null` mirrors the saved settings until the user edits them. An edited
  // draft stays, whatever is saved underneath it, until saved or discarded.
  const [edits, setEdits] = useState<DnsDraft | null>(null)

  const draft = edits ?? saved

  if (edits && isSame(edits, saved)) {
    setEdits(null)
  }

  const dirty = useMemo(() => !isSame(draft, saved), [draft, saved])

  const dirtyPages = useMemo(() => dirtyDnsPages(draft, saved), [draft, saved])

  const updateDns = useCallback(
    (patch: Partial<DnsValues>) =>
      setEdits((current) => {
        const base = current ?? saved

        return { ...base, dns: { ...base.dns, ...patch } }
      }),
    [saved],
  )

  const setHosts = useCallback(
    (hosts: Hosts) => setEdits((current) => ({ ...(current ?? saved), hosts })),
    [saved],
  )

  const discard = useCallback(() => setEdits(null), [])

  const save = useCallback(async () => {
    await upsert.mutateAsync({ dns: draft.dns, hosts: draft.hosts })

    // Edits made while the save was in flight are still a draft.
    setEdits((current) => (current === draft ? null : current))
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
      replaceDraft: setEdits,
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
