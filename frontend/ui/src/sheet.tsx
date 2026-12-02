import { cva, type VariantProps } from 'class-variance-authority'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import { Dialog as DialogPrimitive, Slot } from 'radix-ui'
import { createContext, useContext, useMemo, type ComponentProps } from 'react'
import { useIsMobile } from '@nyanpasu/hooks'
import { cn } from '@nyanpasu/utils'
import { useControllableState } from '@radix-ui/react-use-controllable-state'
import { Button, type ButtonProps } from './button'
import {
  Dialog,
  DialogBody,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  type DialogSurfaceVariantsProps,
} from './dialog'
import { Drawer, DrawerContent, DrawerHandle, DrawerTitle } from './drawer'
import { M3E_MOTION } from './m3e-motion'

export type SheetSide = 'left' | 'right' | 'top' | 'bottom'

export const sheetContentVariants = cva(
  [
    'fixed z-50 flex flex-col gap-5 overflow-hidden p-6 outline-none',
    'bg-surface-container-low text-on-surface shadow-shadow/20 shadow-xl',
  ],
  {
    variants: {
      side: {
        right: [
          'inset-y-0 right-0 h-full max-w-full',
          'rounded-l-extra-large border-outline-variant/40 border-l',
          'pt-[max(1.5rem,env(safe-area-inset-top))] pb-[max(1.5rem,env(safe-area-inset-bottom))]',
        ],
        left: [
          'inset-y-0 left-0 h-full max-w-full',
          'rounded-r-extra-large border-outline-variant/40 border-r',
          'pt-[max(1.5rem,env(safe-area-inset-top))] pb-[max(1.5rem,env(safe-area-inset-bottom))]',
        ],
        top: [
          'inset-x-0 top-0 w-full',
          'rounded-b-extra-large border-outline-variant/40 border-b',
          'pt-[max(1.5rem,env(safe-area-inset-top))]',
        ],
        bottom: [
          'inset-x-0 bottom-0 w-full',
          'rounded-t-extra-large border-outline-variant/40 border-t',
          'pb-[max(1.5rem,env(safe-area-inset-bottom))]',
        ],
      },
      size: {
        sm: '',
        md: '',
        lg: '',
      },
    },
    compoundVariants: [
      { side: ['left', 'right'], size: 'sm', className: 'w-[min(90vw,20rem)]' },
      { side: ['left', 'right'], size: 'md', className: 'w-[min(90vw,26rem)]' },
      { side: ['left', 'right'], size: 'lg', className: 'w-[min(92vw,36rem)]' },
      { side: ['top', 'bottom'], size: 'sm', className: 'max-h-[40svh]' },
      { side: ['top', 'bottom'], size: 'md', className: 'max-h-[65svh]' },
      { side: ['top', 'bottom'], size: 'lg', className: 'max-h-[85svh]' },
    ],
    defaultVariants: {
      side: 'right',
      size: 'md',
    },
  },
)

export type SheetContentVariants = VariantProps<typeof sheetContentVariants>

const SheetContext = createContext<{
  open: boolean
  setOpen: (open: boolean) => void
} | null>(null)

const useSheetContext = () => {
  const context = useContext(SheetContext)

  if (!context) {
    throw new Error(
      'Sheet compound components cannot be rendered outside the Sheet component',
    )
  }

  return context
}

export const useSheet = () => useSheetContext()

export function Sheet({
  open: controlledOpen,
  defaultOpen,
  onOpenChange,
  ...props
}: ComponentProps<typeof DialogPrimitive.Root>) {
  const [open, setOpen] = useControllableState({
    prop: controlledOpen,
    defaultProp: defaultOpen ?? false,
    onChange: onOpenChange,
  })

  const value = useMemo(() => ({ open, setOpen }), [open, setOpen])

  return (
    <SheetContext.Provider value={value}>
      <DialogPrimitive.Root {...props} open={open} onOpenChange={setOpen} />
    </SheetContext.Provider>
  )
}

