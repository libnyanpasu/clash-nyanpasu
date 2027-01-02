import { AnimatedOutletPreset } from '@/components/router/animated-outlet'
import { m } from '@/paraglide/messages'
import { createFileRoute } from '@tanstack/react-router'

export const Route = createFileRoute(
  '/(main)/main/settings/nyanpasu/integrations',
)({
  component: RouteComponent,
  staticData: { crumb: { title: () => m.settings_label_integrations() } },
})

function RouteComponent() {
  return <AnimatedOutletPreset className="flex flex-1 flex-col" />
}
