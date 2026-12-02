import { cva, type VariantProps } from 'class-variance-authority'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import { AlertDialog as AlertDialogPrimitive, Slot } from 'radix-ui'
import {
  createContext,
  useContext,
  useMemo,
  type ComponentProps,
  type MouseEvent,
} from 'react'
import { cn } from '@nyanpasu/utils'
import { useControllableState } from '@radix-ui/react-use-controllable-state'
import { Button, type ButtonProps } from './button'
import { M3E_MOTION } from './m3e-motion'

export type AlertDialogTone = 'default' | 'destructive'

const AlertDialogContext = createContext<
  | {
      open: boolean
      setOpen: (open: boolean) => void
    }
  | undefined
>(undefined)

const AlertDialogContentContext = createContext<{
  tone: AlertDialogTone
}>({
  tone: 'default',
})

const useAlertDialogContext = () => {
  const context = useContext(AlertDialogContext)

  if (context === undefined) {
    throw new Error(
      'AlertDialog compound components cannot be rendered outside the AlertDialog component',
    )
  }

  return context
}

/** Read the nearest AlertDialog state, for example to close after an async confirmation. */
export const useAlertDialog = () => {
  const { open, setOpen } = useAlertDialogContext()

  return { open, setOpen }
}

export const alertDialogContentVariants = cva(
  [
    'flex max-h-[85vh] flex-col gap-5 overflow-hidden p-6',
    'rounded-extra-large shadow-xl outline-none',
    'bg-surface-container-high text-on-surface',
  ],
  {
    variants: {
      size: {
        sm: 'w-[min(92vw,22rem)]',
        md: 'w-[min(92vw,26rem)]',
      },
      tone: {
        default: '',
        destructive: '',
      },
    },
    defaultVariants: {
      size: 'md',
      tone: 'default',
    },
  },
)

export type AlertDialogContentVariantsProps = VariantProps<
  typeof alertDialogContentVariants
>

const alertDialogActionVariants = cva(
  'focus-visible:outline-2 focus-visible:outline-offset-2',
  {
    variants: {
      destructive: {
        true: 'focus-visible:outline-error',
        false: 'focus-visible:outline-primary',
      },
      variant: {
        basic: '',
        raised: '',
        glass: '',
        stroked: '',
        flat: '',
        tonal: '',
        fab: '',
      },
      disabled: {
        true: '',
        false: '',
      },
    },
    compoundVariants: [
      {
        destructive: true,
        variant: 'flat',
        disabled: false,
        className: [
          'bg-error text-on-error',
          'hover:brightness-95 dark:hover:brightness-105',
        ],
      },
      {
        destructive: true,
        variant: 'tonal',
        disabled: false,
        className: [
          'bg-error-container text-on-error-container',
          'hover:brightness-95 dark:hover:brightness-105',
        ],
      },
      {
        destructive: true,
        variant: 'stroked',
        disabled: false,
        className: 'border-error text-error hover:bg-error/8',
      },
      {
        destructive: true,
        variant: 'basic',
        disabled: false,
        className: 'text-error hover:bg-error/8',
      },
    ],
    defaultVariants: {
      destructive: false,
      variant: 'flat',
      disabled: false,
    },
  },
)

export function AlertDialog({
  open: inputOpen,
  defaultOpen,
  onOpenChange,
  ...props
}: ComponentProps<typeof AlertDialogPrimitive.Root>) {
  const [open, setOpen] = useControllableState({
    prop: inputOpen,
    defaultProp: defaultOpen ?? false,
    onChange: onOpenChange,
  })

  const value = useMemo(() => ({ open, setOpen }), [open, setOpen])

  return (
    <AlertDialogContext.Provider value={value}>
      <AlertDialogPrimitive.Root
        open={open}
        onOpenChange={setOpen}
        {...props}
      />
    </AlertDialogContext.Provider>
  )
}

export function AlertDialogTrigger({
  ...props
}: ComponentProps<typeof AlertDialogPrimitive.Trigger>) {
  return (
    <AlertDialogPrimitive.Trigger data-slot="alert-dialog-trigger" {...props} />
  )
}

