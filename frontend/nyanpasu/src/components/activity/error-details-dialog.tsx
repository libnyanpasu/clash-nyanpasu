import { useState } from 'react'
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
import { m } from '@/paraglide/messages'
import { commands } from '@/services/rpc'
import { formatError } from '@/utils'
import { writeClipboardText } from '@/utils/clipboard'
import type { Feedback } from '../providers/feedback-provider'

export function ErrorDetailsDialog({
  feedback,
  onClose,
}: {
  feedback?: Feedback
  onClose: () => void
}) {
  const [result, setResult] = useState<{
    feedback: Feedback
    text: string
    failed: boolean
  }>()
  async function perform(
    current: Feedback,
    action: () => Promise<unknown>,
    close: boolean,
  ) {
    try {
      await action()
      if (close) onClose()
      else
        setResult({
          feedback: current,
          text: m.activity_copied(),
          failed: false,
        })
    } catch (error) {
      setResult({ feedback: current, text: formatError(error), failed: true })
    }
  }
  return (
    <AlertDialog
      open={!!feedback}
      onOpenChange={(open) => {
        if (!open) {
          setResult(undefined)
          onClose()
        }
      }}
    >
      <AlertDialogContent tone="destructive" data-slot="error-details-dialog">
        <AlertDialogHeader>
          <AlertDialogTitle>{m.common_details()}</AlertDialogTitle>
          <AlertDialogDescription className="whitespace-pre-wrap select-text">
            {feedback?.message}
          </AlertDialogDescription>
        </AlertDialogHeader>
        {feedback?.details && (
          <pre className="max-h-[40dvh] overflow-auto text-sm whitespace-pre-wrap select-text">
            {feedback.details}
          </pre>
        )}
        {result &&
          result.feedback.details === feedback?.details &&
          result.feedback.candidate === feedback?.candidate && (
            <p
              role="status"
              className={
                result.failed ? 'text-error wrap-anywhere' : 'text-primary'
              }
            >
              {result.text}
            </p>
          )}
        <AlertDialogFooter>
          {feedback?.candidate && (
            <AlertDialogAction
              onClick={(event) => {
                event.preventDefault()
                return perform(
                  feedback,
                  () => commands.openCandidateConfigWindow(feedback.candidate!),
                  true,
                )
              }}
            >
              {m.inspect_candidate_view()}
            </AlertDialogAction>
          )}
          {feedback?.details && (
            <AlertDialogAction
              variant="stroked"
              onClick={(event) => {
                event.preventDefault()
                return perform(
                  feedback,
                  () => writeClipboardText(feedback.details!),
                  false,
                )
              }}
            >
              {m.common_copy_error_details()}
            </AlertDialogAction>
          )}
          <AlertDialogCancel>{m.common_close()}</AlertDialogCancel>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
