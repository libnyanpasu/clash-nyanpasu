import { ThemeMockup } from '@nyanpasu/ui/theme-mockup'
import { m } from '@/paraglide/messages'
import { useThemes } from '@nyanpasu/query'
import {
  ThemeMode,
  type ResolvedThemeMode,
  type ThemeRequest,
} from '@nyanpasu/theme'

const PREVIEW_MODES: readonly {
  mode: ResolvedThemeMode
  label: () => string
}[] = [
  { mode: ThemeMode.LIGHT, label: m.settings_user_interface_theme_mode_light },
  { mode: ThemeMode.DARK, label: m.settings_user_interface_theme_mode_dark },
]

/** The draft painted on the app skeleton, light and dark side by side. */
export function ThemePreviewSection({ draft }: { draft: ThemeRequest }) {
  const theme = useThemes([draft])?.[0]

  return (
    <div
      data-slot="theme-preview-section"
      className="grid justify-center gap-4 sm:grid-cols-[repeat(2,minmax(0,20rem))]"
    >
      {theme &&
        PREVIEW_MODES.map(({ mode, label }) => (
          <ThemeMockup
            key={mode}
            palette={theme}
            mode={mode}
            aria-label={m.settings_user_interface_theme_preview_mockup({
              mode: label(),
            })}
          />
        ))}
    </div>
  )
}
