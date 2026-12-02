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
import {
  Drawer,
  DrawerClose,
  DrawerContent,
  DrawerHandle,
  DrawerTitle,
} from './drawer'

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

export function AdaptiveDialogClose({
  children,
  asChild,
  ...props
}: ComponentProps<typeof DialogPrimitive.Close> & ButtonProps) {
  const { isMobile } = useAdaptiveDialogContext()

  if (isMobile) {
    return (
      <DrawerClose asChild>
        {asChild ? (
          <Slot.Root data-slot="adaptive-dialog-close" {...props}>
            {children}
          </Slot.Root>
        ) : (
          <Button data-slot="adaptive-dialog-close" {...props}>
            {children}
          </Button>
        )}
      </DrawerClose>
    )
  }

  return (
    <DialogClose asChild={asChild} {...props}>
      {children}
    </DialogClose>
  )
}
