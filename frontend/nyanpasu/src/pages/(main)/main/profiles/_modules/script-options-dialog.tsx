import EditSquareOutlineRounded from '~icons/material-symbols/edit-square-outline-rounded'
import ErrorOutlineRounded from '~icons/material-symbols/error-outline-rounded'
import RestartAltRounded from '~icons/material-symbols/restart-alt-rounded'
import TuneRounded from '~icons/material-symbols/tune-rounded'
import { useReducedMotion } from 'motion/react'
import { useEffect, useMemo, useRef, useState, type MouseEvent } from 'react'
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
import {
  areJsonSchemaDraftsEqual,
  buildInitialJsonSchemaDraftValues,
  JsonSchemaForm,
  serializeJsonSchemaPayload,
  validateJsonSchemaValues,
  type JsonFormValue,
  type JsonSchemaDraftValues,
  type JsonSchemaFormMessages,
  type JsonSchemaValidationIssue,
} from '@nyanpasu/ui/json-schema-form'
import { CircularProgress } from '@nyanpasu/ui/progress'
import {
  RequireCapability,
  useCapabilities,
} from '@/components/auth/capabilities'
import { ReadOnlyScope } from '@/components/auth/read-only-scope'
import { RestrictedContent } from '@/components/auth/restricted-content'
import { m } from '@/paraglide/messages'
import { formatError } from '@/utils'
import { openEditorWindow } from '@/utils/open-editor'
import { useLockFn } from '@nyanpasu/hooks'
import { getRemoteSource, useScriptOptions } from '@nyanpasu/query'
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
import { isJavaScriptProfile } from './utils'

export const MAX_SCRIPT_OPTIONS_JSON_BYTES = 64 * 1024

