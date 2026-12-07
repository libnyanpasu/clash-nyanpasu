import { ReadOnlyScope } from '@/components/auth/read-only-scope'
import { PageTitle } from '@/components/page-title'
import { m } from '@/paraglide/messages'
import { createFileRoute } from '@tanstack/react-router'
import TrayIconConfig from '../../_modules/tray-icon-config'
import { TrayIconPreview } from './_modules/tray-icon-preview'

export const Route = createFileRoute(
  '/(main)/main/settings/nyanpasu/tray/icon/',
)({
  component: RouteComponent,
  staticData: { crumb: { title: () => m.settings_nyanpasu_tray_icon() } },
})

function RouteComponent() {
  return (
    <>
      <PageTitle />

      <ReadOnlyScope permissions={['settings:write']}>
        <div
          data-slot="tray-icon-settings-container"
          className="flex flex-col gap-4 px-4 pb-4"
        >
          <TrayIconConfig preview={<TrayIconPreview />} />
        </div>
      </ReadOnlyScope>
    </>
  )
}
