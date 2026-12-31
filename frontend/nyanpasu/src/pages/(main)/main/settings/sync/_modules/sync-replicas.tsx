import AddRounded from '~icons/material-symbols/add-rounded'
import { useState } from 'react'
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
  Item,
  ItemContent,
  ItemDescription,
  ItemLeading,
  ItemTitle,
} from '@nyanpasu/ui/item-group'
import { Modal, ModalTrigger, useModal } from '@nyanpasu/ui/modal'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@nyanpasu/ui/select'
import { m } from '@/paraglide/messages'
import { getLocale } from '@/paraglide/runtime'
import { formatError } from '@/utils'
import { formatRelativeTime } from '@/utils/date'
import { message } from '@/utils/notification'
import { describeSyncError } from '@/utils/sync-error'
import { useLockFn } from '@nyanpasu/hooks'
import type { useSync } from '@nyanpasu/query'
import type {
  ProviderConfig,
  ReplicaRole,
  SyncNetwork,
  SyncReplica,
  SyncSettingsView,
  SyncStatus,
  SyncTargetStatus,
} from '@nyanpasu/rpc/types'
import {
  SYNC_PROVIDER_ICONS,
  SyncConnectionFields,
  SyncProviderChoice,
} from './sync-connection'
import { SYNC_NETWORK_LABELS, SYNC_PROVIDER_LABELS } from './sync-labels'
import { describeLocation } from './sync-location'
import {
  findProviderProblems,
  useSyncProviderDraft,
} from './sync-provider-draft'

type Mutations = ReturnType<typeof useSync>
type EditorProps = {
  target?: SyncReplica
  view: SyncSettingsView
  save: Mutations['saveReplica']
}

const ROLES = {
  mirror: m.settings_sync_mirror,
  standby: m.settings_sync_standby,
} satisfies Record<ReplicaRole, () => string>

export function TargetDetails({
  provider,
  network,
  status,
  primaryGeneration,
}: {
  provider: ProviderConfig
  network: SyncNetwork
  status?: SyncTargetStatus | SyncStatus
  primaryGeneration?: number
}) {
  const [now] = useState(() => Date.now())
  const head = status?.head
  const last = status?.last_success_at
  const errors = new Set<string>()
  if (status && !('availability' in status)) {
    if (status.connection_error)
      errors.add(describeSyncError(status.connection_error))
    if (status.last_error) errors.add(describeSyncError(status.last_error))
  }
  const behind =
    head && primaryGeneration && head.generation < primaryGeneration
  return (
    <span
      className="flex min-w-0 flex-col gap-1"
      data-slot="sync-target-details"
    >
      <span className="truncate font-mono text-xs">
        {describeLocation(provider)}
      </span>
      <span className="flex flex-wrap gap-x-2 text-xs">
        <span>{SYNC_NETWORK_LABELS[network]()}</span>
        {head && (
          <span>
            {m.settings_sync_generation({
              generation: head.generation,
              device: head.device_name,
            })}
          </span>
        )}
        {last != null && (
          <span>
            {m.settings_sync_last_synced({
              time: formatRelativeTime(
                last * 1000,
                Math.max(now, last * 1000),
                getLocale(),
              ),
            })}
          </span>
        )}
        {!head && last == null && <span>{m.settings_sync_no_copy()}</span>}
        {behind === true && (
          <span className="text-tertiary">{m.settings_sync_behind()}</span>
        )}
      </span>
      {Array.from(errors, (error) => (
        <span key={error} className="text-error text-sm" role="status">
          {error}
        </span>
      ))}
    </span>
  )
}

function ReplicaForm({ target, view, save }: EditorProps) {
  const { setOpen } = useModal()
  const [role, setRole] = useState<ReplicaRole>(target?.role ?? 'mirror')
  const [submitted, setSubmitted] = useState(false)
  const draft = useSyncProviderDraft({
    ...view,
    credentials_present:
      !!target && view.replica_credentials.includes(target.id),
    settings: {
      ...view.settings,
      primary_requires_repair: false,
      provider: target?.provider ?? null,
      network: target?.network ?? view.settings.network,
    },
  })
  const problems = findProviderProblems(draft)

  const handleSave = useLockFn(async () => {
    setSubmitted(true)
    if (Object.keys(problems).length) return
    try {
      await save.mutateAsync({
        id: target?.id ?? null,
        role,
        provider: draft.provider,
        network: draft.network,
        secrets: draft.secrets,
      })
      setOpen(false)
      message(m.settings_sync_saved())
    } catch (error) {
      message(formatError(error), { kind: 'error', error })
    }
  })

  return (
    <>
      <DialogHeader>
        <DialogTitle>
          {target
            ? m.settings_sync_storage_edit()
            : m.settings_sync_add_target()}
        </DialogTitle>
      </DialogHeader>
      <DialogBody>
        <Select
          variant="outlined"
          value={role}
          onValueChange={(value) => setRole(value as ReplicaRole)}
        >
          <SelectTrigger
            aria-label={m.settings_sync_role()}
            data-slot="sync-replica-role"
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="mirror">{ROLES.mirror()}</SelectItem>
            <SelectItem value="standby">{ROLES.standby()}</SelectItem>
          </SelectContent>
        </Select>
        <p className="text-on-surface-variant text-sm">
          {role === 'mirror'
            ? m.settings_sync_mirror_hint()
            : m.settings_sync_standby_hint()}
        </p>
        <SyncProviderChoice draft={draft} kinds={view.provider_kinds} />
        <SyncConnectionFields
          draft={draft}
          problems={submitted ? problems : undefined}
        />
      </DialogBody>
      <DialogFooter>
        <DialogClose disabled={save.isPending}>{m.common_cancel()}</DialogClose>
        <Button
          variant="flat"
          loading={save.isPending}
          disabled={save.isPending}
          onClick={handleSave}
          data-slot="sync-replica-save"
        >
          {m.settings_sync_save()}
        </Button>
      </DialogFooter>
    </>
  )
}

