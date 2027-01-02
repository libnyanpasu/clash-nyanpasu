import { useRef } from 'react'
import { beforeEach, expect, onTestFinished, test, vi } from 'vitest'
import { render } from 'vitest-browser-react'
import { page } from 'vitest/browser'
import type { WindowAdapter } from '../src/index'
import {
  Platform,
  PlatformLinux,
  PlatformProvider,
  PlatformWindows,
  useWindowAdapter,
  useWindowLabel,
} from '../src/react'

const mocks = vi.hoisted(() => ({
  isTauri: vi.fn(),
  getCurrentWebviewWindow: vi.fn(),
}))
vi.mock('@tauri-apps/api/core', () => ({ isTauri: mocks.isTauri }))
vi.mock('@tauri-apps/api/webviewWindow', () => ({
  getCurrentWebviewWindow: mocks.getCurrentWebviewWindow,
}))

const platform = { surface: 'desktop', clientOs: 'linux' } as const

beforeEach(() => {
  mocks.isTauri.mockReset()
  mocks.getCurrentWebviewWindow.mockReset()
})

const createWindow = (label: string): WindowAdapter => ({
  label: () => label,
  close: vi.fn().mockResolvedValue(undefined),
  show: vi.fn().mockResolvedValue(undefined),
  minimize: vi.fn().mockResolvedValue(undefined),
  maximize: vi.fn().mockResolvedValue(undefined),
  isAlwaysOnTop: vi.fn().mockResolvedValue(false),
  setAlwaysOnTop: vi.fn().mockResolvedValue(undefined),
  isMaximized: vi.fn().mockResolvedValue(false),
  isFullscreen: vi.fn().mockResolvedValue(false),
  toggleMaximize: vi.fn().mockResolvedValue(undefined),
  isMinimized: vi.fn().mockResolvedValue(false),
  theme: vi.fn().mockResolvedValue(null),
  setTheme: vi.fn().mockResolvedValue(undefined),
  onCloseRequested: vi.fn().mockResolvedValue(() => {}),
  onThemeChanged: vi.fn().mockResolvedValue(() => {}),
})

test('PlatformProvider injects an explicit window adapter and stable context values', async ({
  onTestFinished,
}) => {
  const adapter = createWindow('main')
  const seen: WindowAdapter[] = []
  let firstWindow: WindowAdapter | null = null
  const Probe = () => {
    const window = useWindowAdapter()
    const first = useRef<WindowAdapter | null | undefined>(undefined)
    if (first.current === undefined) first.current = window
    if (window) seen.push(window)
    return (
      <>
        <span>{useWindowLabel() ?? 'none'}</span>
        <span data-testid="stable">{String(first.current === window)}</span>
      </>
    )
  }

  const tree = (value: WindowAdapter | null) => (
    <PlatformProvider platform={platform} bridge="tauri" window={value}>
      <Probe />
    </PlatformProvider>
  )
  const view = await render(tree(adapter))
  onTestFinished(() => view.unmount())

  await expect.element(page.getByText('main')).toBeInTheDocument()
  firstWindow = seen[0]
  await view.rerender(tree(adapter))
  expect(seen.length).toBeGreaterThan(1)
  expect(seen.every((window) => window === adapter)).toBe(true)
  expect(firstWindow).toBe(adapter)
  await expect.element(page.getByTestId('stable')).toHaveTextContent('true')
})

test('unless hides content on the named host and an absent host matches nothing', async ({
  onTestFinished,
}) => {
  const tree = (backendHost?: 'openwrt' | 'generic') => (
    <PlatformProvider
      platform={{ surface: 'browser', clientOs: 'linux', backendHost }}
    >
      <Platform when="openwrt" fallback="not a router">
        router
      </Platform>
      <Platform unless="openwrt" fallback=" without tray">
        {' '}
        with tray
      </Platform>
    </PlatformProvider>
  )
  const view = await render(tree('openwrt'))
  onTestFinished(() => view.unmount())
  expect(view.container.textContent).toBe('router without tray')

  for (const host of ['generic', undefined] as const) {
    await view.rerender(tree(host))
    expect(view.container.textContent).toBe('not a router with tray')
  }
})

test('an explicit null window stays unavailable instead of resolving the bridge', async ({
  onTestFinished,
}) => {
  const Probe = () => (
    <>
      <span>
        {useWindowAdapter() === null ? 'window:null' : 'window:adapter'}
      </span>
      <span>{useWindowLabel() ?? 'label:null'}</span>
    </>
  )
  const view = await render(
    <PlatformProvider platform={platform} bridge="tauri" window={null}>
      <Probe />
    </PlatformProvider>,
  )
  onTestFinished(() => view.unmount())

  await expect.element(page.getByText('window:null')).toBeInTheDocument()
  await expect.element(page.getByText('label:null')).toBeInTheDocument()
  expect(mocks.getCurrentWebviewWindow).not.toHaveBeenCalled()
})

