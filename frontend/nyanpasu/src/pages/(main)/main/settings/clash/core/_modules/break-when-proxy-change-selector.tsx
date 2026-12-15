import {
  Item,
  ItemContent,
  ItemDescription,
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
import { formatError } from '@/utils'
import { message } from '@/utils/notification'
import { useLockFn } from '@nyanpasu/hooks'
import { useClashSetting } from '@nyanpasu/query'
import type { ProxyChangeBreakMode } from '@nyanpasu/rpc/types'

const MODE_LABELS: Record<ProxyChangeBreakMode, () => string> = {
  off: m.settings_nyanpasu_enhance_break_when_proxy_change_off,
  proxy_group: m.settings_nyanpasu_enhance_break_when_proxy_change_group,
  all: m.settings_nyanpasu_enhance_break_when_proxy_change_all,
}

const MODES = Object.keys(MODE_LABELS) as ProxyChangeBreakMode[]

export default function BreakWhenProxyChangeSelector() {
  const breakConnection = useClashSetting('break_connection')

  const handleChange = useLockFn(async (next: ProxyChangeBreakMode) => {
    try {
      await breakConnection.upsert({ on_proxy_change: next })
    } catch (error) {
      message(formatError(error), {
        title: 'Error',
        kind: 'error',
        error,
      })
    }
  })

  const current = breakConnection.value?.on_proxy_change

  return (
    <Item data-slot="break-when-proxy-change-selector">
      <ItemContent>
        <ItemTitle>
          {m.settings_nyanpasu_enhance_break_when_proxy_change_label()}
        </ItemTitle>
        <ItemDescription>
          {m.settings_nyanpasu_enhance_break_when_proxy_change_description()}
        </ItemDescription>
      </ItemContent>

      <ItemTrailing>
        <Select
          variant="chip"
          value={current}
          disabled={breakConnection.isPending}
          onValueChange={(mode) => handleChange(mode as ProxyChangeBreakMode)}
        >
          <SelectTrigger
            aria-label={m.settings_nyanpasu_enhance_break_when_proxy_change_label()}
          >
            <SelectValue />
          </SelectTrigger>

          <SelectContent>
            {MODES.map((mode) => (
              <SelectItem key={mode} value={mode}>
                {MODE_LABELS[mode]()}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </ItemTrailing>
    </Item>
  )
}
