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
import { useLockFn } from '@nyanpasu/hooks'
import { useSetting } from '@nyanpasu/query'
import { LoggingLevel_Serialize } from '@nyanpasu/rpc/types'

export default function AppLogLevelSelector() {
  const { value, upsert } = useSetting('app_log_level')

  const handleChange = useLockFn(async (mode: LoggingLevel_Serialize) => {
    await upsert(mode)
  })

  const messages = {
    trace: 'Trace',
    debug: 'Debug',
    info: 'Info',
    warn: 'Warn',
    error: 'Error',
    silent: 'Silent',
  } satisfies Record<LoggingLevel_Serialize, string>

  return (
    <Item data-slot="app-log-level-selector">
      <ItemContent>
        <ItemTitle>{m.settings_nyanpasu_app_log_level_label()}</ItemTitle>
      </ItemContent>

      <ItemTrailing>
        <Select
          variant="chip"
          value={value}
          onValueChange={(level) =>
            handleChange(level as LoggingLevel_Serialize)
          }
        >
          <SelectTrigger aria-label={m.settings_nyanpasu_app_log_level_label()}>
            <SelectValue />
          </SelectTrigger>

          <SelectContent>
            {Object.entries(messages).map(([key, message]) => (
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
