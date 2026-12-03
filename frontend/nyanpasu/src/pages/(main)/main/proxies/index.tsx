import { AppContentScrollArea } from '@nyanpasu/ui/scroll-area'
import { PageTitle } from '@/components/page-title'
import { useIsMobile } from '@nyanpasu/hooks'
import { createFileRoute } from '@tanstack/react-router'
import ProxiesNavigate from './_modules/proxies-navigate'

export const Route = createFileRoute('/(main)/main/proxies/')({
  component: RouteComponent,
})

function RouteComponent() {
  const isMobile = useIsMobile()

  if (!isMobile) {
    return null
  }

  return (
    <AppContentScrollArea
      className="bg-surface-container-low dark:bg-transparent"
      data-slot="proxies-sidebar-scroll-area"
    >
      <PageTitle />

      <ProxiesNavigate />
    </AppContentScrollArea>
  )
}
