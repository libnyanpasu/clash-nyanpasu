import '@/assets/styles/tailwind.css'
import { afterEach, expect, test, vi } from 'vitest'
import { render } from 'vitest-browser-react'
import { page } from 'vitest/browser'
import { DefaultHeader } from '@/components/window/system-titlebar'
import WindowControl from '@/components/window/window-control'
import type { EmbedHostAdapter, WindowAdapter } from '@nyanpasu/platform'
import { PlatformProvider } from '@nyanpasu/platform/react'

const adapters = vi.hoisted(() => ({
  embedHost: null as EmbedHostAdapter | null,
  window: null as WindowAdapter | null,
}))

vi.mock('@nyanpasu/platform', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@nyanpasu/platform')>()),
  createEmbedHostAdapter: () => adapters.embedHost,
  createWindowAdapter: () => adapters.window,
}))
vi.mock('@nyanpasu/query', () => ({
  useSetting: () => ({ value: false, upsert: vi.fn() }),
}))
vi.mock('@/hooks/use-window-maximized', () => ({
  default: () => ({ isMaximized: false, toggleMaximize: vi.fn() }),
}))

const embedHost = () =>
  ({
    capabilities: {
      close: true,
      minimize: false,
      maximize: false,
      alwaysOnTop: false,
    },
    waitForSession: vi.fn(),
    notifyMounted: vi.fn(),
    close: vi.fn(),
    notifySessionExpired: vi.fn(),
  }) satisfies EmbedHostAdapter

afterEach(() => {
  adapters.embedHost = null
  adapters.window = null
})

const slots = () =>
  Array.from(
    document.querySelectorAll('[data-slot^="window-control-"]'),
    (element) => element.getAttribute('data-slot'),
  )

test('a LuCI dialog shows only a close button that closes the dialog', async ({
  onTestFinished,
}) => {
  const host = embedHost()
  adapters.embedHost = host
  const view = await render(
    <PlatformProvider
      platform={{ surface: 'browser', clientOs: 'linux' }}
      bridge="luci"
    >
      <WindowControl />
    </PlatformProvider>,
  )
  onTestFinished(() => view.unmount())

  expect(
    document.querySelectorAll('[data-slot="window-control"]'),
  ).toHaveLength(1)
  expect(slots()).toEqual(['window-control-close-button'])
  expect(
    document
      .querySelector('[data-slot="window-control"]')
      ?.hasAttribute('data-tauri-drag-region'),
  ).toBe(false)

  await page
    .elementLocator(
      document.querySelector('[data-slot="window-control-close-button"]')!,
    )
    .click()

  expect(host.close).toHaveBeenCalledOnce()
})

test('closing waits for beforeClose and an onClose override replaces the dialog close', async ({
  onTestFinished,
}) => {
  const host = embedHost()
  adapters.embedHost = host
  const beforeClose = vi.fn(async () => false)
  const onClose = vi.fn()
  const view = await render(
    <PlatformProvider
      platform={{ surface: 'browser', clientOs: 'linux' }}
      bridge="luci"
    >
      <WindowControl beforeClose={beforeClose} onClose={onClose} />
    </PlatformProvider>,
  )
  onTestFinished(() => view.unmount())
  const close = page.elementLocator(
    document.querySelector('[data-slot="window-control-close-button"]')!,
  )

  await close.click()
  await expect.poll(() => beforeClose.mock.calls.length).toBe(1)
  expect(onClose).not.toHaveBeenCalled()

  beforeClose.mockResolvedValue(true)
  await close.click()

  await expect.poll(() => onClose.mock.calls.length).toBe(1)
  expect(host.close).not.toHaveBeenCalled()
})

test('a page header hands its close to the dialog route instead of the host', async ({
  onTestFinished,
}) => {
  const host = embedHost()
  adapters.embedHost = host
  const onClose = vi.fn()
  const view = await render(
    <PlatformProvider
      platform={{ surface: 'browser', clientOs: 'linux' }}
      bridge="luci"
    >
      <DefaultHeader onClose={onClose}>Editor</DefaultHeader>
    </PlatformProvider>,
  )
  onTestFinished(() => view.unmount())

  await page
    .elementLocator(
      document.querySelector('[data-slot="window-control-close-button"]')!,
    )
    .click()

  await expect.poll(() => onClose.mock.calls.length).toBe(1)
  expect(host.close).not.toHaveBeenCalled()
})

test('an ordinary browser tab renders no window control', async ({
  onTestFinished,
}) => {
  const view = await render(
    <PlatformProvider
      platform={{ surface: 'browser', clientOs: 'linux' }}
      bridge="none"
    >
      <WindowControl />
    </PlatformProvider>,
  )
  onTestFinished(() => view.unmount())

  expect(document.querySelector('[data-slot="window-control"]')).toBeNull()
  expect(slots()).toEqual([])
})

test('the Tauri window keeps its four native controls and ignores onClose', async ({
  onTestFinished,
}) => {
  const native = {
    close: vi.fn(),
    isAlwaysOnTop: vi.fn().mockResolvedValue(false),
    setAlwaysOnTop: vi.fn(),
  }
  adapters.window = native as unknown as WindowAdapter
  const onClose = vi.fn()
  const view = await render(
    <PlatformProvider
      platform={{ surface: 'desktop', clientOs: 'linux' }}
      bridge="tauri"
    >
      <WindowControl onClose={onClose} />
    </PlatformProvider>,
  )
  onTestFinished(() => view.unmount())

  expect(slots()).toEqual([
    'window-control-always-on-top-button',
    'window-control-minimize-button',
    'window-control-maximize-button',
    'window-control-close-button',
  ])

  await page
    .elementLocator(
      document.querySelector('[data-slot="window-control-close-button"]')!,
    )
    .click()

  await expect.poll(() => native.close.mock.calls.length).toBe(1)
  expect(onClose).not.toHaveBeenCalled()
})
