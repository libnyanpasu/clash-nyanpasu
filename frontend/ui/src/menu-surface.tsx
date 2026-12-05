import { cva } from 'class-variance-authority'
import { motion, useReducedMotion } from 'motion/react'
import { Slot } from 'radix-ui'
import type { ComponentProps, PointerEvent } from 'react'
import { cn } from '@nyanpasu/utils'
import {
  floatingSurfaceVariants,
  type FloatingSurfaceVariant,
} from './glass-surface'
import { M3E_MOTION } from './m3e-motion'

const MotionSlot = motion.create(Slot.Root)

export type MenuVariant = 'default' | 'launcher'

export type MenuDensity = 'comfortable' | 'compact'

export type MenuSurfaceVariant = FloatingSurfaceVariant

export const menuSurfaceVariants = cva(
  'relative z-50 w-full overflow-auto rounded-large p-1',
  {
    variants: {
      surface: {
        solid: floatingSurfaceVariants({ surface: 'solid' }),
        glass: floatingSurfaceVariants({ surface: 'glass' }),
      },
    },
    defaultVariants: {
      surface: 'solid',
    },
  },
)

export const menuContentVariants = cva('', {
  variants: {
    variant: {
      default: '',
      launcher: [
        'flex min-w-[min(11rem,var(--radix-popper-available-width,11rem))]',
        'max-w-[var(--radix-popper-available-width,calc(100vw-1rem))]',
        'flex-col gap-1 overflow-x-hidden overflow-y-auto p-0.5',
        'rounded-none border-0 bg-transparent shadow-none backdrop-blur-none',
        'supports-[backdrop-filter]:bg-transparent supports-[backdrop-filter]:backdrop-blur-none',
      ],
    },
  },
  defaultVariants: {
    variant: 'default',
  },
})

export const menuGroupVariants = cva('', {
  variants: {
    variant: {
      default: 'flex flex-col gap-0.5',
      launcher: [
        'flex flex-col gap-0.5',
        '[&>*:not([role=separator]):not([role=group]):first-child:not(:only-child)]:rounded-b-small',
        '[&>*:not([role=separator]):not([role=group]):last-child:not(:only-child)]:rounded-t-small',
        '[&>*:not([role=separator]):not([role=group]):not(:first-child):not(:last-child)]:rounded-small',
      ],
    },
  },
  defaultVariants: {
    variant: 'default',
  },
})

export const menuItemVariants = cva(
  [
    'relative flex cursor-pointer items-center justify-start outline-hidden select-none',
    'data-[disabled]:pointer-events-none data-[disabled]:opacity-38',
  ],
  {
    variants: {
      variant: {
        default: [
          'rounded-medium gap-2.5 px-3 text-sm',
          'transition-colors duration-150 motion-reduce:transition-none',
          'hover:bg-on-surface/8 data-[highlighted]:bg-on-surface/8',
        ],
        launcher: [
          'min-h-12 gap-3 px-4 py-3 text-sm',
          'rounded-extra-large',
          'bg-surface-container-high text-on-surface border border-outline-variant/50',
          'shadow-sm shadow-shadow/15',
          'overflow-hidden',
          'after:pointer-events-none after:absolute after:inset-0 after:bg-current after:opacity-0',
          'after:transition-opacity after:duration-150 motion-reduce:after:transition-none',
          'hover:after:opacity-8 data-[highlighted]:after:opacity-8',
        ],
      },
      density: {
        comfortable: '',
        compact: '',
      },
      openHighlight: {
        true: '',
        false: '',
      },
      checkedHighlight: {
        true: '',
        false: '',
      },
    },
    compoundVariants: [
      {
        variant: 'default',
        density: 'comfortable',
        className: 'min-h-12 py-2.5',
      },
      {
        variant: 'default',
        density: 'compact',
        className: 'min-h-10 py-1.5',
      },
      {
        variant: 'default',
        openHighlight: true,
        className: 'data-[state=open]:bg-on-surface/8',
      },
      {
        variant: 'launcher',
        openHighlight: true,
        className: 'data-[state=open]:after:opacity-8',
      },
      {
        checkedHighlight: true,
        className: [
          'data-[state=checked]:bg-primary-container data-[state=checked]:text-on-primary-container',
          'data-[state=indeterminate]:bg-primary-container data-[state=indeterminate]:text-on-primary-container',
        ],
      },
    ],
    defaultVariants: {
      variant: 'default',
      density: 'comfortable',
      openHighlight: false,
      checkedHighlight: false,
    },
  },
)

