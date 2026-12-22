import { AppContentScrollArea } from '@nyanpasu/ui/scroll-area'
import { PageTitle } from '@/components/page-title'
import { useIsCompact, useIsMobile } from '@nyanpasu/hooks'
import { useClashProxies } from '@nyanpasu/query'
import { cn } from '@nyanpasu/utils'
import { createFileRoute, Navigate } from '@tanstack/react-router'
import ProxiesNavigate from './_modules/proxies-navigate'

export const Route = createFileRoute('/(main)/main/proxies/')({
  component: RouteComponent,
  // The mobile hub scrolls in its own scroll area. Filling the layout gives
  // that area a height, or the layout's viewport scrolls instead and its
  // sticky header has nothing to stick to.
  staticData: { layout: 'fill' },
})

// Opens the group the top navbar links to. A component of its own, so that only
// a window that redirects subscribes to the proxies.
function DefaultGroupRedirect() {
  const {
    proxies: { data: proxies },
  } = useClashProxies()

  const firstGroup = proxies?.groups[0]?.name

  return firstGroup ? (
    <Navigate
      to="/main/proxies/group/$name"
      params={{ name: firstGroup }}
      search={(previous) => ({ q: previous.q })}
      replace
    />
  ) : null
}

function RouteComponent() {
  const isCompact = useIsCompact()
  const isMobile = useIsMobile()

  if (!isCompact) {
    return isMobile ? <DefaultGroupRedirect /> : null
  }

  return (
    <AppContentScrollArea
      className={cn(
        // Opaque, unlike the desktop sidebar: route transitions overlap pages.
        'bg-surface-container-low dark:bg-surface',
        'z-50 w-full flex-1 [&>div>div]:block!',
      )}
      data-slot="proxies-sidebar-scroll-area"
    >
      <PageTitle />

      <ProxiesNavigate />
    </AppContentScrollArea>
  )
}
