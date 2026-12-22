import { cn } from '@nyanpasu/utils'
import { createFileRoute, Outlet } from '@tanstack/react-router'

export const Route = createFileRoute('/(editor)/editor')({
  component: RouteComponent,
})

function RouteComponent() {
  return (
    <div
      className={cn(
        'flex h-dvh flex-col',
        'pr-(--safe-area-right,0px) pl-(--safe-area-left,0px)',
        'bg-background/30',
      )}
      data-slot="editor-container"
      onContextMenu={(e) => {
        e.preventDefault()
      }}
    >
      <Outlet />
    </div>
  )
}
