import ChevronRightRounded from '~icons/material-symbols/chevron-right-rounded'
import MoreHorizRounded from '~icons/material-symbols/more-horiz-rounded'
import { Slot } from 'radix-ui'
import { type ComponentProps } from 'react'
import { cn } from '@nyanpasu/utils'

export function Breadcrumb({
  'aria-label': ariaLabel = 'Breadcrumb',
  ...props
}: ComponentProps<'nav'>) {
  return <nav aria-label={ariaLabel} data-slot="breadcrumb" {...props} />
}

export function BreadcrumbList({ className, ...props }: ComponentProps<'ol'>) {
  return (
    <ol
      data-slot="breadcrumb-list"
      className={cn(
        'text-on-surface-variant flex flex-wrap items-center gap-1.5 text-sm break-words sm:gap-2',
        className,
      )}
      {...props}
    />
  )
}

export function BreadcrumbItem({ className, ...props }: ComponentProps<'li'>) {
  return (
    <li
      data-slot="breadcrumb-item"
      className={cn('inline-flex items-center gap-1.5', className)}
      {...props}
    />
  )
}

export interface BreadcrumbLinkProps extends ComponentProps<'a'> {
  asChild?: boolean
}

export function BreadcrumbLink({
  asChild = false,
  className,
  ...props
}: BreadcrumbLinkProps) {
  const Comp = asChild ? Slot.Root : 'a'

  return (
    <Comp
      data-slot="breadcrumb-link"
      className={cn(
        'text-on-surface-variant hover:text-on-surface rounded-extra-small px-1 py-0.5',
        'underline-offset-4 transition-colors duration-150 hover:underline motion-reduce:transition-none',
        'focus-visible:outline-primary outline-none focus-visible:relative focus-visible:z-10 focus-visible:outline-2 focus-visible:outline-offset-2',
        className,
      )}
      {...props}
    />
  )
}

export function BreadcrumbPage({
  className,
  ...props
}: ComponentProps<'span'>) {
  return (
    <span
      role="link"
      aria-disabled="true"
      aria-current="page"
      data-slot="breadcrumb-page"
      className={cn(
        'text-on-surface px-1 py-0.5 font-semibold forced-colors:underline',
        className,
      )}
      {...props}
    />
  )
}

export function BreadcrumbSeparator({
  children,
  className,
  ...props
}: ComponentProps<'li'>) {
  return (
    <li
      role="presentation"
      aria-hidden="true"
      data-slot="breadcrumb-separator"
      className={cn(
        'text-on-surface-variant/70 inline-flex items-center [&>svg]:size-4',
        className,
      )}
      {...props}
    >
      {children ?? <ChevronRightRounded className="rtl:rotate-180" />}
    </li>
  )
}

export function BreadcrumbEllipsis({
  className,
  ...props
}: ComponentProps<'span'>) {
  return (
    <span
      data-slot="breadcrumb-ellipsis"
      className={cn(
        'text-on-surface-variant inline-flex size-7 items-center justify-center rounded-full',
        className,
      )}
      {...props}
    >
      <MoreHorizRounded aria-hidden="true" className="size-4" />
      <span className="sr-only">More</span>
    </span>
  )
}
