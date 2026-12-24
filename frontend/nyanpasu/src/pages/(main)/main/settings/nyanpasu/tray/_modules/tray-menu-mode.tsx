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
import { useLockFn } from '@nyanpasu/hooks'
import { useMatchesPlatform } from '@nyanpasu/platform/react'
import { useSetting } from '@nyanpasu/query'
import { TrayMenuMode } from '@nyanpasu/rpc/types'

export default function TrayMenuModeSelector() {
  const { value, upsert } = useSetting('tray_menu_mode')

  const linux = useMatchesPlatform({ surface: 'desktop', clientOs: 'linux' })

  const handleChange = useLockFn(async (mode: TrayMenuMode) => {
    await upsert(mode)
  })

  const messages = {
    native: m.settings_nyanpasu_tray_menu_mode_native(),
    webview: m.settings_nyanpasu_tray_menu_mode_webview(),
    slint: m.settings_nyanpasu_tray_menu_mode_slint(),
  } satisfies Record<TrayMenuMode, string>

  return (
    <Item data-slot="tray-menu-mode-selector">
      <ItemContent>
        <ItemTitle>{m.settings_nyanpasu_tray_menu_mode()}</ItemTitle>

        {value === 'slint' && (
          <ItemDescription>
            {m.settings_nyanpasu_tray_menu_mode_slint_description()}
            {linux && (
              <span className="block">
                {m.settings_nyanpasu_tray_menu_mode_slint_wayland()}
              </span>
            )}
          </ItemDescription>
        )}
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
