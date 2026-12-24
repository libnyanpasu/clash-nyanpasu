import '@/assets/styles/tailwind.css'
import '@nyanpasu/theme/styles/theme.css'
import { beforeEach, expect, test, vi } from 'vitest'
import { render } from 'vitest-browser-react'
import { ToastProvider } from '@nyanpasu/ui/toast'
import { ActivityProvider } from '@/components/activity/activity-provider'
import { BlockTaskProvider } from '@/components/providers/block-task-provider'
import { PlatformProvider } from '@nyanpasu/platform/react'
import { Route as MainRoute } from '../src/pages/(main)/route'

const mocks = vi.hoisted(() => ({
  windowLabel: null as string | null,
  deepLinkImport: vi.fn(),
}))

vi.mock('@nyanpasu/platform', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@nyanpasu/platform')>()
  return {
    ...actual,
    createWindowAdapter: () =>
      mocks.windowLabel ? { label: () => mocks.windowLabel } : null,
  }
})

vi.mock('@/components/auth/capabilities', () => ({
  useCapabilities: () => ({ hasPermissions: () => false }),
}))

vi.mock('@/components/activity/activity-hydrator', () => ({
  ActivityHydrator: ({ children }: { children: React.ReactNode }) => (
    <>{children}</>
  ),
}))

vi.mock('@/hooks/use-deep-link-import', () => ({
  useDeepLinkImport: () => mocks.deepLinkImport(),
}))

vi.mock('@/components/providers/nyanpasu-update-provider', () => ({
  default: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}))

vi.mock('@/components/router/animated-outlet', () => ({
  AnimatedOutletPreset: () => <div data-testid="outlet" />,
}))

vi.mock('@/pages/(main)/_modules/header', () => ({
  default: () => <header data-testid="header" />,
}))

vi.mock('@/pages/(main)/_modules/navbar', () => ({
  DefaultNavbar: () => <nav data-testid="navbar" />,
  MobileNavbarDock: () => <nav data-testid="mobile-navbar" />,
}))

const MainRouteComponent = MainRoute.options.component!

beforeEach(() => {
  mocks.windowLabel = null
  mocks.deepLinkImport.mockReset()
})

test('main layout mounts without slotting errors when DeepLinkImport is absent', async () => {
  const view = await render(
    <PlatformProvider
      platform={{ surface: 'browser', clientOs: 'macos' }}
      bridge="none"
    >
      <BlockTaskProvider>
        <ToastProvider>
          <ActivityProvider>
            <MainRouteComponent />
          </ActivityProvider>
        </ToastProvider>
      </BlockTaskProvider>
    </PlatformProvider>,
  )

  expect(view.container.querySelector('[data-slot="app-root"]')).not.toBeNull()
  expect(mocks.deepLinkImport).not.toHaveBeenCalled()
})

test('main layout mounts without slotting errors and enables DeepLinkImport in the main window', async () => {
  mocks.windowLabel = 'main'

  const view = await render(
    <PlatformProvider
      platform={{ surface: 'browser', clientOs: 'macos' }}
      bridge="none"
    >
      <BlockTaskProvider>
        <ToastProvider>
          <ActivityProvider>
            <MainRouteComponent />
          </ActivityProvider>
        </ToastProvider>
      </BlockTaskProvider>
    </PlatformProvider>,
  )

  expect(view.container.querySelector('[data-slot="app-root"]')).not.toBeNull()
  expect(mocks.deepLinkImport).toHaveBeenCalled()
})
