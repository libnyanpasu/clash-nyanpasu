import { ComponentProps, ReactNode } from 'react'
import { BackButton } from '@/components/page-title'
import { cn } from '@nyanpasu/utils'

export default function GroupHeader({
  children,
  below,
  className,
  ...props
}: ComponentProps<'div'> & {
  /** Shown under the header row, between the same edges. */
  below?: ReactNode
}) {
  return (
    // The horizontal padding sits on the root so the header row and the
    // content under it share their edges, also while the scrollbar shows.
    <div
      className={cn(
        'sticky top-0 z-10 transition-[padding] duration-500',
        'bg-surface-container-low dark:bg-surface',
        'flex flex-col pt-(--safe-area-top,0px)',
        'pr-4 pl-2 sm:pl-4',
        'group-data-[scroll-direction=down]/proxies-content:pr-6',
        'group-data-[scroll-direction=down]/proxies-content:pl-3',
        'group-data-[scroll-direction=down]/proxies-content:sm:pl-6',
        className,
      )}
      data-safe-area="top"
      {...props}
    >
      <div
        className="relative flex items-center gap-1 py-2 md:py-4"
        data-slot="proxies-group-header-row"
      >
        <BackButton
          className="shrink-0"
          data-slot="proxies-group-back-button"
          search={(previous) => ({ q: previous.q })}
        />

        {children}
      </div>

      {below}
    </div>
  )
}
