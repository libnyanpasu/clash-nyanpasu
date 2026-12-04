import DeleteSweepOutlineRounded from '~icons/material-symbols/delete-sweep-outline-rounded'
import ErrorOutlineRounded from '~icons/material-symbols/error-outline-rounded'
import MoreVertRounded from '~icons/material-symbols/more-vert-rounded'
import OpenInNewRounded from '~icons/material-symbols/open-in-new-rounded'
import VisibilityOffOutlineRounded from '~icons/material-symbols/visibility-off-outline-rounded'
import WarningOutlineRounded from '~icons/material-symbols/warning-outline-rounded'
import type { ReactNode } from 'react'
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
  ItemLeading,
  ItemTitle,
  ItemTrailing,
} from '@nyanpasu/ui/item-group'
import { m } from '@/paraglide/messages'
import { formatError } from '@/utils'
import { formatBytes } from '@/utils/format-bytes'
import { message } from '@/utils/notification'
import { useQueryApi, useStorageRelocation } from '@nyanpasu/query'
import type {
  DirLocationInfo,
  DirSource,
  RelocationFailure,
  StorageRelocationInfo,
} from '@nyanpasu/rpc/types'

/** Why the last relocation left both directories where they were. */
export const relocationFailureText = (failure: RelocationFailure) => {
  switch (failure.kind) {
    case 'insufficient_space':
      return m.settings_storage_failure_insufficient_space({
        path: failure.volume.path,
        required: formatBytes(failure.volume.required),
        available: formatBytes(failure.volume.available),
      })
    case 'target_not_empty':
      return m.settings_storage_failure_target_not_empty({ path: failure.path })
    case 'copy':
      return m.settings_storage_failure_copy({
        path: failure.path,
        message: failure.message,
      })
    case 'verify':
      return m.settings_storage_failure_verify({ path: failure.path })
    case 'commit':
      return m.settings_storage_failure_commit({
        path: failure.path,
        message: failure.message,
      })
    case 'interrupted':
      return m.settings_storage_failure_interrupted()
    case 'stale':
      return m.settings_storage_failure_stale()
  }
}

/** A source named in a sentence: the variable or file that sets the directory. */
const sourceName = (source: DirSource) => {
  switch (source.kind) {
    case 'portable':
      return m.settings_storage_source_name_portable()
    case 'environment':
      return source.variable
    case 'location_file':
      return source.file
    case 'legacy_registry':
      return m.settings_storage_source_name_legacy_registry()
    case 'default':
      return m.settings_storage_source_name_default()
  }
}

/** The folder holding a path, for "Open old location". */
const parentOf = (path: string) => {
  const cut = Math.max(path.lastIndexOf('\\'), path.lastIndexOf('/'))
  return cut > 0 ? path.slice(0, cut) : path
}

async function attempt(action: () => Promise<unknown>) {
  try {
    await action()
  } catch (error) {
    await message(formatError(error), { kind: 'error', error })
  }
}

/** One notice: a warning, what it means, and a menu when something can be done. */
function StorageNoticeItem({
  icon,
  title,
  description,
  menu,
  slot,
}: {
  icon: ReactNode
  title: ReactNode
  description: ReactNode
  menu?: ReactNode
  slot: string
}) {
  return (
    <Item data-slot={slot}>
      <ItemLeading
        variant="tonal"
        className="bg-error-container text-on-error-container"
      >
        {icon}
      </ItemLeading>

      <ItemContent>
        <ItemTitle>{title}</ItemTitle>

        <ItemDescription className="break-words">{description}</ItemDescription>
      </ItemContent>

      {menu != null && <ItemTrailing>{menu}</ItemTrailing>}
    </Item>
  )
}

function StorageNoticeMenu({
  label,
  children,
}: {
  label: string
  children: ReactNode
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          icon
          className="size-9 shrink-0"
          aria-label={label}
          data-slot="storage-notice-menu"
        >
          <MoreVertRounded className="size-5" aria-hidden />
        </Button>
      </DropdownMenuTrigger>

      <DropdownMenuContent align="end">{children}</DropdownMenuContent>
    </DropdownMenu>
  )
}

