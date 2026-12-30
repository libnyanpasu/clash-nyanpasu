import { useBlocker } from '@tanstack/react-router'
import LeaveDialog from './leave-dialog'
import { useUnsavedDraft } from './providers/unsaved-draft-provider'

/**
 * Asks before a navigation drops an unsaved draft: stay, discard it, or save
 * it first. Mount it with the component that holds the draft, for as long as
 * the draft lives.
 */
export function UnsavedLeaveGuard({
  dirty,
  saving,
  saveDisabled,
  title,
  description,
  saveLabel,
  keeps,
  onSave,
}: {
  dirty: boolean
  saving: boolean
  saveDisabled?: boolean
  title: string
  description: string
  saveLabel: string
  /** Whether the draft survives going to `pathname`; by default only the current page does. */
  keeps?: (pathname: string) => boolean
  /** Resolves whether the draft was saved, having reported why if not. */
  onSave: () => Promise<boolean | undefined>
}) {
  const blocker = useBlocker({
    shouldBlockFn: ({ current, next }) =>
      !(keeps?.(next.pathname) ?? next.pathname === current.pathname),
    disabled: !dirty,
    enableBeforeUnload: dirty,
    withResolver: true,
  })

  useUnsavedDraft(dirty)

  // A failed save stays on the page, where the draft can be fixed.
  const handleSave = async () => {
    if (await onSave()) {
      blocker.proceed?.()
    } else {
      blocker.reset?.()
    }
  }

  return (
    <LeaveDialog
      open={blocker.status === 'blocked'}
      title={title}
      description={description}
      save={{
        label: saveLabel,
        saving,
        disabled: saveDisabled,
        onSave: handleSave,
      }}
      onStay={() => blocker.reset?.()}
      onLeave={() => blocker.proceed?.()}
    />
  )
}
