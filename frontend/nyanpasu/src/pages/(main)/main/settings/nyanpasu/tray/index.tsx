import { RequireCapability } from '@/components/auth/capabilities'
import { ReadOnlyScope } from '@/components/auth/read-only-scope'
import { PageTitle } from '@/components/page-title'
import { m } from '@/paraglide/messages'
import {
  Platform,
  PlatformDesktop,
  useMatchesPlatform,
} from '@nyanpasu/platform/react'
import { useSetting } from '@nyanpasu/query'
import { createFileRoute } from '@tanstack/react-router'
import { StoredIconArt } from '../_modules/icon-art'
import { IconPlate } from '../_modules/icon-plate'
import { SettingsLinkRow } from '../../_modules/settings-link-row'
import { SettingsGroup, SettingsLabel } from '../../../_modules/settings-card'
import ActivityNotificationSwitch from './_modules/activity-notification-switch'
import {
  SectionOpenDefaultRow,
  SectionOpenPagesEntry,
} from './_modules/section-open-behavior'
import TrayLeftClickActionSelector from './_modules/tray-left-click-action'
import TrayMenuModeSelector from './_modules/tray-menu-mode'
import TrayProxiesSelector from './_modules/tray-proxies-selector'
import TrayTextSwitch from './_modules/tray-text-switch'
import WindowCloseBehaviorCards from './_modules/window-close-behavior'

export const Route = createFileRoute('/(main)/main/settings/nyanpasu/tray/')({
  component: RouteComponent,
})

function RouteComponent() {
  const { value: trayMenuMode } = useSetting('tray_menu_mode')

  const linux = useMatchesPlatform({ surface: 'desktop', clientOs: 'linux' })

  // On Wayland the system menu stands in for the Slint menu.
  const showsSystemMenu =
    trayMenuMode === 'native' || (linux && trayMenuMode === 'slint')

  return (
    <>
      <PageTitle />

      <ReadOnlyScope permissions={['settings:write']}>
        <div className="space-y-4 px-4 pb-4">
          <div data-slot="tray-settings-container">
            <SettingsLabel>{m.settings_nyanpasu_tray()}</SettingsLabel>

            <SettingsGroup>
              <SettingsLinkRow
                to="/main/settings/nyanpasu/tray/icon"
                leading={
                  <IconPlate
                    className="size-10"
                    icon={<StoredIconArt mode="normal" className="size-6" />}
                  />
                }
                title={m.settings_nyanpasu_tray_icon()}
                description={m.settings_nyanpasu_tray_icon_entry_description()}
                data-slot="tray-icon-entry"
              />

              <TrayLeftClickActionSelector />

              <TrayMenuModeSelector />

              {showsSystemMenu && <TrayProxiesSelector />}

              <Platform when={['macos', 'linux']}>
                <TrayTextSwitch />
              </Platform>
            </SettingsGroup>
          </div>

          <div data-slot="window-settings-container">
            <SettingsLabel>{m.settings_nyanpasu_window()}</SettingsLabel>

            <SettingsGroup>
              <WindowCloseBehaviorCards
                showTrayMenu={
                  trayMenuMode === 'webview' || trayMenuMode === 'slint'
                }
              />

              <PlatformDesktop>
                <SectionOpenDefaultRow />

                <SectionOpenPagesEntry />
              </PlatformDesktop>
            </SettingsGroup>
          </div>
        </div>
      </ReadOnlyScope>

      <RequireCapability command="set_activity_notifications">
        <div className="px-4 pb-4">
          <SettingsLabel>{m.settings_nyanpasu_notifications()}</SettingsLabel>
          <SettingsGroup>
            <ActivityNotificationSwitch />
          </SettingsGroup>
        </div>
      </RequireCapability>
    </>
  )
}
