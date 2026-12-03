import { cva, type VariantProps } from 'class-variance-authority'
import { AlertDialog as AlertDialogPrimitive, Slot } from 'radix-ui'
import {
  createContext,
  useContext,
  useMemo,
  type ComponentProps,
  type MouseEvent,
} from 'react'
import { cn } from '@nyanpasu/utils'
import { Button, type ButtonProps } from './button'
import {
  Modal,
  ModalAnchor,
  ModalContent,
  ModalOverlay,
  ModalTrigger,
  useModal,
} from './modal'

export type AlertDialogTone = 'default' | 'destructive'

const AlertDialogContentContext = createContext<{
  tone: AlertDialogTone
}>({
  tone: 'default',
})

/** Read the nearest AlertDialog state, for example to close after an async confirmation. */
export const useAlertDialog = useModal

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

export function AlertDialog(
  props: ComponentProps<typeof AlertDialogPrimitive.Root>,
) {
  return <Modal primitive="alert" {...props} />
}

export function AlertDialogTrigger({
  ...props
}: ComponentProps<typeof ModalTrigger>) {
  return <ModalTrigger data-slot="alert-dialog-trigger" {...props} />
}

export const AlertDialogAnchor = ModalAnchor

export const AlertDialogPortal = AlertDialogPrimitive.Portal

export function AlertDialogOverlay(
  props: ComponentProps<typeof AlertDialogPrimitive.Overlay>,
) {
  return <ModalOverlay data-slot="alert-dialog-overlay" {...props} />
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
  ...props
}: AlertDialogContentProps) {
  const resolvedTone: AlertDialogTone = tone ?? 'default'

  const contentContextValue = useMemo(
    () => ({ tone: resolvedTone }),
    [resolvedTone],
  )

  return (
    <AlertDialogContentContext.Provider value={contentContextValue}>
      <ModalContent
        className="p-4"
        overlayClassName={overlayClassName}
        overlayDataSlot="alert-dialog-overlay"
        surfaceClassName={cn(
          alertDialogContentVariants({ size, tone: resolvedTone }),
          className,
        )}
        dismissible={dismissible}
        onExitComplete={onExitComplete}
        data-slot="alert-dialog-content"
        data-tone={resolvedTone}
        {...props}
      >
        {children}
      </ModalContent>
    </AlertDialogContentContext.Provider>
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
  const isDisabled = Boolean(disabled)

  const handleClick = (event: MouseEvent<HTMLButtonElement>) => {
    if (loading || isDisabled) {
      event.preventDefault()
      return
    }

    onClick?.(event)
  }

  return (
    <AlertDialogPrimitive.Action asChild disabled={disabled ?? undefined}>
      {asChild ? (
        <Slot.Root
          data-slot="alert-dialog-action"
          data-destructive={isDestructive || undefined}
          aria-busy={loading || undefined}
          aria-disabled={isDisabled || undefined}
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
              disabled: isDisabled,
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
  onClick,
  ...props
}: AlertDialogCancelProps) {
  const isDisabled = Boolean(disabled)

  const handleClick = (event: MouseEvent<HTMLButtonElement>) => {
    if (loading || isDisabled) {
      event.preventDefault()
      return
    }

    onClick?.(event)
  }

  return (
    <AlertDialogPrimitive.Cancel asChild disabled={disabled ?? undefined}>
      {asChild ? (
        <Slot.Root
          data-slot="alert-dialog-cancel"
          aria-busy={loading || undefined}
          aria-disabled={isDisabled || undefined}
          className={className}
          onClick={handleClick}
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
          onClick={handleClick}
          {...props}
        >
          {children}
        </Button>
      )}
    </AlertDialogPrimitive.Cancel>
  )
}
