import type { ProfileUrlProbe } from '@nyanpasu/rpc/types'

export type ImportUrlPhase =
  | { type: 'editing' }
  | { type: 'probing' }
  | { type: 'failed'; error: unknown }
  | { type: 'unsupported' }
  | { type: 'ready'; probe: ProfileUrlProbe; importing: boolean }

/** What the import-from-URL dialog shows, from its state and the download's. */
export function importUrlPhase({
  isEditing,
  isFetching,
  data,
  error,
  importing,
}: {
  isEditing: boolean
  isFetching: boolean
  data: ProfileUrlProbe | undefined
  error: unknown
  importing: boolean
}): ImportUrlPhase {
  // The link being typed is not the one downloading.
  if (isEditing) {
    return { type: 'editing' }
  }
  if (data) {
    return data.accepted.length === 0
      ? { type: 'unsupported' }
      : { type: 'ready', probe: data, importing }
  }
  return error != null && !isFetching
    ? { type: 'failed', error }
    : { type: 'probing' }
}
