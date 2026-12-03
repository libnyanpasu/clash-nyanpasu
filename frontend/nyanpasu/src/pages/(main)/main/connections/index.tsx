import { AppContentScrollArea } from '@nyanpasu/ui/scroll-area'
import { PageTitle } from '@/components/page-title'
import { m } from '@/paraglide/messages'
import { useIsMobile } from '@nyanpasu/hooks'
import { cn } from '@nyanpasu/utils'
import { createFileRoute, Navigate } from '@tanstack/react-router'
import ConnectionsNavigate from './_modules/connections-navigate'

export const Route = createFileRoute('/(main)/main/connections/')({
  component: RouteComponent,
})

function RouteComponent() {
  const isMobile = useIsMobile()

  // Desktop shows this navigation in the rail; the hub is the compact layout.
  if (!isMobile) {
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
