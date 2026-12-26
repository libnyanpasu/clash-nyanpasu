import { ComponentProps, ReactNode } from 'react'
import { cn } from '@nyanpasu/utils'

export function EditorFooter({
  status,
  children,
  ...props
}: ComponentProps<'div'> & { status: ReactNode }) {
  return (
    <div
      className={cn(
        'bg-background @container flex shrink-0 flex-wrap items-center gap-2',
        'min-h-[calc(3rem+var(--safe-area-bottom,0px))] px-3',
        'pt-2 pb-[calc(0.5rem+var(--safe-area-bottom,0px))]',
      )}
      data-slot="editor-footer-actions"
      {...props}
    >
      {status}

      {/* The actions wrap as one, so no button is left on a line of its own. */}
      <div
        className="ml-auto flex items-center gap-2 max-sm:gap-1 max-sm:[&>button]:px-2"
        data-slot="editor-footer-buttons"
      >
        {children}
      </div>
    </div>
  )
}
