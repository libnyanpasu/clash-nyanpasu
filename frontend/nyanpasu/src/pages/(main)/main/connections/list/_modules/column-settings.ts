import { useCallback, useMemo } from 'react'
import { useKvStorage } from '@nyanpasu/query'
import {
  functionalUpdate,
  type ColumnOrderState,
  type ColumnVisibilityState,
  type SortingState,
  type Updater,
} from '@tanstack/react-table'

export type ColumnSettings = {
  order: ColumnOrderState
  visibility: ColumnVisibilityState
  sorting: SortingState
}

const DEFAULT_COLUMN_SETTINGS: ColumnSettings = {
  order: [],
  visibility: {},
  sorting: [],
}

const isColumnSort = (value: unknown): value is SortingState[number] =>
  typeof value === 'object' &&
  value !== null &&
  !Array.isArray(value) &&
  typeof (value as { id?: unknown }).id === 'string' &&
  typeof (value as { desc?: unknown }).desc === 'boolean'

/** Coerces whatever the KV store holds into valid column settings. */
export function toColumnSettings(value: unknown): ColumnSettings {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return DEFAULT_COLUMN_SETTINGS
  }

  const stored = value as Partial<Record<keyof ColumnSettings, unknown>>

  const order = Array.isArray(stored.order)
    ? stored.order.filter((id): id is string => typeof id === 'string')
    : DEFAULT_COLUMN_SETTINGS.order

  const visibility: ColumnVisibilityState =
    typeof stored.visibility === 'object' &&
    stored.visibility !== null &&
    !Array.isArray(stored.visibility)
      ? Object.fromEntries(
          Object.entries(stored.visibility).filter(
            (entry): entry is [string, boolean] =>
              typeof entry[1] === 'boolean',
          ),
        )
      : DEFAULT_COLUMN_SETTINGS.visibility

  const sorting = Array.isArray(stored.sorting)
    ? stored.sorting.filter(isColumnSort).map(({ id, desc }) => ({ id, desc }))
    : DEFAULT_COLUMN_SETTINGS.sorting

  return { order, visibility, sorting }
}

// Saved settings outlive the columns they name: ids that are gone are dropped,
// and columns added since follow the saved ones in their default order.
export function resolveColumnOrder(
  saved: readonly string[],
  ids: readonly string[],
): string[] {
  const known = new Set(ids)
  const kept = [...new Set(saved)].filter((id) => known.has(id))
  const placed = new Set(kept)

  return [...kept, ...ids.filter((id) => !placed.has(id))]
}

// Saved sorting outlives removed columns: ids that are gone, or repeated, are dropped.
export function resolveSorting(
  saved: SortingState,
  ids: readonly string[],
): SortingState {
  const known = new Set(ids)
  const seen = new Set<string>()

  return saved.filter(({ id }) => {
    if (!known.has(id) || seen.has(id)) {
      return false
    }

    seen.add(id)
    return true
  })
}

export function useColumnSettings(storageKey: string, ids: readonly string[]) {
  const [settings, setSettings] = useKvStorage<ColumnSettings>(
    storageKey,
    DEFAULT_COLUMN_SETTINGS,
    { migrate: toColumnSettings },
  )

  const order = useMemo(
    () => resolveColumnOrder(settings.order, ids),
    [settings.order, ids],
  )
  const sorting = useMemo(
    () => resolveSorting(settings.sorting, ids),
    [settings.sorting, ids],
  )

  const setOrder = useCallback(
    (updater: Updater<ColumnOrderState>) => {
      // A setting that fails to save still applies; it is only not persisted.
      setSettings((prev) => ({
        ...prev,
        order: functionalUpdate(updater, resolveColumnOrder(prev.order, ids)),
      }))
    },
    [setSettings, ids],
  )

  const setVisibility = useCallback(
    (updater: Updater<ColumnVisibilityState>) => {
      setSettings((prev) => ({
        ...prev,
        visibility: functionalUpdate(updater, prev.visibility),
      }))
    },
    [setSettings],
  )

  const setSorting = useCallback(
    (updater: Updater<SortingState>) => {
      setSettings((prev) => ({
        ...prev,
        sorting: functionalUpdate(updater, resolveSorting(prev.sorting, ids)),
      }))
    },
    [setSettings, ids],
  )

  return {
    order,
    visibility: settings.visibility,
    sorting,
    setOrder,
    setVisibility,
    setSorting,
  }
}
