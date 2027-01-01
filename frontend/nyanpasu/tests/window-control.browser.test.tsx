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
  const setAlwaysOnTop = vi.fn()
  const upsert = vi.fn()
  const window: WindowAdapter = {
    label: () => 'main',
    close,
    show: vi.fn().mockResolvedValue(undefined),
    minimize,
    maximize: vi.fn().mockResolvedValue(undefined),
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
    setAlwaysOnTop,
    upsert,
    window,
  }
})

vi.mock('@nyanpasu/query', () => ({
  useSetting: () => ({ value: false, upsert: native.upsert }),
}))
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

  expect(native.upsert).toHaveBeenCalledWith(true)
  expect(native.setAlwaysOnTop).toHaveBeenCalledWith(true)
  expect(native.minimize).toHaveBeenCalledOnce()
  expect(native.toggleMaximize).toHaveBeenCalledOnce()
  expect(native.close).toHaveBeenCalledOnce()
  expect(onOpenChange).not.toHaveBeenCalled()
  await expect.element(page.getByRole('dialog')).toBeVisible()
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

  expect(native.upsert).toHaveBeenCalledWith(true)
  expect(native.minimize).not.toHaveBeenCalled()
  expect(native.close).not.toHaveBeenCalled()
  expect(onClose).toHaveBeenCalledOnce()
})
