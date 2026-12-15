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
import { Switch } from '@nyanpasu/ui/switch'
import { m } from '@/paraglide/messages'
import { formatError } from '@/utils'
import { message } from '@/utils/notification'
import { useClashSystemSetting } from '@nyanpasu/query'
import {
  ItemContainer,
  ItemLabel,
  ItemLabelDescription,
  ItemLabelText,
  SettingsCard,
  SettingsCardContent,
  SettingsGroup,
  SettingsLabel,
} from '../../../../_modules/settings-card'

export default function ControlChannelSettings() {
  const channel = useClashSystemSetting('clash_control_channel')

  const disableHttp = useClashSystemSetting('clash_ipc_disable_http_controller')

  const current = channel.value ?? 'prefer_ipc'

  const options = {
    prefer_ipc: m.settings_clash_control_channel_prefer_ipc(),
    http_only: m.settings_clash_control_channel_http_only(),
  }

  const reportError = (error: unknown) =>
    message(formatError(error), {
      title: 'Error',
      kind: 'error',
      error,
    })

  return (
    <div>
      <SettingsLabel>{m.settings_clash_control_channel_label()}</SettingsLabel>

      <SettingsGroup>
        <Item data-slot="control-channel-selector">
          <ItemContent>
            <ItemTitle>{m.settings_clash_control_channel_label()}</ItemTitle>
          </ItemContent>

          <ItemTrailing>
            <Select
              variant="chip"
              value={current}
              disabled={channel.isPending}
              onValueChange={(value) => {
                channel
                  .upsert(value as keyof typeof options)
                  .catch(reportError)
                  .finally(() => channel.refetch())
              }}
            >
              <SelectTrigger
                aria-label={m.settings_clash_control_channel_label()}
              >
                <SelectValue />
              </SelectTrigger>

              <SelectContent>
                {(['prefer_ipc', 'http_only'] as const).map((value) => (
                  <SelectItem key={value} value={value}>
                    {options[value]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </ItemTrailing>
        </Item>

        <SettingsCard>
          <SettingsCardContent>
            <ItemContainer>
              <ItemLabel>
                <ItemLabelText>
                  {m.settings_clash_ipc_disable_http_label()}
                </ItemLabelText>

                <ItemLabelDescription>
                  {m.settings_clash_ipc_disable_http_description()}
                </ItemLabelDescription>
              </ItemLabel>

              <Switch
                checked={disableHttp.value ?? false}
                disabled={current === 'http_only'}
                loading={disableHttp.isPending}
                onCheckedChange={(value) => {
                  disableHttp
                    .upsert(value)
                    .catch(reportError)
                    .finally(() => disableHttp.refetch())
                }}
              />
            </ItemContainer>
          </SettingsCardContent>
        </SettingsCard>
      </SettingsGroup>
    </div>
  )
}
