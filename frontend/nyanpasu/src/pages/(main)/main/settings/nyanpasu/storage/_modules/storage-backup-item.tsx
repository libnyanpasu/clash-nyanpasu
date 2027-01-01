import DeleteOutlineRounded from '~icons/material-symbols/delete-outline-rounded'
import MoreVertRounded from '~icons/material-symbols/more-vert-rounded'
import OpenInNewRounded from '~icons/material-symbols/open-in-new-rounded'
import { cva } from 'class-variance-authority'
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
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@nyanpasu/ui/dropdown-menu'
import {
  Item,
  ItemContent,
  ItemDescription,
  ItemTitle,
  ItemTrailing,
  ItemValue,
} from '@nyanpasu/ui/item-group'
import { ModalAnchor, useModal } from '@nyanpasu/ui/modal'
import { m } from '@/paraglide/messages'
import { getLocale } from '@/paraglide/runtime'
import { formatError } from '@/utils'
import { formatDate, formatRelativeTime } from '@/utils/date'
import { formatBytes } from '@/utils/format-bytes'
import { message } from '@/utils/notification'
import { useLockFn } from '@nyanpasu/hooks'
import { PlatformDesktop } from '@nyanpasu/platform/react'
import { useConfigBackups } from '@nyanpasu/query'
import type { ConfigBackupEntry, ConfigBackupOrigin } from '@nyanpasu/rpc/types'

export const backupKindChipVariants = cva(
  'shrink-0 rounded-full px-2 py-0.5 text-xs leading-4 font-medium',
  {
    variants: {
      kind: {
        sync: 'bg-primary-container text-on-primary-container',
        manual: 'bg-secondary-container text-on-secondary-container',
        migration: 'bg-tertiary-container text-on-tertiary-container',
        other: 'bg-surface-container-highest text-on-surface-variant',
      },
    },
  },
)

const BACKUP_KIND_LABELS: Record<ConfigBackupOrigin['type'], () => string> = {
  manual: m.settings_storage_backup_kind_manual,
  sync: m.settings_storage_backup_kind_sync,
  migration: m.settings_storage_backup_kind_migration,
  other: m.settings_storage_backup_kind_other,
}

/** When the backup was taken, or its name when nothing records the time. */
export const backupTitle = (backup: ConfigBackupEntry) => {
  if (backup.created_at_ms == null) {
    return backup.name
  }

  return formatDate(backup.created_at_ms, 'yyyy-MM-dd HH:mm')
}

/** The time with its year dropped in a narrow window, so the kind label stays whole. */
function StorageBackupTime({ backup }: { backup: ConfigBackupEntry }) {
  if (backup.created_at_ms == null) {
    return <span className="truncate">{backup.name}</span>
  }

  return (
    <span className="truncate tabular-nums" title={backupTitle(backup)}>
      <span className="max-sm:hidden">
        {formatDate(backup.created_at_ms, 'yyyy-')}
      </span>
      {formatDate(backup.created_at_ms, 'MM-dd HH:mm')}
    </span>
  )
}

const backupVersion = (backup: ConfigBackupEntry) => {
  const { origin } = backup

  if (
    origin.type === 'migration' &&
    origin.from != null &&
    origin.target != null
  ) {
    return `v${origin.from} → v${origin.target}`
  }

  if (backup.app_version != null) {
    return `v${backup.app_version}`
  }

  return null
}

const backupDescription = (backup: ConfigBackupEntry, now: number) =>
  [
    backupVersion(backup),
    backup.created_at_ms != null
      ? formatRelativeTime(backup.created_at_ms, now, getLocale())
      : null,
    backup.pruned_next ? m.settings_storage_backup_pruned_next() : null,
  ]
    .filter((part) => part != null)
    .join(' · ')

