import {
  createContext,
  PropsWithChildren,
  useCallback,
  useContext,
  useMemo,
  useState,
} from 'react'
import type { DnsDraft, DnsValues } from '@/hooks/use-dns-settings'
import { useClashSystemSettings } from '@nyanpasu/query'
import type { DnsFeatures, DnsKey } from '@nyanpasu/rpc/types'
import { dirtyDnsPages, type DnsPage } from './dns-pages'
import {
  duplicateRowIds,
  entriesFromRows,
  rowsFromEntries,
  type MappingRow,
} from './mapping-rows'

/** The settings edited as rows of `key: value`. */
export type DnsMapping = 'hosts' | 'nameserver-policy'

type DnsDraftContextValue = {
  draft: DnsDraft
  features: DnsFeatures
  /** Whether the draft differs from the saved settings. */
  dirty: boolean
  /** Whether a mapping repeats a name, so the draft cannot be saved as is. */
  invalid: boolean
  /** The subpages whose settings differ from the saved ones. */
  dirtyPages: DnsPage[]
  saving: boolean
  updateDns: (patch: Partial<DnsValues>) => void
  mappings: Record<DnsMapping, MappingRow[]>
  setMapping: (mapping: DnsMapping, rows: MappingRow[]) => void
  replaceDraft: (draft: DnsDraft) => void
  discard: () => void
  save: () => Promise<void>
  /** Whether the selected core reads `key`. */
  reads: (key: DnsKey) => boolean
}

const isSame = (a: unknown, b: unknown) =>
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

  // The rows as typed, which say more than the draft's mappings can.
  const [typed, setTyped] = useState<Partial<Record<DnsMapping, MappingRow[]>>>(
    {},
  )

  const mappings = useMemo(() => {
    // Typed rows count only while the draft still holds what they amount to.
    const rowsOf = (mapping: DnsMapping) => {
      const entries =
        mapping === 'hosts' ? draft.hosts : draft.dns['nameserver-policy']
      const rows = typed[mapping]

      return rows && isSame(entriesFromRows(rows), entries)
        ? rows
        : rowsFromEntries(entries)
    }

    return {
      hosts: rowsOf('hosts'),
      'nameserver-policy': rowsOf('nameserver-policy'),
    }
  }, [draft, typed])

  const invalid = Object.values(mappings).some(
    (rows) => duplicateRowIds(rows).size > 0,
  )

  // A repeated name can amount to the saved mapping, and is still an edit.
  const dirty = useMemo(
    () => invalid || !isSame(draft, saved),
    [invalid, draft, saved],
  )

  const dirtyPages = useMemo(() => dirtyDnsPages(draft, saved), [draft, saved])

  const updateDns = useCallback(
    (patch: Partial<DnsValues>) =>
      setEdits((current) => {
        const base = current ?? saved

        return { ...base, dns: { ...base.dns, ...patch } }
      }),
    [saved],
  )

  const setMapping = useCallback(
    (mapping: DnsMapping, rows: MappingRow[]) => {
      const entries = entriesFromRows(rows)

      setTyped((current) => ({ ...current, [mapping]: rows }))
      setEdits((current) => {
        const base = current ?? saved

        return mapping === 'hosts'
          ? { ...base, hosts: entries }
          : { ...base, dns: { ...base.dns, 'nameserver-policy': entries } }
      })
    },
    [saved],
  )

  const discard = useCallback(() => {
    setEdits(null)
    setTyped({})
  }, [])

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
      invalid,
      dirtyPages,
      saving: upsert.isPending,
      updateDns,
      mappings,
      setMapping,
      replaceDraft: setEdits,
      discard,
      save,
      reads,
    }),
    [
      draft,
      features,
      dirty,
      invalid,
      dirtyPages,
      upsert.isPending,
      updateDns,
      mappings,
      setMapping,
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
