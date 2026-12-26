import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { ThemeMode } from '@nyanpasu/theme'
import {
  applyCachedCustomCss,
  applyCustomCssStyles,
  clearCustomCssCache,
  CUSTOM_CSS_CACHE_KEY,
  removeCustomCssStyles,
  setCachedCustomCss,
} from '../src/utils/custom-css-cache'
import {
  applyDocumentThemeMode,
  clearThemeCache,
  getCachedTheme,
  getCachedThemeMode,
  setCachedTheme,
  setCachedThemeMode,
} from '../src/utils/theme-cache'
import { themeOf } from './theme-backend'

const reset = () => {
  vi.restoreAllMocks()
  localStorage.clear()
  clearThemeCache()
  removeCustomCssStyles()
  document.documentElement.classList.remove('dark')
}
beforeEach(reset)
afterEach(reset)

const customStyles = () =>
  [...document.head.querySelectorAll('style[id^="nyanpasu-custom-css-"]')].map(
    ({ id, textContent }) => [id, textContent],
  )

const refuseWrites = () =>
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new DOMException('full', 'QuotaExceededError')
  })

test('a saved mode wins over the system on the next load', () => {
  expect(getCachedThemeMode()).toBeUndefined()

  setCachedThemeMode(ThemeMode.DARK)
  applyDocumentThemeMode(getCachedThemeMode())
  expect(document.documentElement.classList.contains('dark')).toBe(true)

  setCachedThemeMode(ThemeMode.LIGHT)
  applyDocumentThemeMode(getCachedThemeMode())
  expect(document.documentElement.classList.contains('dark')).toBe(false)
})

test('a mode this build does not know is ignored', () => {
  localStorage.setItem('theme-mode', 'sepia')

  expect(getCachedThemeMode()).toBeUndefined()
})

test('a storage that is full still serves this page the newest theme', () => {
  setCachedTheme(themeOf('#ff0000'))
  refuseWrites()
  setCachedTheme(themeOf('#00ff00'))
  setCachedThemeMode(ThemeMode.DARK)

  expect(getCachedTheme()).toEqual(themeOf('#00ff00'))
  expect(getCachedThemeMode()).toBe(ThemeMode.DARK)

  clearThemeCache()
  expect(getCachedTheme()).toBeUndefined()
  expect(getCachedThemeMode()).toBeUndefined()
})

test('the custom CSS of the last session is back in cascade order', () => {
  const styles = [
    { id: 'nyanpasu-custom-css-preset-a', css: 'a{color:red}' },
    { id: 'nyanpasu-custom-css-item-b', css: 'b{color:blue}' },
  ]
  setCachedCustomCss(styles)

  applyCachedCustomCss()
  expect(customStyles()).toEqual(styles.map(({ id, css }) => [id, css]))

  // The saved state replaces what the cache painted.
  applyCustomCssStyles([styles[1]!])
  expect(customStyles()).toEqual([[styles[1]!.id, styles[1]!.css]])
})

test('a cache holding anything but custom CSS is not injected', () => {
  localStorage.setItem(
    CUSTOM_CSS_CACHE_KEY,
    JSON.stringify([{ id: 'custom-theme', css: 'x{}' }, null, { id: 1 }]),
  )
  applyCachedCustomCss()
  expect(customStyles()).toEqual([])

  localStorage.setItem(CUSTOM_CSS_CACHE_KEY, '{')
  expect(() => applyCachedCustomCss()).not.toThrow()
})

test('styles that do not fit leave no older copy behind', () => {
  setCachedCustomCss([{ id: 'nyanpasu-custom-css-item-a', css: 'a{}' }])
  refuseWrites()
  setCachedCustomCss([{ id: 'nyanpasu-custom-css-item-a', css: 'b{}' }])
  expect(localStorage.getItem(CUSTOM_CSS_CACHE_KEY)).toBeNull()

  clearCustomCssCache()
})
