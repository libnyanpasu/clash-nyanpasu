import '@/assets/styles/tailwind.css'
import '@nyanpasu/theme/styles/theme.css'
import { escapeRegExp } from 'es-toolkit'
import { expect, test, vi } from 'vitest'
import { render } from 'vitest-browser-react'
import { userEvent } from 'vitest/browser'
import { TooltipProvider } from '@nyanpasu/ui/tooltip'
import { m } from '@/paraglide/messages'
import catNormal from '@root/backend/tauri/icons/tray/cat/normal.png'
import catSystemProxy from '@root/backend/tauri/icons/tray/cat/system-proxy.png'
import catTun from '@root/backend/tauri/icons/tray/cat/tun.png'
import mascotNormal from '@root/backend/tauri/icons/tray/mascot/normal.png'
import mascotSystemProxy from '@root/backend/tauri/icons/tray/mascot/system-proxy.png'
import mascotTun from '@root/backend/tauri/icons/tray/mascot/tun.png'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import TrayIconConfig from '../src/pages/(main)/main/settings/nyanpasu/_modules/tray-icon-config'
import { TrayIconPreview } from '../src/pages/(main)/main/settings/nyanpasu/tray/icon/_modules/tray-icon-preview'

const state = vi.hoisted(() => ({
  upload: vi.fn(),
  upsertTone: vi.fn(),
  icons: undefined as Record<string, string> | undefined,
  stored: false,
  tone: 'auto',
  linux: false,
  os: 'windows' as 'windows' | 'macos' | 'linux',
  trayText: false,
  reads: [] as { mode: string; version?: number }[],
}))
vi.mock('@nyanpasu/platform/react', () => ({
  usePlatform: () => ({ clientOs: state.os }),
  useMatchesPlatform: (condition: unknown) => {
    if (condition === 'browser') return false
    const clientOs = (condition as { clientOs?: string }).clientOs
    if (clientOs === 'linux') return state.linux
    if (clientOs === 'macos') return state.os === 'macos'

    return true
  },
}))
vi.mock('@/components/ui/image', () => ({
  TrayImage: ({ mode, version }: { mode: string; version?: number }) => (
    <span data-testid="icon-preview" data-mode={mode} data-version={version} />
  ),
}))
vi.mock('@/utils/file-picker', () => ({ pickFile: vi.fn() }))
vi.mock('@/utils/notification', () => ({ message: vi.fn() }))
vi.mock('@/services/rpc', () => ({
  queries: {
    isTrayIconSet: (mode: string) => ({
      queryKey: ['isTrayIconSet', mode],
      queryFn: async () => state.stored,
    }),
  },
  mutations: { setTrayIconFromBytes: () => ({}), setTrayIcon: () => ({}) },
}))
vi.mock('@nyanpasu/query', async (original) => ({
  ...(await original<typeof import('@nyanpasu/query')>()),
  useTrayIcon: (mode: string, version?: number) => {
    state.reads.push({ mode, version })
    const url = state.icons?.[mode]

    return url ? `${url}?version=${version ?? 0}` : undefined
  },
  // The named input in order: the mode, then the path or bytes.
  invokeMutation: (_mutation: unknown, input: Record<string, unknown>) =>
    state.upload(...Object.values(input)),
  useSetting: (key: string) => {
    if (key === 'enable_tray_text') return { value: state.trayText }
    if (key !== 'tray_normal_icon_tone') throw new Error(`unexpected ${key}`)

    return { value: state.tone, upsert: state.upsertTone }
  },
}))

const PNG_SIGNATURE = '\x89PNG\r\n\x1a\n'

const CAT_ICONS = {
  normal: catNormal,
  tun: catTun,
  system_proxy: catSystemProxy,
}

const MASCOT_ICONS = {
  normal: mascotNormal,
  tun: mascotTun,
  system_proxy: mascotSystemProxy,
}

