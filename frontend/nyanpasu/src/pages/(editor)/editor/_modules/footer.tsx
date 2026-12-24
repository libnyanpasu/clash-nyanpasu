import { ComponentProps, ReactNode } from 'react'

export function EditorFooter({
  status,
  children,
  ...props
}: ComponentProps<'div'> & { status: ReactNode }) {
  return (
    <div
      className="bg-background @container flex min-h-12 shrink-0 flex-wrap items-center gap-2 px-3 py-2"
      data-slot="editor-footer-actions"
      {...props}
    >
      {status}

      {/* The actions wrap as one, so no button is left on a line of its own. */}
      <div
        className="ml-auto flex items-center gap-2"
        data-slot="editor-footer-buttons"
      >
        {children}
      </div>
    </div>
  )
}