export const menuLabelVariants = cva(
  'flex cursor-default items-center justify-start gap-2 outline-hidden',
  {
    variants: {
      variant: {
        default: 'text-on-surface-variant px-3 text-xs font-medium',
        launcher: 'text-primary h-auto px-4 pt-2 pb-1 text-xs font-medium',
      },
      density: {
        comfortable: '',
        compact: '',
      },
      inGroup: {
        true: '',
        false: '',
      },
    },
    compoundVariants: [
      {
        variant: 'default',
        density: 'comfortable',
        className: 'min-h-10 py-2',
      },
      {
        variant: 'default',
        density: 'compact',
        className: 'min-h-8 py-1.5',
      },
      {
        variant: 'launcher',
        inGroup: true,
        className: [
          'text-on-surface-variant min-h-9 px-4 py-2 text-xs font-medium',
          'rounded-extra-large bg-surface-container-high border-outline-variant/50 shadow-shadow/15 border shadow-sm',
        ],
      },
    ],
    defaultVariants: {
      variant: 'default',
      density: 'comfortable',
      inGroup: false,
    },
  },
)

export const menuSeparatorVariants = cva('', {
  variants: {
    variant: {
      default: 'bg-outline-variant/50 mx-2 my-1 h-px',
      launcher: 'h-1 bg-transparent',
    },
  },
  defaultVariants: {
    variant: 'default',
  },
})

/**
 * Prevents Radix's submenu trigger leave handler from closing a flipped submenu
 * when the pointer moves directly into its controlled content before an
 * intermediate `pointermove` updates Radix's horizontal direction ref.
 */
export function preserveSubmenuOnEnterContent(
  event: PointerEvent<HTMLElement>,
) {
  if (event.defaultPrevented) return

  const contentId = event.currentTarget.getAttribute('aria-controls')
  if (!contentId) return

  const ownerDocument = event.currentTarget.ownerDocument
  const subContent = ownerDocument.getElementById(contentId)
  const NodeCtor = ownerDocument.defaultView?.Node ?? Node

  if (
    subContent &&
    event.relatedTarget instanceof NodeCtor &&
    subContent.contains(event.relatedTarget)
  ) {
    event.preventDefault()
  }
}

/** The shared popup surface and opening motion for project menus. */
export function MenuSurface({
  asChild,
  surface = 'solid',
  children,
  className,
  style,
  ...props
}: ComponentProps<typeof motion.div> & {
  asChild?: boolean
  surface?: MenuSurfaceVariant
}) {
  const reduceMotion = useReducedMotion()
  const Surface = asChild ? MotionSlot : motion.div

  return (
    <Surface
      className={cn(menuSurfaceVariants({ surface }), className)}
      style={{
        ...style,
        maxHeight:
          'var(--radix-popper-available-height, var(--radix-context-menu-content-available-height))',
        transformOrigin:
          'var(--radix-menubar-content-transform-origin, ' +
          'var(--radix-dropdown-menu-content-transform-origin, ' +
          'var(--radix-dropdown-menu-sub-content-transform-origin, ' +
          'var(--radix-context-menu-content-transform-origin, ' +
          'var(--radix-context-menu-sub-content-transform-origin, ' +
          'var(--radix-popper-transform-origin, top))))))',
      }}
      initial={reduceMotion ? false : { opacity: 0, scaleY: 0.92 }}
      animate={{ opacity: 1, scaleY: 1 }}
      exit={reduceMotion ? { opacity: 0 } : { opacity: 0, scaleY: 0.92 }}
      transition={
        reduceMotion
          ? M3E_MOTION.instant
          : {
              scaleY: M3E_MOTION.expressive.fastSpatial,
              opacity: M3E_MOTION.expressive.fastEffects,
            }
      }
      {...props}
    >
      {children}
    </Surface>
  )
}
