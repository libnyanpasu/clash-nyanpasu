import { cva } from 'class-variance-authority'
import { createContext } from 'react'

export const GlassControlGroupContext = createContext(false)

export type FloatingSurfaceVariant = 'solid' | 'glass'

export const floatingSurfaceVariants = cva('text-on-surface border', {
  variants: {
    surface: {
      solid: [
        'bg-surface-container-high border-outline-variant/50',
        'shadow-shadow/15 shadow-lg',
      ],
      glass: [
        'bg-surface-container-high shadow-lg',
        'supports-[backdrop-filter]:bg-surface-container-high/76 supports-[backdrop-filter]:backdrop-blur-xl',
        'motion-reduce:backdrop-blur-none',
        '[@media(prefers-reduced-transparency:reduce)]:bg-surface-container-high',
        'contrast-more:bg-surface-container-high',
        'border-outline-variant/40',
        'shadow-shadow/15 dark:shadow-shadow/40',
      ],
    },
  },
  defaultVariants: {
    surface: 'solid',
  },
})

export const glassSurfaceVariants = cva([
  floatingSurfaceVariants({ surface: 'glass' }),
  'rounded-full',
])
