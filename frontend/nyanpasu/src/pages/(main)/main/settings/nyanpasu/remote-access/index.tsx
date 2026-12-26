import { RequireCapability } from '@/components/auth/capabilities'
import { PageTitle } from '@/components/page-title'
import { m } from '@/paraglide/messages'
import { useMatchesPlatform } from '@nyanpasu/platform/react'
import { createFileRoute } from '@tanstack/react-router'
import AccessTokens from './_modules/access-tokens'
import BrowserSessions from './_modules/browser-sessions'
import ServerSettings from './_modules/server-settings'

export const Route = createFileRoute(
  '/(main)/main/settings/nyanpasu/remote-access/',
)({
  component: RouteComponent,
  staticData: { crumb: { title: () => m.settings_label_remote_access() } },
})

function RouteComponent() {
  const isOpenwrt = useMatchesPlatform('openwrt')

  return (
    <>
      <PageTitle />

      <RequireCapability
        command="set_remote_access"
        fallback={
          <p className="text-on-surface-variant px-4 text-sm" role="status">
            {isOpenwrt
              ? m.settings_remote_access_luci_only()
              : m.settings_remote_access_desktop_only()}
          </p>
        }
      >
        <div className="space-y-4 px-4 pb-4">
          <ServerSettings />

          <AccessTokens />

          <BrowserSessions />
        </div>
      </RequireCapability>
    </>
  )
}
