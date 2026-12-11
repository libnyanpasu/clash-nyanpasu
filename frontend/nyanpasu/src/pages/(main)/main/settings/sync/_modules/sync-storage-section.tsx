import LinkOffRounded from '~icons/material-symbols/link-off-rounded'
import LockOpenRightOutlineRounded from '~icons/material-symbols/lock-open-right-outline-rounded'
import { Alert } from '@nyanpasu/ui/alert'
import { Button } from '@nyanpasu/ui/button'
import { Card, CardContent, CardFooter, CardHeader } from '@nyanpasu/ui/card'
import {
  ItemAction,
  ItemGroup,
  ItemSection,
  ItemSectionHeader,
  ItemSectionTitle,
} from '@nyanpasu/ui/item-group'
import {
  Modal,
  ModalClose,
  ModalContent,
  ModalTitle,
  ModalTrigger,
  useModal,
} from '@nyanpasu/ui/modal'
import { m } from '@/paraglide/messages'
import { formatError } from '@/utils'
import { message } from '@/utils/notification'
import { useLockFn } from '@nyanpasu/hooks'
import { useSync } from '@nyanpasu/query'
import type { ProviderConfig, SyncSettingsView } from '@nyanpasu/rpc/types'
import {
  SYNC_PROVIDER_ICONS,
  SyncConnectionFields,
  SyncConnectionTestButton,
  SyncConnectionTestResult,
  SyncProviderChoice,
  useSyncConnectionTest,
} from './sync-connection'
import { SYNC_NETWORK_LABELS, SYNC_PROVIDER_LABELS } from './sync-labels'
import { useSyncProviderDraft } from './sync-provider-draft'

const describeLocation = (provider: ProviderConfig) => {
  switch (provider.kind) {
    case 'webdav':
      return [provider.endpoint, provider.root].filter(Boolean).join(' · ')
    case 's3':
      return [provider.bucket, provider.root].filter(Boolean).join(' · ')
    case 'fs':
      return provider.root
  }
}

/** The connection form in a dialog; its draft starts over at each opening. */
function SyncConnectionDialog({ view }: { view: SyncSettingsView }) {
  const sync = useSync()
  const { setOpen } = useModal()
  const draft = useSyncProviderDraft(view.settings, view.provider_kinds)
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
    <Card
      className="w-[32rem] max-w-[calc(100vw-2rem)]"
      data-slot="sync-connection-dialog"
    >
      <CardHeader>
        <ModalTitle>{m.settings_sync_storage_edit()}</ModalTitle>
      </CardHeader>

      <CardContent className="flex flex-col gap-4">
        <SyncProviderChoice draft={draft} kinds={view.provider_kinds} />

        <ItemGroup>
          <SyncConnectionFields
            draft={draft}
            credentialsPresent={view.credentials_present}
          />
        </ItemGroup>

        <SyncConnectionTestResult result={test.result} />
      </CardContent>

      <CardFooter className="flex-wrap gap-1">
        <SyncConnectionTestButton test={test} />

        <Button
          variant="flat"
          loading={saving}
          disabled={saving}
          onClick={handleSave}
          data-slot="sync-connection-save"
        >
          {m.settings_sync_save()}
        </Button>

        <ModalClose disabled={saving}>{m.common_cancel()}</ModalClose>
      </CardFooter>
    </Card>
  )
}

/** Where the vault lives, a way to change it, and turning sync off. */
export default function SyncStorageSection({
  view,
}: {
  view: SyncSettingsView
}) {
  const sync = useSync()
  const provider = view.settings.provider

  const handleDisable = useLockFn(async () => {
    try {
      await sync.disable.mutateAsync()
    } catch (error) {
      message(formatError(error), { kind: 'error', error })
    }
  })

  const ProviderIcon = provider ? SYNC_PROVIDER_ICONS[provider.kind] : null

  return (
    <ItemSection data-slot="sync-storage-section">
      <ItemSectionHeader>
        <ItemSectionTitle>{m.settings_sync_storage_label()}</ItemSectionTitle>
      </ItemSectionHeader>

      <ItemGroup>
        {provider && ProviderIcon && (
          <Modal>
            <ModalTrigger asChild>
              <ItemAction
                leading={<ProviderIcon />}
                leadingVariant="tonal"
                title={SYNC_PROVIDER_LABELS[provider.kind]()}
                description={
                  <span className="block truncate font-mono text-xs">
                    {describeLocation(provider)}
                  </span>
                }
                value={SYNC_NETWORK_LABELS[view.settings.network]()}
                data-slot="sync-storage-provider"
              />
            </ModalTrigger>

            <ModalContent dismissible={!sync.configure.isPending}>
              <SyncConnectionDialog view={view} />
            </ModalContent>
          </Modal>
        )}

        <ItemAction
          leading={<LinkOffRounded />}
          leadingVariant="tonal"
          title={m.settings_sync_disable()}
          description={m.settings_sync_disable_description()}
          destructive
          showChevron={false}
          disabled={sync.disable.isPending}
          onClick={handleDisable}
          data-slot="sync-disable"
        />
      </ItemGroup>

      <Alert
        tone="warning"
        className="mt-3"
        icon={<LockOpenRightOutlineRounded />}
        data-slot="sync-unencrypted-notice"
      >
        {m.settings_sync_unencrypted_notice()}
      </Alert>
    </ItemSection>
  )
}
