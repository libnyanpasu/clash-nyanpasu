import {
  Item,
  ItemContent,
  ItemDescription,
  ItemTitle,
  ItemTrailing,
} from '@nyanpasu/ui/item-group'
import { Switch } from '@nyanpasu/ui/switch'
import { m } from '@/paraglide/messages'
import { useLockFn } from '@nyanpasu/hooks'
import { useMatchesPlatform } from '@nyanpasu/platform/react'
import { useSetting } from '@nyanpasu/query'

export default function HotkeyToastSwitch() {
  const { value, upsert, isPending } = useSetting('hotkey_toast')

  const linux = useMatchesPlatform({ surface: 'desktop', clientOs: 'linux' })

  const handleChange = useLockFn(async (enabled: boolean) => {
    await upsert(enabled)
  })

  return (
    <Item data-slot="hotkey-toast-switch">
      <ItemContent>
        <ItemTitle>{m.settings_nyanpasu_hotkey_toast()}</ItemTitle>

        <ItemDescription>
          {m.settings_nyanpasu_hotkey_toast_description()}
          {linux && (
            <span className="block">
              {m.settings_nyanpasu_hotkey_toast_wayland()}
            </span>
          )}
        </ItemDescription>
      </ItemContent>

      <ItemTrailing>
        <Switch
          aria-label={m.settings_nyanpasu_hotkey_toast()}
          checked={Boolean(value)}
          disabled={value === undefined}
          onCheckedChange={handleChange}
          loading={isPending}
        />
      </ItemTrailing>
    </Item>
  )
}
