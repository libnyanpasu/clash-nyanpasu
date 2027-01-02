import '@/assets/styles/tailwind.css'
import { expect, test, vi } from 'vitest'
import { render } from 'vitest-browser-react'
import { page } from 'vitest/browser'
import { Modal, ModalContent, ModalTitle } from '@nyanpasu/ui/modal'
import WindowControl from '@/components/window/window-control'
import type { WindowAdapter } from '@nyanpasu/platform'
import { PlatformProvider } from '@nyanpasu/platform/react'

const native = vi.hoisted(() => {
  const minimize = vi.fn()
  const toggleMaximize = vi.fn()
  const close = vi.fn()
  const isAlwaysOnTop = vi.fn().mockResolvedValue(false)
  const setAlwaysOnTop = vi.fn().mockResolvedValue(undefined)
  const window: WindowAdapter = {
    label: () => 'main',
    close,
    show: vi.fn().mockResolvedValue(undefined),
    minimize,
    maximize: vi.fn().mockResolvedValue(undefined),
    isAlwaysOnTop,
    setAlwaysOnTop,
    isMaximized: vi.fn().mockResolvedValue(false),
    isFullscreen: vi.fn().mockResolvedValue(false),
    toggleMaximize,
    isMinimized: vi.fn().mockResolvedValue(false),
    theme: vi.fn().mockResolvedValue(null),
    setTheme: vi.fn().mockResolvedValue(undefined),
    onCloseRequested: vi.fn().mockResolvedValue(() => {}),
    onThemeChanged: vi.fn().mockResolvedValue(() => {}),
  }
  return {
    minimize,
    toggleMaximize,
    close,
    isAlwaysOnTop,
    setAlwaysOnTop,
    window,
  }
})

vi.mock('@/hooks/use-window-maximized', () => ({
  default: () => ({
    isMaximized: false,
    toggleMaximize: native.toggleMaximize,
  }),
}))

test('window controls stay clickable above a modal without dismissing it or stealing focus', async ({
  onTestFinished,
}) => {
  const onOpenChange = vi.fn()
  const view = await render(
    <PlatformProvider
      platform={{ surface: 'desktop', clientOs: 'linux' }}
      bridge="tauri"
      window={native.window}
    >
      <div style={{ transform: 'translateZ(0)', isolation: 'isolate' }}>
        <WindowControl />
      </div>
      <Modal defaultOpen onOpenChange={onOpenChange}>
        <ModalContent>
          <ModalTitle>Editor</ModalTitle>
          <input aria-label="Configuration" />
        </ModalContent>
      </Modal>
    </PlatformProvider>,
  )
  onTestFinished(async () => {
    await view.unmount()
    vi.clearAllMocks()
  })

  const input = page.getByRole('textbox', { name: 'Configuration' })
  await input.click()

  for (const action of ['always-on-top', 'minimize', 'maximize', 'close']) {
    const button = document.querySelector<HTMLButtonElement>(
      `[data-slot="window-control-${action}-button"]`,
    )!
    const rect = button.getBoundingClientRect()
    expect(
      button.contains(
        document.elementFromPoint(
          rect.left + rect.width / 2,
          rect.top + rect.height / 2,
        ),
      ),
    ).toBe(true)
    await page.elementLocator(button).click()
    expect(document.activeElement).toBe(input.element())
  }

  expect(native.isAlwaysOnTop).toHaveBeenCalledOnce()
  expect(native.setAlwaysOnTop).toHaveBeenCalledWith(true)
  expect(native.minimize).toHaveBeenCalledOnce()
  expect(native.toggleMaximize).toHaveBeenCalledOnce()
  expect(native.close).toHaveBeenCalledOnce()
  expect(onOpenChange).not.toHaveBeenCalled()
  await expect.element(page.getByRole('dialog')).toBeVisible()
})

