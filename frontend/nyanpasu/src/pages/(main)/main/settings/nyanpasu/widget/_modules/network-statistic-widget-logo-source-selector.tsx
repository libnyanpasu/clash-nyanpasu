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
import type { NetworkStatisticWidgetLogoSource } from '@nyanpasu/rpc/types'

export default function NetworkStatisticWidgetLogoSourceSelector() {
  const { value, upsert } = useSetting('network_statistic_widget_logo')

  const handleChange = useLockFn(
    async (source: NetworkStatisticWidgetLogoSource) => {
      if (!value) return

      await upsert({ ...value, source })
    },
  )

  const messages = {
    tray: m.settings_nyanpasu_network_statistic_widget_logo_source_tray(),
    widget: m.settings_nyanpasu_network_statistic_widget_logo_source_widget(),
  } satisfies Record<NetworkStatisticWidgetLogoSource, string>

  const current = value?.source ?? 'tray'

  return (
    <Item data-slot="network-statistic-widget-logo-source-selector">
      <ItemContent>
        <ItemTitle>
          {m.settings_nyanpasu_network_statistic_widget_logo_source_label()}
        </ItemTitle>
      </ItemContent>

      <ItemTrailing>
        <Select
          variant="chip"
          value={current}
          onValueChange={(source) =>
            handleChange(source as NetworkStatisticWidgetLogoSource)
          }
        >
          <SelectTrigger
            aria-label={m.settings_nyanpasu_network_statistic_widget_logo_source_label()}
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
