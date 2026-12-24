import {
  generateThemeCssVars,
  isValidThemePalette,
  type Theme,
} from '@nyanpasu/theme'

/** The last applied theme, so the next load can paint it before any query. */
export const THEME_CACHE_KEY = 'theme-v3' as const

const STYLE_ID = 'custom-theme'

/**
 * Writes the CSS variables of `theme`, or clears them. The element is updated
 * where it stands: user CSS inserted after it must keep overriding it.
 */
export const applyThemeStyle = (theme: Theme | undefined) => {
  let style = document.getElementById(STYLE_ID)

  if (!style) {
    style = document.createElement('style')
    style.id = STYLE_ID
    document.head.appendChild(style)
  }

  style.textContent = theme ? generateThemeCssVars(theme) : ''
}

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
