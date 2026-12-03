import { useIsMobile } from '@nyanpasu/hooks'
import { createFileRoute, Navigate } from '@tanstack/react-router'
import { RulesHub } from './_modules/rules-hub'

export const Route = createFileRoute('/(main)/main/rules/')({
  component: RouteComponent,
})

function RouteComponent() {
  const isMobile = useIsMobile()

  if (!isMobile) {
    return <Navigate to="/main/rules/list" search replace />
  }

  return <RulesHub />
}