async function setup(
  onTestFinished: (callback: () => Promise<void>) => void,
  icons?: Record<string, string>,
  {
    stored = false,
    tone = 'auto',
    linux = false,
    os = 'windows',
    trayText = false,
    withPreview = false,
  }: {
    stored?: boolean
    tone?: string
    linux?: boolean
    os?: 'windows' | 'macos' | 'linux'
    trayText?: boolean
    withPreview?: boolean
  } = {},
) {
  state.reads = []
  state.icons = icons
  state.stored = stored
  state.tone = tone
  state.linux = linux
  state.os = os
  state.trayText = trayText
  state.upload.mockReset().mockResolvedValue(undefined)
  state.upsertTone.mockReset().mockResolvedValue(undefined)
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const invalidate = vi.spyOn(client, 'invalidateQueries')
  const view = await render(
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <TrayIconConfig
          preview={withPreview ? <TrayIconPreview /> : undefined}
        />
      </TooltipProvider>
    </QueryClientProvider>,
  )
  onTestFinished(async () => {
    await view.unmount()
    client.clear()
  })

  return { view, invalidate, client }
}

type View = Awaited<ReturnType<typeof setup>>['view']

const presetRadio = (view: View, label: string) =>
  view.getByRole('radio', { name: new RegExp(escapeRegExp(label)) })

const customRadio = (view: View) =>
  presetRadio(view, m.settings_nyanpasu_tray_icon_custom())

const libraryIcon = (id: string) =>
  document.querySelector<HTMLElement>(
    `[data-slot="tray-icon-library-item"][data-icon="${id}"]`,
  )

const slot = (mode: string) =>
  document.querySelector<HTMLElement>(
    `[data-slot="tray-icon-slot"][data-mode="${mode}"]`,
  )!

const centerOf = (element: Element) => {
  const rect = element.getBoundingClientRect()

  return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 }
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

// Presses, holds past the pointer activation delay, moves onto the target (or
// far from every slot) and releases. `cancel` presses Escape before releasing.
async function dragIcon(
  source: Element,
  target: Element | null,
  cancel = false,
) {
  const start = centerOf(source)
  const end = target ? centerOf(target) : { x: start.x, y: start.y - 800 }
  const init = (point: { x: number; y: number }) => ({
    bubbles: true,
    cancelable: true,
    pointerId: 1,
    pointerType: 'mouse',
    isPrimary: true,
    button: 0,
    buttons: 1,
    clientX: point.x,
    clientY: point.y,
  })

  source.dispatchEvent(new PointerEvent('pointerdown', init(start)))
  await sleep(300)

  for (const t of [0.25, 0.5, 0.75, 1]) {
    document.dispatchEvent(
      new PointerEvent(
        'pointermove',
        init({
          x: start.x + (end.x - start.x) * t,
          y: start.y + (end.y - start.y) * t,
        }),
      ),
    )
    await sleep(30)
  }

  if (cancel) {
    await userEvent.keyboard('{Escape}')
  }
  document.dispatchEvent(new PointerEvent('pointerup', init(end)))
}

test('the mascot preset uploads every state as a real PNG and locks controls until completion', async ({
  onTestFinished,
}) => {
  const { view, invalidate } = await setup(onTestFinished)
  let finishFirst!: () => void
  state.upload.mockImplementationOnce(
    () =>
      new Promise<void>((resolve) => {
        finishFirst = resolve
      }),
  )
  const mascot = presetRadio(
    view,
    m.settings_nyanpasu_tray_icon_preset_mascot(),
  )
  const white = presetRadio(
    view,
    m.settings_nyanpasu_tray_icon_preset_cat_white(),
  )
  await mascot.click()
  await expect.poll(() => state.upload.mock.calls.length).toBe(1)
  await expect.element(white).toBeDisabled()
  finishFirst()
  await expect.poll(() => state.upload.mock.calls.length).toBe(3)
  await expect.element(white).toBeEnabled()
  expect(state.upload.mock.calls.map(([mode]) => mode)).toEqual([
    'normal',
    'tun',
    'system_proxy',
  ])
  for (const [, base64] of state.upload.mock.calls) {
    expect(atob(base64).slice(0, 8)).toBe(PNG_SIGNATURE)
    expect(atob(base64).length).toBeLessThan(1024 * 1024)
  }
  expect(invalidate).toHaveBeenCalledWith({
    queryKey: ['isTrayIconSet', 'tun'],
  })
})

