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
import type { EnhancedMode } from '@nyanpasu/rpc/types'
import { useDnsDraft } from '../../_modules/dns-draft'
import { ENHANCED_MODE_LABELS } from '../../_modules/dns-labels'

export default function EnhancedModeSelect() {
  const { draft, updateDns, features } = useDnsDraft()

  const modes =
    features.enhanced_mode.kind === 'values' ? features.enhanced_mode.value : []

  return (
    <Item data-slot="dns-enhanced-mode-card">
      <ItemContent>
        <ItemTitle>{m.settings_clash_dns_enhanced_mode_label()}</ItemTitle>
      </ItemContent>

      <ItemTrailing>
        <Select
          variant="chip"
          value={draft.dns['enhanced-mode']}
          onValueChange={(value) =>
            updateDns({ 'enhanced-mode': value as EnhancedMode })
          }
        >
          <SelectTrigger
            aria-label={m.settings_clash_dns_enhanced_mode_label()}
          >
            <SelectValue>
              {ENHANCED_MODE_LABELS[draft.dns['enhanced-mode']]}
            </SelectValue>
          </SelectTrigger>

          <SelectContent>
            {modes.map((mode) => (
              <SelectItem key={mode} value={mode}>
                {ENHANCED_MODE_LABELS[mode]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </ItemTrailing>
    </Item>
  )
}
