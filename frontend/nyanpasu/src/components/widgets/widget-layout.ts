import type { DndGridItemType } from '@nyanpasu/ui/dnd-grid'
import type { DashboardItem } from './consts'
import {
  LEGACY_TRAFFIC_DOWN_ID,
  LEGACY_TRAFFIC_UP_ID,
  WidgetId,
} from './widget-config'

const LEGACY_TYPE_MAP: Record<string, WidgetId> = {
  [LEGACY_TRAFFIC_DOWN_ID]: WidgetId.Traffic,
  [LEGACY_TRAFFIC_UP_ID]: WidgetId.Traffic,
}

/** Older layouts can contain removed widgets or retired traffic widget types. */
export function normalizeDashboardItems(
  items: (DndGridItemType<string> & { type?: string })[],
): DashboardItem[] {
  const supported = new Set<string>(Object.values(WidgetId))

  return items.flatMap((item) => {
    const rawType = item.type ?? item.id
    const type = LEGACY_TYPE_MAP[rawType] ?? rawType

    return supported.has(type) ? [{ ...item, type: type as WidgetId }] : []
  })
}
