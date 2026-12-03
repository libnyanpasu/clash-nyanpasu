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

type QueuedFeedback = {
  id: number
  request: BrowserFeedbackRequest
  pending: PendingFeedback
  settled: boolean
}

const settle = (entry: QueuedFeedback, confirmed = false) => {
  if (entry.settled) {
    return
  }

  entry.settled = true
  if (entry.pending.kind === 'ask') {
    entry.pending.resolve(confirmed)
  } else {
    entry.pending.resolve()
  }
}

const isTransientNotice = (request: BrowserFeedbackRequest) =>
  request.kind === 'message' &&
  request.dialogKind === 'info' &&
  request.details === undefined

export function BrowserFeedbackProvider({ children }: PropsWithChildren) {
  const runtime = useRuntime()
  const browser = runtime.platform.surface === 'browser'

  const [activeModal, setActiveModal] = useState<QueuedFeedback | undefined>(
    undefined,
  )
  const [modalOpen, setModalOpen] = useState(false)
  const [activeSnackbar, setActiveSnackbar] = useState<
    QueuedFeedback | undefined
  >(undefined)
  const [snackbarOpen, setSnackbarOpen] = useState(false)

  const nextIdRef = useRef(0)
  const activeModalRef = useRef<QueuedFeedback | undefined>(undefined)
  const modalQueueRef = useRef<QueuedFeedback[]>([])
  const activeSnackbarRef = useRef<QueuedFeedback | undefined>(undefined)
  const snackbarQueueRef = useRef<QueuedFeedback[]>([])

  useEffect(() => {
    if (!browser) {
      return
    }

    const modalQueue = modalQueueRef.current
    const snackbarQueue = snackbarQueueRef.current

    const handleFeedback = (event: Event) => {
      const detail = (event as CustomEvent<BrowserFeedbackEventDetail>).detail
      if (!detail) {
        return
      }

      nextIdRef.current += 1
      const entry: QueuedFeedback = {
        id: nextIdRef.current,
        request: detail.request,
        pending:
          detail.request.kind === 'ask'
            ? {
                kind: 'ask',
                resolve: (confirmed) => detail.response(confirmed),
              }
            : {
                kind: 'message',
                resolve: () => detail.response(),
              },
        settled: false,
      }

      if (isTransientNotice(detail.request)) {
        if (!activeSnackbarRef.current) {
          activeSnackbarRef.current = entry
          setActiveSnackbar(entry)
          setSnackbarOpen(true)
        } else {
          snackbarQueue.push(entry)
        }
        return
      }

      if (!activeModalRef.current) {
        activeModalRef.current = entry
        setActiveModal(entry)
        setModalOpen(true)
      } else {
        modalQueue.push(entry)
      }
    }

    window.addEventListener(BROWSER_FEEDBACK_EVENT, handleFeedback)
    return () => {
      window.removeEventListener(BROWSER_FEEDBACK_EVENT, handleFeedback)
      if (activeModalRef.current) {
        settle(activeModalRef.current)
        activeModalRef.current = undefined
      }
      for (const queued of modalQueue.splice(0)) {
        settle(queued)
      }
      if (activeSnackbarRef.current) {
        settle(activeSnackbarRef.current)
        activeSnackbarRef.current = undefined
      }
      for (const queued of snackbarQueue.splice(0)) {
        settle(queued)
      }
    }
  }, [browser])

  const closeModal = (confirmed = false) => {
    const active = activeModalRef.current
    if (!active || active.settled) {
      return
    }

    settle(active, confirmed)
    setModalOpen(false)
  }

  const advanceModalQueue = () => {
    const next = modalQueueRef.current.shift()
    activeModalRef.current = next
    setActiveModal(next)
    setModalOpen(Boolean(next))
  }

  const closeSnackbar = () => {
    const active = activeSnackbarRef.current
    if (!active || active.settled) {
      return
    }

    settle(active)
    setSnackbarOpen(false)
  }

  const advanceSnackbarQueue = () => {
    const next = snackbarQueueRef.current.shift()
    activeSnackbarRef.current = next
    setActiveSnackbar(next)
    setSnackbarOpen(Boolean(next))
  }

  if (!browser) {
    return children
  }

  const modalRequest = activeModal?.request

  return (
    <>
      {children}

      <span hidden data-browser-feedback-host />

      {activeModal && modalRequest?.kind === 'ask' ? (
        <AlertDialog
          key={activeModal.id}
          open={modalOpen}
          onOpenChange={(next) => {
            if (!next) closeModal()
          }}
        >
          <AlertDialogContent
            tone={
              modalRequest.dialogKind === 'error' ||
              modalRequest.dialogKind === 'warning'
                ? 'destructive'
                : 'default'
            }
            onExitComplete={advanceModalQueue}
          >
            <AlertDialogHeader>
              <AlertDialogTitle>
                {modalRequest.title ?? PRODUCT_TITLE}
              </AlertDialogTitle>
              <AlertDialogDescription className="whitespace-pre-wrap select-text">
                {modalRequest.message}
              </AlertDialogDescription>
            </AlertDialogHeader>

            <AlertDialogFooter>
              <AlertDialogCancel onClick={() => closeModal()}>
                {m.common_no()}
              </AlertDialogCancel>
              <AlertDialogAction onClick={() => closeModal(true)}>
                {m.common_yes()}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      ) : null}

      {activeSnackbar ? (
        <Snackbar
          key={activeSnackbar.id}
          open={snackbarOpen}
          onOpenChange={(next) => {
            if (!next) closeSnackbar()
          }}
          onExitComplete={advanceSnackbarQueue}
          duration={3000}
        >
          {activeSnackbar.request.message}
        </Snackbar>
      ) : null}

      {activeModal && modalRequest?.kind === 'message' ? (
        <AlertDialog
          key={activeModal.id}
          open={modalOpen}
          onOpenChange={(next) => {
            if (!next) closeModal()
          }}
        >
          <AlertDialogContent
            tone={
              modalRequest.dialogKind === 'error' ||
              modalRequest.dialogKind === 'warning'
                ? 'destructive'
                : 'default'
            }
            onExitComplete={advanceModalQueue}
          >
            <AlertDialogHeader>
              <AlertDialogTitle>
                {modalRequest.title ?? PRODUCT_TITLE}
              </AlertDialogTitle>
              <AlertDialogDescription className="whitespace-pre-wrap select-text">
                {modalRequest.message}
              </AlertDialogDescription>
            </AlertDialogHeader>

            <AlertDialogFooter>
              {modalRequest.details !== undefined ? (
                <AlertDialogAction
                  variant="stroked"
                  onClick={(event) => {
                    event.preventDefault()
                    writeClipboardText(modalRequest.details!).catch((error) => {
                      console.error('failed to copy error details', error)
                    })
                  }}
                >
                  {m.common_copy_error_details()}
                </AlertDialogAction>
              ) : null}
              <AlertDialogCancel onClick={() => closeModal()}>
                {m.common_close()}
              </AlertDialogCancel>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      ) : null}
    </>
  )
}
