import { Alert } from '@nyanpasu/ui/alert'
import {
  ItemGroup,
  ItemSection,
  ItemSectionHeader,
  ItemSectionTitle,
  ItemSwitch,
} from '@nyanpasu/ui/item-group'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@nyanpasu/ui/select'
import { m } from '@/paraglide/messages'
import { formatError } from '@/utils'
import { message } from '@/utils/notification'
import { useSync } from '@nyanpasu/query'
import type { SyncSettings } from '@nyanpasu/rpc/types'
import {
  ItemContainer,
  ItemLabel,
  ItemLabelDescription,
  ItemLabelText,
  SettingsCard,
  SettingsCardContent,
} from '../../../_modules/settings-card'
import SyncPolicyField from './sync-policy-field'

/** Minutes between scheduled cycles; `0` syncs only on demand. */
const INTERVAL_CHOICES = [0, 15, 30, 60, 180]

const intervalLabel = (minutes: number) =>
  minutes === 0
    ? m.settings_sync_interval_manual()
    : m.settings_sync_interval_minutes({ minutes })

/** When sync runs and how it settles conflicts; each change saves at once. */
export default function SyncOptionsSection({
  settings,
}: {
  settings: SyncSettings
}) {
  const sync = useSync()

  const locked = sync.configure.isPending || settings.primary_requires_repair
  // A value set elsewhere stays selectable rather than silently changing.
  const intervals = INTERVAL_CHOICES.includes(settings.interval_minutes)
    ? INTERVAL_CHOICES
    : [...INTERVAL_CHOICES, settings.interval_minutes].sort((a, b) => a - b)

  const change = (patch: Partial<SyncSettings>) => {
    sync.configure
      .mutateAsync({ settings: { ...settings, ...patch }, secrets: null })
      .catch((error: unknown) =>
        message(formatError(error), { kind: 'error', error }),
      )
  }

  return (
    <ItemSection data-slot="sync-options-section">
      <ItemSectionHeader>
        <ItemSectionTitle>{m.settings_sync_options_label()}</ItemSectionTitle>
      </ItemSectionHeader>

      {settings.primary_requires_repair && (
        <Alert tone="warning">{m.settings_sync_repair_endpoint()}</Alert>
      )}

      <ItemGroup>
        <SettingsCard>
          <SettingsCardContent>
            <ItemContainer data-slot="sync-interval">
              <ItemLabel>
                <ItemLabelText>
                  {m.settings_sync_interval_title()}
                </ItemLabelText>

                <ItemLabelDescription>
                  {m.settings_sync_interval_description()}
                </ItemLabelDescription>
              </ItemLabel>

              <Select
                variant="chip"
                value={String(settings.interval_minutes)}
                disabled={locked}
                onValueChange={(next) => {
                  if (Number(next) !== settings.interval_minutes) {
                    change({ interval_minutes: Number(next) })
                  }
                }}
              >
                <SelectTrigger aria-label={m.settings_sync_interval_title()}>
                  <SelectValue />
                </SelectTrigger>

                <SelectContent>
                  {intervals.map((minutes) => (
                    <SelectItem key={minutes} value={String(minutes)}>
                      {intervalLabel(minutes)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </ItemContainer>
          </SettingsCardContent>
        </SettingsCard>

        <ItemSwitch
          title={m.settings_sync_on_change()}
          description={m.settings_sync_on_change_description()}
          checked={settings.sync_on_change}
          disabled={locked}
          onCheckedChange={(sync_on_change) => change({ sync_on_change })}
          data-slot="sync-on-change"
        />

        <SyncPolicyField
          value={settings.conflict_policy}
          disabled={locked}
          onChange={(conflict_policy) => change({ conflict_policy })}
        />
      </ItemGroup>
    </ItemSection>
  )
}
