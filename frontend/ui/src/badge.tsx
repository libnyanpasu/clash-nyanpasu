import { cva, type VariantProps } from 'class-variance-authority'
import type { ComponentProps } from 'react'
import { cn } from '@nyanpasu/utils'

export const badgeVariants = cva(
  [
    'inline-flex shrink-0 items-center justify-center font-medium whitespace-nowrap select-none',
    '[&>svg]:shrink-0',
  ],
  {
    variants: {
      variant: {
        neutral: 'bg-surface-container-highest text-on-surface-variant',
        primary: 'bg-primary-container text-on-primary-container',
        secondary: 'bg-secondary-container text-on-secondary-container',
        tertiary: 'bg-tertiary-container text-on-tertiary-container',
        error: 'bg-error-container text-on-error-container',
        outline:
          'border-outline-variant text-on-surface-variant border bg-transparent',
      },
      size: {
        sm: 'h-5 gap-1 px-2 text-[11px] leading-4 [&>svg]:size-3',
        md: 'h-6 gap-1.5 px-2.5 text-xs leading-4 [&>svg]:size-3.5',
        dot: 'size-1.5 p-0',
        count: 'h-4 min-w-4 px-1 text-[11px] leading-none tabular-nums',
      },
      shape: {
        pill: 'rounded-full',
        rounded: 'rounded-small',
      },
    },
    compoundVariants: [
      {
        size: 'dot',
        variant: 'neutral',
        className: 'bg-on-surface-variant',
      },
      {
        size: 'dot',
        variant: 'primary',
        className: 'bg-primary',
      },
      {
        size: 'dot',
        variant: 'secondary',
        className: 'bg-secondary',
      },
      {
        size: 'dot',
        variant: 'tertiary',
        className: 'bg-tertiary',
      },
      {
        size: 'dot',
        variant: 'error',
        className: 'bg-error',
      },
      {
        size: 'dot',
        variant: 'outline',
        className: 'border-outline border bg-transparent',
      },
      {
        size: 'count',
        variant: 'neutral',
        className: 'bg-surface-container-highest text-on-surface',
      },
      {
        size: 'count',
        variant: 'primary',
        className: 'bg-primary text-on-primary',
      },
      {
        size: 'count',
        variant: 'secondary',
        className: 'bg-secondary text-on-secondary',
      },
      {
        size: 'count',
        variant: 'tertiary',
        className: 'bg-tertiary text-on-tertiary',
      },
      {
        size: 'count',
        variant: 'error',
        className: 'bg-error text-on-error',
      },
      {
        size: 'count',
        variant: 'outline',
        className: 'border-outline bg-surface text-on-surface border',
      },
    ],
    defaultVariants: {
      variant: 'neutral',
      size: 'md',
      shape: 'pill',
    },
  },
)

export type BadgeVariantsProps = VariantProps<typeof badgeVariants>
export type BadgeVariant = NonNullable<BadgeVariantsProps['variant']>
export type BadgeSize = NonNullable<BadgeVariantsProps['size']>
export type BadgeShape = NonNullable<BadgeVariantsProps['shape']>

export interface BadgeProps
  extends ComponentProps<'span'>, BadgeVariantsProps {}

export function Badge({
  variant = 'neutral',
  size = 'md',
  shape = 'pill',
  className,
  'aria-hidden': ariaHidden,
  'aria-label': ariaLabel,
  'aria-labelledby': ariaLabelledBy,
  ...props
}: BadgeProps) {
  const resolvedVariant: BadgeVariant = variant ?? 'neutral'
  const resolvedSize: BadgeSize = size ?? 'md'
  const resolvedShape: BadgeShape = shape ?? 'pill'
  const resolvedAriaHidden =
    ariaHidden ??
    (resolvedSize === 'dot' && ariaLabel == null && ariaLabelledBy == null
      ? true
      : undefined)

  return (
    <span
      data-slot="badge"
      data-variant={resolvedVariant}
      data-size={resolvedSize}
      data-shape={resolvedShape}
      aria-hidden={resolvedAriaHidden}
      aria-label={ariaLabel}
      aria-labelledby={ariaLabelledBy}
      className={cn(
        badgeVariants({
          variant: resolvedVariant,
          size: resolvedSize,
          shape: resolvedShape,
        }),
        className,
      )}
      {...props}
    />
  )
}

export interface BadgeDotProps
  extends ComponentProps<'span'>, Pick<BadgeVariantsProps, 'variant'> {}

export function BadgeDot({
  variant = 'error',
  className,
  'aria-hidden': ariaHidden,
  'aria-label': ariaLabel,
  'aria-labelledby': ariaLabelledBy,
  ...props
}: BadgeDotProps) {
  const resolvedVariant: BadgeVariant = variant ?? 'error'
  const resolvedAriaHidden =
    ariaHidden ??
    (ariaLabel == null && ariaLabelledBy == null ? true : undefined)

  return (
    <span
      data-slot="badge-dot"
      data-variant={resolvedVariant}
      aria-hidden={resolvedAriaHidden}
      aria-label={ariaLabel}
      aria-labelledby={ariaLabelledBy}
      className={cn(
        badgeVariants({
          variant: resolvedVariant,
          size: 'dot',
          shape: 'pill',
        }),
        className,
      )}
      {...props}
    />
  )
}