test('tracks always-on-top state independently per window and keeps the icon on failure', async ({
  onTestFinished,
}) => {
  const makeWindow = (label: string, initial: boolean): WindowAdapter => {
    let state = initial
    return {
      label: () => label,
      close: vi.fn().mockResolvedValue(undefined),
      show: vi.fn().mockResolvedValue(undefined),
      minimize: vi.fn().mockResolvedValue(undefined),
      maximize: vi.fn().mockResolvedValue(undefined),
      isAlwaysOnTop: vi.fn(async () => state),
      setAlwaysOnTop: vi.fn(async (value: boolean) => {
        state = value
      }),
      isMaximized: vi.fn().mockResolvedValue(false),
      isFullscreen: vi.fn().mockResolvedValue(false),
      toggleMaximize: vi.fn().mockResolvedValue(undefined),
      isMinimized: vi.fn().mockResolvedValue(false),
      theme: vi.fn().mockResolvedValue(null),
      setTheme: vi.fn().mockResolvedValue(undefined),
      onThemeChanged: vi.fn().mockResolvedValue(() => {}),
    }
  }
  const mainWindow = makeWindow('main', false)
  const editorWindow = makeWindow('editor-1', false)
  const view = await render(
    <>
      <div data-testid="main-controls">
        <PlatformProvider
          platform={{ surface: 'desktop', clientOs: 'windows' }}
          bridge="tauri"
          window={mainWindow}
        >
          <WindowControl />
        </PlatformProvider>
      </div>
      <div data-testid="editor-controls">
        <PlatformProvider
          platform={{ surface: 'desktop', clientOs: 'windows' }}
          bridge="tauri"
          window={editorWindow}
        >
          <WindowControl />
        </PlatformProvider>
      </div>
    </>,
  )
  onTestFinished(async () => {
    await view.unmount()
    vi.clearAllMocks()
  })

  const pins = Array.from(
    document.querySelectorAll<HTMLButtonElement>(
      '[data-slot="window-control-always-on-top-button"]',
    ),
  )
  expect(pins).toHaveLength(2)
  const [mainPin, editorPin] = pins
  await expect.poll(() => mainPin.getAttribute('aria-pressed')).toBe('false')
  await expect.poll(() => editorPin.getAttribute('aria-pressed')).toBe('false')

  // Both portals default to fixed top-right; offset the first so Playwright
  // clicks each button through real hit-testing.
  mainPin.closest<HTMLElement>('[data-slot="window-control"]')!.style.right =
    '200px'
  await page.elementLocator(mainPin).click()
  await expect.poll(() => mainPin.getAttribute('aria-pressed')).toBe('true')
  expect(editorPin.getAttribute('aria-pressed')).toBe('false')
  expect(mainWindow.setAlwaysOnTop).toHaveBeenCalledWith(true)
  expect(editorWindow.setAlwaysOnTop).not.toHaveBeenCalled()

  await page.elementLocator(editorPin).click()
  await expect.poll(() => editorPin.getAttribute('aria-pressed')).toBe('true')
  expect(mainPin.getAttribute('aria-pressed')).toBe('true')
  expect(editorWindow.setAlwaysOnTop).toHaveBeenCalledWith(true)

  vi.mocked(mainWindow.setAlwaysOnTop).mockRejectedValueOnce(
    new Error('denied'),
  )
  await page.elementLocator(mainPin).click()
  await expect.poll(() => mainWindow.setAlwaysOnTop).toHaveBeenCalledTimes(2)
  expect(mainPin.getAttribute('aria-pressed')).toBe('true')
})

test('window controls work safely on a simulated desktop surface without a native bridge', async ({
  onTestFinished,
}) => {
  const onClose = vi.fn()
  const view = await render(
    <PlatformProvider
      platform={{ surface: 'desktop', clientOs: 'windows' }}
      bridge="none"
      window={null}
    >
      <WindowControl onClose={onClose} />
    </PlatformProvider>,
  )
  onTestFinished(async () => {
    await view.unmount()
    vi.clearAllMocks()
  })

  for (const action of ['always-on-top', 'minimize', 'maximize', 'close']) {
    const button = document.querySelector<HTMLButtonElement>(
      `[data-slot="window-control-${action}-button"]`,
    )!
    await page.elementLocator(button).click()
  }

  expect(native.isAlwaysOnTop).not.toHaveBeenCalled()
  expect(native.setAlwaysOnTop).not.toHaveBeenCalled()
  expect(native.minimize).not.toHaveBeenCalled()
  expect(native.close).not.toHaveBeenCalled()
  expect(onClose).toHaveBeenCalledOnce()
})
