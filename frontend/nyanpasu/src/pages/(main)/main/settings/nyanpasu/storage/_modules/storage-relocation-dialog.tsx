import FolderOpenRounded from '~icons/material-symbols/folder-open-rounded'
import { useState } from 'react'
import { Alert, AlertContent, AlertDescription } from '@nyanpasu/ui/alert'
import { Button } from '@nyanpasu/ui/button'
import { Card, CardContent, CardFooter, CardHeader } from '@nyanpasu/ui/card'
import {
  ModalClose,
  ModalContent,
  ModalDescription,
  ModalTitle,
} from '@nyanpasu/ui/modal'
import { m } from '@/paraglide/messages'
import { formatError } from '@/utils'
import { formatBytes } from '@/utils/format-bytes'
import { message } from '@/utils/notification'
import { useLockFn } from '@nyanpasu/hooks'
import {
  useQueryApi,
  useStorageRelocation,
  useStorageRelocationCheck,
} from '@nyanpasu/query'
import type {
  DirBlocker,
  DirCheck,
  RelocationCheck,
  RelocationRequest,
  StorageRoot,
  VolumeSpace,
} from '@nyanpasu/rpc/types'

/** What the dialog was opened for: moving one or both directories, or restoring one. */
export type RelocationForm =
  | { kind: 'move'; roots: StorageRoot | 'both' }
  | { kind: 'restore'; root: StorageRoot }

/** The chosen target folder of each directory. */
type Targets = Partial<Record<StorageRoot, string>>

const ROOT_NAMES: Record<StorageRoot, () => string> = {
  config: m.settings_storage_location_config,
  data: m.settings_storage_location_data,
}

const DIR_BLOCKER_TEXT: Record<DirBlocker['kind'], () => string> = {
  not_changeable: m.settings_storage_relocation_blocker_not_changeable,
  unchanged: m.settings_storage_relocation_blocker_unchanged,
  not_absolute: m.settings_storage_relocation_blocker_not_absolute,
  volume_root: m.settings_storage_relocation_blocker_volume_root,
  not_empty: m.settings_storage_relocation_blocker_not_empty,
  not_writable: m.settings_storage_relocation_blocker_not_writable,
  inside_install_dir: m.settings_storage_relocation_blocker_inside_install_dir,
  inside_current: m.settings_storage_relocation_blocker_inside_current,
  contains_current: m.settings_storage_relocation_blocker_contains_current,
  overlaps_other: m.settings_storage_relocation_blocker_overlaps_other,
}

export const relocationTitle = (form: RelocationForm) => {
  if (form.kind === 'restore') {
    return form.root === 'config'
      ? m.settings_storage_relocation_title_restore_config()
      : m.settings_storage_relocation_title_restore_data()
  }

  if (form.roots === 'both') {
    return m.settings_storage_relocation_title_both()
  }

  return form.roots === 'config'
    ? m.settings_storage_relocation_title_config()
    : m.settings_storage_relocation_title_data()
}

const relocationDescription = (form: RelocationForm) => {
  if (form.kind === 'restore') {
    return m.settings_storage_relocation_description_restore()
  }

  if (form.roots === 'both') {
    return m.settings_storage_relocation_description_both()
  }

  return m.settings_storage_relocation_description_single()
}

/** `name` inside `parent`, with the separator the picked path already uses. */
export const joinPath = (parent: string, name: string) => {
  const separator = parent.includes('\\') ? '\\' : '/'
  const trimmed = parent.endsWith(separator) ? parent.slice(0, -1) : parent

  return `${trimmed}${separator}${name}`
}

/** The request for the form and the chosen folders; `null` until each is chosen. */
export const relocationRequest = (
  form: RelocationForm,
  targets: Targets,
): RelocationRequest | null => {
  if (form.kind === 'restore') {
    return {
      config: form.root === 'config' ? { kind: 'default' } : null,
      data: form.root === 'data' ? { kind: 'default' } : null,
    }
  }

  const roots: StorageRoot[] =
    form.roots === 'both' ? ['config', 'data'] : [form.roots]

  if (roots.some((root) => targets[root] == null)) {
    return null
  }

  const target = (root: StorageRoot) => {
    const path = targets[root]
    return roots.includes(root) && path != null
      ? { kind: 'folder' as const, path }
      : null
  }

  return { config: target('config'), data: target('data') }
}

/** The directory is already in the chosen folder, so it stays as it is. */
const isUnchanged = (dir: DirCheck) =>
  dir.blockers.length === 1 && dir.blockers[0].kind === 'unchanged'

/**
 * Whether nothing blocks the request and at least one directory moves; one already in
 * its folder stays and does not hold up the other.
 */
