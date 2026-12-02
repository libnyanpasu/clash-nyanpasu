import { cva, type VariantProps } from 'class-variance-authority'
import type { ComponentProps } from 'react'
import { cn } from '@nyanpasu/utils'

/** Shared by segments and legend swatches so both always match. */
export const storageBarToneVariants = cva('', {
  variants: {
    tone: {
      'series-1': 'bg-series-1',
      'series-2': 'bg-series-2',
      'series-3': 'bg-series-3',
      'series-4': 'bg-series-4',
      'series-5': 'bg-series-5',
      neutral: 'bg-outline-variant',
    },
  },
})

export type StorageBarTone = NonNullable<
  VariantProps<typeof storageBarToneVariants>['tone']
>

export const storageBarVariants = cva('flex min-w-0 flex-col gap-3')

export const storageBarTrackVariants = cva([
  'flex h-2 w-full min-w-0 gap-0.5',
  'aria-busy:animate-pulse motion-reduce:aria-busy:animate-none',
])

export const storageBarSegmentVariants = cva([
  'h-full min-w-1 basis-0',
  'first:rounded-l-full last:rounded-r-full',
  'transition-[flex-grow] duration-300 motion-reduce:transition-none',
])

export const storageBarLegendVariants = cva('flex flex-wrap gap-x-5 gap-y-2')

export const storageBarLegendItemVariants = cva(
  'flex min-w-0 items-center gap-2 text-sm leading-5',
)

export const storageBarLegendSwatchVariants = cva(
  'size-2.5 shrink-0 rounded-full',
)

/** Lays out a track above its legend. */
export function StorageBar({ className, ...props }: ComponentProps<'div'>) {
  return (
    <div
      data-slot="storage-bar"
      className={cn(storageBarVariants(), className)}
      {...props}
    />
  )
}

/**
 * The bar itself, announced as one image: pass an `aria-label` that names
 * every segment and its value. Set `aria-busy` while the values are unknown.
 */
export function StorageBarTrack({
  className,
  ...props
}: ComponentProps<'div'>) {
  return (
    <div
      data-slot="storage-bar-track"
      role="img"
      className={cn(storageBarTrackVariants(), className)}
      {...props}
    />
  )
}

export interface StorageBarSegmentProps extends ComponentProps<'div'> {
  /** Share of the track relative to the other segments; `<= 0` renders nothing. */
  value: number
  tone: StorageBarTone
}

export function StorageBarSegment({
  value,
  tone,
  className,
  style,
  ...props
}: StorageBarSegmentProps) {
  if (!(value > 0)) {
    return null
  }

  return (
    <div
      data-slot="storage-bar-segment"
      data-tone={tone}
      className={cn(
        storageBarSegmentVariants(),
        storageBarToneVariants({ tone }),
        className,
      )}
      style={{ ...style, flexGrow: value }}
      {...props}
    />
  )
}

export function StorageBarLegend({
  className,
  ...props
}: ComponentProps<'ul'>) {
  return (
    <ul
      data-slot="storage-bar-legend"
      className={cn(storageBarLegendVariants(), className)}
      {...props}
    />
  )
}

export interface StorageBarLegendItemProps extends ComponentProps<'li'> {
  tone: StorageBarTone
}

export function StorageBarLegendItem({
  tone,
  className,
  children,
  ...props
}: StorageBarLegendItemProps) {
  return (
    <li
      data-slot="storage-bar-legend-item"
      data-tone={tone}
      className={cn(storageBarLegendItemVariants(), className)}
      {...props}
    >
      <span
        data-slot="storage-bar-legend-swatch"
        aria-hidden
        className={cn(
          storageBarLegendSwatchVariants(),
          storageBarToneVariants({ tone }),
        )}
      />

      {children}
    </li>
  )
}

export function StorageBarLegendLabel({
  className,
  ...props
}: ComponentProps<'span'>) {
  return (
    <span
      data-slot="storage-bar-legend-label"
      className={cn('text-on-surface', className)}
      {...props}
    />
  )
}

export function StorageBarLegendValue({
  className,
  ...props
}: ComponentProps<'span'>) {
  return (
    <span
      data-slot="storage-bar-legend-value"
      className={cn('text-on-surface-variant tabular-nums', className)}
      {...props}
    />
  )
}
