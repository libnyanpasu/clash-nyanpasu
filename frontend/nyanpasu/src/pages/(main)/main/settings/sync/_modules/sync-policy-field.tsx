import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@nyanpasu/ui/select'
import { m } from '@/paraglide/messages'
import type { ConflictPolicy, JoinStrategy } from '@nyanpasu/rpc/types'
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

const JOIN_LABELS = {
  prefer_remote: m.settings_sync_join_remote,
  prefer_local: m.settings_sync_join_local,
  review: m.settings_sync_join_review,
} satisfies Record<JoinStrategy, () => string>

const JOIN_DESCRIPTIONS = {
  prefer_remote: m.settings_sync_join_remote_description,
  prefer_local: m.settings_sync_join_local_description,
  review: m.settings_sync_join_review_description,
} satisfies Record<JoinStrategy, () => string>

type PolicyProps<T extends string> = {
  value: T
  className?: string
  disabled?: boolean
  onChange: (value: T) => void
}

export function SyncJoinField(
  props: PolicyProps<JoinStrategy> & { title?: string },
) {
  return (
    <PolicyField
      {...props}
      slot="sync-join-field"
      title={props.title ?? m.settings_sync_join_title()}
      description={JOIN_DESCRIPTIONS[props.value]()}
      options={Object.keys(JOIN_LABELS) as JoinStrategy[]}
      labels={JOIN_LABELS}
    />
  )
}

export default function SyncPolicyField(props: PolicyProps<ConflictPolicy>) {
  return (
    <PolicyField
      {...props}
      slot="sync-policy-field"
      title={m.settings_sync_policy_title()}
      description={POLICY_DESCRIPTIONS[props.value]()}
      options={SYNC_POLICIES}
      labels={SYNC_POLICY_LABELS}
    />
  )
}

function PolicyField<T extends string>({
  value,
  className,
  disabled,
  onChange,
  slot,
  title,
  description,
  options,
  labels,
}: PolicyProps<T> & {
  slot: string
  title: string
  description: string
  options: readonly T[]
  labels: Record<T, () => string>
}) {
  return (
    <SettingsCard className={className}>
      <SettingsCardContent>
        <ItemContainer data-slot={slot}>
          <ItemLabel>
            <ItemLabelText>{title}</ItemLabelText>

            <ItemLabelDescription>{description}</ItemLabelDescription>
          </ItemLabel>

          <Select
            variant="chip"
            value={value}
            disabled={disabled}
            onValueChange={(next) => {
              if (next !== value) {
                onChange(next as T)
              }
            }}
          >
            <SelectTrigger aria-label={title}>
              <SelectValue />
            </SelectTrigger>

            <SelectContent>
              {options.map((policy) => (
                <SelectItem key={policy} value={policy}>
                  {labels[policy]()}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </ItemContainer>
      </SettingsCardContent>
    </SettingsCard>
  )
}
