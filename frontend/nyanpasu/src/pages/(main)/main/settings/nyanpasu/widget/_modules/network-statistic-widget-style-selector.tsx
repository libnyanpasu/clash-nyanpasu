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
import { useSetting } from '@nyanpasu/query'
import type { StatisticWidgetStyle } from '@nyanpasu/rpc/types'

export default function NetworkStatisticWidgetStyleSelector() {
  const { value, upsert } = useSetting('network_statistic_widget_style')

  const handleChange = useLockFn(async (style: StatisticWidgetStyle) => {
    await upsert(style)
  })

  const messages = {
    numbers: m.settings_nyanpasu_network_statistic_widget_style_numbers(),
    curve: m.settings_nyanpasu_network_statistic_widget_style_curve(),
    tinted: m.settings_nyanpasu_network_statistic_widget_style_tinted(),
  } satisfies Record<StatisticWidgetStyle, string>

  return (
    <Item data-slot="network-statistic-widget-style-selector">
      <ItemContent>
        <ItemTitle>
          {m.settings_nyanpasu_network_statistic_widget_style_label()}
        </ItemTitle>

        <ItemDescription>
          {m.settings_nyanpasu_network_statistic_widget_style_description()}
        </ItemDescription>
      </ItemContent>

      <ItemTrailing>
        <Select
          variant="chip"
          value={value ?? 'numbers'}
          onValueChange={(style) => handleChange(style as StatisticWidgetStyle)}
        >
          <SelectTrigger
            aria-label={m.settings_nyanpasu_network_statistic_widget_style_label()}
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
