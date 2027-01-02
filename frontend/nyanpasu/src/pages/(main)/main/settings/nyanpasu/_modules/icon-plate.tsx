import { cva } from 'class-variance-authority'
import { motion, useReducedMotion } from 'motion/react'
import type { ReactNode } from 'react'
import { cn } from '@nyanpasu/utils'
import type { IconPreviewBar } from './icon-set-presets'

// Fixed bar colors rather than theme tokens: a cat made for one bar color is
// previewed on that color whatever the app theme is. They sit at the ends of
// the scale so the shape stands out from the card in either theme. Art of
// unknown color, such as a saved icon, sits on a mid grey that white and black
// art both stand out from.
export const iconPlateVariants = cva('', {
  variants: {
    bar: {
      dark: 'bg-[#111318]',
      light: 'bg-[#eceef3]',
      none: 'bg-[#74777f]',
    },
  },
  defaultVariants: { bar: 'none' },
})

// One loop: the plate holds the first look, fades to the alternate, holds it,
// and fades back.
const LOOP_SECONDS = 4.5
const LOOP_TIMES = [0, 0.35, 0.5, 0.85, 1]
const LOOP_OPACITY = [0, 0, 1, 1, 0]

/**
 * An icon on the bar color it was made for, on a circle. With an
 * `altBar` the plate loops between two looks: `icon` on `bar`, then `altIcon`
 * on `altBar`, for art that has a variant per bar. Reduced motion keeps the
 * first look.
 */
export function IconPlate({
  bar,
  icon,
  altBar,
  altIcon,
  className,
}: {
  bar?: IconPreviewBar
  icon: ReactNode
  altBar?: IconPreviewBar
  altIcon?: ReactNode
  className?: string
}) {
  const reducedMotion = useReducedMotion()

  return (
    <span
      data-slot="icon-plate"
      data-bar={bar}
      data-alt={altBar}
      className={cn(
        'relative inline-flex size-12 shrink-0 items-center justify-center overflow-hidden rounded-full',
        iconPlateVariants({ bar }),
        className,
      )}
    >
      {icon}

      {altBar && !reducedMotion && (
        <motion.span
          data-slot="icon-plate-alt"
          aria-hidden
          className={cn(
            'absolute inset-0 flex items-center justify-center',
            iconPlateVariants({ bar: altBar }),
          )}
          initial={{ opacity: 0 }}
          animate={{ opacity: LOOP_OPACITY }}
          transition={{
            duration: LOOP_SECONDS,
            times: LOOP_TIMES,
            ease: 'easeInOut',
            repeat: Infinity,
          }}
        >
          {altIcon}
        </motion.span>
      )}
    </span>
  )
}
