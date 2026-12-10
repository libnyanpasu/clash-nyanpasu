import CloudSyncRounded from '~icons/material-symbols/cloud-sync-rounded'
import { Alert } from '@nyanpasu/ui/alert'
import { Button } from '@nyanpasu/ui/button'
import { Modal, ModalTrigger } from '@nyanpasu/ui/modal'
import { m } from '@/paraglide/messages'
import { formatError } from '@/utils'
import { message } from '@/utils/notification'
import { PlatformDesktop } from '@nyanpasu/platform/react'
import { useSync } from '@nyanpasu/query'
import {
  SettingsCard,
  SettingsCardContent,
  SettingsCardFooter,
} from '../../../_modules/settings-card'
import SyncCardHeader from './sync-card-header'
import SyncDeletionNotice from './sync-deletion-notice'
import SyncJoinDialog from './sync-join-dialog'

export default function SyncStatusCard() {
  return (
    <PlatformDesktop
      fallback={
        <SettingsCard data-slot="sync-status-card">
          <SyncCardHeader icon={CloudSyncRounded}>
            {m.settings_sync_status_title()}
          </SyncCardHeader>
          <SettingsCardContent className="pt-2">
            <p className="text-on-surface-variant text-sm">
              {m.settings_sync_desktop_only()}
            </p>
          </SettingsCardContent>
        </SettingsCard>
      }
    >
      <SyncStatusControls />
    </PlatformDesktop>
  )
}

function SyncStatusControls() {
  const sync = useSync()
  const status = sync.status.data
  const settings = sync.settings.data?.settings
  const availability = status?.availability ?? 'disabled'
  const running = status != null && status.phase !== 'idle'

  const save = async (operation: Promise<unknown>) => {
    try {
      await operation
      return true
    } catch (error) {
      message(formatError(error), { kind: 'error', error })
      return false
    }
  }

  const lastResult = status?.last_result
  const enabled = settings?.enabled ?? false
  const actionPending = enabled ? sync.syncNow.isPending : sync.enable.isPending
  const needsJoin = !enabled && settings?.join_strategy == null
  const supported = availability !== 'unsupported'

  const run = () => {
    if (enabled) return save(sync.syncNow.mutateAsync(null))
    return save(sync.enable.mutateAsync(null))
  }

  return (
    <SettingsCard data-slot="sync-status-card">
      <SyncCardHeader icon={CloudSyncRounded}>
        {m.settings_sync_status_title()}
      </SyncCardHeader>
      <SettingsCardContent className="gap-2 pt-2 text-sm">
        {availability === 'unsupported' ? (
          <p className="text-on-surface-variant">
            {m.settings_sync_unavailable()}
          </p>
        ) : (
          <>
            <Row
              label={m.settings_sync_phase()}
              value={
                status?.phase == null || status.phase === 'idle'
                  ? m.settings_sync_phase_idle()
                  : m.settings_sync_phase_value({ phase: status.phase })
              }
            />
            <Row
              label={m.settings_sync_last_result()}
              value={lastResult ?? m.settings_sync_never()}
            />
            <Row
              label={m.settings_sync_conflicts()}
              value={String(status?.open_conflicts ?? 0)}
            />
            {status?.head ? (
              <Row
                label={m.settings_sync_head_device()}
                value={`${status.head.device_name} · ${status.head.generation}`}
              />
            ) : null}
            {status?.last_error ? (
              <Row
                label={m.settings_sync_last_error()}
                value={status.last_error.kind}
              />
            ) : null}
            {status?.diverged ? (
              <p className="text-on-surface-variant">
                {m.settings_sync_diverged()}
              </p>
            ) : null}
            {status?.vault_changed ? (
              <Alert tone="info" role="status" className="flex-col">
                <p>{m.settings_sync_vault_changed()}</p>
                <Button
                  variant="stroked"
                  disabled={sync.acknowledgeVaultChange.isPending}
                  onClick={() =>
                    save(sync.acknowledgeVaultChange.mutateAsync())
                  }
                >
                  {m.settings_sync_vault_changed_dismiss()}
                </Button>
              </Alert>
            ) : null}
            {status?.pending_deletions ? (
              <SyncDeletionNotice
                approval={status.pending_deletions}
                pending={sync.syncNow.isPending}
                onConfirm={(id) => save(sync.syncNow.mutateAsync(id))}
              />
            ) : null}
            {availability === 'paused' ? (
              <Alert tone="error" role="alert">
                {m.settings_sync_state_unavailable()}
              </Alert>
            ) : null}
          </>
        )}
      </SettingsCardContent>
      {supported ? (
        <SettingsCardFooter className="justify-end gap-2">
          {settings?.enabled ? (
            <Button
              variant="stroked"
              disabled={sync.disable.isPending}
              onClick={() => save(sync.disable.mutateAsync())}
            >
              {m.settings_sync_disable()}
            </Button>
          ) : null}
          <Modal>
            <SyncPrimaryAction
              enabled={enabled}
              needsJoin={needsJoin}
              disabled={
                running ||
                actionPending ||
                !settings ||
                availability === 'paused'
              }
              onRun={run}
            />

            <SyncJoinDialog
              pending={sync.enable.isPending}
              onEnable={(strategy) => save(sync.enable.mutateAsync(strategy))}
            />
          </Modal>
        </SettingsCardFooter>
      ) : null}
    </SettingsCard>
  )
}

function SyncPrimaryAction({
  enabled,
  needsJoin,
  disabled,
  onRun,
}: {
  enabled: boolean
  needsJoin: boolean
  disabled: boolean
  onRun: () => Promise<boolean>
}) {
  if (needsJoin) {
    return (
      <ModalTrigger asChild>
        <Button disabled={disabled}>{m.settings_sync_enable()}</Button>
      </ModalTrigger>
    )
  }

  return (
    <Button disabled={disabled} onClick={onRun}>
      {enabled ? m.settings_sync_now() : m.settings_sync_enable()}
    </Button>
  )
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between gap-4">
      <span className="text-on-surface-variant">{label}</span>
      <span className="truncate">{value}</span>
    </div>
  )
}
