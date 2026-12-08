import { AnimatePresence, motion } from 'motion/react'
import { Tooltip as TooltipPrimitive } from 'radix-ui'
import {
  createContext,
  useContext,
  useState,
  type ComponentProps,
  type ReactNode,
} from 'react'
import { cn } from '@nyanpasu/utils'
import { useFloatingBoundary } from './floating-boundary'

const TooltipOpenContext = createContext(false)

export type TooltipProviderProps = Omit<
  ComponentProps<typeof TooltipPrimitive.Provider>,
  'delayDuration' | 'skipDelayDuration'
> & {
  openDelay?: number
  closeDelay?: number
}

export function TooltipProvider({
  openDelay = 120,
  closeDelay = 300,
  ...props
}: TooltipProviderProps) {
  return (
    <TooltipPrimitive.Provider
      delayDuration={openDelay}
      skipDelayDuration={closeDelay}
      {...props}
    />
  )
}

export type TooltipProps = ComponentProps<typeof TooltipPrimitive.Root>

export function Tooltip({
  open: controlledOpen,
  defaultOpen = false,
  onOpenChange,
  ...props
}: TooltipProps) {
  const [internalOpen, setInternalOpen] = useState(defaultOpen)
  const open = controlledOpen ?? internalOpen

  return (
    <TooltipOpenContext.Provider value={open}>
      <TooltipPrimitive.Root
        {...props}
        open={open}
        onOpenChange={(nextOpen) => {
          if (controlledOpen === undefined) setInternalOpen(nextOpen)
          onOpenChange?.(nextOpen)
        }}
      />
    </TooltipOpenContext.Provider>
  )
}

export type TooltipTriggerProps = ComponentProps<
  typeof TooltipPrimitive.Trigger
>

export function TooltipTrigger(props: TooltipTriggerProps) {
  return <TooltipPrimitive.Trigger {...props} />
}

export type TooltipContentProps = Omit<
  ComponentProps<typeof TooltipPrimitive.Content>,
  'asChild' | 'forceMount'
>

type TooltipSide = NonNullable<TooltipContentProps['side']>

const BUBBLE_OFFSETS = {
  top: { y: 4 },
  right: { x: -4 },
  bottom: { y: -4 },
  left: { x: 4 },
} satisfies Record<TooltipSide, object>

/** The bubble a tooltip shows, easing in from its trigger's side. */
export function TooltipBubble({
  side,
  className,
  children,
}: {
  side: TooltipSide
  className?: string
  children?: ReactNode
}) {
  const offset = BUBBLE_OFFSETS[side]

  return (
    <motion.div
      className={cn(
        'w-fit rounded-full border text-xs text-balance',
        'bg-inverse-surface text-inverse-on-surface',
        'border-inverse-on-surface/10',
        'overflow-x-hidden overflow-y-auto px-3 py-1.5',
        'max-h-[var(--radix-tooltip-content-available-height,var(--radix-popper-available-height))]',
        className,
      )}
      initial={{ opacity: 0, scale: 0.96, ...offset }}
      animate={{ opacity: 1, scale: 1, x: 0, y: 0 }}
      exit={{ opacity: 0, scale: 0.96, ...offset }}
      transition={{ duration: 0.14, ease: 'easeOut' }}
    >
      {children}
    </motion.div>
  )
}

export function TooltipContent({
  className,
  children,
  side = 'top',
  sideOffset = 8,
  collisionBoundary,
  collisionPadding = 8,
  ...props
}: TooltipContentProps) {
  const open = useContext(TooltipOpenContext)
  const defaultBoundary = useFloatingBoundary()
  // The portal stays mounted only while the tooltip is open or animating out.
  // A closed tooltip mounting its portal re-renders it once more to find the
  // container, which multiplies across grids of tooltip triggers.
  const [present, setPresent] = useState(open)

  if (open && !present) {
    setPresent(true)
  }

  if (!present) {
    return null
  }

  return (
    <TooltipPrimitive.Portal forceMount>
      <AnimatePresence onExitComplete={() => setPresent(false)}>
        {open ? (
          <TooltipPrimitive.Content
            key="tooltip-content"
            forceMount
            side={side}
            sideOffset={sideOffset}
            collisionBoundary={collisionBoundary ?? defaultBoundary}
            collisionPadding={collisionPadding}
            className="z-50"
            {...props}
          >
            <TooltipBubble side={side} className={className}>
              {children}
            </TooltipBubble>
          </TooltipPrimitive.Content>
        ) : null}
      </AnimatePresence>
    </TooltipPrimitive.Portal>
  )
}
