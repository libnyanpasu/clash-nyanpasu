import EditSquareOutlineRounded from '~icons/material-symbols/edit-square-outline-rounded'
import ErrorOutlineRounded from '~icons/material-symbols/error-outline-rounded'
import RestartAltRounded from '~icons/material-symbols/restart-alt-rounded'
import TuneRounded from '~icons/material-symbols/tune-rounded'
import { useEffect, useMemo, useState, type MouseEvent } from 'react'
import {
  Alert,
  AlertContent,
  AlertDescription,
  AlertTitle,
} from '@nyanpasu/ui/alert'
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
import { CircularProgress } from '@nyanpasu/ui/progress'
import {
  RequireCapability,
  useCapabilities,
} from '@/components/auth/capabilities'
import { ReadOnlyScope } from '@/components/auth/read-only-scope'
import { RestrictedContent } from '@/components/auth/restricted-content'
import { m } from '@/paraglide/messages'
import { formatError } from '@/utils'
import { useLockFn } from '@nyanpasu/hooks'
import {
  getRemoteSource,
  invokeMutation,
  useQueryApi,
  useScriptOptions,
} from '@nyanpasu/query'
import type {
  ProfileItem_Serialize,
  ScriptTransformMeta_Serialize,
  ScriptTransformOptionsSnapshot_Serialize,
  Value,
} from '@nyanpasu/rpc/types'
import {
  DetailRow,
  DetailSection,
} from '../$type/detail/_modules/detail-section'
import ProfileCardAction from './profile-card-action'
import { ScriptOptionsForm } from './script-options-form'
import {
  areOptionDraftsEqual,
  buildInitialOptionDraft,
  validateOptionDraft,
  type ScriptOptionDraftValues,
  type ScriptOptionValidationIssue,
} from './script-options-utils'
import { isJavaScriptProfile } from './utils'