test('on Linux the mascot preset also fills the transparent proxy state with its TUN artwork', async ({
  onTestFinished,
}) => {
  const { view } = await setup(onTestFinished, undefined, { linux: true })
  await presetRadio(view, m.settings_nyanpasu_tray_icon_preset_mascot()).click()
  await expect.poll(() => state.upload.mock.calls.length).toBe(4)

  const uploads = Object.fromEntries(state.upload.mock.calls)
  expect(Object.keys(uploads)).toEqual([
    'normal',
    'tun',
    'system_proxy',
    'transparent_proxy',
  ])
  expect(uploads.transparent_proxy).toBe(uploads.tun)
  await expect.poll(() => slot('transparent_proxy')).not.toBeNull()
})

test('a cat preset removes every stored icon, then sets its tone', async ({
  onTestFinished,
}) => {
  const { view } = await setup(onTestFinished, MASCOT_ICONS, { stored: true })
  await expect
    .element(presetRadio(view, m.settings_nyanpasu_tray_icon_preset_mascot()))
    .toBeChecked()
  await presetRadio(
    view,
    m.settings_nyanpasu_tray_icon_preset_cat_black(),
  ).click()
  await expect.poll(() => state.upsertTone.mock.calls.length).toBe(1)

  expect(state.upload.mock.calls).toEqual([
    ['normal', null],
    ['tun', null],
    ['system_proxy', null],
  ])
  expect(state.upsertTone).toHaveBeenCalledWith('black')
  expect(state.upsertTone.mock.invocationCallOrder[0]).toBeGreaterThan(
    state.upload.mock.invocationCallOrder[2],
  )
})

test('a failed write refreshes partial results and releases the controls', async ({
  onTestFinished,
}) => {
  const { view, invalidate } = await setup(onTestFinished)
  state.upload
    .mockResolvedValueOnce(undefined)
    .mockRejectedValueOnce(new Error('disk full'))
  const mascot = presetRadio(
    view,
    m.settings_nyanpasu_tray_icon_preset_mascot(),
  )
  await mascot.click()
  await expect.poll(() => state.upload.mock.calls.length).toBe(2)
  await expect.element(mascot).toBeEnabled()
  expect(invalidate).toHaveBeenCalledWith({
    queryKey: ['isTrayIconSet', 'normal'],
  })
})

test('with no icon stored, the cat preset in the configured tone is selected', async ({
  onTestFinished,
}) => {
  const { view } = await setup(onTestFinished, CAT_ICONS, { tone: 'black' })
  await expect
    .element(
      presetRadio(view, m.settings_nyanpasu_tray_icon_preset_cat_black()),
    )
    .toBeChecked()
  await expect
    .element(presetRadio(view, m.settings_nyanpasu_tray_icon_preset_cat_auto()))
    .not.toBeChecked()
})

test('stored icons that match a preset select it', async ({
  onTestFinished,
}) => {
  const { view } = await setup(onTestFinished, MASCOT_ICONS, { stored: true })
  await expect
    .element(presetRadio(view, m.settings_nyanpasu_tray_icon_preset_mascot()))
    .toBeChecked()
  await expect
    .element(presetRadio(view, m.settings_nyanpasu_tray_icon_preset_cat_auto()))
    .not.toBeChecked()
})

test('stored icons that match no preset are custom', async ({
  onTestFinished,
}) => {
  const { view } = await setup(onTestFinished, CAT_ICONS, { stored: true })
  await expect.element(customRadio(view)).toBeChecked()
})

test('a preset asks before it replaces custom icons', async ({
  onTestFinished,
}) => {
  const { view } = await setup(onTestFinished, CAT_ICONS, { stored: true })
  await expect.element(customRadio(view)).toBeChecked()
  const mascot = presetRadio(
    view,
    m.settings_nyanpasu_tray_icon_preset_mascot(),
  )

  await mascot.click()
  await expect
    .element(
      view.getByText(
        m.settings_nyanpasu_tray_icon_replace_description({
          count: 3,
          preset: m.settings_nyanpasu_tray_icon_preset_mascot(),
        }),
      ),
    )
    .toBeVisible()
  await view.getByRole('button', { name: m.common_cancel() }).click()
  await expect.element(view.getByRole('alertdialog')).not.toBeInTheDocument()
  expect(state.upload).not.toHaveBeenCalled()
  await expect.element(customRadio(view)).toBeChecked()

  await mascot.click()
  await view
    .getByRole('button', {
      name: m.settings_nyanpasu_tray_icon_replace_confirm(),
    })
    .click()
  await expect.poll(() => state.upload.mock.calls.length).toBe(3)
})

