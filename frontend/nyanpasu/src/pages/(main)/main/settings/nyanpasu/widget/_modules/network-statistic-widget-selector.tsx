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
import {
  fromNetworkStatisticWidgetOption,
  toNetworkStatisticWidgetOption,
  useSetting,
  type NetworkStatisticWidgetOption,
} from '@nyanpasu/query'

export default function NetworkStatisticWidgetSelector() {
  const { value, upsert } = useSetting('network_statistic_widget')

  const handleChange = useLockFn(async (mode: NetworkStatisticWidgetOption) => {
    await upsert(fromNetworkStatisticWidgetOption(mode))
  })

  const messages = {
    disabled: m.settings_nyanpasu_network_statistic_widget_disabled(),
    large: m.settings_nyanpasu_network_statistic_widget_large(),
    small: m.settings_nyanpasu_network_statistic_widget_small(),
  } satisfies Record<NetworkStatisticWidgetOption, string>

  const current = value ? toNetworkStatisticWidgetOption(value) : 'disabled'

  return (
    <Item data-slot="network-statistic-widget-selector">
      <ItemContent>
        <ItemTitle>
          {m.settings_nyanpasu_network_statistic_widget_label()}
        </ItemTitle>
      </ItemContent>

      <ItemTrailing>
        <Select
          variant="chip"
          value={current}
          onValueChange={(mode) =>
            handleChange(mode as NetworkStatisticWidgetOption)
          }
        >
          <SelectTrigger
            aria-label={m.settings_nyanpasu_network_statistic_widget_label()}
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
