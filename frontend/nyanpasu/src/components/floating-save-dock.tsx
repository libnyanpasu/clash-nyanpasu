import CheckRounded from '~icons/material-symbols/check-rounded'
import UndoRounded from '~icons/material-symbols/undo-rounded'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import { createPortal } from 'react-dom'
import { ActionSwapText } from '@nyanpasu/ui/action-swap-text'
import { Button } from '@nyanpasu/ui/button'
import { FloatingToolbar } from '@nyanpasu/ui/floating-toolbar'

/**
 * The save actions of a page that edits a draft, as a pill in the window's
 * bottom-right corner. It rises with the first edit and leaves when `status`
 * is null. Rendered into `body`, since the route transition transforms the
 * page and would pin a `fixed` box to the page instead of the window.
 *
 * Its parts are named `${slot}`, `${slot}-discard` and `${slot}-apply`.
 */
export function FloatingSaveDock({
  slot,
  status,
  dirty,
  saving,
  discardLabel,
  saveLabel,
  onDiscard,
  onSave,
}: {
  slot: string
  /** What the dock says, such as the unsaved changes; null hides the dock. */
  status: string | null
  dirty: boolean
  saving: boolean
  discardLabel: string
  saveLabel: string
  onDiscard: () => void
  onSave: () => void
}) {
  const reduceMotion = useReducedMotion()

  return createPortal(
    <AnimatePresence>
      {status !== null && (
        <motion.div
          data-slot={slot}
          className="fixed right-4 bottom-4 z-40"
          initial={{ opacity: 0, y: reduceMotion ? 0 : 16 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: reduceMotion ? 0 : 16 }}
          transition={{ duration: reduceMotion ? 0 : 0.2, ease: 'easeOut' }}
        >
          <FloatingToolbar
            role="status"
            surface="glass"
            className="gap-1.5 pl-4"
          >
            <ActionSwapText
              className="text-on-surface text-sm font-medium whitespace-nowrap"
              value={status}
            />

            <Button
              data-slot={`${slot}-discard`}
              variant="glass"
              className="gap-1.5"
              disabled={!dirty || saving}
              onClick={onDiscard}
            >
              <UndoRounded className="size-4" />
              {discardLabel}
            </Button>

            <Button
              data-slot={`${slot}-apply`}
              variant="flat"
              className="gap-1.5"
              disabled={!dirty || saving}
              loading={saving}
              onClick={onSave}
            >
              <CheckRounded className="size-4" />
              {saveLabel}
            </Button>
          </FloatingToolbar>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  )
}
