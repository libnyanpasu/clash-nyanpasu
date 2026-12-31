import LinkOffRounded from '~icons/material-symbols/link-off-rounded'
import LockOpenRightOutlineRounded from '~icons/material-symbols/lock-open-right-outline-rounded'
import { Alert } from '@nyanpasu/ui/alert'
import { Badge } from '@nyanpasu/ui/badge'
import { Button } from '@nyanpasu/ui/button'
import {
  DialogBody,
  DialogClose,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@nyanpasu/ui/dialog'
import {
  ItemAction,
  ItemGroup,
  ItemSection,
  ItemSectionHeader,
  ItemSectionTitle,
} from '@nyanpasu/ui/item-group'
import { Modal, ModalTrigger, useModal } from '@nyanpasu/ui/modal'
import { m } from '@/paraglide/messages'
import { formatError } from '@/utils'
import { message } from '@/utils/notification'
import { useLockFn } from '@nyanpasu/hooks'
import { useSync } from '@nyanpasu/query'
import type { SyncSettingsView } from '@nyanpasu/rpc/types'
import {
  SYNC_PROVIDER_ICONS,
  SyncConnectionFields,
  SyncConnectionTestButton,
  SyncConnectionTestResult,
  SyncProviderChoice,
  useSyncConnectionTest,
} from './sync-connection'
import { SYNC_PROVIDER_LABELS } from './sync-labels'
import {
  findProviderProblems,
  useSyncProviderDraft,
} from './sync-provider-draft'
import { ReplicaEditor, ReplicaRow, TargetDetails } from './sync-replicas'

/** The connection form in a dialog; its draft starts over at each opening. */
function SyncConnectionDialog({ view }: { view: SyncSettingsView }) {
  const sync = useSync()
  const { setOpen } = useModal()
  const draft = useSyncProviderDraft(view)
  const problems = findProviderProblems(draft)
  const invalid = draft.needsCredentials || Object.keys(problems).length > 0
  const test = useSyncConnectionTest(view.settings, draft)

  const saving = sync.configure.isPending

  const handleSave = useLockFn(async () => {
    try {
      await sync.configure.mutateAsync({
        settings: test.candidate,
        secrets: draft.secrets,
      })
      message(m.settings_sync_saved())
      setOpen(false)
    } catch (error) {
      message(formatError(error), { kind: 'error', error })
    }
  })

  return (
    <DialogContent
      surfaceClassName="w-[32rem] max-w-[calc(100vw-2rem)]"
      dismissible={!saving}
      data-slot="sync-connection-dialog"
    >
      <DialogHeader>
        <DialogTitle>{m.settings_sync_storage_edit()}</DialogTitle>
      </DialogHeader>

      <DialogBody>
        <SyncProviderChoice draft={draft} kinds={view.provider_kinds} />

        <ItemGroup>
          <SyncConnectionFields draft={draft} problems={problems} />
        </ItemGroup>

        <SyncConnectionTestResult result={test.result} />
      </DialogBody>

      <DialogFooter>
        <SyncConnectionTestButton test={test} disabled={invalid} />

        <div className="flex-1" />

        <DialogClose disabled={saving}>{m.common_cancel()}</DialogClose>

        <Button
          variant="flat"
          loading={saving}
          disabled={saving || invalid}
          onClick={handleSave}
          data-slot="sync-connection-save"
        >
          {m.settings_sync_save()}
        </Button>
      </DialogFooter>
    </DialogContent>
  )
}

export function useDisableSync(disable: ReturnType<typeof useSync>['disable']) {
  return useLockFn(() =>
    disable.mutateAsync().catch((error) => {
      message(formatError(error), { kind: 'error', error })
    }),
  )
}

/** Where the vault lives, a way to change it, and turning sync off. */
export default function SyncStorageSection({
  view,
}: {
  view: SyncSettingsView
}) {
  const { disable, status, replicaAction, saveReplica } = useSync()
  const handleDisable = useDisableSync(disable)
  const provider = view.settings.provider
  const enabled = view.settings.enabled
  const ProviderIcon = provider ? SYNC_PROVIDER_ICONS[provider.kind] : null

  return (
    <ItemSection data-slot="sync-storage-section">
      <ItemSectionHeader>
        <ItemSectionTitle>{m.settings_sync_storage_label()}</ItemSectionTitle>
        {enabled && provider && (
          <ReplicaEditor view={view} save={saveReplica} />
        )}
      </ItemSectionHeader>

      <ItemGroup>
        {enabled && provider && ProviderIcon && (
          <Modal key={view.settings.primary_id}>
            <ModalTrigger asChild>
              <ItemAction
                leading={<ProviderIcon />}
                leadingVariant="tonal"
                title={SYNC_PROVIDER_LABELS[provider.kind]()}
                description={
                  <TargetDetails
                    provider={provider}
                    network={view.settings.network}
                    status={status.data}
                  />
                }
                value={
                  <Badge variant="primary">{m.settings_sync_primary()}</Badge>
                }
                data-slot="sync-storage-provider"
              />
            </ModalTrigger>

            <SyncConnectionDialog view={view} />
          </Modal>
        )}

        {view.settings.replicas?.map((target) => (
          <ReplicaRow
            key={target.id}
            target={target}
            view={view}
            status={status.data}
            action={replicaAction}
            save={saveReplica}
          />
        ))}

        {enabled && (
          <ItemAction
            leading={<LinkOffRounded />}
            leadingVariant="tonal"
            title={m.settings_sync_disable()}
            description={m.settings_sync_disable_description()}
            destructive
            showChevron={false}
            disabled={disable.isPending}
            onClick={handleDisable}
            data-slot="sync-disable"
          />
        )}
      </ItemGroup>

      {enabled && (
        <Alert
          tone="warning"
          className="mt-3"
          icon={<LockOpenRightOutlineRounded />}
          data-slot="sync-unencrypted-notice"
        >
          {m.settings_sync_unencrypted_notice()}
        </Alert>
      )}
    </ItemSection>
  )
}
