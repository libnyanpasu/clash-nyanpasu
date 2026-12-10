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
import { useClashSystemSetting } from '@nyanpasu/query'
import { type PortStrategyKind } from '@nyanpasu/rpc/types'

export default function PortStrategySelector() {
  const { value, upsert } = useClashSystemSetting('external_controller')

  const messages = {
    allow_fallback: m.settings_clash_settings_allow_fallback_label(),
    fixed: m.settings_clash_settings_fixed_label(),
    random: m.settings_clash_settings_random_label(),
  } as Record<PortStrategyKind, string>

  const current = value?.port.kind || 'allow_fallback'

  const handlePortStrategyChange = async (kind: PortStrategyKind) => {
    await upsert({ port: { kind } })
  }

  return (
    <Item data-slot="port-strategy-selector">
      <ItemContent>
        <ItemTitle>{m.settings_clash_settings_port_strategy_label()}</ItemTitle>
      </ItemContent>

      <ItemTrailing>
        <Select
          variant="chip"
          value={current}
          onValueChange={(kind) =>
            handlePortStrategyChange(kind as PortStrategyKind)
          }
        >
          <SelectTrigger
            aria-label={m.settings_clash_settings_port_strategy_label()}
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
