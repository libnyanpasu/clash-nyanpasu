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