test('an arrow key asks too, and cancelling keeps the selection and focus', async ({
  onTestFinished,
}) => {
  const { view } = await setup(onTestFinished, CAT_ICONS, { stored: true })
  await expect.element(customRadio(view)).toBeChecked()
  ;(customRadio(view).element() as HTMLElement).focus()

  // Held, as the radio group only selects while the arrow key is down.
  await userEvent.keyboard('{ArrowLeft>}')
  await expect.element(view.getByRole('alertdialog')).toBeVisible()
  await userEvent.keyboard('{/ArrowLeft}')
  await userEvent.keyboard('{Escape}')

  await expect.element(view.getByRole('alertdialog')).not.toBeInTheDocument()
  expect(state.upload).not.toHaveBeenCalled()
  await expect.element(customRadio(view)).toBeChecked()
  await expect.element(customRadio(view)).toHaveFocus()
})

test('only the custom mode exposes the icon library and upload actions', async ({
  onTestFinished,
}) => {
  const { view } = await setup(onTestFinished, CAT_ICONS)

  await expect.poll(() => view.getByRole('radio').elements().length).toBe(5)
  await expect
    .element(presetRadio(view, m.settings_nyanpasu_tray_icon_preset_cat_auto()))
    .toBeChecked()
  expect(document.querySelector('[data-slot="tray-icon-library"]')).toBeNull()
  expect(
    view.getByText(m.settings_nyanpasu_tray_icon_upload()).elements(),
  ).toHaveLength(0)

  // Entering custom writes nothing, and a mix that still equals the preset
  // stays editable instead of snapping back to the preset.
  await customRadio(view).click()
  await expect.element(customRadio(view)).toBeChecked()
  await expect
    .poll(
      () =>
        document.querySelectorAll('[data-slot="tray-icon-library-item"]')
          .length,
    )
    .toBe(7)
  expect(
    view.getByText(m.settings_nyanpasu_tray_icon_upload()).elements(),
  ).toHaveLength(3)
  expect(state.upload).not.toHaveBeenCalled()
})

test('clicking a library icon applies it to the selected state only', async ({
  onTestFinished,
}) => {
  const { view, invalidate } = await setup(onTestFinished)
  await customRadio(view).click()
  await expect.poll(() => libraryIcon('mascot-system_proxy')).not.toBeNull()

  slot('tun').querySelector('button')!.click()
  await expect
    .poll(() => slot('tun').querySelector('button')!.ariaPressed)
    .toBe('true')
  libraryIcon('mascot-system_proxy')!.click()

  await expect.poll(() => state.upload.mock.calls.length).toBe(1)
  expect(state.upload.mock.calls[0][0]).toBe('tun')
  expect(atob(state.upload.mock.calls[0][1]).slice(0, 8)).toBe(PNG_SIGNATURE)
  expect(invalidate).toHaveBeenCalledWith({
    queryKey: ['isTrayIconSet', 'tun'],
  })
  expect(invalidate).not.toHaveBeenCalledWith({
    queryKey: ['isTrayIconSet', 'normal'],
  })
})

test('dropping a library icon on a state writes once; cancelling or missing writes nothing', async ({
  onTestFinished,
}) => {
  const { view } = await setup(onTestFinished)
  await customRadio(view).click()
  await expect.poll(() => libraryIcon('cat-tun')).not.toBeNull()

  await dragIcon(libraryIcon('cat-tun')!, slot('normal'), true)
  await sleep(400)
  expect(state.upload, 'after cancel').not.toHaveBeenCalled()
  await dragIcon(libraryIcon('cat-tun')!, null)
  await sleep(400)
  expect(state.upload).not.toHaveBeenCalled()

  await dragIcon(libraryIcon('cat-tun')!, slot('system_proxy'))
  await expect.poll(() => state.upload.mock.calls.length).toBe(1)
  expect(state.upload.mock.calls[0][0]).toBe('system_proxy')
})

