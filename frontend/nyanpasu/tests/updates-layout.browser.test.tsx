import { expect, test, vi } from 'vitest'
import { render } from 'vitest-browser-react'
import { ScrollArea } from '@nyanpasu/ui/scroll-area'
import { TooltipProvider } from '@nyanpasu/ui/tooltip'
import { m } from '@/paraglide/messages'
import type { AppUpdateSnapshot } from '@nyanpasu/rpc/types'
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from '@tanstack/react-router'
import HeaderMenu from '../src/pages/(main)/_modules/header-menu'
import { Route } from '../src/pages/(main)/main/settings/about/updates/index'
import { AllPermissions } from './all-permissions'

const backend = vi.hoisted(() => ({
  phase: 'downloading',
  snapshot: {
    revision: 1,
    phase: 'downloading',
    core_compatibility: null,
    release: { version: '2.1.0', date: null, body: null },
    downloaded: 32 * 1024 * 1024,
    total: 128 * 1024 * 1024,
    speed: 2 * 1024 * 1024,
    source: 'github',
    error: null,
    last_checked_at: '2026-10-03T12:00:00Z',
    supported: true,
    endpoints: [],
  } as AppUpdateSnapshot,
  check: vi.fn(),
  download: vi.fn(),
  cancelDownload: vi.fn(),
  install: vi.fn(),
  discardPackage: vi.fn(),
  upsert: vi.fn(),
}))

vi.mock('@/components/providers/nyanpasu-update-provider', () => ({
  useNyanpasuUpdate: () => ({
    snapshot: { ...backend.snapshot, phase: backend.phase },
    currentVersion: '2.0.0',
    hasNewVersion: Boolean(backend.snapshot.release),
    isReady: backend.phase === 'ready',
    isDesktop: true,
    isBusy: [
      'checking',
      'downloading',
      'cancelling',
      'verifying',
      'installing',
    ].includes(backend.phase),
    isLoading: false,
    isPending: false,
    check: backend.check,
    download: backend.download,
    cancelDownload: backend.cancelDownload,
    install: backend.install,
    discardPackage: backend.discardPackage,
  }),
}))
vi.mock('../src/pages/(main)/_modules/header-file-action', () => ({
  default: () => null,
}))
vi.mock('../src/pages/(main)/_modules/header-settings-action', () => ({
  default: () => null,
}))
vi.mock('../src/pages/(main)/_modules/header-help-action', () => ({
  default: () => null,
}))
vi.mock('@nyanpasu/query', () => ({
  useSetting: (key: string) => ({
    value:
      key === 'update_sources'
        ? ['nyanpasu', 'github']
        : key === 'enable_auto_check_update',
    isPending: false,
    upsert: backend.upsert,
    refetch: vi.fn(),
  }),
  useReleaseChannel: () => ({
    query: { data: { current: 'stable', installed: 'stable' } },
    mutation: { mutateAsync: vi.fn(), isPending: false },
  }),
  useAppUpdateChangelog: () => ({ isPending: true }),
}))
vi.mock('@/utils', () => ({ formatError: String }))
vi.mock('@/utils/notification', () => ({ message: vi.fn() }))
vi.mock('@/services/rpc', () => ({ commands: { openThat: vi.fn() } }))
vi.mock('@tauri-apps/api/core', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tauri-apps/api/core')>()),
  isTauri: () => true,
}))

const UpdatesPage = Route.options.component ?? (() => null)
const rootRoute = createRootRoute({
  component: () => (
    <>
      <HeaderMenu />
      <Outlet />
    </>
  ),
})

const updatesRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/main/settings/about/updates',
  component: UpdatesPage,
})
const settingsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/main/settings',
  component: () => null,
})
const router = createRouter({
  routeTree: rootRoute.addChildren([updatesRoute, settingsRoute]),
  history: createMemoryHistory({
    initialEntries: ['/main/settings/about/updates?action=need-update'],
  }),
})

