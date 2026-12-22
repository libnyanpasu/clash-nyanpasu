import type { ComponentProps, ReactNode } from 'react'
import { BackButton } from '@/components/page-title'
import { m } from '@/paraglide/messages'
import { cn } from '@nyanpasu/utils'
import type { LinkProps } from '@tanstack/react-router'

/**
 * The header of a full-height tool page: a mobile back link, a one-line title,
 * a context area and the page actions, on a 56px row with a hairline below.
 * It takes the place of `PageTitle` on a page that does not scroll as a whole,
 * so it does not stick or animate.
 */
export default function PageToolbar({
  title,
  titleHidden,
  backTo,
  start,
  subtitle,
  context,
  actions,
  contextClassName,
  actionsClassName,
  className,
  ...props
}: Omit<ComponentProps<'header'>, 'title'> & {
  title: string
  /** Keeps the title as the page heading for assistive technology only, when the window already shows it. */
  titleHidden?: boolean
  /** Route the mobile back link navigates to. */
  backTo?: LinkProps['to']
  /** Leading controls before the title, such as `BackButton` and `ReturnButton`. */
  start?: ReactNode
  /** A second line under the title, such as the kind of thing the page shows. */
  subtitle?: ReactNode
  /** Page state beside the title, such as what the page applies to. */
  context?: ReactNode
  /** Controls at the end of the toolbar. */
  actions?: ReactNode
  /**
   * Layout of the two areas. A page whose controls need their own wrapping,
   * such as a second row on a narrow toolbar, makes an area `contents` and
   * orders its controls beside the title.
   */
  contextClassName?: string
  actionsClassName?: string
}) {
  const heading = (
    <h1
      className={cn(
        'text-on-surface max-w-full min-w-0 truncate text-base leading-6 font-semibold',
        !subtitle && 'py-1',
        titleHidden && 'sr-only',
      )}
      data-slot="page-toolbar-title"
    >
      {title}
    </h1>
  )

  return (
    <header
      className={cn(
        'flex flex-wrap items-center gap-x-2.5 gap-y-2',
        // 56px on one row; it only grows when the controls wrap.
        'min-h-[calc(3.5rem+var(--safe-area-top,0px))] shrink-0 pr-3 pl-4 md:pl-5',
        'pt-[calc(0.5rem+var(--safe-area-top,0px))] pb-2',
        'shadow-[inset_0_-1px_0_var(--color-outline-variant)]',
        className,
      )}
      data-slot="page-toolbar"
      data-safe-area="top"
      {...props}
    >
      {backTo && <BackButton to={backTo} label={m.profile_back()} />}

      {start}

      {subtitle ? (
        <div className="flex min-w-0 flex-col" data-slot="page-toolbar-heading">
          {heading}

          <p
            className="text-on-surface-variant truncate text-xs leading-4"
            data-slot="page-toolbar-subtitle"
          >
            {subtitle}
          </p>
        </div>
      ) : (
        heading
      )}

      {context && (
        <div
          className={cn('flex min-w-0 items-center gap-2.5', contextClassName)}
          data-slot="page-toolbar-context"
        >
          {context}
        </div>
      )}

      {actions && (
        <div
          className={cn('ml-auto flex items-center gap-2.5', actionsClassName)}
          data-slot="page-toolbar-actions"
        >
          {actions}
        </div>
      )}
    </header>
  )
}
