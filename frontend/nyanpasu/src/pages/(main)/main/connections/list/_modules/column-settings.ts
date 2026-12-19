import {
  functionalUpdate,
  type ColumnOrderState,
  type ColumnVisibilityState,
  type SortingState,
  type Updater,
} from '@tanstack/react-table'
import { useLocalStorage } from '@uidotdev/usehooks'

type ColumnSettings = {
  order: ColumnOrderState
  visibility: ColumnVisibilityState
  sorting: SortingState
}

const DEFAULT_COLUMN_SETTINGS: ColumnSettings = {
  order: [],
  visibility: {},
  sorting: [],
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
  const [settings, setSettings] = useLocalStorage<ColumnSettings>(
    storageKey,
    DEFAULT_COLUMN_SETTINGS,
  )

  // Storage is editable by hand, so a missing field falls back to its default.
  const {
    order: savedOrder = [],
    visibility = {},
    sorting: savedSorting = [],
  } = settings ?? {}

  const order = resolveColumnOrder(savedOrder, ids)
  const sorting = resolveSorting(savedSorting, ids)

  return {
    order,
    visibility,
    sorting,
    setOrder: (updater: Updater<ColumnOrderState>) =>
      setSettings({
        order: functionalUpdate(updater, order),
        visibility,
        sorting,
      }),
    setVisibility: (updater: Updater<ColumnVisibilityState>) =>
      setSettings({
        order,
        visibility: functionalUpdate(updater, visibility),
        sorting,
      }),
    setSorting: (updater: Updater<SortingState>) =>
      setSettings({
        order,
        visibility,
        sorting: functionalUpdate(updater, sorting),
      }),
  }
}
