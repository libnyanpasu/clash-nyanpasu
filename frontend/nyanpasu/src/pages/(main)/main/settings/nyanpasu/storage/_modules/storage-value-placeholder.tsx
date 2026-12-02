import { cva, type VariantProps } from 'class-variance-authority'
import { cn } from '@nyanpasu/utils'

export const storageValuePlaceholderVariants = cva(
  [
    'bg-surface-container-highest inline-block rounded-full align-middle',
    'animate-pulse motion-reduce:animate-none',
  ],
  {
    variants: {
      size: {
        value: 'h-3.5 w-14',
        total: 'h-8 w-36',
      },
    },
    defaultVariants: {
      size: 'value',
    },
  },
)

/** Stands in for a size that is still being measured. */
export function StorageValuePlaceholder({
  size,
  className,
}: VariantProps<typeof storageValuePlaceholderVariants> & {
  className?: string
}) {
  return (
    <span
      aria-hidden
      data-slot="storage-value-placeholder"
      className={cn(storageValuePlaceholderVariants({ size }), className)}
    />
  )
}