export function SheetTrigger(
  props: ComponentProps<typeof DialogPrimitive.Trigger>,
) {
  return <DialogPrimitive.Trigger data-slot="sheet-trigger" {...props} />
}

export function SheetClose({
  children,
  asChild,
  ...props
}: ComponentProps<typeof DialogPrimitive.Close> & ButtonProps) {
  return (
    <DialogPrimitive.Close asChild>
      {asChild ? (
        <Slot.Root data-slot="sheet-close" {...props}>
          {children}
        </Slot.Root>
      ) : (
        <Button data-slot="sheet-close" {...props}>
          {children}
        </Button>
      )}
    </DialogPrimitive.Close>
  )
}

function getSheetHiddenOffset(side: SheetSide) {
  switch (side) {
    case 'left':
      return { x: '-100%', y: 0 }
    case 'right':
      return { x: '100%', y: 0 }
    case 'top':
      return { x: 0, y: '-100%' }
    case 'bottom':
      return { x: 0, y: '100%' }
  }
}

export interface SheetContentProps
  extends
    Omit<
      ComponentProps<typeof DialogPrimitive.Content>,
      'asChild' | 'forceMount'
    >,
    SheetContentVariants {
  /** Clean up transient state after the exit animation completes. */
  onExitComplete?: () => void
  /** Block Escape and outside dismissal while an operation is pending. */
  dismissible?: boolean
}

export function SheetContent({
  side = 'right',
  size = 'md',
  className,
  children,
  onExitComplete,
  dismissible = true,
  onEscapeKeyDown,
  onInteractOutside,
  ...props
}: SheetContentProps) {
  const { open } = useSheetContext()
  const reducedMotion = Boolean(useReducedMotion())
  const resolvedSide: SheetSide = side ?? 'right'
  const hiddenOffset = getSheetHiddenOffset(resolvedSide)

  return (
    <AnimatePresence onExitComplete={onExitComplete}>
      {open && (
        <DialogPrimitive.Portal forceMount>
          <DialogPrimitive.Overlay forceMount asChild>
            <motion.div
              data-slot="sheet-overlay"
              className="bg-scrim/32 fixed inset-0 z-50"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={
                reducedMotion
                  ? M3E_MOTION.instant
                  : M3E_MOTION.expressive.defaultEffects
              }
            />
          </DialogPrimitive.Overlay>

          <DialogPrimitive.Content
            {...props}
            forceMount
            asChild
            aria-describedby={props['aria-describedby']}
            onEscapeKeyDown={(event) => {
              onEscapeKeyDown?.(event)
              if (!dismissible) event.preventDefault()
            }}
            onInteractOutside={(event) => {
              onInteractOutside?.(event)
              if (!dismissible) event.preventDefault()
            }}
          >
            <motion.div
              data-slot="sheet-content"
              data-side={resolvedSide}
              inert={!open}
              aria-hidden={!open || undefined}
              className={cn(
                sheetContentVariants({ side: resolvedSide, size }),
                className,
              )}
              initial={
                reducedMotion ? { opacity: 0 } : { ...hiddenOffset, opacity: 1 }
              }
              animate={{ x: 0, y: 0, opacity: 1 }}
              exit={
                reducedMotion ? { opacity: 0 } : { ...hiddenOffset, opacity: 1 }
              }
              transition={
                reducedMotion
                  ? M3E_MOTION.instant
                  : {
                      x: M3E_MOTION.expressive.defaultSpatial,
                      y: M3E_MOTION.expressive.defaultSpatial,
                      opacity: M3E_MOTION.expressive.defaultEffects,
                    }
              }
            >
              {children}
            </motion.div>
          </DialogPrimitive.Content>
        </DialogPrimitive.Portal>
      )}
    </AnimatePresence>
  )
}