function StorageBackupMenu({
  backup,
  onDelete,
}: {
  backup: ConfigBackupEntry
  onDelete: (backup: ConfigBackupEntry) => void
}) {
  const { setOpen } = useModal()
  const { open } = useConfigBackups()

  const handleOpen = async () => {
    try {
      await open.mutateAsync(backup.name)
    } catch (error) {
      await message(formatError(error), { kind: 'error', error })
    }
  }

  const handleDelete = () => {
    onDelete(backup)
    setOpen(true)
  }

  return (
    <DropdownMenu>
      <ModalAnchor className="w-fit">
        <DropdownMenuTrigger asChild>
          <Button
            icon
            className="size-9 shrink-0"
            aria-label={m.settings_storage_backup_actions({
              name: backupTitle(backup),
            })}
            data-slot="storage-backup-menu"
          >
            <MoreVertRounded className="size-5" aria-hidden />
          </Button>
        </DropdownMenuTrigger>
      </ModalAnchor>

      <DropdownMenuContent align="end">
        <PlatformDesktop>
          <DropdownMenuItem onSelect={handleOpen}>
            <OpenInNewRounded className="size-5" aria-hidden />
            {m.settings_storage_backup_open()}
          </DropdownMenuItem>

          <DropdownMenuSeparator />
        </PlatformDesktop>

        <DropdownMenuItem className="text-error" onSelect={handleDelete}>
          <DeleteOutlineRounded className="size-5" aria-hidden />
          {m.settings_storage_backup_delete()}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/**
 * One backup as a card row: when, what kind and which version, its size and a
 * menu. Must be rendered inside the `Modal` that holds the delete dialog.
 */
export function StorageBackupItem({
  backup,
  now,
  onDelete,
}: {
  backup: ConfigBackupEntry
  /** The time relative times count from. */
  now: number
  /** Chooses this backup for the delete dialog the menu then opens. */
  onDelete: (backup: ConfigBackupEntry) => void
}) {
  return (
    <Item data-slot="storage-backup-item" data-kind={backup.origin.type}>
      <ItemContent>
        <ItemTitle className="flex min-w-0 items-center gap-2">
          <StorageBackupTime backup={backup} />

          <span
            className={backupKindChipVariants({ kind: backup.origin.type })}
          >
            {BACKUP_KIND_LABELS[backup.origin.type]()}
          </span>
        </ItemTitle>

        <ItemDescription className="truncate">
          {backupDescription(backup, now)}
        </ItemDescription>
      </ItemContent>

      <ItemValue className="tabular-nums">
        {formatBytes(backup.bytes)}
      </ItemValue>

      <ItemTrailing>
        <StorageBackupMenu backup={backup} onDelete={onDelete} />
      </ItemTrailing>
    </Item>
  )
}

/** Confirms deleting the chosen backup; cannot be dismissed while it deletes. */
export function StorageBackupDeleteDialog({
  backup,
}: {
  backup: ConfigBackupEntry | null
}) {
  const { setOpen } = useModal()
  const { remove } = useConfigBackups()

  const deleting = remove.isPending

  const handleDelete = useLockFn(async () => {
    if (!backup) {
      return
    }

    try {
      await remove.mutateAsync(backup.name)
      setOpen(false)
    } catch (error) {
      await message(formatError(error), { kind: 'error', error })
    }
  })

  return (
    <DialogContent
      size="sm"
      dismissible={!deleting}
      data-slot="storage-backup-delete-dialog"
    >
      <DialogHeader>
        <DialogTitle>{m.settings_storage_backup_delete_title()}</DialogTitle>
      </DialogHeader>

      {backup && (
        <DialogBody>
          <p className="text-on-surface-variant text-sm">
            {m.settings_storage_backup_delete_description({
              name: backupTitle(backup),
              size: formatBytes(backup.bytes),
            })}
          </p>
        </DialogBody>
      )}

      <DialogFooter>
        <DialogClose disabled={deleting}>{m.common_cancel()}</DialogClose>

        <Button
          className="text-error"
          loading={deleting}
          disabled={deleting}
          onClick={handleDelete}
          data-slot="storage-backup-delete-confirm"
        >
          {m.settings_storage_backup_delete_confirm()}
        </Button>
      </DialogFooter>
    </DialogContent>
  )
}
