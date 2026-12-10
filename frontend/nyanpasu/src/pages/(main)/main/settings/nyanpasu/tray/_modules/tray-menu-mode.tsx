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
import { TrayMenuMode } from '@nyanpasu/rpc/types'

export default function TrayMenuModeSelector() {
  const { value, upsert } = useSetting('tray_menu_mode')

  const handleChange = useLockFn(async (mode: TrayMenuMode) => {
    await upsert(mode)
  })

  const messages = {
    native: m.settings_nyanpasu_tray_menu_mode_native(),
    webview: m.settings_nyanpasu_tray_menu_mode_webview(),
  } satisfies Record<TrayMenuMode, string>

  return (
    <Item data-slot="tray-menu-mode-selector">
      <ItemContent>
        <ItemTitle>{m.settings_nyanpasu_tray_menu_mode()}</ItemTitle>
      </ItemContent>

      <ItemTrailing>
        <Select
          variant="chip"
          value={value}
          onValueChange={(mode) => handleChange(mode as TrayMenuMode)}
        >
          <SelectTrigger aria-label={m.settings_nyanpasu_tray_menu_mode()}>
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
