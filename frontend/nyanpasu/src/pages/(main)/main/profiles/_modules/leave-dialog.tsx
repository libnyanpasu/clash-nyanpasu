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

/** Controlled by the pending navigation/editor decision, with no local trigger. */
export default function LeaveDialog({
  open,
  description,
  onStay,
  onLeave,
}: {
  open: boolean
  /** What would be lost, in the words of the page that asks. */
  description: string
  onStay: () => void
  onLeave: () => void
}) {
  return (
    <AlertDialog open={open} onOpenChange={(next) => !next && onStay()}>
      <AlertDialogContent className="w-96" size="sm">
        <div className="flex flex-col gap-5" data-slot="profile-leave-dialog">
          <AlertDialogHeader>
            <AlertDialogTitle>{m.profile_leave_title()}</AlertDialogTitle>
            <AlertDialogDescription>{description}</AlertDialogDescription>
          </AlertDialogHeader>

          <AlertDialogFooter>
            <AlertDialogCancel
              onClick={(event) => {
                event.preventDefault()
                onStay()
              }}
            >
              {m.profile_leave_stay()}
            </AlertDialogCancel>

            <AlertDialogAction
              onClick={(event) => {
                event.preventDefault()
                onLeave()
              }}
            >
              {m.profile_leave_confirm()}
            </AlertDialogAction>
          </AlertDialogFooter>
        </div>
      </AlertDialogContent>
    </AlertDialog>
  )
}
