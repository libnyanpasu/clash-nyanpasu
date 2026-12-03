import ArrowForwardIosRounded from '~icons/material-symbols/arrow-forward-ios-rounded'
import { Button } from '@nyanpasu/ui/button'
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from '@nyanpasu/ui/dropdown-menu'
import { m } from '@/paraglide/messages'
import { useLockFn } from '@nyanpasu/hooks'
import { useMatchesPlatform } from '@nyanpasu/platform/react'
import { useSetting } from '@nyanpasu/query'
import type { TrayLeftClickAction } from '@nyanpasu/rpc/types'
import {
  ItemContainer,
  ItemLabel,
  ItemLabelDescription,
  ItemLabelText,
  SettingsCard,
  SettingsCardContent,
} from '../../../../_modules/settings-card'

export default function TrayLeftClickActionSelector() {
  const { value, upsert } = useSetting('tray_left_click_action')
  const { value: menuMode } = useSetting('tray_menu_mode')

  const linux = useMatchesPlatform({ surface: 'desktop', clientOs: 'linux' })

  // A Linux panel decides itself what a left click on a system menu does.
  const panelDecides = linux && menuMode === 'native'

  const handleChange = useLockFn(async (action: TrayLeftClickAction) => {
    await upsert(action)
  })

  const messages = {
    open_app: m.settings_nyanpasu_tray_left_click_action_open_app(),
    open_menu: m.settings_nyanpasu_tray_left_click_action_open_menu(),
  } satisfies Record<TrayLeftClickAction, string>

  return (
    <SettingsCard data-slot="tray-left-click-action-selector">
      <DropdownMenu align="end">
        <DropdownMenuTrigger asChild disabled={panelDecides}>
          <SettingsCardContent
            data-slot="tray-left-click-action-selector-trigger"
            asChild
          >
            <Button className="text-on-surface! h-auto w-full rounded-none px-5 text-left text-base">
              <ItemContainer>
                <ItemLabel>
                  <ItemLabelText>
                    {m.settings_nyanpasu_tray_left_click_action()}
                  </ItemLabelText>

                  <ItemLabelDescription>
                    {panelDecides
                      ? m.settings_nyanpasu_tray_left_click_action_linux_native()
                      : value && messages[value]}
                  </ItemLabelDescription>
                </ItemLabel>

                <ArrowForwardIosRounded />
              </ItemContainer>
            </Button>
          </SettingsCardContent>
        </DropdownMenuTrigger>

        <DropdownMenuContent sideOffset={-16} alignOffset={16}>
          {Object.entries(messages).map(([key, message]) => (
            <DropdownMenuCheckboxItem
              checked={value === key}
              key={key}
              onSelect={() => handleChange(key as TrayLeftClickAction)}
            >
              {message}
            </DropdownMenuCheckboxItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    </SettingsCard>
  )
}
