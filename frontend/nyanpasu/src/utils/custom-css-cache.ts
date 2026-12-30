import { isCustomCssStyleId, type ActiveStyle } from '@/utils/custom-css-items'
import { insertStyle } from '@/utils/styled'

/**
 * The custom CSS as last injected, presets compiled, so the next load can
 * paint with it. `CustomCssProvider` replaces it once the saved state is read.
 */
export const CUSTOM_CSS_CACHE_KEY = 'custom-css-active'

const isActiveStyle = (value: unknown): value is ActiveStyle =>
  typeof value === 'object' &&
  value !== null &&
  'id' in value &&
  typeof value.id === 'string' &&
  isCustomCssStyleId(value.id) &&
  'css' in value &&
  typeof value.css === 'string'

export function removeCustomCssStyles() {
  document.head
    .querySelectorAll<HTMLStyleElement>('style[id]')
    .forEach((element) => {
      if (isCustomCssStyleId(element.id)) element.remove()
    })
}

/** Inserting appends, so every style is replaced to keep the cascade order. */
export function applyCustomCssStyles(styles: readonly ActiveStyle[]) {
  removeCustomCssStyles()
  styles.forEach((style) => insertStyle(style.id, style.css))
}

const isStudioEmbed = () =>
  typeof window !== 'undefined' &&
  new URLSearchParams(window.location.search).get('embed') === 'studio'

export function applyCachedCustomCss() {
  if (isStudioEmbed()) return
  try {
    const cached: unknown = JSON.parse(
      localStorage.getItem(CUSTOM_CSS_CACHE_KEY) ?? '[]',
    )

    if (Array.isArray(cached)) {
      applyCustomCssStyles(cached.filter(isActiveStyle))
    }
  } catch {
    // an unreadable cache only delays the styles
  }
}

export function setCachedCustomCss(styles: readonly ActiveStyle[]) {
  if (isStudioEmbed()) return
  if (styles.length === 0) {
    clearCustomCssCache()
    return
  }

  try {
    localStorage.setItem(CUSTOM_CSS_CACHE_KEY, JSON.stringify(styles))
  } catch {
    // An older copy must not outlive the styles that did not fit.
    clearCustomCssCache()
  }
}

export function clearCustomCssCache() {
  if (isStudioEmbed()) return
  try {
    localStorage.removeItem(CUSTOM_CSS_CACHE_KEY)
  } catch {
    // ignore security errors
  }
}
