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
  title = m.unsaved_leave_title(),
  description,
  save,
  onStay,
  onLeave,
}: {
  open: boolean
  title?: string
  /** What would be lost, in the words of the page that asks. */
  description: string
  /** Offers to save before leaving, and renames the other two choices. */
  save?: {
    label: string
    saving: boolean
    disabled?: boolean
    onSave: () => void
  }
  onStay: () => void
  onLeave: () => void
}) {
  const saving = save?.saving ?? false

  const leave = (
    <AlertDialogAction
      variant={save ? 'basic' : 'flat'}
      destructive={Boolean(save)}
      disabled={saving}
      onClick={(event) => {
        event.preventDefault()
        onLeave()
      }}
    >
      {save ? m.unsaved_leave_discard() : m.unsaved_leave_confirm()}
    </AlertDialogAction>
  )

  const stay = (
    <AlertDialogCancel
      disabled={saving}
      onClick={(event) => {
        event.preventDefault()
        onStay()
      }}
    >
      {save ? m.unsaved_leave_keep_editing() : m.unsaved_leave_stay()}
    </AlertDialogCancel>
  )

  return (
    <AlertDialog open={open} onOpenChange={(next) => !next && onStay()}>
      <AlertDialogContent
        className="w-[min(92vw,24rem)]"
        size="sm"
        dismissible={!saving}
      >
        <div className="flex flex-col" data-slot="leave-dialog">
          <AlertDialogHeader>
            <AlertDialogTitle>{title}</AlertDialogTitle>
            <AlertDialogDescription>{description}</AlertDialogDescription>
          </AlertDialogHeader>

          <AlertDialogFooter>
            {save ? (
              <>
                {leave}
                {stay}

                <AlertDialogAction
                  loading={saving}
                  disabled={save.disabled}
                  onClick={(event) => {
                    event.preventDefault()
                    save.onSave()
                  }}
                >
                  {save.label}
                </AlertDialogAction>
              </>
            ) : (
              <>
                {stay}
                {leave}
              </>
            )}
          </AlertDialogFooter>
        </div>
      </AlertDialogContent>
    </AlertDialog>
  )
}
