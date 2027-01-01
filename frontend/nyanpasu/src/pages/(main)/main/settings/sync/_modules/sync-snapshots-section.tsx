import DescriptionOutlineRounded from '~icons/material-symbols/description-outline-rounded'
import HistoryRounded from '~icons/material-symbols/history-rounded'
import ImageOutlineRounded from '~icons/material-symbols/image-outline-rounded'
import ListAltOutlineRounded from '~icons/material-symbols/list-alt-outline-rounded'
import TuneRounded from '~icons/material-symbols/tune-rounded'
import { useRef, type ComponentType } from 'react'
import { Button } from '@nyanpasu/ui/button'
import {
  DialogBody,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@nyanpasu/ui/dialog'
import {
  Item,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemLeading,
  ItemSection,
  ItemSectionDescription,
  ItemSectionHeader,
  ItemSectionTitle,
  ItemTitle,
  ItemTrailing,
} from '@nyanpasu/ui/item-group'
import { Modal, ModalTrigger, useModal } from '@nyanpasu/ui/modal'
import { ScrollArea } from '@nyanpasu/ui/scroll-area'
import { m } from '@/paraglide/messages'
import { formatError } from '@/utils'
import { formatDate } from '@/utils/date'
import { message } from '@/utils/notification'
import { useLockFn } from '@nyanpasu/hooks'
import { useSync } from '@nyanpasu/query'
import type { SnapshotSummary } from '@nyanpasu/rpc/types'

/** What a snapshot can hold, by its logical paths: a document or a folder. */
const RESTORE_KINDS: {
  path: string
  label: () => string
  icon: ComponentType
}[] = [
  {
    path: 'app/application',
    label: m.settings_sync_restore_application,
    icon: TuneRounded,
  },
  {
    path: 'app/clash',
    label: m.settings_sync_restore_clash,
    icon: TuneRounded,
  },
  {
    path: 'app/profiles',
    label: m.settings_sync_restore_profiles,
    icon: ListAltOutlineRounded,
  },
  {
    path: 'profiles/',
    label: m.settings_sync_restore_profile_files,
    icon: DescriptionOutlineRounded,
  },
  {
    path: 'icons/',
    label: m.settings_sync_restore_icons,
    icon: ImageOutlineRounded,
  },
]

const formatTaken = (snapshot: SnapshotSummary) =>
  formatDate(snapshot.created_at, 'yyyy-MM-dd HH:mm')

function RestoreDialog({ snapshot }: { snapshot: SnapshotSummary }) {
  const { setOpen } = useModal()
  const { restoreSnapshot } = useSync()
  const cancel = useRef<HTMLButtonElement>(null)

  const handleRestore = useLockFn(async () => {
    try {
      await restoreSnapshot.mutateAsync(snapshot.id)
      setOpen(false)
      message(m.settings_sync_restored())
    } catch (error) {
      message(formatError(error), { kind: 'error', error })
    }
  })

  return (
    <DialogContent
      size="lg"
      data-slot="sync-restore-dialog"
      dismissible={!restoreSnapshot.isPending}
      onOpenAutoFocus={(event) => {
        event.preventDefault()
        cancel.current?.focus()
      }}
    >
      <DialogHeader>
        <DialogTitle>
          {m.settings_sync_restore_title({
            date: formatTaken(snapshot),
          })}
        </DialogTitle>
        <DialogDescription>
          {m.settings_sync_restore_description()}
        </DialogDescription>
      </DialogHeader>

      <DialogBody className="p-0">
        <ScrollArea
          fade="vertical"
          className="min-h-0"
          viewportClassName="max-h-[45vh]"
        >
          <ItemGroup data-slot="sync-restore-items" className="px-4 py-2">
            {RESTORE_KINDS.map(({ path, label, icon: Icon }) => {
              const folder = path.endsWith('/')
              const items = snapshot.items.filter((item) =>
                folder ? item.startsWith(path) : item === path,
              )

              if (items.length === 0) {
                return null
              }

              return (
                <Item
                  key={path}
                  className="bg-surface-container dark:bg-surface-container-highest"
                >
                  <ItemLeading>
                    <Icon />
                  </ItemLeading>

                  <ItemContent>
                    <ItemTitle>{label()}</ItemTitle>

                    {folder && (
                      <ItemDescription className="break-all">
                        {items
                          .map((item) => item.slice(path.length))
                          .join(', ')}
                      </ItemDescription>
                    )}
                  </ItemContent>
                </Item>
              )
            })}
          </ItemGroup>
        </ScrollArea>
      </DialogBody>
      <DialogFooter>
        <DialogClose
          ref={cancel}
          disabled={restoreSnapshot.isPending}
          data-slot="sync-restore-cancel"
        >
          {m.common_cancel()}
        </DialogClose>
        <Button
          variant="flat"
          loading={restoreSnapshot.isPending}
          data-slot="sync-restore-confirm"
          disabled={restoreSnapshot.isPending}
          onClick={handleRestore}
        >
          {m.settings_sync_restore()}
        </Button>
      </DialogFooter>
    </DialogContent>
  )
}

function SyncSnapshotItem({ snapshot }: { snapshot: SnapshotSummary }) {
  return (
    <Item data-slot="sync-snapshot-item">
      <ItemLeading variant="tonal">
        <HistoryRounded />
      </ItemLeading>

      <ItemContent>
        <ItemTitle className="tabular-nums">{formatTaken(snapshot)}</ItemTitle>

        <ItemDescription className="truncate" title={snapshot.items.join('\n')}>
          {m.settings_sync_snapshot_items({ count: snapshot.items.length })}
        </ItemDescription>
      </ItemContent>

      <ItemTrailing>
        <Modal>
          <ModalTrigger asChild>
            <Button variant="stroked">{m.settings_sync_restore()}</Button>
          </ModalTrigger>
          <RestoreDialog snapshot={snapshot} />
        </Modal>
      </ItemTrailing>
    </Item>
  )
}

/** Local values sync or a restore replaced, each restorable as a whole. */
export default function SyncSnapshotsSection() {
  const { snapshots } = useSync()

  return (
    <ItemSection data-slot="sync-snapshots-section">
      <ItemSectionHeader>
        <ItemSectionTitle>{m.settings_sync_snapshots_title()}</ItemSectionTitle>
      </ItemSectionHeader>

      <ItemSectionDescription>
        {m.settings_sync_snapshots_description()}{' '}
        {m.settings_sync_external_notice()}
      </ItemSectionDescription>

      <ItemGroup>
        {snapshots.data?.map((snapshot) => (
          <SyncSnapshotItem key={snapshot.id} snapshot={snapshot} />
        ))}

        {snapshots.data?.length === 0 && (
          <Item>
            <ItemContent>
              <ItemDescription>
                {m.settings_sync_no_snapshots()}
              </ItemDescription>
            </ItemContent>
          </Item>
        )}
      </ItemGroup>
    </ItemSection>
  )
}
