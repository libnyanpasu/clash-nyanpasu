import { m } from '@/paraglide/messages'
import { createFileRoute, Outlet, redirect } from '@tanstack/react-router'
import { isDebugPageVisible } from '../../_modules/debug-visibility'

export const Route = createFileRoute(
  '/(main)/main/settings/about/developer-debug',
)({
  beforeLoad: () => {
    if (!isDebugPageVisible()) {
      throw redirect({ to: '/main/settings/about', replace: true })
    }
  },
  component: RouteComponent,
  staticData: {
    crumb: {
      title: () => m.settings_label_developer_options(),
      // Listed beside About in the settings navigation, so it returns to the
      // settings hub rather than to the route it is nested under.
      parent: () => ({ to: '/main/settings' }),
    },
  },
})

function RouteComponent() {
  return <Outlet />
}
