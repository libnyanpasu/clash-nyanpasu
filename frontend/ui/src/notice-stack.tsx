import type { ReactNode } from 'react'

export function NoticeStack({
  children,
  summary,
}: {
  children: ReactNode
  summary?: ReactNode
}) {
  return (
    <div data-slot="notice-stack" className="flex flex-col gap-2">
      {children}
      {summary}
    </div>
  )
}
