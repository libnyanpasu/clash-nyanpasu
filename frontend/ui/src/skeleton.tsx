import { cva, type VariantProps } from 'class-variance-authority'
import type { ComponentProps } from 'react'
import { cn } from '@nyanpasu/utils'

export const skeletonVariants = cva(
  ['bg-surface-container-highest block shrink-0', 'motion-safe:animate-pulse'],
  {
    variants: {
      variant: {
        text: 'rounded-extra-small h-4 w-full',
        circular: 'size-10 rounded-full',
        rectangular: 'h-24 w-full rounded-none',
        rounded: 'rounded-large h-24 w-full',
      },
    },
    defaultVariants: {
      variant: 'rounded',
    },
  },
)

export type SkeletonVariantsProps = VariantProps<typeof skeletonVariants>

export type SkeletonProps = ComponentProps<'span'> & SkeletonVariantsProps

export function Skeleton({
  variant = 'rounded',
  className,
  'aria-hidden': ariaHidden = true,
  ...props
}: SkeletonProps) {
  return (
    <span
      aria-hidden={ariaHidden}
      data-slot="skeleton"
      data-variant={variant ?? 'rounded'}
      className={cn(skeletonVariants({ variant }), className)}
      {...props}
    />
  )
}