export function ReplicaEditor(props: EditorProps) {
  return (
    <Modal>
      <ModalTrigger asChild>
        <Button
          disabled={props.save.isPending}
          data-slot={props.target ? 'sync-replica-edit' : 'sync-replica-add'}
        >
          {!props.target && <AddRounded />}
          {props.target
            ? m.settings_sync_storage_edit()
            : m.settings_sync_add_target()}
        </Button>
      </ModalTrigger>

      <DialogContent
        surfaceClassName="w-[32rem] max-w-[calc(100vw-2rem)]"
        dismissible={!props.save.isPending}
        data-slot="sync-replica-editor"
      >
        <ReplicaForm {...props} />
      </DialogContent>
    </Modal>
  )
}

type RowProps = EditorProps & {
  target: SyncReplica
  status?: SyncStatus
  action: Mutations['replicaAction']
}

function Confirmation({
  target,
  action,
  operation,
}: Pick<RowProps, 'target' | 'action'> & { operation: 'promote' | 'remove' }) {
  const { setOpen } = useModal()
  const pending =
    action.isPending &&
    action.variables.id === target.id &&
    action.variables.action === operation
  const promote = operation === 'promote'
  const title = promote
    ? m.settings_sync_promote()
    : m.settings_sync_remove_target()
  const handleConfirm = useLockFn(async () => {
    try {
      await action.mutateAsync({ action: operation, id: target.id })
      setOpen(false)
    } catch (error) {
      message(formatError(error), { kind: 'error', error })
    }
  })
  return (
    <DialogContent dismissible={!pending} data-slot="sync-replica-confirmation">
      <DialogHeader>
        <DialogTitle>{title}</DialogTitle>
      </DialogHeader>
      <DialogBody>
        <p className="font-mono wrap-anywhere">
          {describeLocation(target.provider)}
        </p>
        <p>
          {promote
            ? m.settings_sync_promote_hint()
            : m.settings_sync_remove_hint()}
        </p>
      </DialogBody>
      <DialogFooter>
        <DialogClose disabled={pending}>{m.common_cancel()}</DialogClose>
        <Button
          variant="flat"
          disabled={pending}
          loading={pending}
          onClick={handleConfirm}
          data-slot="sync-replica-confirm"
        >
          {title}
        </Button>
      </DialogFooter>
    </DialogContent>
  )
}

export function ReplicaRow({ target, view, save, status, action }: RowProps) {
  const Icon = SYNC_PROVIDER_ICONS[target.provider.kind]
  const handleAction = useLockFn(async (operation: 'test' | 'mirror') => {
    try {
      await action.mutateAsync({ action: operation, id: target.id })
      message(
        operation === 'test'
          ? m.settings_sync_test_success()
          : m.settings_sync_copy_success(),
      )
    } catch (error) {
      message(formatError(error), { kind: 'error', error })
    }
  })
  const busy = action.isPending && action.variables.id === target.id
  return (
    <Item
      className="flex-col items-stretch"
      data-slot="sync-replica"
      role="group"
      aria-label={`${ROLES[target.role]()} · ${describeLocation(target.provider)}`}
    >
      <div
        className="flex min-w-0 items-center gap-3"
        data-slot="sync-replica-overview"
      >
        <ItemLeading variant="tonal">
          <Icon />
        </ItemLeading>
        <ItemContent>
          <ItemTitle>{SYNC_PROVIDER_LABELS[target.provider.kind]()}</ItemTitle>
          <ItemDescription>
            <TargetDetails
              provider={target.provider}
              network={target.network}
              status={status?.targets?.[target.id]}
              primaryGeneration={status?.head?.generation}
            />
          </ItemDescription>
        </ItemContent>
        <Badge variant={target.role === 'mirror' ? 'secondary' : 'outline'}>
          {ROLES[target.role]()}
        </Badge>
      </div>
      <div
        className="flex flex-wrap items-center gap-1"
        data-slot="sync-replica-actions"
      >
        {view.settings.enabled && (
          <ReplicaEditor target={target} view={view} save={save} />
        )}
        <Button
          disabled={action.isPending}
          loading={busy && action.variables.action === 'test'}
          onClick={() => handleAction('test')}
          data-slot="sync-replica-test"
        >
          {m.settings_sync_test_connection()}
        </Button>
        {view.settings.enabled && (
          <Button
            variant="stroked"
            disabled={action.isPending}
            loading={busy && action.variables.action === 'mirror'}
            onClick={() => handleAction('mirror')}
            data-slot="sync-replica-copy"
          >
            {m.settings_sync_copy_now()}
          </Button>
        )}
        <Modal>
          <ModalTrigger asChild>
            <Button
              disabled={
                action.isPending && action.variables.action !== 'mirror'
              }
              data-slot="sync-replica-promote"
            >
              {m.settings_sync_promote()}
            </Button>
          </ModalTrigger>
          <Confirmation operation="promote" target={target} action={action} />
        </Modal>
        <Modal>
          <ModalTrigger asChild>
            <Button
              disabled={action.isPending}
              className="text-error"
              data-slot="sync-replica-remove"
            >
              {m.settings_sync_remove_target()}
            </Button>
          </ModalTrigger>
          <Confirmation operation="remove" target={target} action={action} />
        </Modal>
      </div>
    </Item>
  )
}
