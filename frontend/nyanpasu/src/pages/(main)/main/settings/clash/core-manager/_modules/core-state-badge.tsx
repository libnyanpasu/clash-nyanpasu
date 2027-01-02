import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import type { ReactNode } from 'react'
import { Badge } from '@nyanpasu/ui/badge'
import { M3E_MOTION } from '@nyanpasu/ui'

/** A badge after a title that opens and closes instead of popping in. */
export function CoreStateBadge({
  visible,
  children,
}: {
  visible: boolean
  children: ReactNode
}) {
  const reducedMotion = useReducedMotion()

  return (
    <AnimatePresence initial={false}>
      {visible && (
        <motion.span
          className="inline-flex overflow-hidden"
          initial={{ width: 0, opacity: 0 }}
          animate={{ width: 'auto', opacity: 1 }}
          exit={{ width: 0, opacity: 0 }}
          transition={
            reducedMotion
              ? M3E_MOTION.instant
              : {
                  width: M3E_MOTION.standard.defaultSpatial,
                  opacity: M3E_MOTION.standard.defaultEffects,
                }
          }
        >
          {/* Inside the clip, so that the space closes with the badge. */}
          <span className="inline-flex pl-2">
            <Badge variant="primary" size="sm">
              {children}
            </Badge>
          </span>
        </motion.span>
      )}
    </AnimatePresence>
  )
}
