import LockOpenRightOutlineRounded from '~icons/material-symbols/lock-open-right-outline-rounded'
import { useState } from 'react'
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
import {
  SettingsCard,
  SettingsCardContent,
  SettingsLabel,
} from '../../../_modules/settings-card'
import {
  SyncConnectionFields,
  SyncConnectionTestButton,
  SyncConnectionTestResult,
  SyncProviderChoice,
  useSyncConnectionTest,
} from './sync-connection'
import SyncPolicyField from './sync-policy-field'
import { useSyncProviderDraft } from './sync-provider-draft'

/**
 * The first run: where the vault lives, how to reach it, what this device is
 * called and how it settles conflicts, then a check and the first sync.
 */
export default function SyncSetupSection({ view }: { view: SyncSettingsView }) {
  const sync = useSync()
  const draft = useSyncProviderDraft(view.settings, view.provider_kinds)
  const [deviceName, setDeviceName] = useState(view.settings.device_name)
  const [policy, setPolicy] = useState(view.settings.conflict_policy)

  const test = useSyncConnectionTest(view.settings, draft)
  const starting = sync.configure.isPending || sync.enable.isPending

  const handleStart = useLockFn(async () => {
    try {
      await sync.configure.mutateAsync({
        settings: {
          ...test.candidate,
          device_name: deviceName,
          conflict_policy: policy,
        },
        secrets: draft.secrets,
      })
      await sync.enable.mutateAsync()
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
        <SyncConnectionFields
          draft={draft}
          credentialsPresent={view.credentials_present}
        />
      </ItemGroup>

      <SettingsLabel>{m.settings_sync_this_device_label()}</SettingsLabel>

      <ItemGroup>
        <SettingsCard>
          <SettingsCardContent>
            <Input
              label={m.settings_sync_device_name()}
              aria-label={m.settings_sync_device_name()}
              value={deviceName}
              onChange={(event) => setDeviceName(event.target.value)}
            />
          </SettingsCardContent>
        </SettingsCard>

        <SyncPolicyField value={policy} onChange={setPolicy} />
      </ItemGroup>

      <div className="mt-4 flex flex-col gap-3" data-slot="sync-setup-actions">
        <Alert
          tone="warning"
          icon={<LockOpenRightOutlineRounded />}
          data-slot="sync-unencrypted-notice"
        >
          {m.settings_sync_unencrypted_notice()}
        </Alert>

        <SyncConnectionTestResult result={test.result} />

        <div className="flex flex-wrap justify-end gap-2">
          <SyncConnectionTestButton test={test} />

          <Button
            variant="flat"
            loading={starting}
            disabled={starting || deviceName.trim() === ''}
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