export function SheetHeader({ className, ...props }: ComponentProps<'div'>) {
  return (
    <div
      data-slot="sheet-header"
      className={cn('flex shrink-0 flex-col gap-1.5', className)}
      {...props}
    />
  )
}

export function SheetTitle({
  className,
  ...props
}: ComponentProps<typeof DialogPrimitive.Title>) {
  return (
    <DialogPrimitive.Title
      data-slot="sheet-title"
      className={cn(
        'text-on-surface text-xl leading-snug font-medium text-balance',
        className,
      )}
      {...props}
    />
  )
}

export function SheetDescription({
  className,
  ...props
}: ComponentProps<typeof DialogPrimitive.Description>) {
  return (
    <DialogPrimitive.Description
      data-slot="sheet-description"
      className={cn('text-on-surface-variant text-sm leading-5', className)}
      {...props}
    />
  )
}

export function SheetBody({ className, ...props }: ComponentProps<'div'>) {
  return (
    <div
      data-slot="sheet-body"
      className={cn(
        'flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto',
        className,
      )}
      {...props}
    />
  )
}

export function SheetFooter({ className, ...props }: ComponentProps<'div'>) {
  return (
    <div
      data-slot="sheet-footer"
      className={cn(
        'flex shrink-0 items-center justify-end gap-2 pt-1',
        className,
      )}
      {...props}
    />
  )
}

const AdaptiveDialogContext = createContext<{
  open: boolean
  setOpen: (open: boolean) => void
  isMobile: boolean
} | null>(null)

const useAdaptiveDialogContext = () => {
  const context = useContext(AdaptiveDialogContext)

  if (!context) {
    throw new Error(
      'AdaptiveDialog compound components cannot be rendered outside AdaptiveDialog',
    )
  }

  return context
}

export const useAdaptiveDialog = () => useAdaptiveDialogContext()

/**
 * Renders a centered `Dialog` on medium+ viewports and a bottom `Drawer` with
 * a drag handle on compact viewports (`useIsMobile()`), sharing one API.
 */
export function AdaptiveDialog({
  open: controlledOpen,
  defaultOpen,
  onOpenChange,
  children,
  ...props
}: ComponentProps<typeof DialogPrimitive.Root>) {
  const isMobile = useIsMobile()
  const [open, setOpen] = useControllableState({
    prop: controlledOpen,
    defaultProp: defaultOpen ?? false,
    onChange: onOpenChange,
  })

  const value = useMemo(
    () => ({ open, setOpen, isMobile }),
    [open, setOpen, isMobile],
  )

  return (
    <AdaptiveDialogContext.Provider value={value}>
      {isMobile ? (
        <Drawer open={open} onOpenChange={setOpen} {...props}>
          {children}
        </Drawer>
      ) : (
        <Dialog open={open} onOpenChange={setOpen} {...props}>
          {children}
        </Dialog>
      )}
    </AdaptiveDialogContext.Provider>
  )
}

export function AdaptiveDialogTrigger(
  props: ComponentProps<typeof DialogPrimitive.Trigger>,
) {
  const { isMobile } = useAdaptiveDialogContext()

  if (isMobile) {
    return (
      <DialogPrimitive.Trigger data-slot="adaptive-dialog-trigger" {...props} />
    )
  }

  return <DialogTrigger {...props} />
}

export interface AdaptiveDialogContentProps
  extends
    Omit<
      ComponentProps<typeof DialogPrimitive.Content>,
      'asChild' | 'forceMount'
    >,
    DialogSurfaceVariantsProps {
  /** Class name applied to the inner dialog surface on medium+ viewports. */
  surfaceClassName?: string
  /** Block Escape and outside dismissal while an operation is pending. */
  dismissible?: boolean
  /** Clean up transient state after the closing animation completes (dialog mode). */
  onExitComplete?: () => void
  /** Accessible label for the bottom drawer drag handle on compact viewports. */
  handleLabel?: string
}

