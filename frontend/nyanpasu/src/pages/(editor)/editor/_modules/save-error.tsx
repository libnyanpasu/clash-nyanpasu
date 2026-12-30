import CloseRounded from '~icons/material-symbols/close-rounded'
import ErrorOutlineRounded from '~icons/material-symbols/error-outline-rounded'
import type { editor } from 'monaco-editor'
import { useState } from 'react'
import {
  Alert,
  AlertAction,
  AlertContent,
  AlertDescription,
  AlertTitle,
} from '@nyanpasu/ui/alert'
import { Button } from '@nyanpasu/ui/button'
import { ErrorDetailsDialog } from '@/components/activity/error-details-dialog'
import type { Feedback } from '@/components/providers/feedback-provider'
import { m } from '@/paraglide/messages'

export type SaveFailure = Feedback & {
  /** The line of the document to fix, when the failure names one. */
  line?: number
}

/**
 * Why the last save failed. It stays until a save succeeds or the user
 * dismisses it.
 */
export function SaveErrorAlert({
  failure,
  editor: instance,
  onDismiss,
}: {
  failure: SaveFailure | null
  editor: editor.IStandaloneCodeEditor | null
  onDismiss: () => void
}) {
  const [details, setDetails] = useState<Feedback>()

  // A plain error's details only repeat the reason.
  const hasDetails = Boolean(
    failure?.candidate ||
    (failure?.details && failure.details !== failure.message),
  )

  const jumpToLine = (line: number) => {
    instance?.setPosition({ lineNumber: line, column: 1 })
    instance?.revealLineInCenter(line)
    instance?.focus()
  }

  return (
    <>
      {failure && (
        <div className="shrink-0 px-3 pt-2" data-slot="editor-save-error">
          <Alert tone="error" icon={<ErrorOutlineRounded />}>
            <AlertContent>
              <AlertTitle>{m.editor_not_saved()}</AlertTitle>

              <AlertDescription
                className="max-h-[30dvh] overflow-y-auto wrap-anywhere whitespace-pre-wrap select-text"
                data-slot="editor-save-error-reason"
              >
                {failure.message}
              </AlertDescription>

              {(failure.line || hasDetails) && (
                <AlertAction className="flex-wrap justify-end self-end">
                  {failure.line && (
                    <Button
                      className="text-on-error-container"
                      onClick={() => jumpToLine(failure.line!)}
                    >
                      {m.editor_go_to_line({ line: failure.line })}
                    </Button>
                  )}

                  {hasDetails && (
                    <Button
                      className="text-on-error-container"
                      onClick={() => setDetails(failure)}
                    >
                      {m.common_details()}
                    </Button>
                  )}
                </AlertAction>
              )}
            </AlertContent>

            <Button icon aria-label={m.common_close()} onClick={onDismiss}>
              <CloseRounded className="size-5" />
            </Button>
          </Alert>
        </div>
      )}

      <ErrorDetailsDialog
        feedback={details}
        onClose={() => setDetails(undefined)}
      />
    </>
  )
}