test('Space picks an icon up for keyboard dragging, Escape cancels, and Enter applies', async ({
  onTestFinished,
}) => {
  const { view } = await setup(onTestFinished)
  await customRadio(view).click()
  await expect.poll(() => libraryIcon('cat-normal')).not.toBeNull()

  libraryIcon('cat-normal')!.focus()
  await userEvent.keyboard(' ')
  await userEvent.keyboard('{Escape}')
  await sleep(300)
  expect(state.upload).not.toHaveBeenCalled()

  // Enter is the click path: it applies the icon to the selected state.
  await userEvent.keyboard('{Enter}')
  await expect.poll(() => state.upload.mock.calls.length).toBe(1)
  expect(state.upload.mock.calls[0][0]).toBe('normal')
})

test('mutable_icon_versions_refresh_preview_and_preset_detection', async ({
  onTestFinished,
}) => {
  const { view, client } = await setup(onTestFinished, CAT_ICONS)
  await expect
    .element(presetRadio(view, m.settings_nyanpasu_tray_icon_preset_cat_auto()))
    .toBeChecked()
  state.upload
    .mockResolvedValueOnce(undefined)
    .mockRejectedValueOnce(new Error('partial write'))
  await presetRadio(view, m.settings_nyanpasu_tray_icon_preset_mascot()).click()
  await expect.poll(() => state.upload.mock.calls.length).toBe(2)
  await expect
    .poll(() => state.reads.filter(({ version }) => version === 1).length)
    .toBeGreaterThanOrEqual(3)
  await expect
    .poll(() =>
      client
        .getQueryCache()
        .findAll({ queryKey: ['iconSetActivePreset', 'tray'] })
        .some(({ queryKey }) =>
          (queryKey[2] as string[]).every((url) => url.endsWith('?version=1')),
        ),
    )
    .toBe(true)
  // A custom set shows the icons as saved, so it follows the new version.
  await customRadio(view).click()
  await expect
    .poll(() =>
      document
        .querySelector('[data-testid="icon-preview"][data-mode="normal"]')
        ?.getAttribute('data-version'),
    )
    .toBe('1')
})

const platePlates = (root: ParentNode) =>
  [
    ...root.querySelectorAll<HTMLElement>('[data-slot="icon-plate"][data-bar]'),
  ].map((plate) => ({ bar: plate.dataset.bar, alt: plate.dataset.alt }))

test('only the black and white cat of the automatic preset shares one plate that alternates between both looks', async ({
  onTestFinished,
}) => {
  const { view } = await setup(onTestFinished, CAT_ICONS)
  await expect
    .element(presetRadio(view, m.settings_nyanpasu_tray_icon_preset_cat_auto()))
    .toBeChecked()

  const card = (id: string) =>
    document.querySelector<HTMLElement>(
      `[data-slot="tray-icon-mode"][value="${id}"]`,
    )!

  expect(platePlates(card('cat_auto'))).toEqual([
    { bar: 'dark', alt: 'light' },
    { bar: 'dark', alt: undefined },
    { bar: 'dark', alt: undefined },
  ])
  expect(platePlates(card('cat_white')).every(({ alt }) => !alt)).toBe(true)

  // The state slots follow the same rule.
  expect(platePlates(slot('normal'))).toEqual([{ bar: 'dark', alt: 'light' }])
  expect(platePlates(slot('tun'))).toEqual([{ bar: 'dark', alt: undefined }])
})

test('the preview shows the bars the selected preset is made for', async ({
  onTestFinished,
}) => {
  const { view } = await setup(onTestFinished, CAT_ICONS, {
    withPreview: true,
  })
  const bars = () =>
    [
      ...document.querySelectorAll<HTMLElement>(
        '[data-slot="tray-bar-preview"]',
      ),
    ].map((bar) => bar.dataset.bar)

  await expect.poll(bars).toEqual(['dark', 'light'])

  await presetRadio(
    view,
    m.settings_nyanpasu_tray_icon_preset_cat_white(),
  ).click()
  await expect.poll(bars).toEqual(['dark'])

  await presetRadio(
    view,
    m.settings_nyanpasu_tray_icon_preset_cat_black(),
  ).click()
  await expect.poll(bars).toEqual(['light'])
})

