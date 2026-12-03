import type { StorageBarTone } from '@nyanpasu/ui/storage-bar'
import { m } from '@/paraglide/messages'
import type { UsageCategory } from '@nyanpasu/rpc/types'

/**
 * Each category's fixed colour and name, so a category keeps its colour whatever
 * its size. The order of the bar and its legend is the order the backend lists the
 * categories in; the record only follows it while nothing is measured yet.
 */
export const STORAGE_USAGE_CATEGORIES = {
  config: { tone: 'series-1', label: m.settings_storage_category_config },
  binary: { tone: 'series-2', label: m.settings_storage_category_binary },
  state: { tone: 'series-3', label: m.settings_storage_category_state },
  backups: { tone: 'series-4', label: m.settings_storage_category_backups },
  logs: { tone: 'series-5', label: m.settings_storage_category_logs },
  other: { tone: 'neutral', label: m.settings_storage_category_other },
} as const satisfies Record<
  UsageCategory,
  { tone: StorageBarTone; label: () => string }
>
