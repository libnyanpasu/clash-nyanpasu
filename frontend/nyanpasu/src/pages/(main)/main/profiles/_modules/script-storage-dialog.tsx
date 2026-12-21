import DeleteForeverOutlineRounded from '~icons/material-symbols/delete-forever-outline-rounded'
import EditSquareOutlineRounded from '~icons/material-symbols/edit-square-outline-rounded'
import StorageRounded from '~icons/material-symbols/storage-rounded'
import {
  useEffect,
  useMemo,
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
  AlertDialogTrigger,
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
import { EmptyState } from '@nyanpasu/ui/empty-state'
import { Input, Textarea } from '@nyanpasu/ui/input'
import { CircularProgress, LinearProgress } from '@nyanpasu/ui/progress'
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
import { RequireCapability } from '@/components/auth/capabilities'
import { ReadOnlyScope } from '@/components/auth/read-only-scope'
import { RestrictedContent } from '@/components/auth/restricted-content'
import { m } from '@/paraglide/messages'
import { formatError } from '@/utils'
import { byteUnitLabel } from '@/utils/information-unit'
import { useLockFn } from '@nyanpasu/hooks'
import { useScriptStorage } from '@nyanpasu/query'
import type {
  ProfileItem_Serialize,
  ScriptStorageEntry,
  ScriptStorageUsage,
} from '@nyanpasu/rpc/types'
import {
  DetailRow,
  DetailSection,
} from '../$type/detail/_modules/detail-section'
import {
  formatJsonPreview,
  parseScriptStorageJson,
  quotaPercent,
  resolveScriptStorageScope,
  SCRIPT_STORAGE_MAX_GLOBAL_BYTES,
  SCRIPT_STORAGE_MAX_KEYS,
  SCRIPT_STORAGE_MAX_SCRIPT_BYTES,
  selectTargetConfigProfiles,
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

function ScriptStorageInspector({
  profile,
  profiles,
  open,
  onMutatingChange,
}: {
  profile: ProfileItem_Serialize
  profiles: ProfileItem_Serialize[]
  open: boolean
  onMutatingChange: (mutating: boolean) => void
}) {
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

  const [draftKey, setDraftKey] = useState('')
  const [draftValue, setDraftValue] = useState('')
  const [editingKey, setEditingKey] = useState<string | null>(null)
  const [errorMessage, setErrorMessage] = useState<string | undefined>()

  const isMutating =
    setItem.isPending || deleteItem.isPending || clearStorage.isPending

  useEffect(() => {
    onMutatingChange(isMutating)
  }, [isMutating, onMutatingChange])

  const resetDraft = () => {
    setDraftKey('')
    setDraftValue('')
    setEditingKey(null)
    setErrorMessage(undefined)
  }

  const handleScopeModeChange = (next: string) => {
    if (next !== 'script' && next !== 'profile') {
      return
    }
    setScopeMode(next)
    resetDraft()
  }

  const handleTargetProfileChange = (nextUid: string) => {
    setSelectedProfileId(nextUid)
    resetDraft()
  }

  const handleStartEdit = (entry: ScriptStorageEntry) => {
    setEditingKey(entry.key)
    setDraftKey(entry.key)
    setDraftValue(formatJsonPreview(entry.value, true))
    setErrorMessage(undefined)
  }

  const handleSaveEntry = useLockFn(async () => {
    if (!resolvedScope) {
      return
    }

    const keyCheck = validateScriptStorageKey(draftKey)
    if (!keyCheck.ok) {
      setErrorMessage(
        keyCheck.reason === 'empty'
          ? m.profile_script_storage_error_key_empty()
          : m.profile_script_storage_error_key_invalid(),
      )
      return
    }

    const valueCheck = parseScriptStorageJson(draftValue)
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
        scope: resolvedScope,
      })
      resetDraft()
    } catch (error) {
      setErrorMessage(formatError(error))
    }
  })

  const handleDeleteEntry = useLockFn(async (key: string) => {
    if (!resolvedScope) {
      return
    }

    setErrorMessage(undefined)
    try {
      await deleteItem.mutateAsync({ key, scope: resolvedScope })
      if (editingKey === key) {
        resetDraft()
      }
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
      resetDraft()
      return true
    } catch (error) {
      setErrorMessage(formatError(error))
      return false
    }
  })

  const usage = query.data?.usage ?? DEFAULT_USAGE
  const items = query.data?.items ?? []

  return (
    <div
      data-slot="script-storage-inspector"
      className="flex flex-col gap-4 pb-1"
    >
      <div data-slot="script-storage-scope-bar" className="flex flex-col gap-3">
        <SegmentedButton
          size="sm"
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
      </div>

      <div
        data-slot="script-storage-quota"
        className="bg-surface-container rounded-large flex flex-col gap-2.5 p-3.5"
      >
        <div className="flex flex-col gap-1">
          <div className="flex items-center justify-between text-xs">
            <span className="text-on-surface-variant">
              {m.profile_script_storage_quota_keys()}
            </span>

            <span
              data-slot="script-storage-quota-keys-value"
              className="text-on-surface font-mono"
            >
              {usage.key_count} / {usage.max_keys}
            </span>
          </div>

          <LinearProgress
            size="sm"
            value={quotaPercent(usage.key_count, usage.max_keys)}
            aria-label={m.profile_script_storage_quota_keys()}
          />
        </div>

        <div className="flex flex-col gap-1">
          <div className="flex items-center justify-between text-xs">
            <span className="text-on-surface-variant">
              {m.profile_script_storage_quota_bytes()}
            </span>

            <span
              data-slot="script-storage-quota-bytes-value"
              className="text-on-surface font-mono"
            >
              {formatStorageBytes(usage.used_bytes)} /{' '}
              {formatStorageBytes(usage.max_bytes)}
            </span>
          </div>

          <LinearProgress
            size="sm"
            value={quotaPercent(usage.used_bytes, usage.max_bytes)}
            aria-label={m.profile_script_storage_quota_bytes()}
          />
        </div>

        <p
          data-slot="script-storage-quota-global"
          className="text-on-surface-variant text-[11px]"
        >
          {m.profile_script_storage_quota_global({
            used: formatStorageBytes(usage.global_used_bytes),
            max: formatStorageBytes(usage.max_global_bytes),
          })}
        </p>
      </div>

      {canQueryScope && (
        <>
          <ReadOnlyScope permissions={['profile:write']}>
            <div
              data-slot="script-storage-editor"
              className="border-outline-variant/60 rounded-large flex flex-col gap-3 border p-3.5"
            >
              {editingKey !== null && (
                <div className="flex items-center justify-between gap-2">
                  <span
                    data-slot="script-storage-editing-badge"
                    className="bg-secondary-container text-on-secondary-container rounded-full px-2.5 py-0.5 font-mono text-xs"
                  >
                    {m.profile_script_storage_editing_badge({
                      key: editingKey,
                    })}
                  </span>
                </div>
              )}

              <Input
                label={m.profile_script_storage_key_label()}
                value={draftKey}
                disabled={editingKey !== null || isMutating}
                onChange={(event) => setDraftKey(event.target.value)}
                data-slot="script-storage-key-input"
              />

              <Textarea
                label={m.profile_script_storage_value_label()}
                rows={3}
                className="font-mono text-xs"
                value={draftValue}
                disabled={isMutating}
                onChange={(event) => setDraftValue(event.target.value)}
                data-slot="script-storage-value-input"
              />

              <FormDialogError message={errorMessage} />

              <div className="flex items-center justify-end gap-2">
                {editingKey !== null && (
                  <Button
                    type="button"
                    variant="stroked"
                    disabled={isMutating}
                    onClick={resetDraft}
                    data-slot="script-storage-cancel-edit"
                  >
                    {m.common_cancel()}
                  </Button>
                )}

                <Button
                  type="button"
                  variant="flat"
                  loading={setItem.isPending}
                  disabled={isMutating}
                  onClick={handleSaveEntry}
                  data-slot="script-storage-save"
                >
                  {editingKey !== null
                    ? m.common_save()
                    : m.profile_script_storage_add_action()}
                </Button>
              </div>
            </div>
          </ReadOnlyScope>

          <div
            data-slot="script-storage-entries"
            className="flex flex-col gap-2.5"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-on-surface text-sm font-medium">
                {m.profile_script_storage_entries_heading({
                  count: items.length,
                })}
              </span>

              <ReadOnlyScope permissions={['profile:write']} banner={false}>
                <AlertDialog>
                  <AlertDialogTrigger asChild>
                    <Button
                      type="button"
                      variant="stroked"
                      className="text-xs"
                      disabled={items.length === 0 || isMutating}
                      data-slot="script-storage-clear-trigger"
                    >
                      {m.profile_script_storage_clear_action()}
                    </Button>
                  </AlertDialogTrigger>

                  <ClearScopeConfirmContent
                    profileName={profile.name}
                    loading={clearStorage.isPending}
                    onConfirm={handleClearScope}
                  />
                </AlertDialog>
              </ReadOnlyScope>
            </div>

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
              <div
                data-slot="script-storage-list"
                className="flex flex-col gap-2"
              >
                {items.map((entry) => (
                  <div
                    key={entry.key}
                    data-slot="script-storage-item"
                    data-storage-key={entry.key}
                    className="bg-surface-container rounded-medium flex flex-col gap-1.5 p-3"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-2">
                        <span className="text-on-surface truncate font-mono text-xs font-medium select-text">
                          {entry.key}
                        </span>

                        <span className="text-on-surface-variant shrink-0 font-mono text-[11px]">
                          {formatStorageBytes(entry.size_bytes)}
                        </span>
                      </div>

                      <ReadOnlyScope
                        permissions={['profile:write']}
                        banner={false}
                      >
                        <div className="flex shrink-0 items-center gap-1">
                          <Button
                            type="button"
                            icon
                            className="size-8"
                            disabled={isMutating}
                            aria-label={m.profile_script_storage_edit_entry({
                              key: entry.key,
                            })}
                            onClick={() => handleStartEdit(entry)}
                            data-slot="script-storage-item-edit"
                          >
                            <EditSquareOutlineRounded
                              className="size-4"
                              aria-hidden
                            />
                          </Button>

                          <Button
                            type="button"
                            icon
                            className="text-error size-8"
                            disabled={isMutating}
                            aria-label={m.profile_script_storage_delete_entry({
                              key: entry.key,
                            })}
                            onClick={() => handleDeleteEntry(entry.key)}
                            data-slot="script-storage-item-delete"
                          >
                            <DeleteForeverOutlineRounded
                              className="size-4"
                              aria-hidden
                            />
                          </Button>
                        </div>
                      </ReadOnlyScope>
                    </div>

                    <pre className="text-on-surface-variant bg-surface-container-low rounded-small max-h-32 overflow-auto px-2.5 py-1.5 font-mono text-xs text-wrap select-text">
                      {formatJsonPreview(entry.value, true)}
                    </pre>
                  </div>
                ))}
              </div>
            )}
          </div>
        </>
      )}
    </div>
  )
}

export function ScriptStorageDialogContent({
  profile,
  profiles,
}: {
  profile: ProfileItem_Serialize
  profiles: ProfileItem_Serialize[]
}) {
  const { open } = useDialog()
  const [isMutating, setIsMutating] = useState(false)

  return (
    <DialogContent
      size="xl"
      divider
      dismissible={!isMutating}
      data-slot="script-storage-dialog"
    >
      <DialogHeader>
        <DialogTitle>{m.profile_script_storage_title()}</DialogTitle>

        <DialogDescription>
          {m.profile_script_storage_subtitle({ name: profile.name })}
        </DialogDescription>
      </DialogHeader>

      <DialogBody data-slot="script-storage-body">
        <RequireCapability
          permission="profile:read"
          fallback={<RestrictedContent />}
        >
          <ScriptStorageInspector
            profile={profile}
            profiles={profiles}
            open={open}
            onMutatingChange={setIsMutating}
          />
        </RequireCapability>
      </DialogBody>

      <DialogFooter>
        <DialogClose variant="stroked" disabled={isMutating}>
          {m.common_close()}
        </DialogClose>
      </DialogFooter>
    </DialogContent>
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
      <StorageRounded className="size-4" aria-hidden />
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