test('selecting a state previews that state', async ({ onTestFinished }) => {
  const { view } = await setup(onTestFinished, CAT_ICONS, {
    withPreview: true,
  })
  const preview = () =>
    document.querySelector<HTMLElement>('[data-slot="tray-icon-preview"]')!

  await expect
    .poll(() => preview().textContent)
    .toContain(m.settings_nyanpasu_tray_icon_normal())

  await expect.poll(() => slot('tun')).not.toBeNull()
  slot('tun').querySelector('button')!.click()
  await expect
    .poll(() => preview().textContent)
    .toContain(m.settings_nyanpasu_tray_icon_tun())
  expect(
    view.getByText(m.settings_nyanpasu_tray_icon_tun()).elements().length,
  ).toBeGreaterThan(0)
})

for (const [os, previewSlot] of [
  ['windows', 'tray-bar-preview-windows'],
  ['macos', 'tray-bar-preview-macos'],
  ['linux', 'tray-bar-preview-linux'],
] as const) {
  test(`the ${os} client gets its own preview`, async ({ onTestFinished }) => {
    await setup(onTestFinished, CAT_ICONS, { os, withPreview: true })

    await expect
      .poll(() => document.querySelector(`[data-slot="${previewSlot}"]`))
      .not.toBeNull()
    expect(
      document.querySelectorAll('[data-slot^="tray-bar-preview-"]'),
    ).toHaveLength(1)
  })
}

test('the macOS preview shows the status word only when the tray text is on', async ({
  onTestFinished,
}) => {
  const word = () =>
    document.querySelector('[data-slot="tray-bar-preview-macos"]')?.textContent

  const off = await setup(onTestFinished, CAT_ICONS, {
    os: 'macos',
    withPreview: true,
  })
  await expect.poll(() => slot('tun')).not.toBeNull()
  slot('tun').querySelector('button')!.click()
  await expect.poll(() => word()).not.toContain('TUN')
  await off.view.unmount()

  await setup(onTestFinished, CAT_ICONS, {
    os: 'macos',
    trayText: true,
    withPreview: true,
  })
  await expect.poll(() => slot('tun')).not.toBeNull()
  slot('tun').querySelector('button')!.click()
  await expect.poll(() => word()).toContain('TUN')
})

test('macOS omits the automatic and black cat presets and library icon', async ({
  onTestFinished,
}) => {
  const { view } = await setup(onTestFinished, CAT_ICONS, {
    os: 'macos',
    tone: 'auto',
    withPreview: true,
  })

  await expect.poll(() => view.getByRole('radio').elements().length).toBe(3)
  await expect
    .element(presetRadio(view, m.settings_nyanpasu_tray_icon_preset_cat()))
    .toBeChecked()
  expect(
    view
      .getByRole('radio', {
        name: new RegExp(
          escapeRegExp(m.settings_nyanpasu_tray_icon_preset_cat_auto()),
        ),
      })
      .elements(),
  ).toHaveLength(0)
  expect(
    view
      .getByRole('radio', {
        name: new RegExp(
          escapeRegExp(m.settings_nyanpasu_tray_icon_preset_cat_black()),
        ),
      })
      .elements(),
  ).toHaveLength(0)
  expect(
    platePlates(
      document.querySelector<HTMLElement>(
        '[data-slot="tray-icon-mode"][value="cat_white"]',
      )!,
    ).every(({ alt }) => !alt),
  ).toBe(true)
  expect(
    [
      ...document.querySelectorAll<HTMLElement>(
        '[data-slot="tray-bar-preview"]',
      ),
    ].map((bar) => bar.dataset.bar),
  ).toEqual(['dark'])

  await customRadio(view).click()
  await expect
    .poll(
      () =>
        document.querySelectorAll('[data-slot="tray-icon-library-item"]')
          .length,
    )
    .toBe(6)
  expect(libraryIcon('cat-normal_black')).toBeNull()
})

test('macOS selects Minimal cat for a saved black tone and writes white when applied', async ({
  onTestFinished,
}) => {
  const { view } = await setup(onTestFinished, MASCOT_ICONS, {
    os: 'macos',
    tone: 'black',
    stored: false,
  })
  const cat = presetRadio(view, m.settings_nyanpasu_tray_icon_preset_cat())

  await expect.element(cat).toBeChecked()

  await customRadio(view).click()
  await cat.click()
  await expect.poll(() => state.upsertTone.mock.calls.length).toBe(1)

  expect(state.upload.mock.calls).toEqual([
    ['normal', null],
    ['tun', null],
    ['system_proxy', null],
  ])
  expect(state.upsertTone).toHaveBeenCalledWith('white')
})
