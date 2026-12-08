import { Dialog as DialogPrimitive } from 'radix-ui'
import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
  type ComponentProps,
} from 'react'
import { createPortal } from 'react-dom'
import { useIsMobile } from '@nyanpasu/hooks'
import { cn } from '@nyanpasu/utils'
import { useControllableState } from '@radix-ui/react-use-controllable-state'
import { type ButtonProps } from './button'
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
import { DrawerContent, DrawerHandle, DrawerProvider } from './drawer'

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
      <Dialog open={open} onOpenChange={setOpen} {...props}>
        <DrawerProvider open={open} setOpen={setOpen}>
          {children}
        </DrawerProvider>
      </Dialog>
    </AdaptiveDialogContext.Provider>
  )
}

export function AdaptiveDialogTrigger(
  props: ComponentProps<typeof DialogPrimitive.Trigger>,
) {
  return <DialogTrigger data-slot="adaptive-dialog-trigger" {...props} />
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
  /** Show header and footer divider borders on medium+ viewports. */
  divider?: boolean
  /** Block Escape and outside dismissal while an operation is pending. */
  dismissible?: boolean
  /** Clean up transient state after the closing animation completes (dialog mode). */
  onExitComplete?: () => void
  /** Accessible label for the bottom drawer drag handle on compact viewports. */
  handleLabel?: string
}

export function AdaptiveDialogContent({
  size,
  divider,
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
  const [hostEl] = useState<HTMLDivElement | null>(() => {
    if (typeof document === 'undefined') return null
    const el = document.createElement('div')
    el.className = 'contents'
    return el
  })
  const [hasSlot, setHasSlot] = useState(false)

  const attachSlot = useCallback(
    (slot: HTMLDivElement | null) => {
      if (!slot || !hostEl) {
        return
      }

      slot.appendChild(hostEl)
      setHasSlot(true)

      return () => {
        if (hostEl.parentNode === slot) {
          slot.removeChild(hostEl)
          queueMicrotask(() => {
            if (!hostEl.isConnected) {
              setHasSlot(false)
            }
          })
        }
      }
    },
    [hostEl],
  )

  return (
    <>
      {isMobile ? (
        <DrawerContent
          {...props}
          data-adaptive-mode="drawer"
          className={cn(
            'max-h-[min(88svh,calc(100dvh-var(--app-top-inset,0px)-1rem))] gap-4 px-6 pt-3 pb-[max(1.5rem,env(safe-area-inset-bottom))]',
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
          {dismissible && <DrawerHandle aria-label={handleLabel} />}
          <div ref={attachSlot} className="contents" />
        </DrawerContent>
      ) : (
        <DialogContent
          {...props}
          data-adaptive-mode="dialog"
          size={size}
          divider={divider}
          dismissible={dismissible}
          onExitComplete={onExitComplete}
          className={className}
          surfaceClassName={surfaceClassName}
          onEscapeKeyDown={onEscapeKeyDown}
          onInteractOutside={onInteractOutside}
        >
          <div ref={attachSlot} className="contents" />
        </DialogContent>
      )}

      {hostEl && hasSlot ? createPortal(children, hostEl) : null}
    </>
  )
}

export function AdaptiveDialogHeader({
  className,
  ...props
}: ComponentProps<'div'>) {
  return (
    <DialogHeader
      data-slot="adaptive-dialog-header"
      className={className}
      {...props}
    />
  )
}

export function AdaptiveDialogTitle({
  className,
  ...props
}: ComponentProps<typeof DialogPrimitive.Title>) {
  const { isMobile } = useAdaptiveDialogContext()

  return (
    <DialogTitle
      data-slot="adaptive-dialog-title"
      className={cn(isMobile && 'text-balance', className)}
      {...props}
    />
  )
}

export function AdaptiveDialogDescription({
  className,
  ...props
}: ComponentProps<typeof DialogPrimitive.Description>) {
  return (
    <DialogDescription
      data-slot="adaptive-dialog-description"
      className={className}
      {...props}
    />
  )
}

export function AdaptiveDialogBody({
  className,
  ...props
}: ComponentProps<'div'>) {
  return (
    <DialogBody
      data-slot="adaptive-dialog-body"
      className={className}
      {...props}
    />
  )
}

export function AdaptiveDialogFooter({
  className,
  ...props
}: ComponentProps<'div'>) {
  return (
    <DialogFooter
      data-slot="adaptive-dialog-footer"
      className={className}
      {...props}
    />
  )
}

export function AdaptiveDialogClose({
  children,
  asChild,
  ...props
}: ComponentProps<typeof DialogPrimitive.Close> & ButtonProps) {
  return (
    <DialogClose asChild={asChild} data-slot="adaptive-dialog-close" {...props}>
      {children}
    </DialogClose>
  )
}