test('Updates page exposes the two-column sections and navigates cleanly without opening an error dialog', async ({
  onTestFinished,
}) => {
  const view = await render(
    <TooltipProvider>
      <ScrollArea className="h-screen w-full">
        <RouterProvider router={router} />
      </ScrollArea>
    </TooltipProvider>,

    { wrapper: AllPermissions },
  )
  onTestFinished(async () => {
    await view.unmount()
  })

  await expect.element(view.getByRole('dialog')).not.toBeInTheDocument()

  const layout = view.container.querySelector<HTMLElement>(
    '[data-slot="updates-layout"]',
  )
  expect(layout).not.toBeNull()
  expect(
    view.container.querySelectorAll(
      '[data-slot^="about-"][data-slot$="-card"]',
    ),
  ).toHaveLength(0)
  for (const oldSlot of [
    'about-update-card',
    'about-update-controls',
    'about-update-preferences-card',
    'about-package-source-card',
    'about-release-channel-card',
    'about-update-endpoints-card',
    'updates-masonry',
  ]) {
    expect(view.container.querySelector(`[data-slot="${oldSlot}"]`)).toBeNull()
  }

  const statusColumn = view.container.querySelector<HTMLElement>(
    '[data-slot="updates-status-column"]',
  )
  const settingsColumn = view.container.querySelector<HTMLElement>(
    '[data-slot="updates-settings-column"]',
  )
  expect(statusColumn).not.toBeNull()
  expect(settingsColumn).not.toBeNull()
  expect(
    [...statusColumn!.children].map((child) => child.getAttribute('data-slot')),
  ).toEqual(['about-update-hero', 'about-update-changelog-section'])
  expect(
    [...settingsColumn!.children].map((child) =>
      child.getAttribute('data-slot'),
    ),
  ).toEqual([
    'about-release-channel-preference',
    'about-update-preferences-section',
    'about-package-source-section',
  ])

  const hero = statusColumn!.querySelector<HTMLElement>(
    '[data-slot="about-update-hero"]',
  )
  expect(hero?.getAttribute('data-phase')).toBe('downloading')
  expect(
    hero?.querySelector('[data-slot="about-update-status"]'),
  ).not.toBeNull()
  expect(
    hero?.querySelector('[data-slot="about-update-progress"]'),
  ).not.toBeNull()

  backend.phase = 'ready'
  backend.snapshot = {
    ...backend.snapshot,
    revision: backend.snapshot.revision + 1,
    phase: 'ready',
    downloaded: 128 * 1024 * 1024,
    total: 128 * 1024 * 1024,
  }
  await view.rerender(
    <TooltipProvider>
      <ScrollArea className="h-screen w-full">
        <RouterProvider router={router} key="ready" />
      </ScrollArea>
    </TooltipProvider>,
  )
  expect(
    view.container.querySelector('[data-slot="updates-layout"]'),
  ).not.toBeNull()
  expect(
    view.container.querySelector(
      '[data-slot="about-update-changelog-section"]',
    ),
  ).not.toBeNull()
  expect(
    view.container
      .querySelector('[data-slot="about-update-hero"]')
      ?.getAttribute('data-phase'),
  ).toBe('ready')

  await router.navigate({ to: '/main/settings' })
  await view
    .getByRole('link', { name: m.settings_about_update_ready_header() })
    .click()
  expect(router.state.location.pathname).toBe('/main/settings/about/updates')
  expect(router.state.location.search).toEqual({})
  await expect.element(view.getByRole('dialog')).not.toBeInTheDocument()

  backend.phase = 'failed'
  backend.snapshot = {
    ...backend.snapshot,
    phase: 'failed',
    core_compatibility: 'too_old',
    error: 'internal details',
  }
  await view.rerender(
    <TooltipProvider>
      <ScrollArea className="h-screen w-full">
        <RouterProvider router={router} key="blocked" />
      </ScrollArea>
    </TooltipProvider>,
  )
  const repairLink = view.getByRole('link', {
    name: m.settings_clash_core_manager_repair(),
  })
  await expect
    .element(repairLink)
    .toHaveAttribute('href', '/main/settings/clash/core-manager#core-repair')
  await expect
    .element(view.getByText(m.error_runtime_core_too_old()))
    .toBeVisible()
  expect(view.container.textContent).not.toContain('internal details')
  const checkAgainButton = view.getByRole('button', {
    name: m.settings_about_update_check_again(),
  })
  // Repair core is promoted to the primary flat CTA alongside an equal-height tonal recheck button.
  expect(repairLink.element().className).toContain('bg-primary')
  expect(checkAgainButton.element().className).toContain(
    'bg-secondary-container',
  )
  await checkAgainButton.click()
  expect(backend.check).toHaveBeenCalled()
  expect(backend.download).not.toHaveBeenCalled()
})
