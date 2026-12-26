import BackupOutlineRounded from '~icons/material-symbols/backup-outline-rounded'
import ExpandMoreRounded from '~icons/material-symbols/expand-more-rounded'
import FolderOpenRounded from '~icons/material-symbols/folder-open-rounded'
import { useState } from 'react'
import {
  Item,
  ItemAction,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemSection,
  ItemSectionDescription,
  ItemSectionHeader,
  ItemSectionTitle,
  ItemTitle,
} from '@nyanpasu/ui/item-group'
import { Modal } from '@nyanpasu/ui/modal'
import { m } from '@/paraglide/messages'
import { formatError } from '@/utils'
import { formatBytes } from '@/utils/format-bytes'
import { message } from '@/utils/notification'
import { useLockFn } from '@nyanpasu/hooks'
import { PlatformDesktop } from '@nyanpasu/platform/react'
import { useAppDirs, useConfigBackups, useQueryApi } from '@nyanpasu/query'
import type { ConfigBackupEntry } from '@nyanpasu/rpc/types'
import {
  StorageBackupDeleteDialog,
  StorageBackupItem,
} from './storage-backup-item'

/** Equals the number of backups kept, so the list folds only when more pile up. */
const VISIBLE_BACKUPS = 6

const createDescription = (
  backups: ConfigBackupEntry[] | undefined,
  creating: boolean,
) => {
  if (creating) {
    return m.settings_storage_backup_creating()
  }

  if (!backups) {
    return undefined
  }

  if (backups.length === 0) {
    return m.settings_storage_backup_create_empty()
  }

  return m.settings_storage_backup_create_summary({
    count: backups.length,
    size: formatBytes(backups.reduce((sum, { bytes }) => sum + bytes, 0)),
  })
}

/** Opens the folder on the computer running the app. */
function StorageBackupsFolder() {
  const api = useQueryApi()
  const { locations } = useAppDirs()

  const handleOpenFolder = useLockFn(async () => {
    try {
      await api.openBackupsDir()
    } catch (error) {
      await message(formatError(error), { kind: 'error', error })
    }
  })

  const backupsDir = locations.data?.backups

  return (
    <ItemAction
      leading={<FolderOpenRounded />}
      leadingVariant="tonal"
      title={m.settings_storage_backup_open_folder()}
      description={
        backupsDir && (
          <span className="block truncate font-mono text-xs" title={backupsDir}>
            {backupsDir}
          </span>
        )
      }
      showChevron={false}
      onClick={handleOpenFolder}
      data-slot="storage-backup-open-folder"
    />
  )
}

function StorageBackupActions({
  backups,
}: {
  backups: ConfigBackupEntry[] | undefined
}) {
  const { create } = useConfigBackups()
  const handleCreate = useLockFn(async () => {
    try {
      await create.mutateAsync()
    } catch (error) {
      await message(
        m.settings_storage_backup_create_failed({ error: formatError(error) }),
        { kind: 'error', error },
      )
    }
  })

  return (
    <ItemGroup data-slot="storage-backup-actions">
      <ItemAction
        leading={<BackupOutlineRounded />}
        leadingVariant="tonal"
        title={m.settings_storage_backup_create()}
        description={createDescription(backups, create.isPending)}
        showChevron={false}
        disabled={create.isPending}
        onClick={handleCreate}
        data-slot="storage-backup-create"
      />

      {backups != null && backups.length > 0 && (
        <PlatformDesktop>
          <StorageBackupsFolder />
        </PlatformDesktop>
      )}
    </ItemGroup>
  )
}

function StorageBackupsEmpty() {
  return (
    <Item data-slot="storage-backups-empty">
      <ItemContent>
        <ItemTitle>{m.settings_storage_backups_empty_title()}</ItemTitle>

        <ItemDescription>
          {m.settings_storage_backups_empty_description()}
        </ItemDescription>
      </ItemContent>
    </Item>
  )
}

function StorageBackupsFailed({ error }: { error: unknown }) {
  return (
    <Item data-slot="storage-backups-failed">
      <ItemContent>
        <ItemTitle>{m.settings_storage_backups_failed()}</ItemTitle>

        <ItemDescription role="alert" className="text-error">
          {formatError(error)}
        </ItemDescription>
      </ItemContent>
    </Item>
  )
}

function StorageBackupRows({
  backups,
  onDelete,
}: {
  backups: ConfigBackupEntry[]
  onDelete: (backup: ConfigBackupEntry) => void
}) {
  const [expanded, setExpanded] = useState(false)
  const [now] = useState(() => Date.now())

  const visible = expanded ? backups : backups.slice(0, VISIBLE_BACKUPS)
  const hidden = backups.length - visible.length

  return (
    <ItemGroup className="mt-3" data-slot="storage-backup-list">
      {visible.map((backup) => (
        <StorageBackupItem
          key={backup.name}
          backup={backup}
          now={now}
          onDelete={onDelete}
        />
      ))}

      {hidden > 0 && (
        <ItemAction
          leading={<ExpandMoreRounded />}
          title={m.settings_storage_backups_show_more({ count: hidden })}
          showChevron={false}
          onClick={() => setExpanded(true)}
          data-slot="storage-backups-show-more"
        />
      )}
    </ItemGroup>
  )
}

function StorageBackupListContent({
  onDelete,
}: {
  onDelete: (backup: ConfigBackupEntry) => void
}) {
  const { query } = useConfigBackups()

  if (query.data && query.data.length > 0) {
    return <StorageBackupRows backups={query.data} onDelete={onDelete} />
  }

  if (query.data) {
    return (
      <ItemGroup className="mt-3">
        <StorageBackupsEmpty />
      </ItemGroup>
    )
  }

  if (query.isError) {
    return (
      <ItemGroup className="mt-3">
        <StorageBackupsFailed error={query.error} />
      </ItemGroup>
    )
  }

  return null
}

/** The backups and the one delete dialog their menus open. */
function StorageBackupList() {
  // Kept after the dialog closes so its content stays during the exit; the
  // dialog stays mounted even when the last backup is deleted.
  const [deleting, setDeleting] = useState<ConfigBackupEntry | null>(null)

  return (
    <Modal>
      <StorageBackupListContent onDelete={setDeleting} />

      <StorageBackupDeleteDialog backup={deleting} />
    </Modal>
  )
}

export default function StorageBackupsSection() {
  const { query } = useConfigBackups()

  return (
    <ItemSection data-slot="storage-backups-section">
      <ItemSectionHeader>
        <ItemSectionTitle>
          {m.settings_storage_backups_label()}
        </ItemSectionTitle>
      </ItemSectionHeader>

      <ItemSectionDescription>
        {m.settings_storage_backups_description()}
      </ItemSectionDescription>

      <StorageBackupActions backups={query.data} />

      <StorageBackupList />
    </ItemSection>
  )
}
