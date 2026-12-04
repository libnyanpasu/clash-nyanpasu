import AppsRounded from '~icons/material-symbols/apps-rounded'
import ContentCopyOutlineRounded from '~icons/material-symbols/content-copy-outline-rounded'
import DescriptionOutlineRounded from '~icons/material-symbols/description-outline-rounded'
import DriveFileMoveOutlineRounded from '~icons/material-symbols/drive-file-move-outline-rounded'
import FolderRounded from '~icons/material-symbols/folder-rounded'
import MoreVertRounded from '~icons/material-symbols/more-vert-rounded'
import OpenInNewRounded from '~icons/material-symbols/open-in-new-rounded'
import SettingsBackupRestoreRounded from '~icons/material-symbols/settings-backup-restore-rounded'
import { useState, type ReactNode } from 'react'
import { Button } from '@nyanpasu/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@nyanpasu/ui/dropdown-menu'
import {
  Item,
  ItemAction,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemLeading,
  ItemSection,
  ItemSectionHeader,
  ItemSectionTitle,
  ItemTitle,
  ItemTrailing,
  ItemValue,
} from '@nyanpasu/ui/item-group'
import { Modal, ModalAnchor, useModal } from '@nyanpasu/ui/modal'
import { Snackbar } from '@nyanpasu/ui/snackbar'
import { m } from '@/paraglide/messages'
import { formatError } from '@/utils'
import { writeClipboardText } from '@/utils/clipboard'
import { formatBytes } from '@/utils/format-bytes'
import { message } from '@/utils/notification'
import { useAppDirs, useQueryApi, useStorageRelocation } from '@nyanpasu/query'
import type {
  DirLocationInfo,
  DirSource,
  RootUsage,
  StorageRoot,
} from '@nyanpasu/rpc/types'
import {
  StorageRelocationDialog,
  type RelocationForm,
} from './storage-relocation-dialog'
import { StorageRelocationNotices } from './storage-relocation-notice'
import { StorageValuePlaceholder } from './storage-value-placeholder'

/** The label beside a directory's name; the default source has none. */
const SOURCE_LABELS: Record<DirSource['kind'], (() => string) | null> = {
  portable: m.settings_storage_source_portable,
  environment: m.settings_storage_source_environment,
  location_file: m.settings_storage_source_location_file,
  legacy_registry: m.settings_storage_source_legacy_registry,
  default: null,
}

/** Why a directory cannot be moved from the app, for the disabled menu item. */
const fixedReason = (source: DirSource) => {
  if (source.kind === 'environment') {
    return m.settings_storage_location_fixed_environment({
      variable: source.variable,
    })
  }

  return m.settings_storage_location_fixed_portable()
}

/** A source the app wrote, so the directory can go back to its default. */
const isRestorable = (source: DirSource) =>
  source.kind === 'location_file' || source.kind === 'legacy_registry'

/** Runs an action from a menu and reports a failure, which the menu cannot show. */
async function attempt(action: () => Promise<unknown>) {
  try {
    await action()
  } catch (error) {
    await message(formatError(error), { kind: 'error', error })
  }
}

/** What a movable directory adds to its menu. */
type LocationRelocation = {
  location: DirLocationInfo
  onRelocate: (form: RelocationForm) => void
  root: StorageRoot
}

function StorageRelocationMenuItems({
  location,
  onRelocate,
  root,
}: LocationRelocation) {
  const { setOpen } = useModal()

  const open = (form: RelocationForm) => {
    onRelocate(form)
    setOpen(true)
  }

  return (
    <>
      <DropdownMenuSeparator />

      <DropdownMenuItem
        disabled={!location.changeable}
        onSelect={() => open({ kind: 'move', roots: root })}
        data-slot="storage-location-change"
      >
        <DriveFileMoveOutlineRounded className="size-5" aria-hidden />

        <span className="flex min-w-0 flex-col">
          {m.settings_storage_location_change()}

          {!location.changeable && (
            <span className="text-xs">{fixedReason(location.source)}</span>
          )}
        </span>
      </DropdownMenuItem>

      {location.changeable && isRestorable(location.source) && (
        <DropdownMenuItem
          onSelect={() => open({ kind: 'restore', root })}
          data-slot="storage-location-restore"
        >
          <SettingsBackupRestoreRounded className="size-5" aria-hidden />
          {m.settings_storage_location_restore_default()}
        </DropdownMenuItem>
      )}
    </>
  )
}

