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
import { type TrafficRetention } from '@nyanpasu/rpc/types'

export default function TrafficRetentionSelector() {
  const { value, upsert } = useSetting('traffic_retention')

  const handleChange = useLockFn(async (retention: TrafficRetention) => {
    await upsert(retention)
  })

  const messages = {
    '1d': m.settings_nyanpasu_traffic_retention_1d(),
    '7d': m.settings_nyanpasu_traffic_retention_7d(),
    '30d': m.settings_nyanpasu_traffic_retention_30d(),
    '90d': m.settings_nyanpasu_traffic_retention_90d(),
    forever: m.settings_nyanpasu_traffic_retention_forever(),
  } satisfies Record<TrafficRetention, string>

  return (
    <Item data-slot="traffic-retention-selector">
      <ItemContent>
        <ItemTitle>{m.settings_nyanpasu_traffic_retention_label()}</ItemTitle>
        <ItemDescription>
          {m.settings_nyanpasu_traffic_retention_hint()}
        </ItemDescription>
      </ItemContent>

      <ItemTrailing>
        <Select
          variant="chip"
          value={value}
          onValueChange={(retention) =>
            handleChange(retention as TrafficRetention)
          }
        >
          <SelectTrigger
            aria-label={m.settings_nyanpasu_traffic_retention_label()}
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
