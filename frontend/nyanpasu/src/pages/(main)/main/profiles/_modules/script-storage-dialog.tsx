import AddRounded from '~icons/material-symbols/add-rounded'
import ArrowBackIosNewRounded from '~icons/material-symbols/arrow-back-ios-new-rounded'
import DeleteForeverOutlineRounded from '~icons/material-symbols/delete-forever-outline-rounded'
import MoreVertRounded from '~icons/material-symbols/more-vert-rounded'
import StorageRounded from '~icons/material-symbols/storage-rounded'
import { motion, useReducedMotion } from 'motion/react'
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent,
  type ReactNode,
} from 'react'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  useAlertDialog,
} from '@nyanpasu/ui/alert-dialog'
import { Button } from '@nyanpasu/ui/button'
import { ContextMenuItem } from '@nyanpasu/ui/context-menu'
import {
  Dialog,
  DialogBody,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  FormDialogError,
  useDialog,
} from '@nyanpasu/ui/dialog'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from '@nyanpasu/ui/dropdown-menu'
import { EmptyState } from '@nyanpasu/ui/empty-state'
import { Input, Textarea } from '@nyanpasu/ui/input'
import { ItemAction, ItemGroup } from '@nyanpasu/ui/item-group'
import { ModalAnchor } from '@nyanpasu/ui/modal'
import { CircularProgress } from '@nyanpasu/ui/progress'
import {
  SegmentedButton,
  SegmentedButtonItem,
} from '@nyanpasu/ui/segmented-button'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@nyanpasu/ui/select'
import {
  RequireCapability,
  useCapabilities,
} from '@/components/auth/capabilities'
import { ReadOnlyScope } from '@/components/auth/read-only-scope'
import { RestrictedContent } from '@/components/auth/restricted-content'
import LeaveDialog from '@/components/leave-dialog'
import { m } from '@/paraglide/messages'
import { formatError } from '@/utils'
import { byteUnitLabel } from '@/utils/information-unit'
import { useLockFn } from '@nyanpasu/hooks'
import { useScriptStorage } from '@nyanpasu/query'
import type {
  ProfileItem_Serialize,
  ScriptStorageEntry,
  ScriptStorageScope,
  ScriptStorageUsage,
  Value,
} from '@nyanpasu/rpc/types'
import {
  DetailRow,
  DetailSection,
} from '../$type/detail/_modules/detail-section'
import {
  formatJsonPreview,
  parseScriptStorageJson,
  resolveScriptStorageScope,
  SCRIPT_STORAGE_MAX_GLOBAL_BYTES,
  SCRIPT_STORAGE_MAX_KEYS,
  SCRIPT_STORAGE_MAX_SCRIPT_BYTES,
  selectTargetConfigProfiles,
  utf8ByteLength,
  validateScriptStorageKey,
  type ScriptStorageScopeMode,
} from './script-storage-utils'
import { isScriptTransformProfile } from './utils'

function formatStorageBytes(bytes: number): string {
  if (bytes < 1024) {
    return `${bytes} ${byteUnitLabel('B')}`
  }
  if (bytes < 1024 * 1024) {
    const kib = bytes / 1024
    return `${Number.isInteger(kib) ? kib : kib.toFixed(1)} ${byteUnitLabel('KiB')}`
  }
  const mib = bytes / (1024 * 1024)
  return `${Number.isInteger(mib) ? mib : mib.toFixed(2)} ${byteUnitLabel('MiB')}`
}

const DEFAULT_USAGE: ScriptStorageUsage = {
  key_count: 0,
  max_keys: SCRIPT_STORAGE_MAX_KEYS,
  used_bytes: 0,
  max_bytes: SCRIPT_STORAGE_MAX_SCRIPT_BYTES,
  global_used_bytes: 0,
  max_global_bytes: SCRIPT_STORAGE_MAX_GLOBAL_BYTES,
}

function formatValueType(value: Value): string {
  if (value === null) {
    return m.profile_script_storage_type_null()
  }
  if (Array.isArray(value)) {
    return m.profile_script_storage_type_array()
  }

  switch (typeof value) {
    case 'string':
      return m.profile_script_storage_type_string()
    case 'number':
      return m.profile_script_storage_type_number()
    case 'boolean':
      return m.profile_script_storage_type_boolean()
    default:
      return m.profile_script_storage_type_object()
  }
}

