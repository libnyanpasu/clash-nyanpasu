import { AppContentScrollArea } from '@nyanpasu/ui/scroll-area'
import { AnimatedOutletPreset } from '@/components/router/animated-outlet'
import { m } from '@/paraglide/messages'
import { cn } from '@nyanpasu/utils'
import { createFileRoute } from '@tanstack/react-router'

export const Route = createFileRoute('/(main)/main/providers')({
  component: RouteComponent,
  staticData: {
    crumb: { title: () => m.navbar_label_providers(), hub: true },
  },
})

function RouteComponent() {
  return (
    <div className="flex min-h-0" data-slot="providers-container">
      <AppContentScrollArea
        className={cn(
          'group/providers-content flex-1',
          // for AnimatedOutletPreset transition to work properly,
          // the scroll area must have overflow: clip
          'overflow-clip',
        )}
        data-slot="providers-content-scroll-area"
      >
        <div
          className={cn('container mx-auto w-full max-w-7xl', 'min-h-full')}
          data-slot="providers-content"
        >
          <AnimatedOutletPreset />
        </div>
      </AppContentScrollArea>
    </div>
  )
}
