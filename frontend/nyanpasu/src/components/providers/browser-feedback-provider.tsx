import { useEffect, useRef, useState, type PropsWithChildren } from 'react'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@nyanpasu/ui/alert-dialog'
import { Snackbar } from '@nyanpasu/ui/snackbar'
import { m } from '@/paraglide/messages'
import { writeClipboardText } from '@/utils/clipboard'
import { createBrowserAdapter } from '@nyanpasu/platform'
import { useRuntime } from '@nyanpasu/platform/react'
import type { NativeDialogKind } from '@nyanpasu/rpc/types'

type BrowserFeedbackRequest = {
  kind: 'ask' | 'message'
  dialogKind: NativeDialogKind
  title?: string
  message: string
  details?: string
}

type BrowserFeedbackEventDetail =
  | {
      request: BrowserFeedbackRequest & { kind: 'ask' }
      response: (confirmed?: boolean) => void
    }
  | {
      request: BrowserFeedbackRequest & { kind: 'message' }
      response: (confirmed?: boolean) => void
    }

export const BROWSER_FEEDBACK_EVENT = 'nyanpasu:browser-feedback'

const BROWSER_FEEDBACK_HOST_SELECTOR = '[data-browser-feedback-host]'
const PRODUCT_TITLE = 'Clash Nyanpasu'

const hasFeedbackHost = () =>
  typeof document !== 'undefined' &&
  document.querySelector(BROWSER_FEEDBACK_HOST_SELECTOR) !== null

/**
 * Requests a browser confirmation from the mounted feedback host. Without a
 * host, the browser adapter keeps the existing native dialog fallback.
 */
export const requestBrowserAsk = async ({
  message,
  title,
  kind,
}: {
  message: string
  title?: string
  kind: NativeDialogKind
}) => {
  if (!hasFeedbackHost() || typeof window === 'undefined') {
    return createBrowserAdapter()?.confirm(message) ?? false
  }

  return await new Promise<boolean>((resolve) => {
    const request = {
      kind: 'ask' as const,
      dialogKind: kind,
      title,
      message,
    }

    window.dispatchEvent(
      new CustomEvent<BrowserFeedbackEventDetail>(BROWSER_FEEDBACK_EVENT, {
        detail: {
          request,
          response: (confirmed?: boolean) => resolve(Boolean(confirmed)),
        },
      }),
    )
  })
}

/**
 * Requests a browser notice from the mounted feedback host. Without a host,
 * the browser adapter keeps the existing native dialog fallback.
 */
export const requestBrowserMessage = async ({
  message,
  title,
  kind,
  details,
}: {
  message: string
  title?: string
  kind: NativeDialogKind
  details?: string
}) => {
  if (!hasFeedbackHost() || typeof window === 'undefined') {
    const browser = createBrowserAdapter()
    browser?.alert(message)
    if (
      details !== undefined &&
      browser?.confirm(`${m.common_copy_error_details()}?`)
    ) {
      await writeClipboardText(details)
    }
    return
  }

  await new Promise<void>((resolve) => {
    const request = {
      kind: 'message' as const,
      dialogKind: kind,
      title,
      message,
      details,
    }

    window.dispatchEvent(
      new CustomEvent<BrowserFeedbackEventDetail>(BROWSER_FEEDBACK_EVENT, {
        detail: {
          request,
          response: () => resolve(),
        },
      }),
    )
  })
}

type PendingFeedback =
  | {
      kind: 'ask'
      resolve: (confirmed: boolean) => void
    }
  | {
      kind: 'message'
      resolve: () => void
    }

const settle = (pending: PendingFeedback, confirmed = false) => {
  if (pending.kind === 'ask') {
    pending.resolve(confirmed)
  } else {
    pending.resolve()
  }
}