function RelocationFailedNotice({ failure }: { failure: RelocationFailure }) {
  const { dismiss } = useStorageRelocation()

  return (
    <StorageNoticeItem
      slot="storage-notice-failed"
      icon={<ErrorOutlineRounded />}
      title={m.settings_storage_notice_failed_title()}
      description={relocationFailureText(failure)}
      menu={
        <StorageNoticeMenu label={m.settings_storage_notice_failed_title()}>
          <DropdownMenuItem
            onSelect={() =>
              attempt(() => dismiss.mutateAsync('relocation_failed'))
            }
          >
            <VisibilityOffOutlineRounded className="size-5" aria-hidden />
            {m.settings_storage_notice_dismiss()}
          </DropdownMenuItem>
        </StorageNoticeMenu>
      }
    />
  )
}

function CleanupLeftoversNotice({ leftovers }: { leftovers: string[] }) {
  const api = useQueryApi()
  const { retryCleanup, dismiss } = useStorageRelocation()

  const title = m.settings_storage_notice_leftovers_title({
    count: leftovers.length,
  })

  return (
    <StorageNoticeItem
      slot="storage-notice-leftovers"
      icon={<WarningOutlineRounded />}
      title={title}
      description={
        <span className="block truncate font-mono text-xs" title={leftovers[0]}>
          {leftovers[0]}
        </span>
      }
      menu={
        <StorageNoticeMenu label={title}>
          <DropdownMenuItem
            disabled={retryCleanup.isPending}
            onSelect={() => attempt(() => retryCleanup.mutateAsync())}
          >
            <DeleteSweepOutlineRounded className="size-5" aria-hidden />
            {m.settings_storage_notice_retry_cleanup()}
          </DropdownMenuItem>

          <DropdownMenuItem
            onSelect={() => attempt(() => api.openThat(parentOf(leftovers[0])))}
          >
            <OpenInNewRounded className="size-5" aria-hidden />
            {m.settings_storage_notice_open_old_location()}
          </DropdownMenuItem>

          <DropdownMenuItem
            onSelect={() =>
              attempt(() => dismiss.mutateAsync('cleanup_leftovers'))
            }
          >
            <VisibilityOffOutlineRounded className="size-5" aria-hidden />
            {m.settings_storage_notice_dismiss()}
          </DropdownMenuItem>
        </StorageNoticeMenu>
      }
    />
  )
}

/** A lower source that names another folder and is ignored; it only informs. */
function ShadowedNotice({
  name,
  location,
}: {
  name: string
  location: DirLocationInfo
}) {
  const [shadowed] = location.shadowed

  return (
    <StorageNoticeItem
      slot="storage-notice-shadowed"
      icon={<WarningOutlineRounded />}
      title={m.settings_storage_notice_shadowed_title({ name })}
      description={m.settings_storage_notice_shadowed_description({
        source: sourceName(location.source),
        shadowed: sourceName(shadowed.source),
        path: shadowed.path,
      })}
    />
  )
}

/** The notices below the locations; nothing renders when there are none. */
export function StorageRelocationNotices({
  relocation,
}: {
  relocation: StorageRelocationInfo
}) {
  return (
    <>
      {relocation.last_failure != null && (
        <RelocationFailedNotice failure={relocation.last_failure} />
      )}

      {relocation.leftovers.length > 0 && (
        <CleanupLeftoversNotice leftovers={relocation.leftovers} />
      )}

      {relocation.config.shadowed.length > 0 && (
        <ShadowedNotice
          name={m.settings_storage_location_config()}
          location={relocation.config}
        />
      )}

      {relocation.data.shadowed.length > 0 && (
        <ShadowedNotice
          name={m.settings_storage_location_data()}
          location={relocation.data}
        />
      )}
    </>
  )
}
