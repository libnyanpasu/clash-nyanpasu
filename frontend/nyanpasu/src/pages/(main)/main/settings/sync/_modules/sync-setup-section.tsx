import LockOpenRightOutlineRounded from '~icons/material-symbols/lock-open-right-outline-rounded'
import { useEffect, useState } from 'react'
import { Alert } from '@nyanpasu/ui/alert'
import { Button } from '@nyanpasu/ui/button'
import { Input } from '@nyanpasu/ui/input'
import {
  ItemGroup,
  ItemSection,
  ItemSectionDescription,
  ItemSectionHeader,
  ItemSectionTitle,
} from '@nyanpasu/ui/item-group'
import { m } from '@/paraglide/messages'
import { formatError } from '@/utils'
import { message } from '@/utils/notification'
import { useLockFn } from '@nyanpasu/hooks'
import { useSync } from '@nyanpasu/query'
import type { SyncSettingsView } from '@nyanpasu/rpc/types'
import { cn } from '@nyanpasu/utils'
import { useKeptSyncSetupDraft } from '../../_modules/sync-setup-draft'
import {
  SettingsCard,
  SettingsCardContent,
  SettingsLabel,
} from '../../../_modules/settings-card'
import {
  SyncConnectionFields,
  SyncConnectionTestButton,
  SyncConnectionTestResult,
  SyncField,
  SyncProviderChoice,
  useSyncConnectionTest,
} from './sync-connection'
import SyncPolicyField, { SyncJoinField } from './sync-policy-field'
import {
  findProviderProblems,
  useSyncProviderDraft,
  type SyncProblemField,
} from './sync-provider-draft'

/** The connection fields a problem can name. */
const FIELD_LABELS = {
  endpoint: m.settings_sync_endpoint,
  root: m.settings_sync_root,
  bucket: m.settings_sync_bucket,
  region: m.settings_sync_region,
  accessKeyId: m.settings_sync_access_key,
} satisfies Record<SyncProblemField, () => string>

/**
 * The first run: where the vault lives, how to reach it, what this device is
 * called and how it settles conflicts, then a check and the first sync.
 */
export default function SyncSetupSection({ view }: { view: SyncSettingsView }) {
  const sync = useSync()
  const kept = useKeptSyncSetupDraft()
  const [initial] = useState(() =>
    kept?.current?.primaryId === view.settings.primary_id
      ? kept?.current
      : null,
  )
  const draft = useSyncProviderDraft(view, initial)
  const [deviceName, setDeviceName] = useState(
    initial?.deviceName ?? view.settings.device_name,
  )
  const [strategy, setStrategy] = useState(
    view.settings.join_strategy ?? 'prefer_remote',
  )
  const [policy, setPolicy] = useState(
    initial?.policy ?? view.settings.conflict_policy,
  )
  // Problems are pointed out once the user asks to connect.
  const [checked, setChecked] = useState(false)

  useEffect(() => {
    if (kept) {
      kept.current = {
        ...draft.values,
        primaryId: view.settings.primary_id,
        deviceName,
        policy,
      }
    }
  })

  const test = useSyncConnectionTest(view.settings, draft)
  const starting = sync.configure.isPending || sync.enable.isPending

  const found = findProviderProblems(draft)
  const problems = checked ? found : {}
  const deviceNameProblem =
    checked && deviceName.trim() === '' ? 'required' : undefined
  const firstProblem = checked
    ? (Object.keys(found)[0] as keyof typeof found | undefined)
    : undefined

  const handleTest = useLockFn(async () => {
    setChecked(true)

    if (Object.keys(found).length === 0) {
      await test.run()
    }
  })

  const handleStart = useLockFn(async () => {
    setChecked(true)

    if (Object.keys(found).length > 0 || deviceName.trim() === '') {
      return
    }

    try {
      await sync.configure.mutateAsync({
        settings: {
          ...test.candidate,
          device_name: deviceName,
          conflict_policy: policy,
        },
        secrets: draft.secrets,
      })
      await sync.enable.mutateAsync(strategy)
    } catch (error) {
      message(formatError(error), { kind: 'error', error })
    }
  })

  if (view.provider_kinds.length === 0) {
    return (
      <Alert tone="neutral" data-slot="sync-no-providers">
        {m.settings_sync_no_providers()}
      </Alert>
    )
  }

  return (
    <ItemSection data-slot="sync-setup-section">
      <ItemSectionHeader>
        <ItemSectionTitle>{m.settings_sync_setup_label()}</ItemSectionTitle>
      </ItemSectionHeader>

      <ItemSectionDescription>
        {m.settings_sync_setup_description()}
      </ItemSectionDescription>

      <SyncProviderChoice draft={draft} kinds={view.provider_kinds} />

      <SettingsLabel>{m.settings_sync_connection_label()}</SettingsLabel>

      <ItemGroup>
        <SyncConnectionFields draft={draft} problems={problems} />
      </ItemGroup>

      <SettingsLabel>{m.settings_sync_this_device_label()}</SettingsLabel>

      <ItemGroup>
        <SettingsCard>
          <SettingsCardContent>
            <SyncField problem={deviceNameProblem}>
              <Input
                label={m.settings_sync_device_name()}
                aria-label={m.settings_sync_device_name()}
                aria-invalid={deviceNameProblem !== undefined}
                disabled={starting}
                value={deviceName}
                onChange={(event) => setDeviceName(event.target.value)}
              />
            </SyncField>
          </SettingsCardContent>
        </SettingsCard>

        <SyncJoinField
          value={strategy}
          onChange={setStrategy}
          disabled={starting}
        />

        <SyncPolicyField
          value={policy}
          onChange={setPolicy}
          disabled={starting}
        />
      </ItemGroup>

      <Alert
        className="mt-4"
        tone="warning"
        icon={<LockOpenRightOutlineRounded />}
        data-slot="sync-unencrypted-notice"
      >
        {m.settings_sync_unencrypted_notice()}
      </Alert>

      {/* Stays in reach at the bottom however long the form above is. */}
      <div
        className={cn(
          'sticky bottom-0 z-10 flex flex-col gap-3 py-3',
          'bg-surface-container-low dark:bg-surface',
          '-mx-1 px-1',
        )}
        data-slot="sync-setup-actions"
      >
        {(firstProblem || deviceNameProblem) && (
          <Alert variant="tonal" tone="error" data-slot="sync-setup-problem">
            {m.settings_sync_fix_field({
              field: firstProblem
                ? FIELD_LABELS[firstProblem]()
                : m.settings_sync_device_name(),
            })}
          </Alert>
        )}

        <p
          className="text-on-surface-variant text-sm"
          data-slot="sync-backup-notice"
        >
          {m.settings_sync_backup_notice()}
        </p>

        <SyncConnectionTestResult result={test.result} />

        <div className="flex flex-wrap justify-end gap-2">
          <SyncConnectionTestButton
            test={{ ...test, run: handleTest }}
            disabled={draft.needsCredentials}
          />

          <Button
            variant="flat"
            loading={starting}
            disabled={starting || draft.needsCredentials}
            onClick={handleStart}
            data-slot="sync-start"
          >
            {m.settings_sync_enable()}
          </Button>
        </div>
      </div>
    </ItemSection>
  )
}
