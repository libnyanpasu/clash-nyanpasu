import {
  Item,
  ItemContent,
  ItemTitle,
  ItemTrailing,
} from '@nyanpasu/ui/item-group'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@nyanpasu/ui/select'
import { m } from '@/paraglide/messages'
import { byteUnitLabel } from '@/utils/information-unit'
import { useLockFn } from '@nyanpasu/hooks'
import { useSetting } from '@nyanpasu/query'
import {
  type CoreLogCompression,
  type CoreLogSettings,
} from '@nyanpasu/rpc/types'
import { SettingsSliderRow } from '../../../_modules/settings-slider-row'
import {
  SettingsCard,
  SettingsCardContent,
} from '../../../../_modules/settings-card'

// MiB, the bounds `CoreLogSettings::validate` accepts: a shard of at least
// 4 MiB, and a budget that holds at least two shards.
const MIN_SHARD_SIZE = 4
const MAX_SHARD_SIZE = 64
const SHARD_SIZE_STEP = 4
const MAX_BUDGET = 1024
const BUDGET_STEP = 8

// `CoreLogSettings::default`, only shown before the config has loaded.
const DEFAULT_SETTINGS = {
  shard_size_mib: 16,
  max_size_mib: 64,
  compression: 'preset',
} as const satisfies Required<CoreLogSettings>

export default function CoreLogStorageConfig() {
  const { value, upsert } = useSetting('core_logs')

  const settings = { ...DEFAULT_SETTINGS, ...value }

  const compressionMessages = {
    none: m.settings_clash_settings_core_log_compression_none(),
    preset: m.settings_clash_settings_core_log_compression_preset(),
    trained: m.settings_clash_settings_core_log_compression_trained(),
  } satisfies Record<CoreLogCompression, string>

  // The settings are replaced as a whole, so every change carries the rest.
  // A larger shard raises the budget with it to keep room for two shards.
  const handleShardSizeCommit = (shardSize: number) =>
    upsert({
      ...settings,
      shard_size_mib: shardSize,
      max_size_mib: Math.max(settings.max_size_mib, shardSize * 2),
    })

  const handleBudgetCommit = (budget: number) =>
    upsert({ ...settings, max_size_mib: budget })

  const handleCompressionChange = useLockFn(
    async (compression: CoreLogCompression) => {
      await upsert({ ...settings, compression })
    },
  )

  return (
    <>
      <SettingsCard data-slot="core-log-storage-config-card">
        <SettingsCardContent
          data-slot="core-log-storage-config-card-content"
          className="gap-4"
        >
          <SettingsSliderRow
            label={m.settings_clash_settings_core_log_shard_size_label()}
            committedValue={settings.shard_size_mib}
            min={MIN_SHARD_SIZE}
            max={MAX_SHARD_SIZE}
            step={SHARD_SIZE_STEP}
            unit={` ${byteUnitLabel('MiB')}`}
            onCommit={handleShardSizeCommit}
          />

          <SettingsSliderRow
            label={m.settings_clash_settings_core_log_max_size_label()}
            committedValue={settings.max_size_mib}
            min={settings.shard_size_mib * 2}
            max={MAX_BUDGET}
            step={BUDGET_STEP}
            unit={` ${byteUnitLabel('MiB')}`}
            onCommit={handleBudgetCommit}
          />
        </SettingsCardContent>
      </SettingsCard>

      <Item data-slot="core-log-compression-selector">
        <ItemContent>
          <ItemTitle>
            {m.settings_clash_settings_core_log_compression_label()}
          </ItemTitle>
        </ItemContent>

        <ItemTrailing>
          <Select
            variant="chip"
            value={settings.compression}
            onValueChange={(compression) =>
              handleCompressionChange(compression as CoreLogCompression)
            }
          >
            <SelectTrigger
              aria-label={m.settings_clash_settings_core_log_compression_label()}
            >
              <SelectValue />
            </SelectTrigger>

            <SelectContent>
              {Object.entries(compressionMessages).map(([key, message]) => (
                <SelectItem key={key} value={key}>
                  {message}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </ItemTrailing>
      </Item>
    </>
  )
}
