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
import { writeClipboardText } from '@/utils/clipboard'
import type { Feedback } from '../providers/feedback-provider'

export function ErrorDetailsDialog({
  feedback,
  onClose,
}: {
  feedback?: Feedback
  onClose: () => void
}) {
  return (
    <AlertDialog
      open={!!feedback}
      onOpenChange={(open) => {
        if (!open) onClose()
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
        <AlertDialogFooter>
          {feedback?.candidate && (
            <AlertDialogAction
              onClick={() =>
                commands.openCandidateConfigWindow(feedback.candidate!)
              }
            >
              {m.inspect_candidate_view()}
            </AlertDialogAction>
          )}
          {feedback?.details && (
            <AlertDialogAction
              variant="stroked"
              onClick={(event) => {
                event.preventDefault()
                writeClipboardText(feedback.details!).catch(console.error)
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
