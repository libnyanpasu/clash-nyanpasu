import { useState } from 'react'
import { expect, test, vi } from 'vitest'
import { render } from 'vitest-browser-react'
import { SHELL_WINDOW_GLOBAL, type WindowAdapter } from '@nyanpasu/platform'
import { PlatformProvider } from '@nyanpasu/platform/react'
import {
  ExperimentalThemeProvider,
  useExperimentalThemeContext,
} from '../src/components/providers/theme-provider'
import { THEME_CACHE_KEY } from '../src/utils/theme-cache'
import { themeCssOf, themeOf } from './theme-backend'

const settings = vi.hoisted(() => ({
  theme_mode: 'light' as string | undefined,
  theme_color: '#ff0000' as string | null | undefined,
  theme_variant: undefined as string | undefined,
  theme_contrast_level: undefined as number | undefined,
  theme_spec_version: undefined as string | undefined,
}))
const accent = vi.hoisted(() => ({
  systemAccentColor: undefined as string | null | undefined,
  isFetched: false,
}))
const upsert = vi.hoisted(() => vi.fn(async () => {}))
const patch = vi.hoisted(() =>
  vi.fn<(patch: object) => Promise<void>>(async () => {}),
)
// Like the real hook, every call returns a new object.
vi.mock('@nyanpasu/query', async () => ({
  useThemes: (await import('./theme-backend')).useThemes,
  useSetting: (key: keyof typeof settings) => ({
    value: settings[key],
    upsert,
  }),
  useSettings: () => ({ upsert: { mutateAsync: patch } }),
  useSystemAccentColor: () => accent,
}))
let rerender: () => void = () => {}
let palette: unknown
function Harness() {
  const [, setTick] = useState(0)
  rerender = () => setTick((tick) => tick + 1)
  return (
    <ExperimentalThemeProvider>
      <Reader />
    </ExperimentalThemeProvider>
  )
}
let context: ReturnType<typeof useExperimentalThemeContext> | undefined
function Reader() {
  context = useExperimentalThemeContext()
  palette = context.themePalette
  return null
}

const customStyle = () => document.getElementById('custom-theme')?.innerHTML

test('re-rendering with the same theme color stores nothing', async ({
  onTestFinished,
}) => {
  localStorage.clear()
  settings.theme_color = '#ff0000'
  const view = await render(<Harness />)
  onTestFinished(() => view.unmount())
  await expect.poll(() => customStyle()).toBeTruthy()
  const setItem = vi.spyOn(Storage.prototype, 'setItem')
  onTestFinished(() => setItem.mockRestore())

  for (let i = 0; i < 10; i++) {
    await view.rerender(<Harness />)
    rerender()
  }
  await new Promise((resolve) => setTimeout(resolve, 50))

  expect(setItem).not.toHaveBeenCalled()
  // Readers receive the plain palette the cache holds.
  const light = (palette as { schemes: { light: object } }).schemes.light
  expect(Object.values(light).every((value) => typeof value === 'number')).toBe(
    true,
  )
})

test('the cached theme paints until the theme color loads', async ({
  onTestFinished,
}) => {
  localStorage.clear()
  settings.theme_color = '#00ff00'
  const first = await render(<Harness />)
  await expect.poll(() => customStyle()).toBeTruthy()
  const green = customStyle()
  await first.unmount()
  expect(localStorage.getItem(THEME_CACHE_KEY)).toBe(
    JSON.stringify(themeOf('#00ff00')),
  )

  // The next launch, before the settings have loaded.
  settings.theme_color = undefined
  const view = await render(<Harness />)
  onTestFinished(() => view.unmount())
  await new Promise((resolve) => setTimeout(resolve, 50))
  expect(customStyle()).toBe(green)

  settings.theme_color = '#0000ff'
  rerender()
  await expect.poll(() => customStyle()).not.toBe(green)
  expect(localStorage.getItem(THEME_CACHE_KEY)).toBe(
    JSON.stringify(themeOf('#0000ff')),
  )
})