export function AdaptiveDialogContent({
  size,
  className,
  surfaceClassName,
  dismissible = true,
  onExitComplete,
  handleLabel,
  onEscapeKeyDown,
  onInteractOutside,
  children,
  ...props
}: AdaptiveDialogContentProps) {
  const { isMobile } = useAdaptiveDialogContext()

  if (isMobile) {
    return (
      <DrawerContent
        {...props}
        data-adaptive-mode="drawer"
        className={cn(
          'max-h-[88svh] gap-4 px-6 pt-3 pb-[max(1.5rem,env(safe-area-inset-bottom))]',
          className,
        )}
        onEscapeKeyDown={(event) => {
          onEscapeKeyDown?.(event)
          if (!dismissible) event.preventDefault()
        }}
        onInteractOutside={(event) => {
          onInteractOutside?.(event)
          if (!dismissible) event.preventDefault()
        }}
      >
        <DrawerHandle aria-label={handleLabel} />
        {children}
      </DrawerContent>
    )
  }

  return (
    <DialogContent
      {...props}
      data-adaptive-mode="dialog"
      size={size}
      dismissible={dismissible}
      onExitComplete={onExitComplete}
      className={className}
      surfaceClassName={surfaceClassName}
      onEscapeKeyDown={onEscapeKeyDown}
      onInteractOutside={onInteractOutside}
    >
      {children}
    </DialogContent>
  )
}

export function AdaptiveDialogHeader({
  className,
  ...props
}: ComponentProps<'div'>) {
  const { isMobile } = useAdaptiveDialogContext()

  if (isMobile) {
    return (
      <div
        data-slot="adaptive-dialog-header"
        className={cn('flex shrink-0 flex-col gap-1.5', className)}
        {...props}
      />
    )
  }

  return <DialogHeader className={className} {...props} />
}

export function AdaptiveDialogTitle({
  className,
  ...props
}: ComponentProps<typeof DialogPrimitive.Title>) {
  const { isMobile } = useAdaptiveDialogContext()

  if (isMobile) {
    return (
      <DrawerTitle
        data-slot="adaptive-dialog-title"
        className={cn(
          'text-on-surface text-xl leading-snug font-medium text-balance',
          className,
        )}
        {...props}
      />
    )
  }

  return <DialogTitle className={className} {...props} />
}

export function AdaptiveDialogDescription({
  className,
  ...props
}: ComponentProps<typeof DialogPrimitive.Description>) {
  const { isMobile } = useAdaptiveDialogContext()

  if (isMobile) {
    return (
      <DialogPrimitive.Description
        data-slot="adaptive-dialog-description"
        className={cn('text-on-surface-variant text-sm leading-5', className)}
        {...props}
      />
    )
  }

  return <DialogDescription className={className} {...props} />
}

export function AdaptiveDialogBody({
  className,
  ...props
}: ComponentProps<'div'>) {
  const { isMobile } = useAdaptiveDialogContext()

  if (isMobile) {
    return (
      <div
        data-slot="adaptive-dialog-body"
        className={cn(
          'flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto',
          className,
        )}
        {...props}
      />
    )
  }

  return <DialogBody className={className} {...props} />
}

export function AdaptiveDialogFooter({
  className,
  ...props
}: ComponentProps<'div'>) {
  const { isMobile } = useAdaptiveDialogContext()

  if (isMobile) {
    return (
      <div
        data-slot="adaptive-dialog-footer"
        className={cn(
          'flex shrink-0 items-center justify-end gap-2 pt-1',
          className,
        )}
        {...props}
      />
    )
  }

  return <DialogFooter className={className} {...props} />
}

export function AdaptiveDialogClose(props: ComponentProps<typeof DialogClose>) {
  const { isMobile } = useAdaptiveDialogContext()

  if (isMobile) {
    return <SheetClose {...props} />
  }

  return <DialogClose {...props} />
}
