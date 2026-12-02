import type { StorageBarTone } from '@nyanpasu/ui/storage-bar'
import { m } from '@/paraglide/messages'
import type { StorageUsageCategory } from '@nyanpasu/rpc/types'

/**
 * Each category's fixed colour and name. The order is the order of the bar and
 * its legend, so a category keeps its colour whatever its size.
 */
export const STORAGE_USAGE_CATEGORIES: readonly {
  category: StorageUsageCategory
  tone: StorageBarTone
  label: () => string
}[] = [
  {
    category: 'config',
    tone: 'series-1',
    label: m.settings_storage_category_config,
  },
  {
    category: 'binary',
    tone: 'series-2',
    label: m.settings_storage_category_binary,
  },
  {
    category: 'state',
    tone: 'series-3',
    label: m.settings_storage_category_state,
  },
  {
    category: 'backups',
    tone: 'series-4',
    label: m.settings_storage_category_backups,
  },
  {
    category: 'logs',
    tone: 'series-5',
    label: m.settings_storage_category_logs,
  },
  {
    category: 'other',
    tone: 'neutral',
    label: m.settings_storage_category_other,
  },
]