test('a new theme keeps its place before later user styles', async ({
  onTestFinished,
}) => {
  localStorage.clear()
  settings.theme_color = '#ff0000'
  const view = await render(<Harness />)
  onTestFinished(() => view.unmount())
  await expect.poll(() => customStyle()).toBeTruthy()

  const userStyle = document.createElement('style')
  document.head.appendChild(userStyle)
  onTestFinished(() => userStyle.remove())
  const before = customStyle()

  settings.theme_color = '#00ff00'
  rerender()
  await expect.poll(() => customStyle()).not.toBe(before)
  expect(
    document
      .getElementById('custom-theme')!
      .compareDocumentPosition(userStyle) & Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy()
})

test('the theme follows every saved option', async ({ onTestFinished }) => {
  settings.theme_color = '#ff0000'
  settings.theme_variant = 'fruit_salad'
  settings.theme_contrast_level = 1
  settings.theme_spec_version = '2021'
  onTestFinished(() => {
    settings.theme_variant = undefined
    settings.theme_contrast_level = undefined
    settings.theme_spec_version = undefined
  })
  const view = await render(<Harness />)
  onTestFinished(() => view.unmount())

  await expect
    .poll(() => customStyle())
    .toBe(
      themeCssOf('#ff0000', {
        variant: 'fruit_salad',
        contrastLevel: 1,
        specVersion: '2021',
      }),
    )
  expect(context!.themeOptions).toEqual({
    color: '#ff0000',
    variant: 'fruit_salad',
    contrastLevel: 1,
    specVersion: '2021',
  })
})

test('setThemeOptions saves only the changed options in one patch', async ({
  onTestFinished,
}) => {
  patch.mockClear()
  settings.theme_color = '#ff0000'
  const view = await render(<Harness />)
  onTestFinished(() => view.unmount())
  await expect.poll(() => customStyle()).toBeTruthy()

  await context!.setThemeOptions({
    ...context!.themeOptions,
    color: '#FF0000',
    variant: 'tonal_spot',
  })
  expect(patch).not.toHaveBeenCalled()

  await context!.setThemeOptions({
    color: '#00ff00',
    variant: 'fruit_salad',
    contrastLevel: 0,
    specVersion: '2025',
  })
  expect(patch.mock.calls).toEqual([
    [{ theme_color: '#00ff00', theme_variant: 'fruit_salad' }],
  ])
})

test('ignores the caches of earlier versions and a broken one', async ({
  onTestFinished,
}) => {
  localStorage.clear()
  localStorage.setItem('theme-palette-v2', JSON.stringify({ legacy: true }))
  localStorage.setItem(
    'theme-css-vars-v2',
    JSON.stringify(':root{--color-md-primary:#000000;}'),
  )
  localStorage.setItem(THEME_CACHE_KEY, JSON.stringify({ broken: true }))
  settings.theme_color = undefined

  const view = await render(<Harness />)
  onTestFinished(() => view.unmount())
  await new Promise((resolve) => setTimeout(resolve, 50))
  // Nothing of them is painted, so the built-in theme shows.
  expect(customStyle()).toBe('')

  settings.theme_color = '#00ff00'
  rerender()
  await expect.poll(() => customStyle()).toBe(themeCssOf('#00ff00'))
})

test('following the system uses its accent color, or blue without one', async ({
  onTestFinished,
}) => {
  localStorage.clear()
  settings.theme_color = null
  onTestFinished(() => {
    accent.systemAccentColor = undefined
    accent.isFetched = false
  })
  const view = await render(<Harness />)
  onTestFinished(() => view.unmount())

  accent.systemAccentColor = '#00FF00'
  accent.isFetched = true
  rerender()
  await expect.poll(() => customStyle()).toBe(themeCssOf('#00ff00'))

  accent.systemAccentColor = null
  rerender()
  await expect.poll(() => customStyle()).toBe(themeCssOf('#1867c0'))
  expect(context!.themeOptions.color).toBeNull()
})

test('the mobile shell is told the theme once the settings are known', async ({
  onTestFinished,
}) => {
  localStorage.clear()
  settings.theme_color = undefined
  settings.theme_mode = undefined
  const setTheme = vi.fn()
  vi.stubGlobal(SHELL_WINDOW_GLOBAL, { setTheme })
  onTestFinished(() => {
    vi.unstubAllGlobals()
    localStorage.clear()
    settings.theme_mode = 'light'
    document.documentElement.classList.remove('dark')
  })
  const view = await render(<Harness />)
  onTestFinished(() => view.unmount())
  await expect.poll(() => customStyle()).toBe('')
  await new Promise((resolve) => setTimeout(resolve, 50))
  expect(setTheme).not.toHaveBeenCalled()

  settings.theme_color = '#ff0000'
  settings.theme_mode = 'dark'
  rerender()
  await expect.poll(() => setTheme.mock.lastCall?.[0]).toBe('dark')
  const [, light, dark] = setTheme.mock.lastCall!
  // The style sheet spells its colors the same way.
  expect(customStyle()).toContain(`--color-md-surface: ${light};`)
  expect(customStyle()).toContain(`--color-md-surface: ${dark};`)
  expect(light).not.toBe(dark)
})

test('the mobile app follows the webview, not the Tauri window', async ({
  onTestFinished,
}) => {
  settings.theme_mode = 'system'
  const media = new EventTarget() as EventTarget & { matches: boolean }
  media.matches = true
  vi.spyOn(window, 'matchMedia').mockReturnValue(
    media as unknown as MediaQueryList,
  )
  const theme = vi.fn(async () => 'light' as const)
  const view = await render(
    <PlatformProvider
      platform={{ surface: 'mobile', clientOs: 'unknown' }}
      bridge="tauri"
      window={
        {
          theme,
          onThemeChanged: async () => () => {},
        } as unknown as WindowAdapter
      }
    >
      <Harness />
    </PlatformProvider>,
  )
  onTestFinished(async () => {
    await view.unmount()
    vi.restoreAllMocks()
    settings.theme_mode = 'light'
    document.documentElement.classList.remove('dark')
  })
  const root = document.documentElement
  await expect.poll(() => root.classList.contains('dark')).toBe(true)
  expect(theme).not.toHaveBeenCalled()

  media.matches = false
  media.dispatchEvent(new Event('change'))
  await expect.poll(() => root.classList.contains('dark')).toBe(false)
})
