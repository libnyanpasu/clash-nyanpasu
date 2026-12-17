import { cva } from 'class-variance-authority'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import { Popover as PopoverPrimitive } from 'radix-ui'
import { ComponentProps, createContext, useContext } from 'react'
import { cn } from '@nyanpasu/utils'
import { useControllableState } from '@radix-ui/react-use-controllable-state'
import { useFloatingBoundary } from './floating-boundary'
import {
  floatingSurfaceVariants,
  type FloatingSurfaceVariant,
} from './glass-surface'
import { M3E_MOTION } from './m3e-motion'

export type PopoverShape = 'medium' | 'large' | 'largeIncreased' | 'extraLarge'

export type PopoverSurfaceVariant = FloatingSurfaceVariant

const POPOVER_CLIP_RADIUS: Record<PopoverShape, string> = {
  medium: '12px',
  large: '16px',
  largeIncreased: '20px',
  extraLarge: '28px',
}

export const popoverSurfaceVariants = cva(
  'z-50 flex w-72 flex-col overflow-hidden',
  {
    variants: {
      surface: {
        solid: floatingSurfaceVariants({ surface: 'solid' }),
        glass: floatingSurfaceVariants({ surface: 'glass' }),
      },
      shape: {
        medium: 'rounded-medium',
        large: 'rounded-large',
        largeIncreased: 'rounded-large-increased',
        extraLarge: 'rounded-extra-large',
      },
    },
    defaultVariants: {
      surface: 'solid',
      shape: 'extraLarge',
    },
  },
)

const PopoverOpenContext = createContext(false)

export function Popover({
  open: controlledOpen,
  defaultOpen,
  onOpenChange,
  ...props
}: ComponentProps<typeof PopoverPrimitive.Root>) {
  const [open, setOpen] = useControllableState({
    prop: controlledOpen,
    defaultProp: defaultOpen ?? false,
    onChange: onOpenChange,
  })

  return (
    <PopoverOpenContext.Provider value={open}>
      <PopoverPrimitive.Root {...props} open={open} onOpenChange={setOpen} />
    </PopoverOpenContext.Provider>
  )
}

export function PopoverTrigger(
  props: ComponentProps<typeof PopoverPrimitive.Trigger>,
) {
  return <PopoverPrimitive.Trigger data-slot="popover-trigger" {...props} />
}

export function PopoverAnchor(
  props: ComponentProps<typeof PopoverPrimitive.Anchor>,
) {
  return <PopoverPrimitive.Anchor data-slot="popover-anchor" {...props} />
}

function PopoverSurface({
  children,
  className,
  style,
  surface = 'solid',
  shape = 'extraLarge',
  'data-side': side,
  ...props
}: ComponentProps<typeof motion.div> & {
  'data-side'?: string
  surface?: PopoverSurfaceVariant
  shape?: PopoverShape
}) {
  const open = useContext(PopoverOpenContext)
  const reducedMotion = useReducedMotion()
  const clipRadius = POPOVER_CLIP_RADIUS[shape]
  const collapsed =
    side === 'top'
      ? 'inset(92% 44% 0% 44% round 12px)'
      : 'inset(0% 44% 92% 44% round 12px)'

  return (
    <motion.div
      {...props}
      data-side={side}
      data-slot="popover-content"
      inert={!open}
      aria-hidden={!open || undefined}
      className={cn(
        popoverSurfaceVariants({ surface, shape }),
        !open && 'pointer-events-none',
        className,
      )}
      style={{
        ...style,
        maxWidth: 'calc(100vw - 24px)',
        maxHeight: 'var(--radix-popover-content-available-height)',
        transformOrigin: 'var(--radix-popover-content-transform-origin)',
      }}
      initial={
        reducedMotion ? false : { opacity: 0, clipPath: collapsed, scale: 0.96 }
      }
      animate={
        reducedMotion
          ? { opacity: 1 }
          : {
              opacity: 1,
              clipPath: `inset(0% 0% 0% 0% round ${clipRadius})`,
              scale: 1,
            }
      }
      exit={
        reducedMotion
          ? { opacity: 0 }
          : { opacity: 0, clipPath: collapsed, scale: 0.96 }
      }
      transition={
        reducedMotion
          ? M3E_MOTION.instant
          : {
              clipPath: M3E_MOTION.expressive.defaultSpatial,
              scale: M3E_MOTION.expressive.defaultSpatial,
              opacity: M3E_MOTION.expressive.defaultEffects,
            }
      }
    >
      <motion.div
        className="flex min-h-0 flex-auto flex-col"
        data-slot="popover-body"
        initial={reducedMotion ? false : { opacity: 0 }}
        animate={{ opacity: open ? 1 : 0 }}
        transition={
          reducedMotion
            ? M3E_MOTION.instant
            : {
                ...M3E_MOTION.expressive.fastEffects,
                delay: open ? 0.06 : 0,
              }
        }
      >
        {children}
      </motion.div>
    </motion.div>
  )
}

export function PopoverContent({
  children,
  className,
  style,
  surface = 'solid',
  shape = 'extraLarge',
  side = 'bottom',
  align = 'center',
  sideOffset = 16,
  collisionBoundary,
  collisionPadding = 12,
  ...props
}: Omit<
  ComponentProps<typeof PopoverPrimitive.Content>,
  'asChild' | 'forceMount'
> & {
  surface?: PopoverSurfaceVariant
  shape?: PopoverShape
}) {
  const open = useContext(PopoverOpenContext)
  const defaultBoundary = useFloatingBoundary()

  return (
    <AnimatePresence>
      {open && (
        <PopoverPrimitive.Portal forceMount>
          <PopoverPrimitive.Content
            {...props}
            forceMount
            asChild
            side={side}
            align={align}
            sideOffset={sideOffset}
            collisionBoundary={collisionBoundary ?? defaultBoundary}
            collisionPadding={collisionPadding}
          >
            <PopoverSurface
              surface={surface}
              shape={shape}
              className={className}
              style={style}
            >
              {children}
            </PopoverSurface>
          </PopoverPrimitive.Content>
        </PopoverPrimitive.Portal>
      )}
    </AnimatePresence>
  )
}
