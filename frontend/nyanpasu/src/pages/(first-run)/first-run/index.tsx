import WarningRounded from '~icons/material-symbols/warning-rounded'
import { FormEvent, useEffect, useId, useState } from 'react'
import {
  Alert,
  AlertContent,
  AlertDescription,
  AlertTitle,
} from '@nyanpasu/ui/alert'
import { Badge } from '@nyanpasu/ui/badge'
import { Button } from '@nyanpasu/ui/button'
import { Checkbox } from '@nyanpasu/ui/checkbox'
import { LoadingIndicator } from '@nyanpasu/ui/loading-indicator'
import { useLanguage } from '@/components/providers/language-provider'
import { UsageNoticeContent } from '@/components/usage-notice/usage-notice-content'
import { m } from '@/paraglide/messages'
import { coreBlockMessage } from '@/utils/core-compatibility'
import { useLockFn } from '@nyanpasu/hooks'
import {
  ClashCores,
  useAcceptUsageNotice,
  useFirstRunCore,
  useFirstRunStatus,
  useRpc,
} from '@nyanpasu/query'
import { isIpcError, rpcDomainError } from '@nyanpasu/rpc'
import { createFileRoute } from '@tanstack/react-router'
import {
  AcceptedNoticeActions,
  UsageNoticeActions,
} from './_modules/usage-notice-actions'

export const Route = createFileRoute('/(first-run)/first-run/')({
  component: UsageNoticePage,
})

function noticeFailure(error: unknown) {
  const domain = rpcDomainError(error)
  if (isIpcError(domain) && domain.kind.domain === 'first_run') {
    return domain.kind.error.kind
  }
}

function ErrorNote({ error }: { error: string }) {
  return (
    <p
      role="alert"
      className="rounded-medium bg-error-container text-on-error-container p-3 text-sm wrap-break-word"
    >
      {error}
    </p>
  )
}

function AcceptedCoreStatus() {
  const { data: slot } = useFirstRunCore()

  if (!slot) {
    return null
  }

  if (slot.blocked) {
    return (
      <Alert
        variant="tonal"
        tone="warning"
        icon={<WarningRounded />}
        data-slot="first-run-core"
      >
        <AlertContent>
          <AlertTitle>{ClashCores[slot.core]}</AlertTitle>
          <AlertDescription className="wrap-anywhere">
            {coreBlockMessage(slot.blocked)}
          </AlertDescription>
        </AlertContent>
      </Alert>
    )
  }

  return (
    <div
      data-slot="first-run-core"
      className="bg-surface-container-lowest dark:bg-surface-container rounded-large flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 text-sm"
    >
      <span className="font-medium wrap-anywhere tabular-nums">
        {ClashCores[slot.core]}
        {slot.version ? ` · ${slot.version}` : ''}
      </span>

      {slot.source === 'bundled' && (
        <Badge variant="neutral" size="sm">
          {m.settings_clash_core_manager_bundled()}
        </Badge>
      )}
    </div>
  )
}

