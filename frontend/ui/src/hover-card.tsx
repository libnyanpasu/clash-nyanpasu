import { cva } from 'class-variance-authority'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import { HoverCard as HoverCardPrimitive } from 'radix-ui'
import { createContext, useContext, type ComponentProps } from 'react'
import { cn } from '@nyanpasu/utils'
import { useControllableState } from '@radix-ui/react-use-controllable-state'
import { useFloatingBoundary } from './floating-boundary'
import {
  floatingSurfaceVariants,
  type FloatingSurfaceVariant,
} from './glass-surface'
import { M3E_MOTION } from './m3e-motion'

export type HoverCardSurfaceVariant = FloatingSurfaceVariant

export type HoverCardShape = 'medium' | 'large' | 'extraLarge'

export const hoverCardContentVariants = cva(
  'z-50 flex w-72 flex-col overflow-x-hidden overflow-y-auto p-4 outline-none',
  {
    variants: {
      surface: {
        solid: floatingSurfaceVariants({ surface: 'solid' }),
        glass: floatingSurfaceVariants({ surface: 'glass' }),
      },
      shape: {
        medium: 'rounded-medium',
        large: 'rounded-large',
        extraLarge: 'rounded-extra-large',
      },
    },
    defaultVariants: {
      surface: 'solid',
      shape: 'large',
    },
  },
)

const HoverCardOpenContext = createContext(false)

export function HoverCard({
  open: controlledOpen,
  defaultOpen,
  onOpenChange,
  openDelay = 250,
  closeDelay = 150,
  ...props
}: ComponentProps<typeof HoverCardPrimitive.Root>) {
  const [open, setOpen] = useControllableState({
    prop: controlledOpen,
    defaultProp: defaultOpen ?? false,
    onChange: onOpenChange,
  })

  return (
    <HoverCardOpenContext.Provider value={open}>
      <HoverCardPrimitive.Root
        {...props}
        open={open}
        onOpenChange={setOpen}
        openDelay={openDelay}
        closeDelay={closeDelay}
      />
    </HoverCardOpenContext.Provider>
  )
}

export function HoverCardTrigger(
  props: ComponentProps<typeof HoverCardPrimitive.Trigger>,
) {
  return (
    <HoverCardPrimitive.Trigger data-slot="hover-card-trigger" {...props} />
  )
}

function HoverCardSurface({
  children,
  className,
  style,
  surface = 'solid',
  shape = 'large',
  'data-side': side,
  ...props
}: ComponentProps<typeof motion.div> & {
  'data-side'?: string
  surface?: HoverCardSurfaceVariant
  shape?: HoverCardShape
}) {
  const open = useContext(HoverCardOpenContext)
  const reducedMotion = Boolean(useReducedMotion())
  const offsetY = side === 'top' ? 6 : side === 'bottom' ? -6 : 0
  const offsetX = side === 'left' ? 6 : side === 'right' ? -6 : 0

  return (
    <motion.div
      {...props}
      data-side={side}
      data-slot="hover-card-content"
      data-surface={surface}
      inert={!open}
      aria-hidden={!open || undefined}
      className={cn(
        hoverCardContentVariants({ surface, shape }),
        !open && 'pointer-events-none',
        className,
      )}
      style={{
        ...style,
        maxWidth: 'calc(100vw - 24px)',
        maxHeight: 'var(--radix-hover-card-content-available-height)',
        transformOrigin: 'var(--radix-hover-card-content-transform-origin)',
      }}
      initial={
        reducedMotion
          ? { opacity: 0 }
          : { opacity: 0, scale: 0.96, x: offsetX, y: offsetY }
      }
      animate={
        reducedMotion ? { opacity: 1 } : { opacity: 1, scale: 1, x: 0, y: 0 }
      }
      exit={
        reducedMotion
          ? { opacity: 0 }
          : { opacity: 0, scale: 0.96, x: offsetX, y: offsetY }
      }
      transition={
        reducedMotion
          ? M3E_MOTION.instant
          : {
              scale: M3E_MOTION.expressive.fastSpatial,
              x: M3E_MOTION.expressive.fastSpatial,
              y: M3E_MOTION.expressive.fastSpatial,
              opacity: M3E_MOTION.expressive.fastEffects,
            }
      }
    >
      {children}
    </motion.div>
  )
}

export function HoverCardContent({
  children,
  className,
  style,
  surface = 'solid',
  shape = 'large',
  side = 'bottom',
  align = 'center',
  sideOffset = 8,
  collisionBoundary,
  collisionPadding = 12,
  ...props
}: Omit<
  ComponentProps<typeof HoverCardPrimitive.Content>,
  'asChild' | 'forceMount'
> & {
  surface?: HoverCardSurfaceVariant
  shape?: HoverCardShape
}) {
  const open = useContext(HoverCardOpenContext)
  const defaultBoundary = useFloatingBoundary()

  return (
    <AnimatePresence>
      {open && (
        <HoverCardPrimitive.Portal forceMount>
          <HoverCardPrimitive.Content
            {...props}
            forceMount
            asChild
            side={side}
            align={align}
            sideOffset={sideOffset}
            collisionBoundary={collisionBoundary ?? defaultBoundary}
            collisionPadding={collisionPadding}
          >
            <HoverCardSurface
              surface={surface}
              shape={shape}
              className={className}
              style={style}
            >
              {children}
            </HoverCardSurface>
          </HoverCardPrimitive.Content>
        </HoverCardPrimitive.Portal>
      )}
    </AnimatePresence>
  )
}
