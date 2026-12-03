import AppsRounded from '~icons/material-symbols/apps-rounded'
import ContentCopyOutlineRounded from '~icons/material-symbols/content-copy-outline-rounded'
import DescriptionOutlineRounded from '~icons/material-symbols/description-outline-rounded'
import FolderRounded from '~icons/material-symbols/folder-rounded'
import MoreVertRounded from '~icons/material-symbols/more-vert-rounded'
import OpenInNewRounded from '~icons/material-symbols/open-in-new-rounded'
import { useState, type ReactNode } from 'react'
import { Button } from '@nyanpasu/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@nyanpasu/ui/dropdown-menu'
import {
  Item,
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
import { Snackbar } from '@nyanpasu/ui/snackbar'
import { m } from '@/paraglide/messages'
import { formatError } from '@/utils'
import { writeClipboardText } from '@/utils/clipboard'
import { formatBytes } from '@/utils/format-bytes'
import { message } from '@/utils/notification'
import { useAppDirs, useQueryApi } from '@nyanpasu/query'
import type { RootUsage } from '@nyanpasu/rpc/types'
import { StorageValuePlaceholder } from './storage-value-placeholder'

/** Runs an action from a menu and reports a failure, which the menu cannot show. */
async function attempt(action: () => Promise<unknown>) {
  try {
    await action()
  } catch (error) {
    await message(formatError(error), { kind: 'error', error })
  }
}

function StorageLocationMenu({
  name,
  path,
  onOpen,
  onCopied,
}: {
  name: string
  path: string
  onOpen: () => Promise<unknown>
  onCopied: () => void
}) {
  const handleCopy = () =>
    attempt(async () => {
      await writeClipboardText(path)
      onCopied()
    })

  return (
    <DropdownMenu>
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

      <DropdownMenuContent align="end">
        <DropdownMenuItem onSelect={() => attempt(onOpen)}>
          <OpenInNewRounded className="size-5" aria-hidden />
          {m.settings_storage_location_open()}
        </DropdownMenuItem>

        <DropdownMenuItem onSelect={handleCopy}>
          <ContentCopyOutlineRounded className="size-5" aria-hidden />
          {m.settings_storage_location_copy_path()}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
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
}: {
  icon: ReactNode
  name: string
  path: string
  /** Omitted for a directory that is not measured. */
  size?: ReactNode
  onOpen: () => Promise<unknown>
  onCopied: () => void
}) {
  return (
    <Item data-slot="storage-location-item">
      <ItemLeading variant="tonal">{icon}</ItemLeading>

      <ItemContent>
        <ItemTitle>{name}</ItemTitle>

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

export default function StorageLocationsSection() {
  const api = useQueryApi()
  const { locations, usage } = useAppDirs()
  const [copied, setCopied] = useState(false)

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
        </ItemGroup>
      )}

      <Snackbar open={copied} onOpenChange={setCopied} duration={3000}>
        {m.settings_storage_location_path_copied()}
      </Snackbar>
    </ItemSection>
  )
}
