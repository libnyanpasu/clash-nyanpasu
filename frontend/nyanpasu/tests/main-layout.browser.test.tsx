import '@/assets/styles/tailwind.css'
import '@nyanpasu/theme/styles/theme.css'
import { beforeEach, expect, test, vi } from 'vitest'
import { render } from 'vitest-browser-react'
import { page } from 'vitest/browser'
import { ToastProvider } from '@nyanpasu/ui/toast'
import {
  ActivityProvider,
  usePublish,
} from '@/components/activity/activity-provider'
import { BlockTaskProvider } from '@/components/providers/block-task-provider'
import { m } from '@/paraglide/messages'
import type { RuntimeInfo } from '@nyanpasu/platform'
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

vi.mock('@/components/usage-notice/first-run-gate', () => ({
  FirstRunGate: ({ children }: { children: React.ReactNode }) => (
    <>{children}</>
  ),
}))

vi.mock('@/components/providers/section-windows-provider', () => ({
  SectionWindowsProvider: ({ children }: { children: React.ReactNode }) => (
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

// The layout renders without a router here, and nothing swipes its pages.
vi.mock('@/components/router/tab-swipe', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/components/router/tab-swipe')>()),
  createTabSwipe: () => ({ attach: () => () => {} }),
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

const renderLayout = (runtime: RuntimeInfo, children?: React.ReactNode) =>
  render(
    <PlatformProvider platform={runtime.platform} bridge={runtime.bridge}>
      <BlockTaskProvider>
        <ToastProvider>
          <ActivityProvider>
            <MainRouteComponent />
            {children}
          </ActivityProvider>
        </ToastProvider>
      </BlockTaskProvider>
    </PlatformProvider>,
  )

const DESKTOP_APP: RuntimeInfo = {
  platform: { surface: 'desktop', clientOs: 'macos' },
  bridge: 'tauri',
}

const MOBILE_APP: RuntimeInfo = {
  platform: { surface: 'mobile', clientOs: 'unknown' },
  bridge: 'tauri',
}

test('the desktop main window has a titlebar and imports deep links', async () => {
  mocks.windowLabel = 'main'

  const view = await renderLayout(DESKTOP_APP)

  expect(view.container.querySelector('[data-slot="app-root"]')).not.toBeNull()
  expect(view.container.querySelector('header')).not.toBeNull()
  expect(mocks.deepLinkImport).toHaveBeenCalled()
})

const OpenActivity = () => {
  const publish = usePublish()

  return (
    <button onClick={() => publish({ type: 'panel', open: true })}>open</button>
  )
}

test('the mobile app has no titlebar or deep-link import and owns the activity drawer', async () => {
  mocks.windowLabel = 'main'

  const view = await renderLayout(MOBILE_APP, <OpenActivity />)

  expect(view.container.querySelector('header')).toBeNull()
  expect(mocks.deepLinkImport).not.toHaveBeenCalled()

  // A notice can open the panel on a page that shows no activity entry.
  await page.getByRole('button', { name: 'open' }).click()
  await expect
    .element(page.getByRole('dialog', { name: m.activity_title() }))
    .toBeVisible()
})
