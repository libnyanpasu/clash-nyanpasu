import {
  Item,
  ItemContent,
  ItemTitle,
  ItemTrailing,
} from '@nyanpasu/ui/item-group'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@nyanpasu/ui/select'
import { useExperimentalThemeContext } from '@/components/providers/theme-provider'
import { m } from '@/paraglide/messages'
import { ThemeMode } from '@nyanpasu/theme'

export default function ThemeModeSelector() {
  const { themeMode, setThemeMode } = useExperimentalThemeContext()

  const messages = {
    [ThemeMode.LIGHT]: m.settings_user_interface_theme_mode_light(),
    [ThemeMode.DARK]: m.settings_user_interface_theme_mode_dark(),
    [ThemeMode.SYSTEM]: m.settings_user_interface_theme_mode_system(),
  } satisfies Record<ThemeMode, string>

  return (
    <Item data-slot="theme-mode-selector">
      <ItemContent>
        <ItemTitle>{m.settings_user_interface_theme_mode_label()}</ItemTitle>
      </ItemContent>

      <ItemTrailing>
        <Select
          variant="chip"
          value={themeMode}
          onValueChange={(value) => setThemeMode(value as ThemeMode)}
        >
          <SelectTrigger
            aria-label={m.settings_user_interface_theme_mode_label()}
          >
            <SelectValue />
          </SelectTrigger>

          <SelectContent>
            {Object.entries(messages).map(([key, message]) => (
              <SelectItem key={key} value={key}>
                {message}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </ItemTrailing>
    </Item>
  )
}