/** The one entry being edited or added, with the scope it was opened in. */
type EntryDraft = {
  scope: ScriptStorageScope
  /** `null` while adding a new entry. */
  originalKey: string | null
  key: string
  value: string
  initialValue: string
}

function ClearScopeConfirmContent({
  profileName,
  loading,
  onConfirm,
}: {
  profileName: string
  loading: boolean
  onConfirm: () => Promise<boolean>
}) {
  const { setOpen } = useAlertDialog()

  const handleConfirm = useLockFn(
    async (event: MouseEvent<HTMLButtonElement>) => {
      event.preventDefault()
      const cleared = await onConfirm()
      if (cleared) {
        setOpen(false)
      }
    },
  )

  return (
    <AlertDialogContent
      size="sm"
      tone="destructive"
      dismissible={!loading}
      data-slot="script-storage-clear-dialog"
    >
      <AlertDialogHeader>
        <AlertDialogTitle>
          {m.profile_script_storage_clear_confirm_title()}
        </AlertDialogTitle>

        <AlertDialogDescription>
          {m.profile_script_storage_clear_confirm_description({
            name: profileName,
          })}
        </AlertDialogDescription>
      </AlertDialogHeader>

      <AlertDialogFooter>
        <AlertDialogCancel disabled={loading}>
          {m.common_cancel()}
        </AlertDialogCancel>

        <AlertDialogAction
          destructive
          loading={loading}
          disabled={loading}
          onClick={handleConfirm}
          data-slot="script-storage-clear-confirm"
        >
          {m.profile_script_storage_clear_confirm_action()}
        </AlertDialogAction>
      </AlertDialogFooter>
    </AlertDialogContent>
  )
}

