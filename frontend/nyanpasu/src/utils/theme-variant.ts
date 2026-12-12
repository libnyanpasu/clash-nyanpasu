import type { ThemeVariant as SettingsThemeVariant } from '@nyanpasu/rpc/types'
import type { ThemeVariant } from '@nyanpasu/theme'

// Settings spell the variants in snake_case, the theme package in camelCase.
export const toThemeVariant = (variant: SettingsThemeVariant): ThemeVariant =>
  variant.replace(/_([a-z])/g, (_, letter: string) =>
    letter.toUpperCase(),
  ) as ThemeVariant

export const toSettingsVariant = (
  variant: ThemeVariant,
): SettingsThemeVariant =>
  variant.replace(
    /[A-Z]/g,
    (letter) => `_${letter.toLowerCase()}`,
  ) as SettingsThemeVariant