export const AlertDialogPortal = AlertDialogPrimitive.Portal

export function AlertDialogOverlay({
  className,
  ...props
}: ComponentProps<typeof AlertDialogPrimitive.Overlay>) {
  const reducedMotion = Boolean(useReducedMotion())

  return (
    <AlertDialogPrimitive.Overlay {...props} asChild>
      <motion.div
        data-slot="alert-dialog-overlay"
        className={cn('bg-scrim/32 fixed inset-0 z-50', className)}
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        transition={
          reducedMotion ? M3E_MOTION.instant : M3E_MOTION.standard.fastEffects
        }
      />
    </AlertDialogPrimitive.Overlay>
  )
}

export interface AlertDialogContentProps
  extends
    Omit<
      ComponentProps<typeof AlertDialogPrimitive.Content>,
      'asChild' | 'forceMount'
    >,
    AlertDialogContentVariantsProps {
  /** Clean up transient state only after the closing animation has finished. */
  onExitComplete?: () => void
  /** Block Escape dismissal while an async confirmation is pending. */
  dismissible?: boolean
  /** Class name applied to the scrim backdrop overlay. */
  overlayClassName?: string
}

export function AlertDialogContent({
  size = 'md',
  tone = 'default',
  dismissible = true,
  onExitComplete,
  overlayClassName,
  className,
  children,
  onEscapeKeyDown,
  ...props
}: AlertDialogContentProps) {
  const { open } = useAlertDialogContext()
  const reducedMotion = Boolean(useReducedMotion())
  const resolvedTone: AlertDialogTone = tone ?? 'default'

  const contentContextValue = useMemo(
    () => ({ tone: resolvedTone }),
    [resolvedTone],
  )

  return (
    <AnimatePresence initial={false} onExitComplete={onExitComplete}>
      {open && (
        <AlertDialogPortal forceMount>
          <AlertDialogOverlay forceMount className={overlayClassName} />

          <div
            data-slot="alert-dialog-positioner"
            className="fixed inset-0 z-50 grid place-items-center p-4"
          >
            <AlertDialogContentContext.Provider value={contentContextValue}>
              <AlertDialogPrimitive.Content
                {...props}
                forceMount
                asChild
                data-slot="alert-dialog-content"
                data-tone={resolvedTone}
                onEscapeKeyDown={(event) => {
                  onEscapeKeyDown?.(event)
                  if (!dismissible) {
                    event.preventDefault()
                  }
                }}
              >
                <motion.div
                  className={cn(
                    alertDialogContentVariants({ size, tone: resolvedTone }),
                    className,
                  )}
                  initial={
                    reducedMotion
                      ? { opacity: 0 }
                      : { opacity: 0, scale: 0.94, y: 8 }
                  }
                  animate={
                    reducedMotion
                      ? { opacity: 1 }
                      : { opacity: 1, scale: 1, y: 0 }
                  }
                  exit={
                    reducedMotion
                      ? { opacity: 0 }
                      : { opacity: 0, scale: 0.96, y: 4 }
                  }
                  transition={
                    reducedMotion
                      ? M3E_MOTION.instant
                      : {
                          opacity: M3E_MOTION.standard.fastEffects,
                          scale: M3E_MOTION.expressive.defaultSpatial,
                          y: M3E_MOTION.expressive.defaultSpatial,
                        }
                  }
                >
                  {children}
                </motion.div>
              </AlertDialogPrimitive.Content>
            </AlertDialogContentContext.Provider>
          </div>
        </AlertDialogPortal>
      )}
    </AnimatePresence>
  )
}

export function AlertDialogHeader({
  className,
  ...props
}: ComponentProps<'div'>) {
  return (
    <div
      data-slot="alert-dialog-header"
      className={cn('flex shrink-0 flex-col gap-2', className)}
      {...props}
    />
  )
}

