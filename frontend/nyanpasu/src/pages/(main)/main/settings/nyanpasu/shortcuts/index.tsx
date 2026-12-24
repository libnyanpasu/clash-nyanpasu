import { Badge } from '@nyanpasu/ui/badge'
import { ItemGroup } from '@nyanpasu/ui/item-group'
import { ReadOnlyScope } from '@/components/auth/read-only-scope'
import { PageTitle } from '@/components/page-title'
import { m } from '@/paraglide/messages'
import { createFileRoute } from '@tanstack/react-router'
import HotkeyManager from './_modules/hotkey-manager'
import HotkeyToastSwitch from './_modules/hotkey-toast-switch'
import { useHotkeySettings } from './_modules/use-hotkey-settings'

export const Route = createFileRoute(
  '/(main)/main/settings/nyanpasu/shortcuts/',
)({
  component: RouteComponent,
  staticData: {
    crumb: { title: () => m.settings_nyanpasu_keyboard_shortcuts() },
  },
})

function RouteComponent() {
  const { functions, hotkeys, setHotkey, configuredCount, total } =
    useHotkeySettings()

  return (
    <>
      <PageTitle
        actions={
          <Badge variant="secondary" size="sm" data-slot="hotkey-count">
            {m.settings_nyanpasu_hotkey_count({
              count: configuredCount,
              total,
            })}
          </Badge>
        }
      />

      <ReadOnlyScope permissions={['settings:write']}>
        <div
          className="space-y-4 px-4 pb-4"
          data-slot="keyboard-settings-container"
        >
          <ItemGroup>
            <HotkeyToastSwitch />
          </ItemGroup>

          <HotkeyManager
            functions={functions}
            hotkeys={hotkeys}
            onSave={setHotkey}
          />
        </div>
      </ReadOnlyScope>
    </>
  )
}
