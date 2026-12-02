import { Button, type ButtonProps } from '@nyanpasu/ui/button'
import TextMarquee from '@nyanpasu/ui/text-marquee'
import { m } from '@/paraglide/messages'
import { rpc } from '@/services/rpc'
import { formatError } from '@/utils'
import { message } from '@/utils/notification'
import { useLockFn } from '@nyanpasu/hooks'
import { cn } from '@nyanpasu/utils'

const StorageActionButton = ({
  className,
  children,
  ...props
}: Omit<ButtonProps, 'variant'>) => {
  return (
    <Button
      variant="raised"
      className={cn(
        'rounded-extra-large h-18 w-full px-5 text-left font-bold',
        className,
      )}
      {...props}
    >
      <TextMarquee>{children}</TextMarquee>
    </Button>
  )
}

export function StorageDirectoriesCard() {
  const handleOpenConfigDirectory = useLockFn(async () => {
    await rpc.openAppConfigDir()
  })

  const handleOpenDataDirectory = useLockFn(async () => {
    await rpc.openAppDataDir()
  })

  const handleOpenCoreDirectory = useLockFn(async () => {
    await rpc.openCoreDir()
  })

  const handleOpenLogDirectory = useLockFn(async () => {
    await rpc.openLogsDir()
  })

  return (
    <div
      className="grid grid-cols-2 gap-2 md:grid-cols-4"
      data-slot="storage-directories-grid"
    >
      <StorageActionButton onClick={handleOpenConfigDirectory}>
        {m.settings_debug_utils_open_config_directory()}
      </StorageActionButton>

      <StorageActionButton onClick={handleOpenDataDirectory}>
        {m.settings_debug_utils_open_data_directory()}
      </StorageActionButton>

      <StorageActionButton onClick={handleOpenCoreDirectory}>
        {m.settings_debug_utils_open_core_directory()}
      </StorageActionButton>

      <StorageActionButton onClick={handleOpenLogDirectory}>
        {m.settings_debug_utils_open_log_directory()}
      </StorageActionButton>
    </div>
  )
}

export function StorageBackupsCard() {
  const handleCreateBackup = useLockFn(async () => {
    try {
      const backup = await rpc.createConfigBackup()

      await message(
        m.settings_debug_utils_create_backup_success({ name: backup.name }),
        {
          kind: 'info',
        },
      )
    } catch (error) {
      await message(
        `${m.settings_debug_utils_create_backup_error()}: ${formatError(error)}`,
        {
          kind: 'error',
          error,
        },
      )
    }
  })

  const handleOpenBackupDirectory = useLockFn(async () => {
    await rpc.openBackupsDir()
  })

  return (
    <div
      className="grid grid-cols-2 gap-2 md:grid-cols-4"
      data-slot="storage-backups-grid"
    >
      <StorageActionButton onClick={handleCreateBackup}>
        {m.settings_debug_utils_create_backup()}
      </StorageActionButton>

      <StorageActionButton onClick={handleOpenBackupDirectory}>
        {m.settings_debug_utils_open_backup_directory()}
      </StorageActionButton>
    </div>
  )
}
