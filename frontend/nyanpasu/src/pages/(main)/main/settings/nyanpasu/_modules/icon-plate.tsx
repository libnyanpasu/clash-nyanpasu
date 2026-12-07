import { cva } from 'class-variance-authority'
import type { ReactNode } from 'react'
import { MaterialShape } from '@nyanpasu/ui/material-shape'
import { cn } from '@nyanpasu/utils'
import type { IconPreviewBar } from './icon-set-presets'

// Fixed bar colors rather than theme tokens: a cat made for one bar color is
// previewed on that color whatever the app theme is. They sit at the ends of
// the scale so the shape stands out from the card in either theme.
export const iconPlateVariants = cva('', {
  variants: {
    bar: {
      dark: 'bg-[#111318]',
      light: 'bg-[#eceef3]',
      none: 'bg-surface',
    },
  },
  defaultVariants: { bar: 'none' },
})

/**
 * An icon on the bar color it was made for, cut to the cookie shape. With a
 * `splitBar` the plate is cut on the 45 degree diagonal: the top left half
 * shows `icon` on `bar`, the bottom right half shows `splitIcon` on `splitBar`.
 */
export function IconPlate({
  bar,
  icon,
  splitBar,
  splitIcon,
  className,
}: {
  bar?: IconPreviewBar
  icon: ReactNode
  splitBar?: IconPreviewBar
  splitIcon?: ReactNode
  className?: string
}) {
  const layerClassName = 'absolute inset-0 flex items-center justify-center'

  return (
    <MaterialShape
      data-bar={bar}
      data-split={splitBar}
      className={cn(
        'relative size-12 shrink-0 overflow-hidden',
        !splitBar && iconPlateVariants({ bar }),
        className,
      )}
    >
      {splitBar ? (
        <>
          <span
            className={cn(
              layerClassName,
              iconPlateVariants({ bar }),
              '[clip-path:polygon(0_0,100%_0,0_100%)]',
            )}
          >
            {icon}
          </span>

          <span
            className={cn(
              layerClassName,
              iconPlateVariants({ bar: splitBar }),
              '[clip-path:polygon(100%_0,100%_100%,0_100%)]',
            )}
          >
            {splitIcon}
          </span>
        </>
      ) : (
        icon
      )}
    </MaterialShape>
  )
}