export const isRelocationAllowed = (check: RelocationCheck) =>
  check.blockers.length === 0 &&
  check.dirs.every((dir) => dir.mode != null || isUnchanged(dir)) &&
  check.dirs.some((dir) => dir.mode != null)

function DirCheckBlockers({
  dir,
  onUseSuggestion,
}: {
  dir: DirCheck
  onUseSuggestion: (root: StorageRoot, path: string) => void
}) {
  return (
    <div className="space-y-1" data-slot="storage-relocation-blockers">
      {dir.blockers.map((blocker) => (
        <p key={blocker.kind} className="text-error text-sm">
          {DIR_BLOCKER_TEXT[blocker.kind]()}
        </p>
      ))}

      {dir.suggestion != null && (
        <Button
          variant="basic"
          className="h-auto max-w-full py-1 text-left"
          onClick={() => onUseSuggestion(dir.root, dir.suggestion!)}
          data-slot="storage-relocation-suggestion"
        >
          <span className="truncate">
            {m.settings_storage_relocation_use_suggestion({
              path: dir.suggestion,
            })}
          </span>
        </Button>
      )}
    </div>
  )
}

function DirCheckMode({ dir }: { dir: DirCheck }) {
  if (dir.mode === 'adopt') {
    return (
      <Alert tone="info" data-slot="storage-relocation-adopt">
        <AlertContent>
          <AlertDescription>
            {m.settings_storage_relocation_mode_adopt()}
          </AlertDescription>
        </AlertContent>
      </Alert>
    )
  }

  return (
    <p className="text-on-surface-variant text-sm">
      {m.settings_storage_relocation_mode_move({
        size: formatBytes(dir.bytes),
      })}
    </p>
  )
}

/** How the directory moves, that it stays, or why it cannot move. */
function DirCheckStatus({
  dir,
  onUseSuggestion,
}: {
  dir: DirCheck
  onUseSuggestion: (root: StorageRoot, path: string) => void
}) {
  if (isUnchanged(dir)) {
    return (
      <p
        className="text-on-surface-variant text-sm"
        data-slot="storage-relocation-unchanged"
      >
        {m.settings_storage_relocation_blocker_unchanged()}
      </p>
    )
  }

  if (dir.mode == null) {
    return <DirCheckBlockers dir={dir} onUseSuggestion={onUseSuggestion} />
  }

  return <DirCheckMode dir={dir} />
}

/** One directory: from where to where, and how it moves or why it cannot. */
function DirCheckRow({
  dir,
  onUseSuggestion,
}: {
  dir: DirCheck
  onUseSuggestion: (root: StorageRoot, path: string) => void
}) {
  return (
    <li
      className="space-y-2"
      data-slot="storage-relocation-dir"
      data-root={dir.root}
    >
      <div className="text-sm font-medium">{ROOT_NAMES[dir.root]()}</div>

      <div className="text-on-surface-variant font-mono text-xs break-all">
        <div>{dir.from}</div>
        <div aria-hidden>↓</div>
        <div className="text-on-surface">{dir.to}</div>
      </div>

      <DirCheckStatus dir={dir} onUseSuggestion={onUseSuggestion} />
    </li>
  )
}

function VolumeRow({ volume }: { volume: VolumeSpace }) {
  const sufficient = volume.available >= volume.required

  return (
    <li
      className={sufficient ? 'text-on-surface-variant' : 'text-error'}
      data-slot="storage-relocation-volume"
      data-sufficient={sufficient}
    >
      {m.settings_storage_relocation_volume({
        path: volume.path,
        required: formatBytes(volume.required),
        available: formatBytes(volume.available),
      })}
    </li>
  )
}

function RelocationCheckView({
  check,
  onUseSuggestion,
}: {
  check: RelocationCheck
  onUseSuggestion: (root: StorageRoot, path: string) => void
}) {
  return (
    <div className="space-y-4" data-slot="storage-relocation-check">
      <ul className="space-y-4">
        {check.dirs.map((dir) => (
          <DirCheckRow
            key={dir.root}
            dir={dir}
            onUseSuggestion={onUseSuggestion}
          />
        ))}
      </ul>

      {check.volumes.length > 0 && (
        <ul className="space-y-1 text-sm">
          {check.volumes.map((volume) => (
            <VolumeRow key={volume.path} volume={volume} />
          ))}
        </ul>
      )}

      {check.blockers.some(({ kind }) => kind === 'service_installed') && (
        <Alert tone="error" data-slot="storage-relocation-service">
          <AlertContent>
            <AlertDescription>
              {m.settings_storage_relocation_service_installed()}
            </AlertDescription>
          </AlertContent>
        </Alert>
      )}
    </div>
  )
}

