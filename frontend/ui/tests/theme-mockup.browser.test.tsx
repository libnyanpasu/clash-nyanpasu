import '../../theme/src/styles/theme.css'
import '@/assets/styles/tailwind.css'
import { expect, test } from 'vitest'
import { render } from 'vitest-browser-react'
import { ThemeMockup } from '@nyanpasu/ui/theme-mockup'
import { argbFromHex, ThemeMode } from '@nyanpasu/theme'
import { generateTheme, loadThemeWasm } from '@nyanpasu/theme/wasm'

test('paints the mockup with its own scheme, not the page theme', async ({
  onTestFinished,
}) => {
  await loadThemeWasm()
  const palette = generateTheme({
    source: argbFromHex('#3e64a7'),
    variant: 'tonal_spot',
    contrastLevel: 0,
    specVersion: '2025',
  })

  const view = await render(
    <div className="dark">
      <ThemeMockup
        palette={palette}
        mode={ThemeMode.LIGHT}
        aria-label="Light preview"
      />
      <ThemeMockup
        palette={palette}
        mode={ThemeMode.DARK}
        aria-label="Dark preview"
      />
    </div>,
  )
  onTestFinished(() => view.unmount())

  const light = view.getByRole('img', { name: 'Light preview' }).element()
  const dark = view.getByRole('img', { name: 'Dark preview' }).element()

  const primaryContainer = (element: Element) =>
    getComputedStyle(element).getPropertyValue('--color-primary-container')

  // Each mockup scopes the scheme of its own mode to itself.
  expect(primaryContainer(light)).not.toBe('')
  expect(primaryContainer(light)).not.toBe(primaryContainer(dark))
  // The status colors of the tokens follow the mockup's mode too.
  const ok = (element: Element) =>
    getComputedStyle(element).getPropertyValue('--status-ok')

  expect(ok(light)).not.toBe(ok(dark))
  expect(ok(light)).toBe(ok(document.documentElement))
  expect(light.getAttribute('data-theme-mockup')).not.toBe(
    dark.getAttribute('data-theme-mockup'),
  )
})