export function UsageNoticePage() {
  const { language } = useLanguage()
  const status = useFirstRunStatus()
  const accept = useAcceptUsageNotice()
  const rpc = useRpc()
  const checkboxId = useId()
  const [checked, setChecked] = useState(false)
  const [error, setError] = useState<string>()
  const [committed, setCommitted] = useState(false)
  const [handoffFailed, setHandoffFailed] = useState(false)
  const [opening, setOpening] = useState(false)
  useEffect(() => {
    if (status.error) {
      console.error(
        '[first-run] failed to read usage notice status',
        status.error,
      )
    }
  }, [status.error])

  const notice = status.data?.notice
  const accepted = committed || notice?.kind === 'accepted'
  const canAccept =
    checked &&
    notice?.kind === 'required' &&
    language !== undefined &&
    !status.isError &&
    !status.isFetching

  const continueToMain = useLockFn(async () => {
    setOpening(true)
    setHandoffFailed(false)
    try {
      await rpc.createMainWindow()
    } catch (failure) {
      console.error('[first-run] failed to open the main window', failure)
      setHandoffFailed(true)
    } finally {
      setOpening(false)
    }
  })

  const submitAcceptance = useLockFn(async () => {
    if (!canAccept || !language || notice?.kind !== 'required') return
    setError(undefined)
    try {
      await accept.mutateAsync({ revision: notice.revision, language })
    } catch (failure) {
      if (noticeFailure(failure) === 'stale_revision') {
        setChecked(false)
        status.refetch()
        setError(m.error_first_run_stale_revision())
        return
      }
      console.error(
        '[first-run] failed to save usage notice acceptance',
        failure,
      )
      setError(m.first_run_notice_accept_failed())
      return
    }
    // Acceptance is already committed. Opening the main window is a separate
    // system-window operation; a presentation failure must not look like a save failure.
    setCommitted(true)
    await continueToMain()
  })

  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    submitAcceptance()
  }

  const quit = useLockFn(async () => {
    setError(undefined)
    try {
      await rpc.quitApplication()
    } catch (failure) {
      console.error('[first-run] failed to quit', failure)
      setError(m.first_run_notice_quit_failed())
    }
  })
  return (
    <main
      data-slot="usage-notice-step"
      className="flex min-h-0 flex-1 flex-col"
    >
      <form className="flex min-h-0 flex-1 flex-col" onSubmit={onSubmit}>
        <div className="min-h-0 flex-1 overflow-y-auto">
          <div className="mx-auto flex w-full max-w-[520px] flex-col gap-3 px-4 py-2 sm:gap-4">
            <h1 className="text-2xl font-semibold text-balance">
              {m.first_run_notice_title()}
            </h1>
            <p className="text-on-surface-variant text-sm text-pretty">
              {m.first_run_notice_lead()}
            </p>
            <UsageNoticeContent />
            {status.isPending && (
              <LoadingIndicator size="sm" className="self-center" />
            )}
          </div>
        </div>
        <div className="mx-auto w-full max-w-[520px] shrink-0 px-4">
          {accepted ? (
            <div className="flex flex-col gap-2 py-2">
              <p className="text-on-surface-variant text-sm">
                {m.first_run_notice_accepted()}
              </p>
              <AcceptedCoreStatus />
            </div>
          ) : (
            <label
              htmlFor={checkboxId}
              data-slot="usage-notice-agree"
              className="flex min-h-12 cursor-pointer items-center gap-3 text-sm"
            >
              <Checkbox
                id={checkboxId}
                name="notice"
                checked={checked}
                onCheckedChange={(value) => setChecked(value === true)}
                disabled={
                  status.isFetching || status.isError || accept.isPending
                }
                required
              />
              <span>{m.first_run_notice_agree()}</span>
            </label>
          )}
        </div>
        {((status.isError && !accepted) || error || handoffFailed) && (
          <div className="mx-auto flex max-h-32 w-full max-w-[520px] shrink-0 flex-col gap-2 overflow-y-auto px-4">
            {status.isError && !accepted && (
              <div className="flex flex-wrap items-center gap-2">
                <ErrorNote error={m.first_run_notice_status_failed()} />
                <Button
                  type="button"
                  variant="stroked"
                  onClick={() => status.refetch()}
                >
                  {m.first_run_notice_retry()}
                </Button>
              </div>
            )}
            {error && <ErrorNote error={error} />}
            {handoffFailed && (
              <ErrorNote error={m.first_run_notice_open_failed()} />
            )}
          </div>
        )}
        {accepted ? (
          <AcceptedNoticeActions busy={opening} onContinue={continueToMain} />
        ) : (
          <UsageNoticeActions
            canAccept={canAccept}
            busy={accept.isPending}
            onDecline={quit}
          />
        )}
      </form>
    </main>
  )
}
