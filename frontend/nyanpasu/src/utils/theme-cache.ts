import { isValidThemePalette, type Theme } from '@nyanpasu/theme'

/** The last applied theme, so the next load can paint it before any query. */
export const THEME_CACHE_KEY = 'theme-v3' as const

export const getCachedTheme = (): Theme | undefined => {
  try {
    const cached: unknown = JSON.parse(
      localStorage.getItem(THEME_CACHE_KEY) ?? 'null',
    )

    return isValidThemePalette(cached) ? cached : undefined
  } catch {
    return undefined
  }
}

export const setCachedTheme = (theme: Theme) => {
  try {
    localStorage.setItem(THEME_CACHE_KEY, JSON.stringify(theme))
  } catch {
    // ignore quota / security errors
  }
}
