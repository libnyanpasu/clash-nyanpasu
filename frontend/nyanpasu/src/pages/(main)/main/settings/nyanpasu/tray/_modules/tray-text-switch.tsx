import { Switch } from '@nyanpasu/ui/switch'
import { m } from '@/paraglide/messages'
import { useLockFn } from '@nyanpasu/hooks'
import { useSetting } from '@nyanpasu/query'
import {
  ItemContainer,
  ItemLabel,
  ItemLabelDescription,
  ItemLabelText,
  SettingsCard,
  SettingsCardContent,
} from '../../../../_modules/settings-card'

export default function TrayTextSwitch() {
  const { value, upsert, isPending } = useSetting('enable_tray_text')

  const handleChange = useLockFn(async (enabled: boolean) => {
    await upsert(enabled)
  })

  return (
    <SettingsCard data-slot="tray-text-switch">
      <SettingsCardContent>
        <ItemContainer>
          <ItemLabel>
            <ItemLabelText>{m.settings_nyanpasu_tray_text()}</ItemLabelText>

            <ItemLabelDescription>
              {m.settings_nyanpasu_tray_text_description()}
            </ItemLabelDescription>
          </ItemLabel>

          <Switch
            aria-label={m.settings_nyanpasu_tray_text()}
            checked={Boolean(value)}
            disabled={value === undefined}
            onCheckedChange={handleChange}
            loading={isPending}
          />
        </ItemContainer>
      </SettingsCardContent>
    </SettingsCard>
  )
}
