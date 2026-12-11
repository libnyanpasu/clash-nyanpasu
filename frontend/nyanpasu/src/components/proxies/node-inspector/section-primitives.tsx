import { cva } from 'class-variance-authority'
import type { ComponentProps, ReactNode } from 'react'
import { cn } from '@nyanpasu/utils'

export const inspectorSectionVariants = cva([
  'flex flex-col gap-3',
  'rounded-large p-4',
  'bg-surface-container-low text-on-surface',
])

export const inspectorSubCardVariants = cva([
  'flex flex-col gap-2',
  'rounded-medium p-3',
  'bg-surface-container text-on-surface',
])

export const inspectorFieldRowVariants = cva([
  'flex min-w-0 items-center justify-between gap-4 py-1.5',
  'border-outline-variant/40 border-b last:border-b-0',
])

export function InspectorSection({
  title,
  actions,
  className,
  children,
  ...props
}: ComponentProps<'section'> & {
  title: ReactNode
  actions?: ReactNode
}) {
  return (
    <section className={cn(inspectorSectionVariants(), className)} {...props}>
      <div
        className="flex min-w-0 items-center justify-between gap-2"
        data-slot="node-inspector-section-header"
      >
        <h3 className="text-on-surface text-sm font-medium tracking-tight">
          {title}
        </h3>

        {actions != null && (
          <div className="flex shrink-0 items-center gap-1.5">{actions}</div>
        )}
      </div>

      {children}
    </section>
  )
}

export function InspectorFieldRow({
  label,
  value,
  mono = false,
  trailing,
  className,
}: {
  label: ReactNode
  value: ReactNode
  mono?: boolean
  trailing?: ReactNode
  className?: string
}) {
  return (
    <div
      className={cn(inspectorFieldRowVariants(), className)}
      data-slot="node-inspector-field-row"
    >
      <span className="text-on-surface-variant shrink-0 text-xs">{label}</span>

      <div className="flex min-w-0 items-center gap-1.5">
        <span
          className={cn(
            'text-on-surface min-w-0 text-right text-xs font-medium break-all',
            mono && 'font-mono',
          )}
        >
          {value}
        </span>

        {trailing}
      </div>
    </div>
  )
}
