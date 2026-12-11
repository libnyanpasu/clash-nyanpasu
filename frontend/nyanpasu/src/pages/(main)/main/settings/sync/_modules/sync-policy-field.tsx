import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@nyanpasu/ui/select'
import { m } from '@/paraglide/messages'
import type { ConflictPolicy } from '@nyanpasu/rpc/types'
import {
  ItemContainer,
  ItemLabel,
  ItemLabelDescription,
  ItemLabelText,
  SettingsCard,
  SettingsCardContent,
} from '../../../_modules/settings-card'
import { SYNC_POLICIES, SYNC_POLICY_LABELS } from './sync-labels'

const POLICY_DESCRIPTIONS = {
  manual: m.settings_sync_policy_manual_description,
  local_wins: m.settings_sync_policy_local_wins_description,
  remote_wins: m.settings_sync_policy_remote_wins_description,
} satisfies Record<ConflictPolicy, () => string>

/** What a cycle does with an item both sides changed. */
export default function SyncPolicyField({
  value,
  disabled,
  onChange,
}: {
  value: ConflictPolicy
  disabled?: boolean
  onChange: (policy: ConflictPolicy) => void
}) {
  return (
    <SettingsCard>
      <SettingsCardContent>
        <ItemContainer data-slot="sync-policy-field">
          <ItemLabel>
            <ItemLabelText>{m.settings_sync_policy_title()}</ItemLabelText>

            <ItemLabelDescription>
              {POLICY_DESCRIPTIONS[value]()}
            </ItemLabelDescription>
          </ItemLabel>

          <Select
            variant="chip"
            value={value}
            disabled={disabled}
            onValueChange={(next) => {
              if (next !== value) {
                onChange(next as ConflictPolicy)
              }
            }}
          >
            <SelectTrigger aria-label={m.settings_sync_policy_title()}>
              <SelectValue />
            </SelectTrigger>

            <SelectContent>
              {SYNC_POLICIES.map((policy) => (
                <SelectItem key={policy} value={policy}>
                  {SYNC_POLICY_LABELS[policy]()}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </ItemContainer>
      </SettingsCardContent>
    </SettingsCard>
  )
}
