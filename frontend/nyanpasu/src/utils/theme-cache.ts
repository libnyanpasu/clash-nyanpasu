import {
  generateThemeCssVars,
  isValidThemePalette,
  ThemeMode,
  type Theme,
} from '@nyanpasu/theme'

/** The last applied theme, so the next load can paint it before any query. */
export const THEME_CACHE_KEY = 'theme-v3' as const

/** The last known light or dark setting, for the same reason. */
export const THEME_MODE_CACHE_KEY = 'theme-mode' as const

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

// What the storage refused to keep, so this page still sees it.
const unsaved = new Map<string, string>()

const isStudioEmbed = () =>
  typeof window !== 'undefined' &&
  new URLSearchParams(window.location.search).get('embed') === 'studio'

const read = (key: string): string | null => {
  if (isStudioEmbed()) return unsaved.get(key) ?? null
  try {
    return unsaved.get(key) ?? localStorage.getItem(key)
  } catch {
    return null
  }
}

const write = (key: string, value: string) => {
  if (isStudioEmbed()) {
    unsaved.set(key, value)
    return
  }
  try {
    localStorage.setItem(key, value)
    unsaved.delete(key)
  } catch {
    unsaved.set(key, value)
  }
}

export const getCachedTheme = (): Theme | undefined => {
  try {
    const cached: unknown = JSON.parse(read(THEME_CACHE_KEY) ?? 'null')

    return isValidThemePalette(cached) ? cached : undefined
  } catch {
    return undefined
  }
}

export const setCachedTheme = (theme: Theme) =>
  write(THEME_CACHE_KEY, JSON.stringify(theme))

/** Sets the root's dark class ahead of the provider that then keeps it. */
export const applyDocumentThemeMode = (mode: ThemeMode = ThemeMode.SYSTEM) => {
  document.documentElement.classList.toggle(
    ThemeMode.DARK,
    mode === ThemeMode.SYSTEM
      ? window.matchMedia('(prefers-color-scheme: dark)').matches
      : mode === ThemeMode.DARK,
  )
}

export const getCachedThemeMode = (): ThemeMode | undefined => {
  const cached = read(THEME_MODE_CACHE_KEY)

  return Object.values(ThemeMode).find((mode) => mode === cached)
}

export const setCachedThemeMode = (mode: ThemeMode) =>
  write(THEME_MODE_CACHE_KEY, mode)

export const clearThemeCache = () => {
  for (const key of [THEME_CACHE_KEY, THEME_MODE_CACHE_KEY]) {
    unsaved.delete(key)

    try {
      localStorage.removeItem(key)
    } catch {
      // ignore security errors
    }
  }
}
