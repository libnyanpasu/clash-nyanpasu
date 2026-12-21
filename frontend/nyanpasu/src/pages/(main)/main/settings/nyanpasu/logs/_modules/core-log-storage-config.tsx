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
import { LogLimitRow } from './log-limit-row'

// CoreLogSettings::default
const DEFAULT_SETTINGS = {
  shard_size_mib: 16,
  max_size_mib: 64,
  compression: 'preset',
} as const satisfies Required<CoreLogSettings>

export default function CoreLogStorageConfig() {
  const { value, upsert, isPending } = useSetting('core_logs')

  const settings = { ...DEFAULT_SETTINGS, ...value }
  const disabled = value == null || isPending
  const minBudget = settings.shard_size_mib * 2
  const unit = byteUnitLabel('MiB')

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
      <LogLimitRow
        label={m.settings_clash_settings_core_log_shard_size_label()}
        value={settings.shard_size_mib}
        defaultValue={DEFAULT_SETTINGS.shard_size_mib}
        min={4}
        max={256}
        presets={[4, 8, DEFAULT_SETTINGS.shard_size_mib, 32, 64]}
        unit={unit}
        disabled={disabled}
        onCommit={handleShardSizeCommit}
      />

      <LogLimitRow
        label={m.settings_clash_settings_core_log_max_size_label()}
        description={m.settings_logs_min_budget({
          min: `${minBudget} ${unit}`,
        })}
        value={settings.max_size_mib}
        defaultValue={DEFAULT_SETTINGS.max_size_mib}
        min={minBudget}
        max={4096}
        presets={[32, DEFAULT_SETTINGS.max_size_mib, 128, 256, 512, 1024]}
        unit={unit}
        disabled={disabled}
        onCommit={handleBudgetCommit}
      />

      <Item data-slot="core-log-compression-selector">
        <ItemContent>
          <ItemTitle>
            {m.settings_clash_settings_core_log_compression_label()}
          </ItemTitle>
        </ItemContent>

        <ItemTrailing>
          <Select
            variant="chip"
            disabled={disabled}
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
