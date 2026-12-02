import { m } from '@/paraglide/messages'
import {
  createFileRoute,
  Navigate,
  Outlet,
  redirect,
} from '@tanstack/react-router'
import {
  isDebugPageVisible,
  useDebugPageVisibility,
} from '../_modules/debug-visibility'
import DebugProvider from './_modules/debug-provider'

export const Route = createFileRoute('/(main)/main/settings/debug')({
  beforeLoad: () => {
    if (!isDebugPageVisible()) {
      throw redirect({ to: '/main/settings', replace: true })
    }
  },
  component: RouteComponent,
  staticData: { crumb: { title: () => m.settings_label_debug() } },
})

function RouteComponent() {
  const { visible } = useDebugPageVisibility()

  if (!visible) {
    return <Navigate to="/main/settings" replace />
  }

  return (
    <DebugProvider>
      <Outlet />
    </DebugProvider>
  )
}