export function BrowserFeedbackProvider({ children }: PropsWithChildren) {
  const runtime = useRuntime()
  const browser = runtime.platform.surface === 'browser'
  const [feedback, setFeedback] = useState<BrowserFeedbackRequest | undefined>(
    undefined,
  )
  const [open, setOpen] = useState(false)
  const pending = useRef<PendingFeedback | undefined>(undefined)

  useEffect(() => {
    if (!browser) {
      return
    }

    const handleFeedback = (event: Event) => {
      const detail = (event as CustomEvent<BrowserFeedbackEventDetail>).detail
      if (!detail) {
        return
      }

      const previous = pending.current
      if (previous) {
        pending.current = undefined
        settle(previous)
      }

      pending.current =
        detail.request.kind === 'ask'
          ? {
              kind: 'ask',
              resolve: (confirmed) => detail.response(confirmed),
            }
          : {
              kind: 'message',
              resolve: () => detail.response(),
            }
      setFeedback(detail.request)
      setOpen(true)
    }

    window.addEventListener(BROWSER_FEEDBACK_EVENT, handleFeedback)
    return () => {
      window.removeEventListener(BROWSER_FEEDBACK_EVENT, handleFeedback)
      const active = pending.current
      if (active) {
        pending.current = undefined
        settle(active)
      }
    }
  }, [browser])

  const close = (confirmed = false) => {
    const active = pending.current
    if (!active) {
      return
    }

    pending.current = undefined
    settle(active, confirmed)
    setOpen(false)
  }

  if (!browser) {
    return children
  }

  return (
    <>
      {children}

      <span hidden data-browser-feedback-host />

      {feedback?.kind === 'ask' ? (
        <AlertDialog
          open={open}
          onOpenChange={(next) => {
            if (!next) close()
          }}
        >
          <AlertDialogContent
            tone={
              feedback.dialogKind === 'error' ||
              feedback.dialogKind === 'warning'
                ? 'destructive'
                : 'default'
            }
          >
            <AlertDialogHeader>
              <AlertDialogTitle>
                {feedback.title ?? PRODUCT_TITLE}
              </AlertDialogTitle>
              <AlertDialogDescription className="whitespace-pre-wrap select-text">
                {feedback.message}
              </AlertDialogDescription>
            </AlertDialogHeader>

            <AlertDialogFooter>
              <AlertDialogCancel onClick={() => close()}>
                {m.common_no()}
              </AlertDialogCancel>
              <AlertDialogAction onClick={() => close(true)}>
                {m.common_yes()}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      ) : null}

      {feedback?.kind === 'message' &&
      feedback.dialogKind === 'info' &&
      feedback.details === undefined ? (
        <Snackbar
          open={open}
          onOpenChange={(next) => {
            if (!next) close()
          }}
          duration={3000}
        >
          {feedback.message}
        </Snackbar>
      ) : null}

      {feedback?.kind === 'message' &&
      (feedback.dialogKind === 'error' ||
        feedback.dialogKind === 'warning' ||
        feedback.details !== undefined) ? (
        <AlertDialog
          open={open}
          onOpenChange={(next) => {
            if (!next) close()
          }}
        >
          <AlertDialogContent
            tone={
              feedback.dialogKind === 'error' ||
              feedback.dialogKind === 'warning'
                ? 'destructive'
                : 'default'
            }
          >
            <AlertDialogHeader>
              <AlertDialogTitle>
                {feedback.title ?? PRODUCT_TITLE}
              </AlertDialogTitle>
              <AlertDialogDescription className="whitespace-pre-wrap select-text">
                {feedback.message}
              </AlertDialogDescription>
            </AlertDialogHeader>

            <AlertDialogFooter>
              {feedback.details !== undefined ? (
                <AlertDialogAction
                  variant="stroked"
                  onClick={(event) => {
                    event.preventDefault()
                    writeClipboardText(feedback.details!).catch((error) => {
                      console.error('failed to copy error details', error)
                    })
                  }}
                >
                  {m.common_copy_error_details()}
                </AlertDialogAction>
              ) : null}
              <AlertDialogCancel onClick={() => close()}>
                {m.common_close()}
              </AlertDialogCancel>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      ) : null}
    </>
  )
}
