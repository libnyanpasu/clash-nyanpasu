import { AppContentScrollArea } from '@nyanpasu/ui/scroll-area'
import { PageTitle } from '@/components/page-title'
import { m } from '@/paraglide/messages'
import { useIsMobile } from '@nyanpasu/hooks'
import { cn } from '@nyanpasu/utils'
import { createFileRoute } from '@tanstack/react-router'
import ProfilesNavigate from './_modules/profiles-navigate'

export const Route = createFileRoute('/(main)/main/profiles/')({
  component: RouteComponent,
  // The mobile hub scrolls in its own scroll area. Filling the layout gives
  // that area a height, or the layout's viewport scrolls instead and its
  // sticky header has nothing to stick to.
  staticData: { layout: 'fill' },
})

function RouteComponent() {
  const isMobile = useIsMobile()

  if (!isMobile) {
    return null
  }

  return (
    <AppContentScrollArea
      className={cn(
        // Opaque, unlike the desktop sidebar: route transitions overlap pages.
        'bg-surface-container-low dark:bg-surface',
        'z-50 w-full flex-1 [&>div>div]:block!',
      )}
      data-slot="profiles-sidebar-scroll-area"
    >
      <PageTitle
        backTo="/main/more"
        backLabel={m.navigation_return_to({ page: m.navbar_label_more() })}
      />

      <ProfilesNavigate />
    </AppContentScrollArea>
  )
}
