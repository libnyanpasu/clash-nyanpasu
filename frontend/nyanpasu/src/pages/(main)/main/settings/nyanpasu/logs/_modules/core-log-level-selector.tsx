import { useCallback, useMemo } from 'react'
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
import { useClashConfig } from '@nyanpasu/query'
import { type LogLevel } from '@nyanpasu/rpc/types'

const LOG_LEVEL_OPTIONS = {
  debug: 'Debug',
  info: 'Info',
  warning: 'Warn',
  error: 'Error',
  silent: 'Silent',
} as const

export default function CoreLogLevelSelector() {
  const { query, upsert } = useClashConfig()

  const value = useMemo(
    () => query.data?.['log-level'] as keyof typeof LOG_LEVEL_OPTIONS,
    [query.data],
  )

  const handleLogLevelChange = useCallback(
    async (value: string) => {
      await upsert.mutateAsync({
        'log-level': value as LogLevel,
      })
    },
    [upsert],
  )

  return (
    <Item data-slot="core-log-level-selector">
      <ItemContent>
        <ItemTitle>{m.settings_clash_settings_log_level_label()}</ItemTitle>
      </ItemContent>

      <ItemTrailing>
        <Select
          variant="chip"
          value={value}
          onValueChange={(level) => handleLogLevelChange(level)}
        >
          <SelectTrigger
            aria-label={m.settings_clash_settings_log_level_label()}
          >
            <SelectValue />
          </SelectTrigger>

          <SelectContent>
            {Object.entries(LOG_LEVEL_OPTIONS).map(([key, message]) => (
              <SelectItem key={key} value={key}>
                {message}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </ItemTrailing>
    </Item>
  )
}