function StorageLocationMenu({
  name,
  path,
  onOpen,
  onCopied,
  relocation,
}: {
  name: string
  path: string
  onOpen: () => Promise<unknown>
  onCopied: () => void
  relocation?: LocationRelocation
}) {
  const handleCopy = () =>
    attempt(async () => {
      await writeClipboardText(path)
      onCopied()
    })

  return (
    <DropdownMenu>
      <ModalAnchor className="w-fit">
        <DropdownMenuTrigger asChild>
          <Button
            icon
            className="size-9 shrink-0"
            aria-label={m.settings_storage_location_actions({ name })}
            data-slot="storage-location-menu"
          >
            <MoreVertRounded className="size-5" aria-hidden />
          </Button>
        </DropdownMenuTrigger>
      </ModalAnchor>

      <DropdownMenuContent align="end">
        <DropdownMenuItem onSelect={() => attempt(onOpen)}>
          <OpenInNewRounded className="size-5" aria-hidden />
          {m.settings_storage_location_open()}
        </DropdownMenuItem>

        <DropdownMenuItem onSelect={handleCopy}>
          <ContentCopyOutlineRounded className="size-5" aria-hidden />
          {m.settings_storage_location_copy_path()}
        </DropdownMenuItem>

        {relocation && <StorageRelocationMenuItems {...relocation} />}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function StorageSourceLabel({ source }: { source: DirSource }) {
  const label = SOURCE_LABELS[source.kind]

  if (label == null) {
    return null
  }

  return (
    <span
      className="bg-secondary-container text-on-secondary-container shrink-0 rounded-full px-2 py-0.5 text-xs leading-4 font-medium"
      data-slot="storage-location-source"
      data-source={source.kind}
    >
      {label()}
    </span>
  )
}

/** One directory: its name, its full path, its size and a menu. */
function StorageLocationItem({
  icon,
  name,
  path,
  size,
  onOpen,
  onCopied,
  relocation,
}: {
  icon: ReactNode
  name: string
  path: string
  /** Omitted for a directory that is not measured. */
  size?: ReactNode
  onOpen: () => Promise<unknown>
  onCopied: () => void
  /** Only the config and data directories can move. */
  relocation?: LocationRelocation
}) {
  return (
    <Item data-slot="storage-location-item">
      <ItemLeading variant="tonal">{icon}</ItemLeading>

      <ItemContent>
        <ItemTitle className="flex min-w-0 items-center gap-2">
          <span className="truncate">{name}</span>

          {relocation && (
            <StorageSourceLabel source={relocation.location.source} />
          )}
        </ItemTitle>

        <ItemDescription className="truncate font-mono text-xs" title={path}>
          {path}
        </ItemDescription>
      </ItemContent>

      {size != null && <ItemValue>{size}</ItemValue>}

      <ItemTrailing>
        <StorageLocationMenu
          name={name}
          path={path}
          onOpen={onOpen}
          onCopied={onCopied}
          relocation={relocation}
        />
      </ItemTrailing>
    </Item>
  )
}

function StorageSize({
  measuring,
  root,
  bytes,
}: {
  measuring: boolean
  /** The root the size belongs to; an unreadable root has no size. */
  root?: RootUsage
  bytes: number | undefined
}) {
  if (measuring) {
    return <StorageValuePlaceholder />
  }

  if (root?.status === 'unavailable') {
    return (
      <span className="text-error">
        {m.settings_storage_location_unavailable()}
      </span>
    )
  }

  if (bytes == null) {
    return null
  }

  return formatBytes(bytes)
}

/** Moves both directories into one chosen folder; shown while both can move. */
function StorageMoveBothAction({
  onRelocate,
}: {
  onRelocate: (form: RelocationForm) => void
}) {
  const { setOpen } = useModal()

  return (
    <ItemAction
      leading={<DriveFileMoveOutlineRounded />}
      leadingVariant="tonal"
      title={m.settings_storage_move_both()}
      description={m.settings_storage_move_both_description()}
      onClick={() => {
        onRelocate({ kind: 'move', roots: 'both' })
        setOpen(true)
      }}
      data-slot="storage-move-both"
    />
  )
}

export default function StorageLocationsSection() {
  const api = useQueryApi()
  const { locations, usage } = useAppDirs()
  const relocation = useStorageRelocation().query.data
  const [copied, setCopied] = useState(false)
  // Kept after the dialog closes so its content stays during the exit.
  const [form, setForm] = useState<RelocationForm | null>(null)

  const relocationOf = (root: StorageRoot) =>
    relocation && {
      location: relocation[root],
      onRelocate: setForm,
      root,
    }

  const handleCopied = () => setCopied(true)

  // Sizes wait for the final figures; the usage section shows the running totals.
  const measuring = usage.data ? !usage.data.done : usage.isPending
  const configRoot = usage.data?.roots.find(({ root }) => root === 'config')
  const dataRoot = usage.data?.roots.find(({ root }) => root === 'data')
  const logsBytes = usage.data?.categories.find(
    ({ category }) => category === 'logs',
  )?.bytes

  return (
    <ItemSection data-slot="storage-locations-section">
      <ItemSectionHeader>
        <ItemSectionTitle>
          {m.settings_storage_locations_title()}
        </ItemSectionTitle>
      </ItemSectionHeader>

      {locations.isError && (
        <ItemGroup>
          <Item>
            <ItemContent>
              <ItemTitle>{m.settings_storage_locations_failed()}</ItemTitle>

              <ItemDescription role="alert">
                {formatError(locations.error)}
              </ItemDescription>
            </ItemContent>
          </Item>
        </ItemGroup>
      )}

      {locations.data && (
        <Modal>
          <ItemGroup>
            <StorageLocationItem
              icon={<FolderRounded />}
              name={m.settings_storage_location_config()}
              path={locations.data.config}
              size={
                <StorageSize
                  measuring={measuring}
                  root={configRoot}
                  bytes={configRoot?.bytes}
                />
              }
              onOpen={() => api.openAppConfigDir()}
              onCopied={handleCopied}
              relocation={relocationOf('config')}
            />

            <StorageLocationItem
              icon={<FolderRounded />}
              name={m.settings_storage_location_data()}
              path={locations.data.data}
              size={
                <StorageSize
                  measuring={measuring}
                  root={dataRoot}
                  bytes={dataRoot?.bytes}
                />
              }
              onOpen={() => api.openAppDataDir()}
              onCopied={handleCopied}
              relocation={relocationOf('data')}
            />

            <StorageLocationItem
              icon={<DescriptionOutlineRounded />}
              name={m.settings_storage_location_logs()}
              path={locations.data.logs}
              size={
                <StorageSize
                  measuring={measuring}
                  root={dataRoot}
                  bytes={logsBytes}
                />
              }
              onOpen={() => api.openLogsDir()}
              onCopied={handleCopied}
            />

            {locations.data.install != null && (
              <StorageLocationItem
                icon={<AppsRounded />}
                name={m.settings_storage_location_install()}
                path={locations.data.install}
                onOpen={() => api.openCoreDir()}
                onCopied={handleCopied}
              />
            )}

            {relocation && <StorageRelocationNotices relocation={relocation} />}

            {relocation?.config.changeable && relocation.data.changeable && (
              <StorageMoveBothAction onRelocate={setForm} />
            )}
          </ItemGroup>

          <StorageRelocationDialog form={form} />
        </Modal>
      )}

      <Snackbar open={copied} onOpenChange={setCopied} duration={3000}>
        {m.settings_storage_location_path_copied()}
      </Snackbar>
    </ItemSection>
  )
}
