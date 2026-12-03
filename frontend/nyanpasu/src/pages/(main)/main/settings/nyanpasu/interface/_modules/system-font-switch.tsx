import { ItemSwitch } from '@nyanpasu/ui/item-group'
import useSystemFont from '@/hooks/use-system-font'
import { m } from '@/paraglide/messages'

export default function SystemFontSwitch() {
  const [systemFont, setSystemFont] = useSystemFont()

  return (
    <ItemSwitch
      data-slot="system-font-switch"
      title={m.settings_user_interface_system_font_label()}
      description={m.settings_user_interface_system_font_description()}
      checked={systemFont}
      onCheckedChange={setSystemFont}
    />
  )
}
