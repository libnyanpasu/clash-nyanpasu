import { ActivityEntry } from '@/components/activity/activity-entry'
import { HeaderTitleMenu } from './header-menu'

/** What the titlebar offers, for the mobile app, which has none. */
export default function AppActions() {
  return (
    <div className="flex items-center gap-1" data-slot="app-actions">
      <HeaderTitleMenu />
      <ActivityEntry />
    </div>
  )
}