test('omitting the window prop falls back to the platform runtime bridge', async ({
  onTestFinished,
}) => {
  const Probe = () => (
    <>
      <span>
        {useWindowAdapter() === null ? 'window:null' : 'window:adapter'}
      </span>
      <span>{useWindowLabel() ?? 'label:null'}</span>
    </>
  )
  const view = await render(
    <PlatformProvider platform={platform} bridge="none">
      <Probe />
    </PlatformProvider>,
  )
  onTestFinished(() => view.unmount())

  await expect.element(page.getByText('window:null')).toBeInTheDocument()
  await expect.element(page.getByText('label:null')).toBeInTheDocument()
})

test('PlatformProvider resolves a missing window adapter once for the bridge', async ({
  onTestFinished,
}) => {
  mocks.getCurrentWebviewWindow.mockReturnValue({
    label: 'main',
    close: vi.fn(),
    show: vi.fn(),
    minimize: vi.fn(),
    maximize: vi.fn(),
    isAlwaysOnTop: vi.fn(),
    setAlwaysOnTop: vi.fn(),
    isMaximized: vi.fn(),
    isFullscreen: vi.fn(),
    toggleMaximize: vi.fn(),
    isMinimized: vi.fn(),
    theme: vi.fn(),
    setTheme: vi.fn(),
    onThemeChanged: vi.fn(),
  })
  mocks.isTauri.mockReturnValue(true)
  const Probe = () => <span>{useWindowLabel() ?? 'label:null'}</span>
  const tree = () => (
    <PlatformProvider platform={platform} bridge="tauri">
      <Probe />
    </PlatformProvider>
  )
  const view = await render(tree())
  onTestFinished(() => view.unmount())

  await expect.element(page.getByText('main')).toBeInTheDocument()
  expect(mocks.getCurrentWebviewWindow).toHaveBeenCalledOnce()

  await view.rerender(tree())
  expect(mocks.getCurrentWebviewWindow).toHaveBeenCalledOnce()
})

test('window hooks resolve once outside a provider and can be overridden', async ({
  onTestFinished,
}) => {
  const adapter = createWindow('tray-menu')
  const Probe = () => (
    <>
      <span>
        {useWindowAdapter() === null ? 'window:null' : 'window:adapter'}
      </span>
      <span>{useWindowLabel() ?? 'label:null'}</span>
    </>
  )

  const inside = await render(
    <PlatformProvider platform={platform} bridge="none" window={adapter}>
      <Probe />
    </PlatformProvider>,
  )
  onTestFinished(() => inside.unmount())
  await expect.element(page.getByText('tray-menu')).toBeInTheDocument()
  await inside.unmount()

  const outside = await render(<Probe />)
  onTestFinished(() => outside.unmount())
  await expect.element(page.getByText('window:null')).toBeInTheDocument()
})

test('platform gates use injected facts and do not mount excluded children', async ({
  onTestFinished,
}) => {
  const view = await render(
    <PlatformProvider platform={{ surface: 'browser', clientOs: 'windows' }}>
      <PlatformWindows>
        <span>desktop-only</span>
      </PlatformWindows>
      <Platform when={{ surface: 'browser', clientOs: 'windows' }}>
        <span>browser-windows</span>
      </Platform>
    </PlatformProvider>,
  )
  onTestFinished(() => view.unmount())
  await expect.element(page.getByText('browser-windows')).toBeInTheDocument()
  await expect.element(page.getByText('desktop-only')).not.toBeInTheDocument()
})

test.each([
  [{ surface: 'desktop', clientOs: 'linux' }, true],
  [{ surface: 'browser', clientOs: 'linux' }, false],
  [{ surface: 'desktop', clientOs: 'windows' }, false],
] as const)(
  'Linux platform gate mounts children only on a Linux desktop',
  async (platform, visible) => {
    const view = await render(
      <PlatformProvider platform={platform}>
        <PlatformLinux>
          <span>transparent proxy</span>
        </PlatformLinux>
      </PlatformProvider>,
    )
    onTestFinished(() => view.unmount())
    const content = page.getByText('transparent proxy')
    if (visible) {
      await expect.element(content).toBeInTheDocument()
    } else {
      await expect.element(content).not.toBeInTheDocument()
    }
  },
)
