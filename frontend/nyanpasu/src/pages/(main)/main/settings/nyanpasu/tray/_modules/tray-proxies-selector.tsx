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
import { ProxiesSelectorMode } from '@nyanpasu/rpc/types'

export default function TrayProxiesSelector() {
  const { value, upsert } = useSetting('tray_selector_mode')

  const handleChange = useLockFn(async (mode: ProxiesSelectorMode) => {
    await upsert(mode)
  })

  const messages = {
    normal: m.settings_nyanpasu_tray_type_normal(),
    hidden: m.settings_nyanpasu_tray_type_hidden(),
    submenu: m.settings_nyanpasu_tray_type_submenu(),
  } satisfies Record<ProxiesSelectorMode, string>

  return (
    <Item data-slot="tray-proxies-selector">
      <ItemContent>
        <ItemTitle>{m.settings_nyanpasu_tray_type()}</ItemTitle>
      </ItemContent>

      <ItemTrailing>
        <Select
          variant="chip"
          value={value}
          onValueChange={(mode) => handleChange(mode as ProxiesSelectorMode)}
        >
          <SelectTrigger aria-label={m.settings_nyanpasu_tray_type()}>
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