function RelocationCheckStatus({
  request,
  onUseSuggestion,
}: {
  request: RelocationRequest
  onUseSuggestion: (root: StorageRoot, path: string) => void
}) {
  const check = useStorageRelocationCheck(request)

  if (check.data) {
    return (
      <RelocationCheckView
        check={check.data}
        onUseSuggestion={onUseSuggestion}
      />
    )
  }

  if (check.isError) {
    return (
      <Alert tone="error">
        <AlertContent>
          <AlertDescription>
            {m.settings_storage_relocation_check_failed({
              error: formatError(check.error),
            })}
          </AlertDescription>
        </AlertContent>
      </Alert>
    )
  }

  return (
    <p className="text-on-surface-variant text-sm">
      {m.settings_storage_relocation_checking()}
    </p>
  )
}

type Schedule = ReturnType<typeof useStorageRelocation>['schedule']

function RelocationConfirm({
  request,
  schedule,
}: {
  request: RelocationRequest | null
  schedule: Schedule
}) {
  const check = useStorageRelocationCheck(request)

  const scheduling = schedule.isPending
  // A verdict for an earlier choice stays shown while the next check runs.
  const allowed =
    request != null &&
    check.data != null &&
    !check.isPlaceholderData &&
    !check.isFetching &&
    isRelocationAllowed(check.data)

  const handleConfirm = useLockFn(async () => {
    if (request == null) {
      return
    }

    try {
      await schedule.mutateAsync(request)
    } catch (error) {
      await message(formatError(error), { kind: 'error', error })
    }
  })

  return (
    <CardFooter className="gap-1">
      <ModalClose disabled={scheduling}>{m.common_cancel()}</ModalClose>

      <Button
        variant="flat"
        loading={scheduling}
        disabled={!allowed || scheduling}
        onClick={handleConfirm}
        data-slot="storage-relocation-confirm"
      >
        {m.settings_storage_relocation_confirm()}
      </Button>
    </CardFooter>
  )
}

function RelocationDialogBody({
  form,
  schedule,
}: {
  form: RelocationForm
  schedule: Schedule
}) {
  const api = useQueryApi()
  const [targets, setTargets] = useState<Targets>({})

  const request = relocationRequest(form, targets)

  const handleChoose = useLockFn(async () => {
    if (form.kind !== 'move') {
      return
    }

    try {
      const picked = await api.openNativeFolderDialog(relocationTitle(form))

      if (picked == null) {
        return
      }

      setTargets(
        form.roots === 'both'
          ? {
              config: joinPath(picked, 'config'),
              data: joinPath(picked, 'data'),
            }
          : { [form.roots]: picked },
      )
    } catch (error) {
      await message(formatError(error), { kind: 'error', error })
    }
  })

  const handleUseSuggestion = (root: StorageRoot, path: string) =>
    setTargets((current) => ({ ...current, [root]: path }))

  return (
    <>
      <CardHeader>
        <ModalTitle>{relocationTitle(form)}</ModalTitle>
      </CardHeader>

      <CardContent className="space-y-4">
        <ModalDescription className="text-on-surface-variant text-sm">
          {relocationDescription(form)}
        </ModalDescription>

        {form.kind === 'move' && (
          <Button
            variant="stroked"
            onClick={handleChoose}
            data-slot="storage-relocation-choose"
          >
            <FolderOpenRounded className="size-5" aria-hidden />
            {request == null
              ? m.settings_storage_relocation_choose()
              : m.settings_storage_relocation_choose_again()}
          </Button>
        )}

        {request != null && (
          <RelocationCheckStatus
            request={request}
            onUseSuggestion={handleUseSuggestion}
          />
        )}

        {request != null && (
          <p className="text-on-surface-variant text-xs">
            {m.settings_storage_relocation_confirm_hint()}
          </p>
        )}
      </CardContent>

      <RelocationConfirm request={request} schedule={schedule} />
    </>
  )
}

/**
 * Chooses where one or both directories go, checks the choice and schedules the move
 * for the next launch. Cannot be dismissed while it schedules, since the application
 * then quits.
 */
export function StorageRelocationDialog({
  form,
}: {
  form: RelocationForm | null
}) {
  const { schedule } = useStorageRelocation()

  return (
    <ModalContent dismissible={!schedule.isPending}>
      <Card
        className="w-120 max-w-[calc(100vw-2rem)]"
        data-slot="storage-relocation-dialog"
      >
        {form != null && (
          <RelocationDialogBody
            key={JSON.stringify(form)}
            form={form}
            schedule={schedule}
          />
        )}
      </Card>
    </ModalContent>
  )
}
