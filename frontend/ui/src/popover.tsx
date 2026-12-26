import { cva } from 'class-variance-authority'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import { Popover as PopoverPrimitive } from 'radix-ui'
import { ComponentProps, createContext, useContext } from 'react'
import { cn } from '@nyanpasu/utils'
import { useControllableState } from '@radix-ui/react-use-controllable-state'
import { useBackGestureLayer } from './back-gesture'
import { useFloatingBoundary } from './floating-boundary'
import {
  floatingSurfaceVariants,
  type FloatingSurfaceVariant,
} from './glass-surface'
import { getPopupRevealMotion, M3E_MOTION } from './m3e-motion'

export type PopoverShape = 'medium' | 'large' | 'largeIncreased' | 'extraLarge'

export type PopoverSurfaceVariant = FloatingSurfaceVariant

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
  useBackGestureLayer(open)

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
  unframed = false,
  'data-side': side,
  'data-align': align,
  ...props
}: ComponentProps<typeof motion.div> & {
  'data-side'?: string
  'data-align'?: string
  surface?: PopoverSurfaceVariant
  shape?: PopoverShape
  unframed?: boolean
}) {
  const open = useContext(PopoverOpenContext)
  const reducedMotion = Boolean(useReducedMotion())
  const reveal = getPopupRevealMotion({
    side,
    speed: 'default',
    reducedMotion,
  })

  // Unframed popovers host independently blurred glass cards/pills. Skipping
  // ancestor `opacity`/`transform` reveal prevents Chromium from promoting a
  // Backdrop Root that hides child `backdrop-filter` until settlement.
  if (unframed) {
    return (
      <div
        {...(props as ComponentProps<'div'>)}
        data-side={side}
        data-align={align}
        data-slot="popover-content"
        inert={!open}
        aria-hidden={!open || undefined}
        className={cn(
          'z-50 flex w-72 flex-col overflow-visible',
          !open && 'pointer-events-none',
          className,
        )}
        style={{
          ...(style as ComponentProps<'div'>['style']),
          maxWidth: 'calc(100vw - 24px)',
          maxHeight: 'var(--radix-popover-content-available-height)',
        }}
      >
        {children as ComponentProps<'div'>['children']}
      </div>
    )
  }

  return (
    <motion.div
      {...props}
      data-side={side}
      data-align={align}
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
      {...reveal}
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
  unframed = false,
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
  /** Skip shell surface and ancestor opacity/transform reveal so child glass keeps live backdrop-blur. */
  unframed?: boolean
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
              unframed={unframed}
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
