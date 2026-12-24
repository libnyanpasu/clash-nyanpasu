import { useSyncExternalStore } from 'react'
import { expect, test, vi } from 'vitest'
import { render } from 'vitest-browser-react'
import { page } from 'vitest/browser'
import { ExperimentalThemeProvider } from '@/components/providers/theme-provider'
import { m } from '@/paraglide/messages'
import { Hct } from '@material/material-color-utilities'
import { createTheme } from '@nyanpasu/theme'
import { Route } from '../src/pages/(main)/main/settings/nyanpasu/interface/theme/index'
import { AllPermissions } from './all-permissions'

const backend = vi.hoisted(() => {
  let settings: Record<string, unknown> = {}
  const listeners = new Set<() => void>()

  return {
    get settings() {
      return settings
    },
    reset(next: Record<string, unknown>) {
      settings = next
      listeners.forEach((listener) => listener())
    },
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    save: vi.fn<(patch: Record<string, unknown>) => Promise<void>>(),
  }
})
// The picker's color math, which the app asks its backend for.
const rpc = vi.hoisted(() => ({
  getHctColor: async (argb: number) => {
    const { hue, chroma, tone } = Hct.fromInt(argb)

    return { hue, chroma, tone }
  },
  getColorsFromHct: async (
    channels: { hue: number; chroma: number; tone: number }[],
  ) =>
    channels.map(({ hue, chroma, tone }) =>
      Hct.from(hue, chroma, tone).toInt(),
    ),
}))
vi.mock('@nyanpasu/query', () => ({
  useRpc: () => rpc,
  useSetting: (key: string) => ({
    value: useSyncExternalStore(backend.subscribe, () => backend.settings)[key],
    upsert: vi.fn(),
  }),
  useSettings: () => ({
    upsert: {
      mutateAsync: async (patch: Record<string, unknown>) => {
        await backend.save(patch)
        backend.reset({ ...backend.settings, ...patch })
      },
    },
  }),
  useSystemAccentColor: () => ({ systemAccentColor: '#1867C0' }),
}))
vi.mock('@/components/page-title', () => ({ PageTitle: () => null }))
const notify = vi.hoisted(() => vi.fn())
vi.mock('@/utils/notification', () => ({ message: notify }))

const SAVED = '#1867C0'

const ThemePage = Route.options.component!

const customStyle = () => document.getElementById('custom-theme')?.innerHTML

// The test renders without CSS, so the empty swatch buttons collapse and
// in-flow labels can cover them; click the element itself rather than its
// on-screen position.
const press = (locator: { element: () => Element }) =>
  (locator.element() as HTMLElement).click()

type View = Awaited<ReturnType<typeof renderPage>>['view']

// Opens the chip select named `label` and presses its option `option`.
async function pick(view: View, label: string, option: string) {
  press(view.getByRole('combobox', { name: label }))
  const choice = view.getByRole('option', { name: option })
  await expect.element(choice).toBeInTheDocument()
  press(choice)
}

async function renderPage(
  onTestFinished: (fn: () => void | Promise<void>) => void,
) {
  backend.reset({
    theme_mode: 'light',
    theme_color: SAVED,
    theme_variant: 'tonal_spot',
    theme_contrast_level: 0,
    theme_spec_version: '2025',
  })
  backend.save.mockReset()
  backend.save.mockResolvedValue(undefined)
  notify.mockReset()

  const view = await render(
    <ExperimentalThemeProvider>
      <ThemePage />
    </ExperimentalThemeProvider>,
    { wrapper: AllPermissions },
  )
  onTestFinished(() => view.unmount())

  await expect.poll(customStyle).toBe(createTheme(SAVED).cssVars)

  return {
    view,
    hex: view.getByRole('textbox', {
      name: m.settings_user_interface_theme_color_hex_source(),
    }),
    // The save dock renders into `body`, outside the view.
    apply: page.getByRole('button', { name: m.common_apply() }),
    discard: page.getByRole('button', {
      name: m.settings_user_interface_theme_discard(),
    }),
    dockVisible: () =>
      document.querySelector('[data-slot="theme-save-dock"]') !== null,
  }
}