/** The entry list, or the editor of one entry: one view at a time. */
function ScriptStorageViews({
  profile,
  profiles,
  open,
  draft,
  onDraftChange,
  onLeaveEditor,
  isMutating,
  onMutatingChange,
}: {
  profile: ProfileItem_Serialize
  profiles: ProfileItem_Serialize[]
  open: boolean
  draft: EntryDraft | null
  onDraftChange: (draft: EntryDraft | null) => void
  /** Leaves the editor, asking first when text would be lost. */
  onLeaveEditor: () => void
  isMutating: boolean
  onMutatingChange: (mutating: boolean) => void
}) {
  const { hasPermissions } = useCapabilities()
  const canWrite = hasPermissions(['profile:write'])
  const reducedMotion = useReducedMotion()

  const configProfiles = useMemo(
    () => selectTargetConfigProfiles(profiles, profile.uid),
    [profiles, profile.uid],
  )

  const [scopeMode, setScopeMode] = useState<ScriptStorageScopeMode>('script')
  const [selectedProfileId, setSelectedProfileId] = useState<string>(
    () => configProfiles[0]?.uid ?? '',
  )

  const activeTargetProfileId = useMemo(() => {
    if (configProfiles.length === 0) return null
    if (configProfiles.some((item) => item.uid === selectedProfileId)) {
      return selectedProfileId
    }
    return configProfiles[0]?.uid ?? null
  }, [configProfiles, selectedProfileId])

  const resolvedScope = useMemo(
    () => resolveScriptStorageScope(scopeMode, activeTargetProfileId),
    [scopeMode, activeTargetProfileId],
  )

  const canQueryScope = resolvedScope !== null

  const { query, setItem, deleteItem, clearStorage } = useScriptStorage(
    profile.uid,
    resolvedScope,
    { enabled: open && canQueryScope },
  )

  const [errorMessage, setErrorMessage] = useState<string | undefined>()

  const mutating =
    setItem.isPending || deleteItem.isPending || clearStorage.isPending

  useEffect(() => {
    onMutatingChange(mutating)
  }, [mutating, onMutatingChange])

  // The key the editor was left for, so the list can hand focus back to its
  // row. `undefined` until the editor has been opened once.
  const [returnKey, setReturnKey] = useState<string | null | undefined>()
  const viewRef = useRef<HTMLDivElement>(null)
  const addButtonRef = useRef<HTMLButtonElement>(null)
  const editing = draft !== null

  useEffect(() => {
    if (editing || returnKey === undefined) {
      return
    }

    const row = Array.from(
      viewRef.current?.querySelectorAll<HTMLElement>('[data-storage-key]') ??
        [],
    ).find((element) => element.dataset.storageKey === returnKey)

    ;(row ?? addButtonRef.current)?.focus()
  }, [editing, returnKey])

  const openEditor = (entry?: ScriptStorageEntry) => {
    if (!resolvedScope) {
      return
    }

    const value = entry ? formatJsonPreview(entry.value, true) : ''

    setErrorMessage(undefined)
    setReturnKey(entry?.key ?? null)
    onDraftChange({
      scope: resolvedScope,
      originalKey: entry?.key ?? null,
      key: entry?.key ?? '',
      value,
      initialValue: value,
    })
  }

  const closeEditor = (focusKey: string | null) => {
    setErrorMessage(undefined)
    setReturnKey(focusKey)
    onDraftChange(null)
  }

  const handleDraftChange = (patch: Partial<EntryDraft>) => {
    if (!draft) {
      return
    }

    setErrorMessage(undefined)
    onDraftChange({ ...draft, ...patch })
  }

  const handleScopeModeChange = (next: string) => {
    if (next !== 'script' && next !== 'profile') {
      return
    }
    setScopeMode(next)
    setErrorMessage(undefined)
    setReturnKey(undefined)
  }

  const handleTargetProfileChange = (nextUid: string) => {
    setSelectedProfileId(nextUid)
    setErrorMessage(undefined)
    setReturnKey(undefined)
  }

  const handleSaveEntry = useLockFn(async () => {
    if (!draft) {
      return
    }

    const keyCheck = validateScriptStorageKey(draft.key)
    if (!keyCheck.ok) {
      setErrorMessage(
        keyCheck.reason === 'empty'
          ? m.profile_script_storage_error_key_empty()
          : m.profile_script_storage_error_key_invalid(),
      )
      return
    }

    const valueCheck = parseScriptStorageJson(draft.value)
    if (!valueCheck.ok) {
      setErrorMessage(
        valueCheck.reason === 'empty'
          ? m.profile_script_storage_error_value_empty()
          : valueCheck.reason === 'value_too_large'
            ? m.profile_script_storage_error_value_too_large()
            : m.profile_script_storage_error_value_invalid(),
      )
      return
    }

    setErrorMessage(undefined)
    try {
      await setItem.mutateAsync({
        key: keyCheck.key,
        value: valueCheck.value,
        scope: draft.scope,
      })
      closeEditor(keyCheck.key)
    } catch (error) {
      setErrorMessage(formatError(error))
    }
  })

  const handleDeleteEntry = useLockFn(async () => {
    if (!draft || draft.originalKey === null) {
      return
    }

    setErrorMessage(undefined)
    try {
      await deleteItem.mutateAsync({
        key: draft.originalKey,
        scope: draft.scope,
      })
      closeEditor(null)
    } catch (error) {
      setErrorMessage(formatError(error))
    }
  })

  const handleClearScope = useLockFn(async (): Promise<boolean> => {
    if (!resolvedScope) {
      return false
    }

    setErrorMessage(undefined)
    try {
      await clearStorage.mutateAsync({ scope: resolvedScope })
      return true
    } catch (error) {
      setErrorMessage(formatError(error))
      return false
    }
  })

  const usage = query.data?.usage ?? DEFAULT_USAGE
  const items = query.data?.items ?? []

  const valueCheck = draft ? parseScriptStorageJson(draft.value) : null

  return (
    <motion.div
      key={editing ? 'editor' : 'list'}
      ref={viewRef}
      data-slot="script-storage-inspector"
      className="flex min-h-0 flex-1 flex-col"
      initial={
        reducedMotion || returnKey === undefined
          ? false
          : { opacity: 0, x: editing ? 24 : -24 }
      }
      animate={{ opacity: 1, x: 0 }}
    >
      {draft ? (
        <DialogHeader className="flex-row items-center gap-2">
          <Button
            type="button"
            icon
            className="flex shrink-0 items-center justify-center"
            aria-label={m.profile_back()}
            disabled={isMutating}
            autoFocus={!canWrite}
            onClick={onLeaveEditor}
            data-slot="script-storage-back"
          >
            <ArrowBackIosNewRounded className="size-4" aria-hidden />
          </Button>

          <DialogTitle>
            {draft.originalKey === null
              ? m.profile_script_storage_add_entry()
              : m.profile_script_storage_edit_title()}
          </DialogTitle>
        </DialogHeader>
      ) : (
        <ScriptStorageHeader name={profile.name} />
      )}

      <ReadOnlyScope permissions={['profile:write']} />

      {draft ? (
        <>
          <DialogBody data-slot="script-storage-editor" className="pt-3">
            {/* The field would otherwise grow with the value field below it. */}
            <div className="shrink-0">
              <Input
                label={m.profile_script_storage_key_label()}
                aria-label={m.profile_script_storage_key_label()}
                className="font-mono"
                value={draft.key}
                autoFocus={canWrite && draft.originalKey === null}
                readOnly={!canWrite}
                disabled={draft.originalKey !== null || isMutating}
                onChange={(event) =>
                  handleDraftChange({ key: event.target.value })
                }
                data-slot="script-storage-key-input"
              />
            </div>

            <div className="flex min-h-40 flex-1 flex-col gap-1">
              <div className="flex min-h-0 flex-1 flex-col *:flex-1">
                <Textarea
                  label={m.profile_script_storage_value_label()}
                  aria-label={m.profile_script_storage_value_label()}
                  className="h-full resize-none font-mono text-xs"
                  value={draft.value}
                  autoFocus={canWrite && draft.originalKey !== null}
                  readOnly={!canWrite}
                  disabled={isMutating}
                  onChange={(event) =>
                    handleDraftChange({ value: event.target.value })
                  }
                  data-slot="script-storage-value-input"
                />
              </div>

              <p
                data-slot="script-storage-value-status"
                className="text-on-surface-variant min-h-4 px-4 text-xs"
              >
                {valueCheck?.ok &&
                  m.profile_script_storage_value_valid({
                    size: formatStorageBytes(
                      utf8ByteLength(JSON.stringify(valueCheck.value)),
                    ),
                  })}
              </p>
            </div>
          </DialogBody>

          <FormDialogError className="shrink-0 px-4" message={errorMessage} />

          <DialogFooter>
            {draft.originalKey !== null && (
              <ReadOnlyScope permissions={['profile:write']} banner={false}>
                <Button
                  type="button"
                  className="text-error"
                  loading={deleteItem.isPending}
                  disabled={isMutating}
                  onClick={handleDeleteEntry}
                  data-slot="script-storage-delete"
                >
                  {m.common_delete()}
                </Button>
              </ReadOnlyScope>
            )}

            <div className="flex-1" />

            <Button
              type="button"
              disabled={isMutating}
              onClick={onLeaveEditor}
              data-slot="script-storage-cancel-edit"
            >
              {m.common_cancel()}
            </Button>

            <ReadOnlyScope permissions={['profile:write']} banner={false}>
              <Button
                type="button"
                variant="flat"
                loading={setItem.isPending}
                disabled={isMutating}
                onClick={handleSaveEntry}
                data-slot="script-storage-save"
              >
                {m.common_save()}
              </Button>
            </ReadOnlyScope>
          </DialogFooter>
        </>
      ) : (
        <>
          <DialogBody data-slot="script-storage-body" className="gap-3">
            <SegmentedButton
              size="sm"
              className="shrink-0"
              value={scopeMode}
              onValueChange={handleScopeModeChange}
            >
              <SegmentedButtonItem value="script">
                {m.profile_script_storage_scope_script()}
              </SegmentedButtonItem>

              <SegmentedButtonItem value="profile">
                {m.profile_script_storage_scope_profile()}
              </SegmentedButtonItem>
            </SegmentedButton>

            {scopeMode === 'profile' &&
              (configProfiles.length > 0 && activeTargetProfileId ? (
                <Select
                  variant="outlined"
                  value={activeTargetProfileId}
                  onValueChange={handleTargetProfileChange}
                >
                  <SelectTrigger data-slot="script-storage-profile-select">
                    <SelectValue
                      placeholder={m.profile_script_storage_target_profile()}
                    />
                  </SelectTrigger>

                  <SelectContent>
                    {configProfiles.map((item) => (
                      <SelectItem key={item.uid} value={item.uid}>
                        {item.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              ) : (
                <p
                  data-slot="script-storage-no-profiles"
                  className="text-on-surface-variant bg-surface-container rounded-medium px-3 py-2.5 text-xs"
                >
                  {m.profile_script_storage_no_profiles()}
                </p>
              ))}

            {canQueryScope && (
              <>
                <div
                  data-slot="script-storage-usage"
                  className="flex shrink-0 items-center justify-between gap-2 pl-3"
                >
                  <span
                    data-slot="script-storage-quota"
                    className="text-on-surface-variant min-w-0 text-sm"
                  >
                    {m.profile_script_storage_usage({
                      count: usage.key_count,
                      max: usage.max_keys,
                      used: formatStorageBytes(usage.used_bytes),
                      limit: formatStorageBytes(usage.max_bytes),
                    })}
                  </span>

                  <AlertDialog>
                    <ScriptStorageMenu
                      usage={usage}
                      clearDisabled={
                        !canWrite || items.length === 0 || isMutating
                      }
                    />

                    <ClearScopeConfirmContent
                      profileName={profile.name}
                      loading={clearStorage.isPending}
                      onConfirm={handleClearScope}
                    />
                  </AlertDialog>
                </div>

                <FormDialogError className="shrink-0" message={errorMessage} />

                {query.isLoading ? (
                  <div className="flex items-center justify-center py-6">
                    <CircularProgress size="md" indeterminate />
                  </div>
                ) : query.isError ? (
                  <FormDialogError message={formatError(query.error)} />
                ) : items.length === 0 ? (
                  <EmptyState
                    className="py-6"
                    icon={StorageRounded}
                    message={m.profile_script_storage_empty()}
                  />
                ) : (
                  <ItemGroup
                    data-slot="script-storage-list"
                    className="shrink-0"
                  >
                    {items.map((entry) => (
                      <ItemAction
                        key={entry.key}
                        data-slot="script-storage-item"
                        data-storage-key={entry.key}
                        className="shrink-0"
                        title={
                          <span className="block truncate font-mono text-sm">
                            {entry.key}
                          </span>
                        }
                        description={`${formatValueType(entry.value)} · ${formatStorageBytes(entry.size_bytes)}`}
                        disabled={isMutating}
                        onClick={() => openEditor(entry)}
                      />
                    ))}
                  </ItemGroup>
                )}
              </>
            )}
          </DialogBody>

          <DialogFooter>
            <ReadOnlyScope permissions={['profile:write']} banner={false}>
              <Button
                ref={addButtonRef}
                type="button"
                variant="tonal"
                className="flex items-center gap-2"
                disabled={!canQueryScope || isMutating}
                onClick={() => openEditor()}
                data-slot="script-storage-add"
              >
                <AddRounded className="size-5" aria-hidden />
                <span>{m.profile_script_storage_add_entry()}</span>
              </Button>
            </ReadOnlyScope>

            <div className="flex-1" />

            <DialogClose disabled={isMutating}>{m.common_close()}</DialogClose>
          </DialogFooter>
        </>
      )}
    </motion.div>
  )
}

function ScriptStorageHeader({ name }: { name: string }) {
  return (
    <DialogHeader>
      <DialogTitle>{m.profile_script_storage_title()}</DialogTitle>

      <DialogDescription>
        {m.profile_script_storage_subtitle({ name })}
      </DialogDescription>
    </DialogHeader>
  )
}

/** The overflow menu of the usage line: global usage, and clearing the scope. */
function ScriptStorageMenu({
  usage,
  clearDisabled,
}: {
  usage: ScriptStorageUsage
  clearDisabled: boolean
}) {
  const { setOpen } = useAlertDialog()

  return (
    <DropdownMenu>
      <ModalAnchor className="w-fit">
        <DropdownMenuTrigger asChild>
          <Button
            type="button"
            icon
            className="size-9 shrink-0"
            aria-label={m.profile_detail_more_actions()}
            data-slot="script-storage-menu"
          >
            <MoreVertRounded className="size-5" aria-hidden />
          </Button>
        </DropdownMenuTrigger>
      </ModalAnchor>

      <DropdownMenuContent align="end">
        <DropdownMenuLabel data-slot="script-storage-quota-global">
          {m.profile_script_storage_quota_global({
            used: formatStorageBytes(usage.global_used_bytes),
            max: formatStorageBytes(usage.max_global_bytes),
          })}
        </DropdownMenuLabel>

        <DropdownMenuItem
          disabled={clearDisabled}
          onSelect={() => setOpen(true)}
          data-slot="script-storage-clear-trigger"
        >
          <DeleteForeverOutlineRounded className="size-4" aria-hidden />
          <span>{m.profile_script_storage_clear_action()}</span>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

export function ScriptStorageDialogContent({
  profile,
  profiles,
}: {
  profile: ProfileItem_Serialize
  profiles: ProfileItem_Serialize[]
}) {
  const { open, setOpen } = useDialog()
  const { hasPermissions } = useCapabilities()
  const [isMutating, setIsMutating] = useState(false)
  const [draft, setDraft] = useState<EntryDraft | null>(null)
  // Where the user was heading when unsaved text made us ask.
  const [leaveTarget, setLeaveTarget] = useState<'list' | 'close' | null>(null)

  const isDirty =
    draft !== null &&
    hasPermissions(['profile:write']) &&
    (draft.value !== draft.initialValue ||
      (draft.originalKey === null && draft.key !== ''))

  const handleDismiss = (event: Event) => {
    if (isDirty && !isMutating) {
      event.preventDefault()
      setLeaveTarget('close')
    }
  }

  const handleLeaveEditor = () => {
    if (isDirty) {
      setLeaveTarget('list')
    } else {
      setDraft(null)
    }
  }

  const handleDiscard = () => {
    // A closing dialog keeps showing the editor until its exit ends.
    if (leaveTarget === 'close') {
      setOpen(false)
    } else {
      setDraft(null)
    }
    setLeaveTarget(null)
  }

  return (
    <>
      <DialogContent
        size="xl"
        divider
        dismissible={!isMutating}
        surfaceClassName="h-[min(85vh,36rem)]"
        onEscapeKeyDown={handleDismiss}
        onPointerDownOutside={handleDismiss}
        onExitComplete={() => setDraft(null)}
        data-slot="script-storage-dialog"
      >
        <RequireCapability
          permission="profile:read"
          fallback={
            <>
              <ScriptStorageHeader name={profile.name} />

              <DialogBody data-slot="script-storage-body">
                <RestrictedContent />
              </DialogBody>

              <DialogFooter>
                <DialogClose>{m.common_close()}</DialogClose>
              </DialogFooter>
            </>
          }
        >
          <ScriptStorageViews
            profile={profile}
            profiles={profiles}
            open={open}
            draft={draft}
            onDraftChange={setDraft}
            onLeaveEditor={handleLeaveEditor}
            isMutating={isMutating}
            onMutatingChange={setIsMutating}
          />
        </RequireCapability>
      </DialogContent>

      <LeaveDialog
        open={leaveTarget !== null}
        description={m.profile_script_storage_leave_description()}
        onStay={() => setLeaveTarget(null)}
        onLeave={handleDiscard}
      />
    </>
  )
}

/**
 * Wraps a script transform card in a `Dialog` so both the card's footer
 * trigger and its context menu item share one mounted modal lifecycle.
 *
 * Controlled state is required because `RegisterContextMenuContent` renders
 * outside the card's React tree inside `ContextMenuProvider`.
 */
export function ScriptStorageCardRoot({
  profile,
  profiles,
  open,
  onOpenChange,
  children,
}: {
  profile: ProfileItem_Serialize
  profiles: ProfileItem_Serialize[]
  open: boolean
  onOpenChange: (open: boolean) => void
  children: ReactNode
}) {
  if (!isScriptTransformProfile(profile)) {
    return <>{children}</>
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {children}

      <ScriptStorageDialogContent profile={profile} profiles={profiles} />
    </Dialog>
  )
}

export function ScriptStorageContextMenuItem({
  disabled,
  onSelect,
}: {
  disabled?: boolean
  onSelect: () => void
}) {
  return (
    <ContextMenuItem
      disabled={disabled}
      onClick={onSelect}
      data-slot="profile-context-script-storage"
    >
      <StorageRounded aria-hidden />
      <span>{m.profile_script_storage_title()}</span>
    </ContextMenuItem>
  )
}

export function ScriptStorageDetailSection({
  profile,
  profiles,
}: {
  profile: ProfileItem_Serialize
  profiles: ProfileItem_Serialize[]
}) {
  if (!isScriptTransformProfile(profile)) {
    return null
  }

  return (
    <Dialog>
      <DetailSection
        title={m.profile_script_storage_title()}
        data-slot="profile-detail-script-storage"
      >
        <DialogTrigger asChild>
          <DetailRow
            label={m.profile_script_storage_manage()}
            description={m.profile_script_storage_description()}
            trailing={
              <StorageRounded
                className="text-on-surface-variant size-5 shrink-0"
                aria-hidden
              />
            }
          />
        </DialogTrigger>
      </DetailSection>

      <ScriptStorageDialogContent profile={profile} profiles={profiles} />
    </Dialog>
  )
}
