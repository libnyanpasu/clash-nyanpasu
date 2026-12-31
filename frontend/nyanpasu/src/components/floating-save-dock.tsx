import CheckRounded from '~icons/material-symbols/check-rounded'
import UndoRounded from '~icons/material-symbols/undo-rounded'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import { useRef } from 'react'
import { createPortal } from 'react-dom'
import { Button } from '@nyanpasu/ui/button'
import { useFloatingBoundary } from '@nyanpasu/ui/floating-boundary'
import { useFloatingObstacle } from '@nyanpasu/ui/floating-inset'
import { FloatingToolbar } from '@nyanpasu/ui/floating-toolbar'
import { cn } from '@nyanpasu/utils'
import { useUnsavedDraft } from './providers/unsaved-draft-provider'

/**
 * The save actions of a page that edits a draft, as a pill centered at the
 * bottom of the content region (the area the routed page fills, beside the
 * sidebar and under the navbar). It rises with the first edit and leaves when
 * `visible` is false, with the same spring as the dashboard's edit dock.
 * Rendered into the floating boundary rather than the page, since the route
 * transition transforms the page and would carry the dock with it; without a
 * boundary it is centered in the window.
 *
 * Its parts are named `${slot}`, `${slot}-discard` and `${slot}-apply`.
 */
export function FloatingSaveDock({
  slot,
  visible,
  dirty,
  saving,
  saveDisabled,
  discardLabel,
  saveLabel,
  onDiscard,
  onSave,
}: {
  slot: string
  /** Whether there is a draft to save or a save in flight. */
  visible: boolean
  dirty: boolean
  saving: boolean
  /** The draft cannot be saved as it is, though it can be discarded. */
  saveDisabled?: boolean
  discardLabel: string
  saveLabel: string
  onDiscard: () => void
  onSave: () => void
}) {
  const reduceMotion = useReducedMotion()
  const boundary = useFloatingBoundary()
  const container = boundary instanceof Element ? boundary : null
  const dockRef = useRef<HTMLDivElement>(null)

  useUnsavedDraft(dirty)

  useFloatingObstacle(slot, dockRef, {
    active: visible,
    tier: 'dock',
    gap: 12,
  })

  return createPortal(
    <AnimatePresence>
      {visible && (
        <motion.div
          ref={dockRef}
          data-slot={slot}
          className={cn(
            'left-1/2 z-40 -translate-x-1/2',
            container
              ? 'absolute bottom-[calc(2rem+var(--app-bottom-inset,0px))]'
              : 'fixed bottom-8',
          )}
          initial={{ scale: 0.8, opacity: 0, y: 128 }}
          animate={{ scale: 1, opacity: 1, y: 0 }}
          exit={{ scale: 0.8, opacity: 0, y: 128 }}
          transition={{
            type: 'spring',
            bounce: 0,
            duration: reduceMotion ? 0 : 0.45,
          }}
        >
          <FloatingToolbar surface="glass" className="gap-1.5">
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
              disabled={!dirty || saving || saveDisabled}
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
    container ?? document.body,
  )
}