test('editing previews on the mockups and leaves the app theme alone', async ({
  onTestFinished,
}) => {
  const { hex, apply, dockVisible } = await renderPage(onTestFinished)

  // The saved color differs from the picker's lowercase hex only in case,
  // so there is nothing to save and no dock.
  expect(dockVisible()).toBe(false)
  const mockup = () =>
    document.querySelector('[data-slot="theme-mockup"] style')?.textContent

  const before = mockup()
  await hex.fill('#00ff00')

  await expect.poll(mockup).not.toBe(before)
  await expect.poll(dockVisible).toBe(true)
  await expect.element(apply).toBeEnabled()
  expect(customStyle()).toBe(createTheme(SAVED).cssVars)
  expect(backend.save).not.toHaveBeenCalled()
})

test('Apply saves every changed option in one patch, then the dock leaves', async ({
  onTestFinished,
}) => {
  const { view, apply, dockVisible } = await renderPage(onTestFinished)

  press(
    view.getByRole('radio', {
      name: m.settings_user_interface_theme_style_fruit_salad(),
    }),
  )
  await pick(
    view,
    m.settings_user_interface_theme_contrast_label(),
    m.settings_user_interface_theme_contrast_high(),
  )
  await pick(
    view,
    m.settings_user_interface_theme_spec_label(),
    m.settings_user_interface_theme_spec_2021(),
  )
  await expect.poll(dockVisible).toBe(true)

  await apply.click()

  await expect
    .poll(() => backend.save.mock.calls)
    .toEqual([
      [
        {
          theme_variant: 'fruit_salad',
          theme_contrast_level: 1,
          theme_spec_version: '2021',
        },
      ],
    ])
  await expect.poll(customStyle).toBe(
    createTheme(SAVED, {
      variant: 'fruitSalad',
      contrastLevel: 1,
      specVersion: '2021',
    }).cssVars,
  )
  await expect.poll(dockVisible).toBe(false)
})

test('Discard drops the draft and the dock leaves', async ({
  onTestFinished,
}) => {
  const { hex, apply, discard, dockVisible } = await renderPage(onTestFinished)

  await hex.fill('#00ff00')
  await expect.element(apply).toBeEnabled()

  await discard.click()

  // Nothing is left to save, so the dock leaves.
  await expect.poll(dockVisible).toBe(false)
  await expect
    .poll(() => (hex.element() as HTMLInputElement).value)
    .toBe('#1867c0')
  expect(backend.save).not.toHaveBeenCalled()
})

test('a failed save reports the error and keeps the draft', async ({
  onTestFinished,
}) => {
  const { hex, apply, dockVisible } = await renderPage(onTestFinished)
  backend.save.mockRejectedValue(new Error('boom'))

  await hex.fill('#00ff00')
  await apply.click()

  await expect.poll(() => notify.mock.calls.length).toBe(1)
  await expect.element(apply).toBeEnabled()
  // The dock stays, since the draft is still there to save.
  await expect.poll(dockVisible).toBe(true)
  expect((hex.element() as HTMLInputElement).value).toBe('#00ff00')
  expect(customStyle()).toBe(createTheme(SAVED).cssVars)
})

test('picking the system accent saves following the system', async ({
  onTestFinished,
}) => {
  const { view, apply } = await renderPage(onTestFinished)
  const system = view.getByRole('radio', {
    name: m.settings_user_interface_theme_color_system_accent(),
  })

  // The saved color equals the accent, but it was chosen, not followed.
  expect(system.element().getAttribute('aria-checked')).toBe('false')

  press(system)
  await apply.click()

  await expect
    .poll(() => backend.save.mock.calls)
    .toEqual([[{ theme_color: null }]])
  await expect
    .poll(() => system.element().getAttribute('aria-checked'))
    .toBe('true')
})
