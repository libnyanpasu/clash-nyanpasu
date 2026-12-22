import { AppContentScrollArea } from '@nyanpasu/ui/scroll-area'
import { PageTitle } from '@/components/page-title'
import { m } from '@/paraglide/messages'
import { useIsCompact } from '@nyanpasu/hooks'
import { cn } from '@nyanpasu/utils'
import { createFileRoute, Navigate } from '@tanstack/react-router'
import ConnectionsNavigate from './_modules/connections-navigate'

export const Route = createFileRoute('/(main)/main/connections/')({
  component: RouteComponent,
})

function RouteComponent() {
  const isCompact = useIsCompact()

  // Wider windows pick the outbound on the list page: in the rail on desktop,
  // in its header below that. The hub is the single-pane layout.
  if (!isCompact) {
    return <Navigate to="/main/connections/list" search replace />
  }

  return (
    <AppContentScrollArea
      className={cn(
        // Opaque, unlike the desktop sidebar: route transitions overlap pages.
        'bg-surface-container-low dark:bg-surface',
        'z-50 w-full flex-1',
      )}
      data-slot="connections-hub-scroll-area"
    >
      <PageTitle />

      <p
        className="text-on-surface-variant px-4 pb-2 text-sm"
        data-slot="connections-hub-description"
      >
        {m.connections_nav_hub_description()}
      </p>

      <ConnectionsNavigate />
    </AppContentScrollArea>
  )
}
