import { expect, test, vi } from 'vitest'
import { render } from 'vitest-browser-react'
import {
  ExperimentalThemeProvider,
  useExperimentalThemeContext,
} from '../src/components/providers/theme-provider'
import { setCachedTheme } from '../src/utils/theme-cache'
import { takeWindowBoot } from '../src/utils/window-boot'
import { themeCssOf, themeOf } from './theme-backend'

// The provider sees what a window built by the shell was handed. The settings
// and the accent color never arrive.
vi.mock('../src/utils/window-boot', async (importOriginal) => {
  const { themeOf } = await import('./theme-backend')

  return {
    ...(await importOriginal<typeof import('../src/utils/window-boot')>()),
    windowBoot: { theme: { mode: 'dark', palette: themeOf('#00ff00') } },
  }
})
vi.mock('@nyanpasu/query', () => ({
  useThemes: () => undefined,
  useSetting: () => ({ value: undefined }),
  useSettings: () => ({ upsert: { mutateAsync: async () => {} } }),
  useSystemAccentColor: () => ({
    systemAccentColor: undefined,
    isFetched: false,
  }),
}))

test("the shell's theme paints over the cached one until the settings load", async ({
  onTestFinished,
}) => {
  setCachedTheme(themeOf('#ff0000'))
  let context: ReturnType<typeof useExperimentalThemeContext> | undefined
  function Reader() {
    context = useExperimentalThemeContext()
    return null
  }

  const view = await render(
    <ExperimentalThemeProvider>
      <Reader />
    </ExperimentalThemeProvider>,
  )
  onTestFinished(async () => {
    await view.unmount()
    localStorage.clear()
    document.documentElement.classList.remove('dark', 'light')
  })

  await expect
    .poll(() => document.getElementById('custom-theme')?.innerHTML)
    .toBe(themeCssOf('#00ff00'))
  expect(context!.currentThemeMode).toBe('dark')
  await expect
    .poll(() => document.documentElement.classList.contains('dark'))
    .toBe(true)
})

test('only the first load of a window takes what the shell handed it', ({
  onTestFinished,
}) => {
  const boot = { theme: null }
  window.__NYANPASU_BOOT__ = boot
  onTestFinished(() => {
    delete window.__NYANPASU_BOOT__
    sessionStorage.clear()
  })
  sessionStorage.clear()

  expect(takeWindowBoot()).toBe(boot)
  // A reload runs the shell's script again.
  expect(takeWindowBoot()).toBeUndefined()
})