function formatLocalizedSchemaIssue(issue: JsonSchemaValidationIssue): string {
  switch (issue.kind) {
    case 'required':
      return m.profile_script_options_error_required()
    case 'number':
      return m.profile_script_options_error_number()
    case 'integer':
      return m.profile_script_options_error_integer()
    case 'minimum':
      return m.profile_script_options_error_min({ min: String(issue.min) })
    case 'maximum':
      return m.profile_script_options_error_max({ max: String(issue.max) })
    case 'multiple_of':
      return m.profile_script_options_error_multiple_of({
        step: String(issue.step),
      })
    case 'min_length':
      return m.profile_script_options_error_min_length({
        min: String(issue.min),
      })
    case 'max_length':
      return m.profile_script_options_error_max_length({
        max: String(issue.max),
      })
    case 'pattern':
      return m.profile_script_options_error_pattern({ pattern: issue.pattern })
    case 'invalid_choice':
      return m.profile_script_options_error_invalid_choice()
    case 'min_items':
      return m.profile_script_options_error_min_items({
        min: String(issue.min),
      })
    case 'max_items':
      return m.profile_script_options_error_max_items({
        max: String(issue.max),
      })
    case 'duplicate_item':
      return m.profile_script_options_error_duplicate_item({
        value: issue.value,
      })
  }
}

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
  /** Why the last submit did not go through, shown above the footer. */
  submitError?: string
  invalidFieldCount: number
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
  const { hasPermissions } = useCapabilities()
  const canWrite = hasPermissions(['profile:write'])
  const { query, setOptions, resetOptions } = useScriptOptions(profile.uid, {
    enabled: open,
  })

  const [draft, setDraft] = useState<JsonSchemaDraftValues>({})
  const [baseline, setBaseline] = useState<JsonSchemaDraftValues>({})
  const [rawNumbers, setRawNumbers] = useState<Record<string, string>>({})
  const [fieldErrors, setFieldErrors] = useState<
    Record<string, JsonSchemaValidationIssue>
  >({})
  const [submitError, setSubmitError] = useState<string | undefined>()
  // Counts the submits that validation refused, so each one reveals the field.
  const [refusedSubmits, setRefusedSubmits] = useState(0)

  const reducedMotion = useReducedMotion()
  const formRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (refusedSubmits === 0) {
      return
    }

    // Document order is the order on screen, whatever the uiSchema arranged.
    const field = formRef.current
      ?.querySelector('[data-slot="json-schema-field-error"]')
      ?.closest('[data-slot="json-schema-field"]')

    field?.scrollIntoView({
      block: 'center',
      behavior: reducedMotion ? 'auto' : 'smooth',
    })
    field
      ?.querySelector<HTMLElement>('input, textarea, button')
      ?.focus({ preventScroll: true })
  }, [refusedSubmits, reducedMotion])

  const applySnapshot = (
    snapshot: ScriptTransformOptionsSnapshot_Serialize,
  ) => {
    if (snapshot.manifest) {
      const initial = buildInitialJsonSchemaDraftValues(
        snapshot.manifest.schema,
        snapshot.saved_values,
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
    await openEditorWindow('profile', profile.uid)
  })

  const manifest = query.data?.manifest
  const propertyCount = manifest
    ? Object.keys(manifest.schema.properties).length
    : 0
  const hasConfigurableFields = Boolean(manifest) && propertyCount > 0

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
    return (
      !areJsonSchemaDraftsEqual(manifest.schema, draft, baseline) ||
      hasRawNumberEdits
    )
  }, [manifest, draft, baseline, hasRawNumberEdits])

  const hasSavedOverrides =
    Object.keys(query.data?.saved_values ?? {}).length > 0

  const isMutating = setOptions.isPending || resetOptions.isPending

  const formMessages = useMemo<Partial<JsonSchemaFormMessages>>(
    () => ({
      listAddPlaceholder: m.profile_script_options_list_add_placeholder(),
      listAddAction: m.profile_script_options_list_add_action(),
      listEmpty: m.profile_script_options_list_empty(),
      listRemoveItem: (item) =>
        m.profile_script_options_list_remove_item({ item }),
      toggleSecretVisibility: (label) =>
        m.profile_script_options_toggle_secret({ label }),
      formatValidationIssue: formatLocalizedSchemaIssue,
    }),
    [],
  )

  const handleFieldChange = (
    key: string,
    nextValue: JsonFormValue | undefined,
  ) => {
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

    const errors = validateJsonSchemaValues(manifest.schema, draft, rawNumbers)
    if (Object.keys(errors).length > 0) {
      setFieldErrors(errors)
      setSubmitError(undefined)
      setRefusedSubmits((count) => count + 1)
      return
    }

    const payload = serializeJsonSchemaPayload(manifest.schema, draft) as {
      [key in string]: Value
    }
    const byteLength = new TextEncoder().encode(JSON.stringify(payload)).length
    if (byteLength > MAX_SCRIPT_OPTIONS_JSON_BYTES) {
      setFieldErrors({})
      setSubmitError(m.profile_script_options_error_payload_too_large())
      return
    }

    setFieldErrors({})
    setSubmitError(undefined)
    try {
      const updated = await setOptions.mutateAsync(payload)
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
      submitError,
      invalidFieldCount: Object.keys(fieldErrors).length,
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
    submitError,
    fieldErrors,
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
              variant="tonal"
              onClick={handleOpenEditor}
              data-slot="script-options-open-editor"
            >
              <EditSquareOutlineRounded className="size-4" aria-hidden />
              <span>{m.profile_script_options_open_editor()}</span>
            </Button>
          </div>
        </div>
      ) : !manifest || propertyCount === 0 ? (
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
            variant="tonal"
            onClick={handleOpenEditor}
            data-slot="script-options-open-editor"
          >
            <EditSquareOutlineRounded className="size-4" aria-hidden />
            <span>{m.profile_script_options_open_editor()}</span>
          </Button>
        </EmptyState>
      ) : (
        <ReadOnlyScope permissions={['profile:write']}>
          <div ref={formRef} className="flex flex-col gap-3">
            <JsonSchemaForm
              schema={manifest.schema}
              uiSchema={manifest.uiSchema}
              values={draft}
              rawNumberInputs={rawNumbers}
              errors={fieldErrors}
              disabled={isMutating || !canWrite}
              messages={formMessages}
              onFieldChange={handleFieldChange}
              onRawNumberInputChange={handleRawNumberInputChange}
            />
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

      {/* Outside the scrolling body, so a failed submit is always in view. */}
      {footerState?.submitError ? (
        <Alert
          tone="error"
          icon={<ErrorOutlineRounded />}
          className="mx-4 my-2 shrink-0"
          data-slot="script-options-submit-error"
        >
          <AlertContent>
            <AlertTitle>{m.profile_script_options_save_failed()}</AlertTitle>

            <AlertDescription className="max-h-20 overflow-y-auto wrap-break-word select-text">
              {footerState.submitError}
            </AlertDescription>
          </AlertContent>
        </Alert>
      ) : footerState?.invalidFieldCount ? (
        <Alert
          tone="error"
          icon={<ErrorOutlineRounded />}
          className="mx-4 my-2 shrink-0"
          data-slot="script-options-invalid-summary"
        >
          <AlertContent>
            <AlertDescription>
              {m.profile_script_options_invalid_fields({
                count: footerState.invalidFieldCount,
              })}
            </AlertDescription>
          </AlertContent>
        </Alert>
      ) : null}

      <DialogFooter className="flex flex-wrap items-center justify-between gap-2">
        {footerState?.hasForm ? (
          <ReadOnlyScope permissions={['profile:write']} banner={false}>
            <AlertDialog>
              <AlertDialogTrigger asChild>
                <Button
                  type="button"
                  icon
                  aria-label={m.profile_script_options_reset_action()}
                  title={m.profile_script_options_reset_action()}
                  disabled={
                    isMutating ||
                    (!footerState.hasSavedOverrides && !footerState.isDirty)
                  }
                  data-slot="script-options-reset-trigger"
                >
                  <RestartAltRounded className="size-5" aria-hidden />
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
          <DialogClose disabled={isMutating}>{m.common_close()}</DialogClose>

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
      <TuneRounded aria-hidden />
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