function ResetOptionsConfirmContent({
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
      const ok = await onConfirm()
      if (ok) {
        setOpen(false)
      }
    },
  )

  return (
    <AlertDialogContent
      size="sm"
      tone="destructive"
      dismissible={!loading}
      data-slot="script-options-reset-dialog"
    >
      <AlertDialogHeader>
        <AlertDialogTitle>
          {m.profile_script_options_reset_confirm_title()}
        </AlertDialogTitle>

        <AlertDialogDescription>
          {m.profile_script_options_reset_confirm_description({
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
          data-slot="script-options-reset-confirm"
        >
          {m.profile_script_options_reset_confirm_action()}
        </AlertDialogAction>
      </AlertDialogFooter>
    </AlertDialogContent>
  )
}

/**
 * Unforgeable host-rendered script identity banner showing Nyanpasu's real
 * profile name, profile UID, local/remote origin badge, and plain-text script
 * metadata so script-defined labels can never spoof system prompts.
 */
function ScriptIdentityBanner({
  profile,
  meta,
}: {
  profile: ProfileItem_Serialize
  meta?: ScriptTransformMeta_Serialize
}) {
  const remote = getRemoteSource(profile)
  const remoteHost = useMemo(() => {
    if (!remote) return null
    try {
      return new URL(remote.url).host
    } catch {
      return null
    }
  }, [remote])

  const showMetaName =
    Boolean(meta?.name) && meta?.name?.trim() !== profile.name.trim()

  return (
    <div
      data-slot="script-options-identity"
      className="bg-surface-container rounded-large flex flex-col gap-2 p-3.5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <span
            data-slot="script-options-identity-name"
            className="text-on-surface truncate text-sm font-medium"
          >
            {profile.name}
          </span>

          <span
            data-slot="script-options-identity-uid"
            className="bg-surface-container-highest text-on-surface-variant rounded-extra-small shrink-0 px-1.5 py-0.5 font-mono text-[11px] select-text"
          >
            {profile.uid}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {meta?.version && (
            <span
              data-slot="script-options-meta-version"
              className="bg-secondary-container text-on-secondary-container rounded-full px-2.5 py-0.5 font-mono text-[11px]"
            >
              {meta.version}
            </span>
          )}

          <span
            data-slot="script-options-identity-source"
            className="border-outline-variant text-on-surface-variant rounded-full border px-2.5 py-0.5 text-[11px] font-medium"
          >
            {remote
              ? remoteHost
                ? `${m.profile_script_options_source_remote()} · ${remoteHost}`
                : m.profile_script_options_source_remote()
              : m.profile_script_options_source_local()}
          </span>
        </div>
      </div>

      {(showMetaName || meta?.author || meta?.description) && (
        <div className="flex flex-col gap-1">
          {(showMetaName || meta?.author) && (
            <div className="text-on-surface-variant flex flex-wrap items-center gap-2 text-xs">
              {showMetaName && (
                <span
                  data-slot="script-options-meta-name"
                  className="text-on-surface font-medium"
                >
                  {meta?.name}
                </span>
              )}

              {meta?.author && (
                <span data-slot="script-options-meta-author">
                  {m.profile_script_options_meta_author({
                    author: meta.author,
                  })}
                </span>
              )}
            </div>
          )}

          {meta?.description && (
            <p
              data-slot="script-options-meta-description"
              className="text-on-surface-variant text-xs leading-relaxed break-words"
            >
              {meta.description}
            </p>
          )}
        </div>
      )}
    </div>
  )
}

interface InspectorFooterState {
  hasForm: boolean
  isDirty: boolean
  hasSavedOverrides: boolean
  isSaving: boolean
  isResetting: boolean
  handleSave: () => Promise<void>
  handleReset: () => Promise<boolean>
}

function ScriptOptionsInspector({
  profile,
  open,
  onFooterStateChange,
}: {
  profile: ProfileItem_Serialize
  open: boolean
  onFooterStateChange: (state: InspectorFooterState | null) => void
}) {
  const api = useQueryApi()
  const { hasPermissions } = useCapabilities()
  const canWrite = hasPermissions(['profile:write'])
  const { query, setOptions, resetOptions } = useScriptOptions(profile.uid, {
    enabled: open,
  })

  const [draft, setDraft] = useState<ScriptOptionDraftValues>({})
  const [baseline, setBaseline] = useState<ScriptOptionDraftValues>({})
  const [rawNumbers, setRawNumbers] = useState<Record<string, string>>({})
  const [fieldErrors, setFieldErrors] = useState<
    Record<string, ScriptOptionValidationIssue>
  >({})
  const [submitError, setSubmitError] = useState<string | undefined>()

  const applySnapshot = (
    snapshot: ScriptTransformOptionsSnapshot_Serialize,
  ) => {
    if (snapshot.manifest) {
      const initial = buildInitialOptionDraft(
        snapshot.manifest,
        snapshot.effective_values,
      )
      setDraft(initial)
      setBaseline(initial)
    } else {
      setDraft({})
      setBaseline({})
    }
    setRawNumbers({})
    setFieldErrors({})
    setSubmitError(undefined)
  }

  useEffect(() => {
    if (query.data) {
      applySnapshot(query.data)
    }
  }, [query.data])

  const handleOpenEditor = useLockFn(async () => {
    await invokeMutation(api.mutations.createEditorWindow(), {
      windowType: 'profile',
      uid: profile.uid,
    })
  })

  const manifest = query.data?.manifest
  const hasConfigurableFields =
    Boolean(manifest) && (manifest?.options.length ?? 0) > 0

  const hasRawNumberEdits = useMemo(
    () =>
      Object.entries(rawNumbers).some(([key, raw]) => {
        const baseVal = baseline[key]
        const baseText =
          typeof baseVal === 'number' && Number.isFinite(baseVal)
            ? String(baseVal)
            : ''
        return raw !== baseText
      }),
    [rawNumbers, baseline],
  )

  const isDirty = useMemo(() => {
    if (!manifest) return false
    return !areOptionDraftsEqual(manifest, draft, baseline) || hasRawNumberEdits
  }, [manifest, draft, baseline, hasRawNumberEdits])

  const hasSavedOverrides =
    Object.keys(query.data?.saved_values ?? {}).length > 0

  const isMutating = setOptions.isPending || resetOptions.isPending

  const handleFieldChange = (key: string, nextValue: Value | undefined) => {
    setDraft((prev) => ({
      ...prev,
      [key]: nextValue,
    }))
    setFieldErrors((prev) => {
      if (!Object.hasOwn(prev, key)) return prev
      const copy = { ...prev }
      delete copy[key]
      return copy
    })
    setSubmitError(undefined)
  }

  const handleRawNumberInputChange = (
    key: string,
    nextRaw: string | undefined,
  ) => {
    setRawNumbers((prev) => {
      if (nextRaw === undefined) {
        if (!Object.hasOwn(prev, key)) return prev
        const copy = { ...prev }
        delete copy[key]
        return copy
      }
      return {
        ...prev,
        [key]: nextRaw,
      }
    })
    setFieldErrors((prev) => {
      if (!Object.hasOwn(prev, key)) return prev
      const copy = { ...prev }
      delete copy[key]
      return copy
    })
    setSubmitError(undefined)
  }

  const handleSave = useLockFn(async () => {
    if (!manifest) return

    const validation = validateOptionDraft(manifest, draft, rawNumbers)
    if (!validation.ok) {
      setFieldErrors(validation.fieldErrors)
      setSubmitError(
        validation.payloadTooLarge
          ? m.profile_script_options_error_payload_too_large()
          : undefined,
      )
      return
    }

    setFieldErrors({})
    setSubmitError(undefined)
    try {
      const updated = await setOptions.mutateAsync(validation.payload)
      applySnapshot(updated)
    } catch (error) {
      setSubmitError(formatError(error))
    }
  })

  const handleReset = useLockFn(async (): Promise<boolean> => {
    setFieldErrors({})
    setSubmitError(undefined)
    try {
      const updated = await resetOptions.mutateAsync()
      applySnapshot(updated)
      return true
    } catch (error) {
      setSubmitError(formatError(error))
      return false
    }
  })

  useEffect(() => {
    onFooterStateChange({
      hasForm: hasConfigurableFields && !query.isLoading && !query.isError,
      isDirty,
      hasSavedOverrides,
      isSaving: setOptions.isPending,
      isResetting: resetOptions.isPending,
      handleSave,
      handleReset,
    })
  }, [
    hasConfigurableFields,
    query.isLoading,
    query.isError,
    isDirty,
    hasSavedOverrides,
    setOptions.isPending,
    resetOptions.isPending,
    handleSave,
    handleReset,
    onFooterStateChange,
  ])

  useEffect(() => {
    return () => onFooterStateChange(null)
  }, [onFooterStateChange])

  return (
    <div
      data-slot="script-options-inspector"
      className="flex flex-col gap-4 pb-1"
    >
      <ScriptIdentityBanner profile={profile} meta={manifest?.meta} />

      {query.isLoading ? (
        <div className="flex items-center justify-center py-8">
          <CircularProgress size="md" indeterminate />
        </div>
      ) : query.isError ? (
        <FormDialogError message={formatError(query.error)} />
      ) : query.data?.schema_error ? (
        <div className="flex flex-col gap-3">
          <Alert
            tone="error"
            variant="tonal"
            icon={<ErrorOutlineRounded />}
            data-slot="script-options-schema-error"
          >
            <AlertContent>
              <AlertTitle>
                {m.profile_script_options_schema_error_title()}
              </AlertTitle>

              <AlertDescription className="font-mono text-xs break-all select-text">
                {query.data.schema_error}
              </AlertDescription>
            </AlertContent>
          </Alert>

          <div className="flex justify-end">
            <Button
              type="button"
              variant="stroked"
              onClick={handleOpenEditor}
              data-slot="script-options-open-editor"
            >
              <EditSquareOutlineRounded className="size-4" aria-hidden />
              <span>{m.profile_script_options_open_editor()}</span>
            </Button>
          </div>
        </div>
      ) : !manifest || manifest.options.length === 0 ? (
        <EmptyState
          className="py-6"
          icon={TuneRounded}
          message={
            !manifest
              ? m.profile_script_options_legacy_empty()
              : m.profile_script_options_no_fields_empty()
          }
          data-slot="script-options-empty"
        >
          <Button
            type="button"
            variant="stroked"
            onClick={handleOpenEditor}
            data-slot="script-options-open-editor"
          >
            <EditSquareOutlineRounded className="size-4" aria-hidden />
            <span>{m.profile_script_options_open_editor()}</span>
          </Button>
        </EmptyState>
      ) : (
        <ReadOnlyScope permissions={['profile:write']}>
          <div className="flex flex-col gap-3">
            <ScriptOptionsForm
              fields={manifest.options}
              values={draft}
              rawNumberInputs={rawNumbers}
              errors={fieldErrors}
              disabled={isMutating || !canWrite}
              onFieldChange={handleFieldChange}
              onRawNumberInputChange={handleRawNumberInputChange}
            />

            <FormDialogError message={submitError} />
          </div>
        </ReadOnlyScope>
      )}
    </div>
  )
}

export function ScriptOptionsDialogContent({
  profile,
}: {
  profile: ProfileItem_Serialize
}) {
  const { open } = useDialog()
  const [footerState, setFooterState] = useState<InspectorFooterState | null>(
    null,
  )

  const isMutating = Boolean(
    footerState && (footerState.isSaving || footerState.isResetting),
  )

  return (
    <DialogContent
      size="xl"
      divider
      dismissible={!isMutating}
      data-slot="script-options-dialog"
    >
      <DialogHeader>
        <DialogTitle>{m.profile_script_options_title()}</DialogTitle>

        <DialogDescription>
          {m.profile_script_options_subtitle({ name: profile.name })}
        </DialogDescription>
      </DialogHeader>

      <DialogBody data-slot="script-options-body">
        <RequireCapability
          permission="profile:read"
          fallback={<RestrictedContent />}
        >
          <ScriptOptionsInspector
            profile={profile}
            open={open}
            onFooterStateChange={setFooterState}
          />
        </RequireCapability>
      </DialogBody>

      <DialogFooter className="flex flex-wrap items-center justify-between gap-2">
        {footerState?.hasForm ? (
          <ReadOnlyScope permissions={['profile:write']} banner={false}>
            <AlertDialog>
              <AlertDialogTrigger asChild>
                <Button
                  type="button"
                  variant="stroked"
                  disabled={
                    isMutating ||
                    (!footerState.hasSavedOverrides && !footerState.isDirty)
                  }
                  data-slot="script-options-reset-trigger"
                >
                  <RestartAltRounded className="size-4" aria-hidden />
                  <span>{m.profile_script_options_reset_action()}</span>
                </Button>
              </AlertDialogTrigger>

              <ResetOptionsConfirmContent
                profileName={profile.name}
                loading={footerState.isResetting}
                onConfirm={footerState.handleReset}
              />
            </AlertDialog>
          </ReadOnlyScope>
        ) : (
          <span />
        )}

        <div className="flex items-center gap-2">
          <DialogClose variant="stroked" disabled={isMutating}>
            {m.common_close()}
          </DialogClose>

          {footerState?.hasForm && (
            <ReadOnlyScope permissions={['profile:write']} banner={false}>
              <Button
                type="button"
                variant="flat"
                loading={footerState.isSaving}
                disabled={isMutating || !footerState.isDirty}
                onClick={footerState.handleSave}
                data-slot="script-options-save"
              >
                {m.common_save()}
              </Button>
            </ReadOnlyScope>
          )}
        </div>
      </DialogFooter>
    </DialogContent>
  )
}

export function ScriptOptionsCardAction({
  profile,
  open,
  onOpenChange,
  disabled,
}: {
  profile: ProfileItem_Serialize
  open: boolean
  onOpenChange: (open: boolean) => void
  disabled?: boolean
}) {
  if (!isJavaScriptProfile(profile)) {
    return null
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <ProfileCardAction label={m.profile_script_options_title()}>
        <DialogTrigger asChild>
          <Button
            icon
            className="size-9 sm:size-11"
            disabled={disabled}
            aria-label={m.profile_script_options_title()}
            data-slot="profile-card-script-options"
          >
            <TuneRounded className="size-5" aria-hidden />
          </Button>
        </DialogTrigger>
      </ProfileCardAction>

      <ScriptOptionsDialogContent profile={profile} />
    </Dialog>
  )
}

export function ScriptOptionsContextMenuItem({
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
      data-slot="profile-context-script-options"
    >
      <TuneRounded className="size-4" aria-hidden />
      <span>{m.profile_script_options_title()}</span>
    </ContextMenuItem>
  )
}

export function ScriptOptionsDetailSection({
  profile,
}: {
  profile: ProfileItem_Serialize
}) {
  if (!isJavaScriptProfile(profile)) {
    return null
  }

  return (
    <Dialog>
      <DetailSection
        title={m.profile_script_options_title()}
        data-slot="profile-detail-script-options"
      >
        <DialogTrigger asChild>
          <DetailRow
            label={m.profile_script_options_manage()}
            description={m.profile_script_options_description()}
            trailing={
              <TuneRounded
                className="text-on-surface-variant size-5 shrink-0"
                aria-hidden
              />
            }
          />
        </DialogTrigger>
      </DetailSection>

      <ScriptOptionsDialogContent profile={profile} />
    </Dialog>
  )
}
