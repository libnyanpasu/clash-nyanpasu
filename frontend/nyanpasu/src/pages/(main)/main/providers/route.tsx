import { cva } from 'class-variance-authority'
import { AppContentScrollArea } from '@nyanpasu/ui/scroll-area'
import { AnimatedOutletPreset } from '@/components/router/animated-outlet'
import { useLeafRouteLayout } from '@/components/router/route-layout'
import { m } from '@/paraglide/messages'
import { cn } from '@nyanpasu/utils'
import { createFileRoute } from '@tanstack/react-router'

export const Route = createFileRoute('/(main)/main/providers')({
  component: RouteComponent,
  staticData: {
    crumb: { title: () => m.navbar_label_providers() },
  },
})

// A scroll page grows with its content and the viewport scrolls. A fill page
// is exactly as tall as the viewport and uses its full width; its regions
// scroll internally.
const providersContentVariants = cva('mx-auto flex w-full flex-col', {
  variants: {
    layout: {
      scroll: 'container max-w-7xl min-h-full',
      fill: 'h-full',
    },
  },
})

const providersOutletVariants = cva('flex flex-1 flex-col', {
  variants: {
    layout: {
      scroll: '',
      fill: 'min-h-0',
    },
  },
})

function RouteComponent() {
  const layout = useLeafRouteLayout() ?? 'scroll'

  return (
    <div className="flex min-h-0" data-slot="providers-container">
      <AppContentScrollArea
        className={cn(
          'group/providers-content flex-1',
          // for AnimatedOutletPreset transition to work properly,
          // the scroll area must have overflow: clip
          'overflow-clip',
          // A fill page scrolls in its own regions. Radix sets the viewport's
          // overflow inline, so only an important class overrides it.
          'data-[layout=fill]:[&>[data-slot=scroll-area-viewport]]:overflow-clip!',
          'data-[layout=fill]:[&>[data-slot=scroll-area-viewport]>div]:min-h-0!',
          'data-[layout=fill]:[&>[data-slot=scroll-area-viewport]>div]:flex-1!',
          'data-[layout=fill]:dark:bg-surface',
        )}
        data-layout={layout}
        data-slot="providers-content-scroll-area"
      >
        <div
          className={providersContentVariants({ layout })}
          data-slot="providers-content"
        >
          <AnimatedOutletPreset
            className={providersOutletVariants({ layout })}
          />
        </div>
      </AppContentScrollArea>
    </div>
  )
}
