import CheckRounded from '~icons/material-symbols/check-rounded'
import UndoRounded from '~icons/material-symbols/undo-rounded'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import { createPortal } from 'react-dom'
import { ActionSwapText } from '@nyanpasu/ui/action-swap-text'
import { Button } from '@nyanpasu/ui/button'
import { FloatingToolbar } from '@nyanpasu/ui/floating-toolbar'

/**
 * The save actions of a page that edits a draft, as a pill centered at the
 * bottom of the window. It rises with the first edit and leaves when `status`
 * is null, with the same spring as the dashboard's edit dock. Rendered into
 * `body`, since the route transition transforms the page and would pin a
 * `fixed` box to the page instead of the window.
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
          className="fixed bottom-8 left-1/2 z-40 -translate-x-1/2"
          initial={{ scale: 0.8, opacity: 0, y: 128 }}
          animate={{ scale: 1, opacity: 1, y: 0 }}
          exit={{ scale: 0.8, opacity: 0, y: 128 }}
          transition={{
            type: 'spring',
            bounce: 0,
            duration: reduceMotion ? 0 : 0.45,
          }}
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
