import { ReadOnlyScope } from '@/components/auth/read-only-scope'
import { PageTitle } from '@/components/page-title'
import { m } from '@/paraglide/messages'
import { Platform } from '@nyanpasu/platform/react'
import { useSetting } from '@nyanpasu/query'
import { createFileRoute } from '@tanstack/react-router'
import TrayIconConfig from '../_modules/tray-icon-config'
import { SettingsGroup, SettingsLabel } from '../../../_modules/settings-card'
import TrayLeftClickActionSelector from './_modules/tray-left-click-action'
import TrayMenuModeSelector from './_modules/tray-menu-mode'
import TrayProxiesSelector from './_modules/tray-proxies-selector'
import TrayTextSwitch from './_modules/tray-text-switch'
import WindowCloseBehaviorCards from './_modules/window-close-behavior'

export const Route = createFileRoute('/(main)/main/settings/nyanpasu/tray/')({
  component: RouteComponent,
  staticData: { crumb: { title: () => m.settings_label_tray() } },
})

function RouteComponent() {
  const { value: trayMenuMode } = useSetting('tray_menu_mode')

  return (
    <>
      <PageTitle />

      <ReadOnlyScope permissions={['settings:write']}>
        <div className="space-y-4 px-4 pb-4">
          <div data-slot="tray-settings-container">
            <SettingsLabel>{m.settings_nyanpasu_tray()}</SettingsLabel>

            <SettingsGroup>
              <TrayMenuModeSelector />

              <TrayLeftClickActionSelector />

              {trayMenuMode === 'native' && <TrayProxiesSelector />}

              <Platform when={['macos', 'linux']}>
                <TrayTextSwitch />
              </Platform>
            </SettingsGroup>

            <TrayIconConfig />
          </div>

          <div data-slot="window-settings-container">
            <SettingsLabel>{m.settings_nyanpasu_window_close()}</SettingsLabel>

            <SettingsGroup>
              <WindowCloseBehaviorCards
                showTrayMenu={trayMenuMode === 'webview'}
              />
            </SettingsGroup>
          </div>
        </div>
      </ReadOnlyScope>
    </>
  )
}
