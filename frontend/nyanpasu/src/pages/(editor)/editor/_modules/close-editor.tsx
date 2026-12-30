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
import { useCloseGuard } from '@/hooks/use-close-guard'
import { m } from '@/paraglide/messages'
import { closeEditorWindow } from '@/utils/open-editor'

/**
 * Closing the editor, by any way, asks about unsaved changes first.
 */
export function useCloseEditor(isDirty: boolean) {
  const [asking, setAsking] = useState(false)

  const guardedWindow = useCloseGuard(isDirty, () => setAsking(true))

  /** Closes without asking. */
  const handleClose = () => closeEditorWindow(guardedWindow)

  /** Whether the editor may close now; otherwise the dialog decides. */
  const beforeClose = async () => {
    if (!isDirty) return true
    setAsking(true)
    return false
  }

  const handleRequestClose = async () => {
    if (await beforeClose()) {
      await handleClose()
    }
  }

  return {
    asking,
    handleAskingChange: setAsking,
    handleClose,
    beforeClose,
    handleRequestClose,
  }
}

export function CloseEditorDialog({
  name,
  open,
  onOpenChange,
  onDiscard,
  onSave,
}: {
  /** The name of the document being edited. */
  name: string
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Drops the changes and closes. */
  onDiscard: () => void
  /** Saves and, once saved, closes. */
  onSave: () => void
}) {
  return (
    // Controlled: the system's own close requests open it too.
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent data-slot="editor-close-dialog">
        <AlertDialogHeader>
          <AlertDialogTitle className="wrap-anywhere">
            {m.editor_close_title({ name })}
          </AlertDialogTitle>
          <AlertDialogDescription>
            {m.editor_close_description()}
          </AlertDialogDescription>
        </AlertDialogHeader>

        <AlertDialogFooter>
          <AlertDialogAction variant="basic" destructive onClick={onDiscard}>
            {m.editor_close_discard()}
          </AlertDialogAction>
          <AlertDialogCancel>{m.common_cancel()}</AlertDialogCancel>
          <AlertDialogAction onClick={onSave}>
            {m.common_save()}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
