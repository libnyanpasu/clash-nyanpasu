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
import { useToast } from '@nyanpasu/ui/toast'
import { m } from '@/paraglide/messages'
import { getRuntime } from '@/services/runtime'
import { createBrowserAdapter } from '@nyanpasu/platform'
import type { NativeDialogKind } from '@nyanpasu/rpc/types'
import { usePublish } from '../activity/activity-provider'
import { ErrorDetailsDialog } from '../activity/error-details-dialog'

export interface Feedback {
  kind: NativeDialogKind
  message: string
  title?: string
  details?: string
  candidate?: string
}
interface Confirmation extends Feedback {
  resolve: (confirmed: boolean) => void
}
const ASK = 'nyanpasu:ask'
const FEEDBACK = 'nyanpasu:feedback'
const PRODUCT_TITLE = 'Clash Nyanpasu'

export function requestBrowserAsk(request: Feedback) {
  if (!document.querySelector('[data-feedback-host]'))
    return Promise.resolve(
      createBrowserAdapter(getRuntime())?.confirm(request.message) ?? false,
    )
  return new Promise<boolean>((resolve) =>
    window.dispatchEvent(
      new CustomEvent<Confirmation>(ASK, { detail: { ...request, resolve } }),
    ),
  )
}

export function requestFeedback(detail: Feedback) {
  window.dispatchEvent(new CustomEvent(FEEDBACK, { detail }))
}

export function FeedbackProvider({ children }: PropsWithChildren) {
  const publish = usePublish()
  const { snackbar } = useToast()
  const [details, setDetails] = useState<Feedback>()
  const [modalRequest, setModalRequest] = useState<
    Confirmation & { id: number }
  >()
  const [modalOpen, setModalOpen] = useState(false)
  const queue = useRef<Confirmation[]>([])
  const id = useRef(0)
  const advanceModalQueue = () => {
    const next = queue.current[0]
    setModalRequest(next && { ...next, id: ++id.current })
    setModalOpen(Boolean(next))
  }
  const closeModal = (confirmed = false) => {
    queue.current[0]?.resolve(confirmed)
    setModalOpen(false)
  }
  useEffect(() => {
    const pending = queue.current
    const ask = (event: Event) => {
      if (pending.push((event as CustomEvent<Confirmation>).detail) === 1)
        advanceModalQueue()
    }
    const show = (event: Event) => {
      const request = (event as CustomEvent<Feedback>).detail
      if (request.kind === 'info') {
        snackbar({ message: request.message })
        return
      }
      publish({
        type: 'upsert',
        notice: {
          key: 'feedback:' + ++id.current,
          source: 'config',
          severity: request.kind,
          title: { text: request.message },
          detail: request.details,
          candidate: request.candidate,
          actions: [{ kind: 'details' }],
          silent: true,
        },
      })
      snackbar({
        message: request.message,
        tone: 'error',
        actionLabel: m.common_details(),
        onAction: () => setDetails(request),
      })
    }
    window.addEventListener(ASK, ask)
    window.addEventListener(FEEDBACK, show)
    return () => {
      window.removeEventListener(ASK, ask)
      window.removeEventListener(FEEDBACK, show)
      for (const item of pending.splice(0)) item.resolve(false)
    }
  }, [snackbar, publish])
  return (
    <>
      {children}
      <span hidden data-feedback-host />
      <ErrorDetailsDialog
        feedback={details}
        onClose={() => setDetails(undefined)}
      />
      {modalRequest && (
        <AlertDialog
          key={modalRequest.id}
          open={modalOpen}
          onOpenChange={(next) => {
            if (!next) closeModal()
          }}
        >
          <AlertDialogContent
            tone={
              modalRequest.kind === 'error' || modalRequest.kind === 'warning'
                ? 'destructive'
                : 'default'
            }
            onExitComplete={() => {
              queue.current.shift()
              advanceModalQueue()
            }}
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
      )}
    </>
  )
}
