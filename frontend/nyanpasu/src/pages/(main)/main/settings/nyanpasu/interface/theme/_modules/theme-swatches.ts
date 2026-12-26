import type { ColorSchemeSwatchColors } from '@nyanpasu/ui/color-scheme-swatch'
import {
  getThemeScheme,
  hexFromArgb,
  type ResolvedThemeMode,
  type Theme,
} from '@nyanpasu/theme'

/** The swatch colors of the `mode` scheme of `theme`. */
export const themeSwatchColors = (
  theme: Theme,
  mode: ResolvedThemeMode,
): ColorSchemeSwatchColors => {
  const scheme = getThemeScheme(theme, mode)

  return {
    primary: hexFromArgb(scheme.primary),
    secondary: hexFromArgb(scheme.secondaryContainer),
    tertiary: hexFromArgb(scheme.tertiary),
    surface: hexFromArgb(scheme.surfaceContainer),
  }
}