export function AlertDialogTitle({
  className,
  ...props
}: ComponentProps<typeof AlertDialogPrimitive.Title>) {
  return (
    <AlertDialogPrimitive.Title
      data-slot="alert-dialog-title"
      className={cn(
        'text-on-surface text-xl leading-snug font-medium',
        className,
      )}
      {...props}
    />
  )
}

export function AlertDialogDescription({
  className,
  ...props
}: ComponentProps<typeof AlertDialogPrimitive.Description>) {
  return (
    <AlertDialogPrimitive.Description
      data-slot="alert-dialog-description"
      className={cn('text-on-surface-variant text-sm leading-5', className)}
      {...props}
    />
  )
}

export function AlertDialogFooter({
  className,
  ...props
}: ComponentProps<'div'>) {
  return (
    <div
      data-slot="alert-dialog-footer"
      className={cn(
        'flex shrink-0 flex-wrap items-center justify-end gap-2 pt-1',
        className,
      )}
      {...props}
    />
  )
}

export interface AlertDialogActionProps
  extends
    Omit<
      ComponentProps<typeof AlertDialogPrimitive.Action>,
      'asChild' | 'disabled'
    >,
    Omit<ButtonProps, 'asChild'> {
  asChild?: boolean
  /** Override destructive styling independently of AlertDialogContent tone. */
  destructive?: boolean
}

export function AlertDialogAction({
  asChild,
  destructive,
  variant = 'flat',
  loading,
  disabled,
  icon,
  disableRipple,
  className,
  children,
  onClick,
  ...props
}: AlertDialogActionProps) {
  const { tone } = useContext(AlertDialogContentContext)
  const isDestructive = destructive ?? tone === 'destructive'
  const resolvedVariant = variant ?? 'flat'

  const handleClick = (event: MouseEvent<HTMLButtonElement>) => {
    if (loading) {
      event.preventDefault()
      return
    }

    onClick?.(event)
  }

  return (
    <AlertDialogPrimitive.Action asChild>
      {asChild ? (
        <Slot.Root
          data-slot="alert-dialog-action"
          data-destructive={isDestructive || undefined}
          aria-busy={loading || undefined}
          className={className}
          onClick={handleClick}
          {...props}
        >
          {children}
        </Slot.Root>
      ) : (
        <Button
          data-slot="alert-dialog-action"
          data-destructive={isDestructive || undefined}
          aria-busy={loading || undefined}
          variant={resolvedVariant}
          loading={loading}
          disabled={disabled}
          icon={icon}
          disableRipple={disableRipple}
          className={cn(
            alertDialogActionVariants({
              destructive: isDestructive,
              variant: resolvedVariant,
              disabled: Boolean(disabled),
            }),
            className,
          )}
          onClick={handleClick}
          {...props}
        >
          {children}
        </Button>
      )}
    </AlertDialogPrimitive.Action>
  )
}

export interface AlertDialogCancelProps
  extends
    Omit<
      ComponentProps<typeof AlertDialogPrimitive.Cancel>,
      'asChild' | 'disabled'
    >,
    Omit<ButtonProps, 'asChild'> {
  asChild?: boolean
}

export function AlertDialogCancel({
  asChild,
  variant = 'stroked',
  type = 'button',
  loading,
  disabled,
  icon,
  disableRipple,
  className,
  children,
  ...props
}: AlertDialogCancelProps) {
  return (
    <AlertDialogPrimitive.Cancel asChild>
      {asChild ? (
        <Slot.Root
          data-slot="alert-dialog-cancel"
          className={className}
          {...props}
        >
          {children}
        </Slot.Root>
      ) : (
        <Button
          data-slot="alert-dialog-cancel"
          type={type}
          variant={variant}
          loading={loading}
          disabled={disabled}
          icon={icon}
          disableRipple={disableRipple}
          className={cn(
            'focus-visible:outline-primary focus-visible:outline-2 focus-visible:outline-offset-2',
            className,
          )}
          {...props}
        >
          {children}
        </Button>
      )}
    </AlertDialogPrimitive.Cancel>
  )
}
