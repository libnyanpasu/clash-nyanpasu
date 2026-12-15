import { useMemo } from 'react'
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
import { useCapabilities } from '@/components/auth/capabilities'
import { m } from '@/paraglide/messages'
import { formatError } from '@/utils'
import { message } from '@/utils/notification'
import { useLockFn } from '@nyanpasu/hooks'
import {
  useClashConfig,
  useClashSettings,
  useRuntimeOverriddenFields,
} from '@nyanpasu/query'
import type { ManageableField } from '@nyanpasu/rpc/types'

type ManagedGuardField = 'unified-delay' | 'tcp-concurrent' | 'ipv6'

type ManagedGuardOption = 'unmanaged' | 'enabled' | 'disabled'

const FIELD_LABELS = {
  'unified-delay': m.settings_clash_settings_unified_delay_label,
  'tcp-concurrent': m.settings_clash_settings_tcp_concurrent_label,
  ipv6: m.settings_clash_settings_ipv6_label,
} satisfies Record<ManagedGuardField, () => string>

const OPTION_LABELS = {
  unmanaged: m.settings_clash_settings_managed_guard_field_unmanaged,
  enabled: m.settings_clash_settings_managed_guard_field_enabled,
  disabled: m.settings_clash_settings_managed_guard_field_disabled,
} satisfies Record<ManagedGuardOption, () => string>

const toOption = (field: ManageableField<boolean>): ManagedGuardOption => {
  if (field.kind === 'unmanaged') {
    return 'unmanaged'
  }

  return field.value ? 'enabled' : 'disabled'
}

const toField = (option: ManagedGuardOption): ManageableField<boolean> =>
  option === 'unmanaged'
    ? { kind: 'unmanaged' }
    : { kind: 'managed', value: option === 'enabled' }

/**
 * A runtime config field Nyanpasu either forces to a value or leaves to the
 * profiles, so a subscription or Merge transform can set it.
 */
export default function ManagedGuardFieldSelector({
  field,
}: {
  field: ManagedGuardField
}) {
  const { query: clashSettings } = useClashSettings()
  const overrides = clashSettings.data?.overrides

  const { upsert } = useClashConfig()

  // The last promoted runtime may predate the stored setting, so its entry
  // counts only while the field is still forced to the value it reports.
  const canReadRuntime = useCapabilities().hasPermission('profile:read')
  const stored = overrides?.[field]
  const overridden = useRuntimeOverriddenFields({
    enabled: canReadRuntime,
  }).data?.find(
    (entry) =>
      entry.key === field &&
      stored?.kind === 'managed' &&
      stored.value === entry.forced,
  )

  const current = useMemo(() => {
    const value = overrides?.[field]
    return value ? toOption(value) : undefined
  }, [overrides, field])

  const handleChange = useLockFn(async (option: ManagedGuardOption) => {
    try {
      await upsert.mutateAsync({ [field]: toField(option) })
    } catch (error) {
      message(`Update ${field} failed!\n Error: ${formatError(error)}`, {
        title: 'Error',
        kind: 'error',
        error,
      })
    }
  })

  return (
    <Item data-slot="managed-guard-field-selector">
      <ItemContent>
        <ItemTitle>{FIELD_LABELS[field]()}</ItemTitle>
        {overridden && (
          <ItemDescription data-slot="managed-guard-field-profile-value">
            {overridden.profile
              ? m.settings_clash_settings_managed_guard_field_profile_on()
              : m.settings_clash_settings_managed_guard_field_profile_off()}
          </ItemDescription>
        )}
      </ItemContent>

      <ItemTrailing>
        <Select
          variant="chip"
          value={current}
          onValueChange={(option) => handleChange(option as ManagedGuardOption)}
        >
          <SelectTrigger aria-label={FIELD_LABELS[field]()}>
            <SelectValue />
          </SelectTrigger>

          <SelectContent>
            {Object.entries(OPTION_LABELS).map(([option, label]) => (
              <SelectItem key={option} value={option}>
                {label()}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </ItemTrailing>
    </Item>
  )
}
