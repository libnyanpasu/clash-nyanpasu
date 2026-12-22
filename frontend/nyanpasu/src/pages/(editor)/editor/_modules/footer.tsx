import { ComponentProps } from 'react'
import { cn } from '@nyanpasu/utils'

export function EditorFooter(props: ComponentProps<'div'>) {
  return (
    <div
      className={cn(
        'bg-background flex shrink-0 flex-wrap items-center gap-2 px-3',
        'min-h-[calc(3rem+var(--safe-area-bottom,0px))]',
        'pt-2 pb-[calc(0.5rem+var(--safe-area-bottom,0px))]',
      )}
      data-slot="editor-footer-actions"
      {...props}
    />
  )
}

/** Stays one row, at the end of the footer, when it cannot share the status's. */
export function EditorFooterActions(props: ComponentProps<'div'>) {
  return (
    <div
      className="ml-auto flex items-center gap-2 max-sm:gap-1 max-sm:[&>button]:px-3"
      data-slot="editor-footer-buttons"
      {...props}
    />
  )
}
