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
import type { TrayLeftClickAction } from '@nyanpasu/rpc/types'

export default function TrayLeftClickActionSelector() {
  const { value, upsert } = useSetting('tray_left_click_action')
  const { value: menuMode } = useSetting('tray_menu_mode')

  const linux = useMatchesPlatform({ surface: 'desktop', clientOs: 'linux' })

  // A Linux panel decides itself what a left click on a system menu does.
  const panelDecides = linux && menuMode === 'native'

  // It reports no right clicks, which open the menus drawn by the application.
  const menuUnreachable = linux && menuMode !== 'native' && value === 'open_app'

  const handleChange = useLockFn(async (action: TrayLeftClickAction) => {
    await upsert(action)
  })

  const messages = {
    open_app: m.settings_nyanpasu_tray_left_click_action_open_app(),
    open_menu: m.settings_nyanpasu_tray_left_click_action_open_menu(),
  } satisfies Record<TrayLeftClickAction, string>

  return (
    <Item data-slot="tray-left-click-action-selector">
      <ItemContent>
        <ItemTitle>{m.settings_nyanpasu_tray_left_click_action()}</ItemTitle>
        {panelDecides ? (
          <ItemDescription>
            {m.settings_nyanpasu_tray_left_click_action_linux_native()}
          </ItemDescription>
        ) : null}
        {menuUnreachable ? (
          <ItemDescription>
            {m.settings_nyanpasu_tray_left_click_action_linux_drawn()}
          </ItemDescription>
        ) : null}
      </ItemContent>

      <ItemTrailing>
        <Select
          variant="chip"
          value={value}
          disabled={panelDecides}
          onValueChange={(action) =>
            handleChange(action as TrayLeftClickAction)
          }
        >
          <SelectTrigger
            aria-label={m.settings_nyanpasu_tray_left_click_action()}
          >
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
