import { cva, type VariantProps } from 'class-variance-authority'
import {
  createContext,
  useContext,
  useMemo,
  type ComponentProps,
  type ReactNode,
} from 'react'
import { cn } from '@nyanpasu/utils'

export const alertVariants = cva(
  [
    'flex items-start gap-3 rounded-large px-4 py-3 text-sm',
    'border border-transparent',
  ],
  {
    variants: {
      variant: {
        tonal: '',
        outline: 'bg-surface',
      },
      tone: {
        neutral: '',
        info: '',
        warning: '',
        error: '',
        success: '',
      },
    },
    compoundVariants: [
      {
        variant: 'tonal',
        tone: 'neutral',
        className: 'bg-surface-container-high text-on-surface',
      },
      {
        variant: 'tonal',
        tone: 'info',
        className: 'bg-secondary-container text-on-secondary-container',
      },
      {
        variant: 'tonal',
        tone: 'warning',
        className: 'bg-tertiary-container text-on-tertiary-container',
      },
      {
        variant: 'tonal',
        tone: 'error',
        className: 'bg-error-container text-on-error-container',
      },
      {
        variant: 'tonal',
        tone: 'success',
        className: 'bg-primary-container text-on-primary-container',
      },
      {
        variant: 'outline',
        tone: 'neutral',
        className: 'border-outline-variant text-on-surface',
      },
      {
        variant: 'outline',
        tone: 'info',
        className: 'border-secondary/50 text-on-surface',
      },
      {
        variant: 'outline',
        tone: 'warning',
        className: 'border-tertiary/50 text-on-surface',
      },
      {
        variant: 'outline',
        tone: 'error',
        className: 'border-error/60 text-on-surface',
      },
      {
        variant: 'outline',
        tone: 'success',
        className: 'border-primary/50 text-on-surface',
      },
    ],
    defaultVariants: {
      variant: 'tonal',
      tone: 'neutral',
    },
  },
)

export type AlertVariantsProps = VariantProps<typeof alertVariants>
export type AlertTone = NonNullable<AlertVariantsProps['tone']>
export type AlertVariant = NonNullable<AlertVariantsProps['variant']>

const alertIconVariants = cva(
  'mt-0.5 flex shrink-0 items-center justify-center [&>svg]:size-5',
  {
    variants: {
      variant: {
        tonal: '',
        outline: '',
      },
      tone: {
        neutral: '',
        info: '',
        warning: '',
        error: '',
        success: '',
      },
    },
    compoundVariants: [
      {
        variant: 'tonal',
        tone: 'neutral',
        className: 'text-on-surface-variant',
      },
      {
        variant: 'outline',
        tone: 'neutral',
        className: 'text-on-surface-variant',
      },
      {
        variant: 'outline',
        tone: 'info',
        className: 'text-secondary',
      },
      {
        variant: 'outline',
        tone: 'warning',
        className: 'text-tertiary',
      },
      {
        variant: 'outline',
        tone: 'error',
        className: 'text-error',
      },
      {
        variant: 'outline',
        tone: 'success',
        className: 'text-primary',
      },
    ],
    defaultVariants: {
      variant: 'tonal',
      tone: 'neutral',
    },
  },
)

const alertDescriptionVariants = cva('text-sm leading-5', {
  variants: {
    variant: {
      tonal: '',
      outline: 'text-on-surface-variant',
    },
    tone: {
      neutral: '',
      info: '',
      warning: '',
      error: '',
      success: '',
    },
  },
  compoundVariants: [
    {
      variant: 'tonal',
      tone: 'neutral',
      className: 'text-on-surface-variant',
    },
    {
      variant: 'tonal',
      tone: 'info',
      className: 'opacity-90',
    },
    {
      variant: 'tonal',
      tone: 'warning',
      className: 'opacity-90',
    },
    {
      variant: 'tonal',
      tone: 'error',
      className: 'opacity-90',
    },
    {
      variant: 'tonal',
      tone: 'success',
      className: 'opacity-90',
    },
  ],
  defaultVariants: {
    variant: 'tonal',
    tone: 'neutral',
  },
})

const AlertContext = createContext<{
  tone: AlertTone
  variant: AlertVariant
}>({
  tone: 'neutral',
  variant: 'tonal',
})

export interface AlertProps extends ComponentProps<'div'>, AlertVariantsProps {
  /** Optional leading icon rendered inside AlertIcon alongside children. */
  icon?: ReactNode
}

export function Alert({
  tone = 'neutral',
  variant = 'tonal',
  role,
  icon,
  className,
  children,
  ...props
}: AlertProps) {
  const resolvedTone: AlertTone = tone ?? 'neutral'
  const resolvedVariant: AlertVariant = variant ?? 'tonal'
  const resolvedRole = role ?? (resolvedTone === 'error' ? 'alert' : 'status')

  const contextValue = useMemo(
    () => ({ tone: resolvedTone, variant: resolvedVariant }),
    [resolvedTone, resolvedVariant],
  )

  return (
    <AlertContext.Provider value={contextValue}>
      <div
        data-slot="alert"
        data-tone={resolvedTone}
        data-variant={resolvedVariant}
        role={resolvedRole}
        className={cn(
          alertVariants({ tone: resolvedTone, variant: resolvedVariant }),
          className,
        )}
        {...props}
      >
        {icon != null && <AlertIcon>{icon}</AlertIcon>}
        {children}
      </div>
    </AlertContext.Provider>
  )
}

export function AlertIcon({
  className,
  'aria-hidden': ariaHidden = true,
  ...props
}: ComponentProps<'span'>) {
  const { tone, variant } = useContext(AlertContext)

  return (
    <span
      data-slot="alert-icon"
      aria-hidden={ariaHidden}
      className={cn(alertIconVariants({ tone, variant }), className)}
      {...props}
    />
  )
}

export function AlertContent({ className, ...props }: ComponentProps<'div'>) {
  return (
    <div
      data-slot="alert-content"
      className={cn('flex min-w-0 flex-1 flex-col gap-1', className)}
      {...props}
    />
  )
}

export function AlertTitle({ className, ...props }: ComponentProps<'div'>) {
  const { tone, variant } = useContext(AlertContext)

  return (
    <div
      data-slot="alert-title"
      className={cn(
        'text-sm leading-5 font-medium',
        variant === 'outline' && tone === 'error' && 'text-error',
        className,
      )}
      {...props}
    />
  )
}

export function AlertDescription({
  className,
  ...props
}: ComponentProps<'div'>) {
  const { tone, variant } = useContext(AlertContext)

  return (
    <div
      data-slot="alert-description"
      className={cn(alertDescriptionVariants({ tone, variant }), className)}
      {...props}
    />
  )
}

export function AlertAction({ className, ...props }: ComponentProps<'div'>) {
  return (
    <div
      data-slot="alert-action"
      className={cn('flex shrink-0 items-center gap-2 self-center', className)}
      {...props}
    />
  )
}
