import { useIsMobile } from '@nyanpasu/hooks'
import { createFileRoute, Navigate } from '@tanstack/react-router'
import { useMeowTrafficCore } from './_modules/traffic-context'
import TrafficNavigate from './_modules/traffic-navigate'

export const Route = createFileRoute('/(main)/main/topology/')({
  component: RouteComponent,
})

function RouteComponent() {
  const isMobile = useIsMobile()
  const meowCore = useMeowTrafficCore()

  if (!isMobile) {
    return <Navigate to="/main/topology/overview" search replace />
  }

  return <TrafficNavigate showMeow={meowCore !== undefined} />
}
