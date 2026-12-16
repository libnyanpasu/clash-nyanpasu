import '@/assets/styles/tailwind.css'
import '@nyanpasu/theme/styles/theme.css'
import { afterEach, expect, test, vi } from 'vitest'
import { render } from 'vitest-browser-react'
import { page, userEvent } from 'vitest/browser'
import ContextMenuProvider from '@/components/providers/context-menu-provider'
import { Route } from '@/pages/(main)/route'
import { m } from '@/paraglide/messages'
import { PlatformProvider } from '@nyanpasu/platform/react'
import { QueryClient } from '@tanstack/react-query'
import { clearMocks, mockIPC, mockWindows } from '@tauri-apps/api/mocks'
import { TestQueryProvider } from './query-provider'

const deepLinks = vi.hoisted(() => {
  const stop = vi.fn()
  return { listen: vi.fn(async () => stop), stop }
})

vi.mock('@/services/rpc', () => ({
  commands: { takePendingDeepLinks: async () => [] },
  events: { schemeRequestReceivedEvent: { listen: deepLinks.listen } },
}))
vi.mock('@/components/profile-import/import-url-provider', () => ({
  useImportUrl: () => vi.fn(),
}))
vi.mock('@/components/window/system-titlebar', () => ({
  DefaultHeader: () => null,
  MacOSHeader: () => null,
}))
vi.mock('@/pages/(main)/_modules/header', () => ({ default: () => null }))
vi.mock('@/pages/(main)/_modules/navbar', () => ({
  DefaultNavbar: () => null,
  MobileNavbarDock: () => null,
}))
vi.mock('@/components/router/animated-outlet', () => ({
  AnimatedOutletPreset: () => <main>Main content</main>,
}))

afterEach(() => {
  clearMocks()
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

test('a Fragment cannot receive the context menu trigger props', async () => {
  await expect(
    render(
      <ContextMenuProvider>
        <>
          <div />
          <div />
        </>
      </ContextMenuProvider>,
    ),
  ).rejects.toThrow('ContextMenuProvider expects a single non-Fragment element')
})

test.for(['desktop', 'browser'] as const)(
  'the %s main layout keeps the context menu on the app root',
  async (surface, { onTestFinished }) => {
    const desktop = surface === 'desktop'
    let required = true
    if (desktop) {
      vi.stubGlobal('isTauri', true)
      mockWindows('main')
      mockIPC(
        (command, args) => {
          expect(command).toBe('call_rpc')
          const { method } = args as { method: string }
          if (method === 'get_usage_notice_required') return required
          if (method === 'get_app_update_state') return { revision: 1 }
          throw new Error(`Unexpected RPC ${method}`)
        },
        { shouldMockEvents: true },
      )
    }

    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    onTestFinished(() => client.clear())
    const MainRoute = Route.options.component!
    const view = await render(
      <PlatformProvider
        platform={{ surface, clientOs: 'windows' }}
        bridge={desktop ? 'tauri' : 'none'}
      >
        <TestQueryProvider client={client}>
          <MainRoute />
        </TestQueryProvider>
      </PlatformProvider>,
    )

    // The browser gate lives above this route, in __root.
    if (desktop) {
      await expect
        .element(page.getByText(m.first_run_gate_browser()))
        .toBeVisible()
      expect(deepLinks.listen).not.toHaveBeenCalled()
      required = false
      await client.invalidateQueries()
    }

    const content = page.getByText('Main content')
    await expect.element(content).toBeVisible()
    const root = content.element().closest('[data-slot="app-root"]')
    await userEvent.click(content, { button: 'right' })
    await expect.element(page.getByRole('menu')).toBeVisible()
    expect(root).toHaveAttribute('data-state', 'open')
    await userEvent.keyboard('{Escape}')
    await expect.element(page.getByRole('menu')).not.toBeInTheDocument()
    expect(root).toHaveAttribute('data-state', 'closed')

    expect(deepLinks.listen).toHaveBeenCalledTimes(desktop ? 1 : 0)
    expect(deepLinks.stop).not.toHaveBeenCalled()
    await view.unmount()
    expect(deepLinks.stop).toHaveBeenCalledTimes(desktop ? 1 : 0)
  },
)
