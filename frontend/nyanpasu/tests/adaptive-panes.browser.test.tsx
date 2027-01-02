import '@/assets/styles/tailwind.css'
import '@nyanpasu/theme/styles/theme.css'
import type { PropsWithChildren } from 'react'
import { expect, test, vi } from 'vitest'
import { render } from 'vitest-browser-react'
import { page } from 'vitest/browser'
import { BackButton, PageTitle } from '@/components/page-title'
import { m } from '@/paraglide/messages'
import type { PlatformInfo } from '@nyanpasu/platform'
import { PlatformProvider } from '@nyanpasu/platform/react'
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from '@tanstack/react-router'
import { MobileNavbarDock } from '../src/pages/(main)/_modules/navbar'
import { Route as MoreRoute } from '../src/pages/(main)/main/more'
import { Route as ProfilesRoute } from '../src/pages/(main)/main/profiles/route'
import { Route as ProxiesIndexRoute } from '../src/pages/(main)/main/proxies'
import { Route as ProxiesRoute } from '../src/pages/(main)/main/proxies/route'
import { Route as SettingsIndexRoute } from '../src/pages/(main)/main/settings'
import { Route as SettingsRoute } from '../src/pages/(main)/main/settings/route'
import { Route as SyncRoute } from '../src/pages/(main)/main/settings/sync'
import { Route as SyncLayout } from '../src/pages/(main)/main/settings/sync/route'
import { AllPermissions } from './all-permissions'

vi.mock('@nyanpasu/query', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@nyanpasu/query')>()),
  // Route transitions freeze the connection frames, which these pages lack.
  ClashConnectionDetailsFreezeBoundary: ({ children }: PropsWithChildren) =>
    children,
  useClashProxies: () => ({
    proxies: { data: { groups: [{ name: 'Proxy' }] } },
  }),
  useSync: () => ({ settings: {}, status: {} }),
}))

vi.mock('@/assets/image/logo.svg?react', () => ({ default: () => null }))

const desktop: PlatformInfo = { surface: 'desktop', clientOs: 'windows' }

const renderAt = async (width: number, path: string) => {
  await page.viewport(width, 800)

  const root = createRootRoute({
    component: () => (
      <div className="flex h-dvh flex-col">
        <Outlet />
        <MobileNavbarDock />
      </div>
    ),
  })
  const settings = createRoute({
    getParentRoute: () => root,
    path: '/main/settings',
    component: SettingsRoute.options.component,
    staticData: SettingsRoute.options.staticData,
  })
  const settingsIndex = createRoute({
    getParentRoute: () => settings,
    path: '/',
    component: SettingsIndexRoute.options.component,
    staticData: SettingsIndexRoute.options.staticData,
  })
  const settingsPage = createRoute({
    getParentRoute: () => settings,
    path: 'system/proxy',
    component: () => <PageTitle />,
    staticData: { crumb: { title: () => 'System proxy' } },
  })
  const settingsDetail = createRoute({
    getParentRoute: () => settingsPage,
    path: 'detail',
    component: () => <BackButton />,
    staticData: { crumb: { title: () => 'Detail' } },
  })
  const sync = createRoute({
    getParentRoute: () => settings,
    path: 'sync',
    component: SyncRoute.options.component,
    staticData: SyncLayout.options.staticData,
  })
  const profiles = createRoute({
    getParentRoute: () => root,
    path: '/main/profiles',
    component: Outlet,
    staticData: ProfilesRoute.options.staticData,
  })
  const profilesTool = createRoute({
    getParentRoute: () => profiles,
    path: 'global',
    // Like the real tool pages, it declares no crumb.
    component: () => <BackButton to="/main/profiles" />,
  })
  const proxies = createRoute({
    getParentRoute: () => root,
    path: '/main/proxies',
    component: Outlet,
    validateSearch: ProxiesRoute.options.validateSearch,
    staticData: ProxiesRoute.options.staticData,
  })
  const proxiesIndex = createRoute({
    getParentRoute: () => proxies,
    path: '/',
    component: ProxiesIndexRoute.options.component,
  })
  const group = createRoute({
    getParentRoute: () => proxies,
    path: 'group/$name',
  })
  const connections = createRoute({
    getParentRoute: () => root,
    path: '/main/connections',
    component: Outlet,
    staticData: { crumb: { title: () => 'Connections', hub: true } },
  })
  const connectionsList = createRoute({
    getParentRoute: () => connections,
    path: 'list',
    component: () => <BackButton />,
    staticData: { crumb: { title: () => 'All' } },
  })
  const more = createRoute({
    getParentRoute: () => root,
    path: '/main/more',
    component: MoreRoute.options.component,
    staticData: MoreRoute.options.staticData,
  })
  const router = createRouter({
    routeTree: root.addChildren([
      settings.addChildren([
        settingsIndex,
        sync,
        settingsPage.addChildren([settingsDetail]),
      ]),
      profiles.addChildren([profilesTool]),
      proxies.addChildren([proxiesIndex, group]),
      connections.addChildren([connectionsList]),
      more,
    ]),
    history: createMemoryHistory({ initialEntries: [path] }),
  })

  const view = await render(
    <PlatformProvider platform={desktop}>
      <RouterProvider router={router} />
    </PlatformProvider>,
    { wrapper: AllPermissions },
  )

  const find = (selector: string) =>
    view.container.querySelector<HTMLElement>(selector)

  return {
    view,
    router,
    find,
    isDockHidden: () =>
      find('[data-slot="app-navbar-mobile"]')?.hasAttribute('data-hidden'),
    backLink: (to: () => string) =>
      find(
        `a[aria-label="${m.navigation_return_to({ page: to() })}"]:not([data-slot="app-navbar-mobile"] a)`,
      ),
  }
}

test.each([
  [599, '/main/settings', false],
  [600, '/main/settings/system/proxy', true],
  [899, '/main/settings/system/proxy', true],
  [900, '/main/settings', false],
])(
  'at %ipx the settings hub opens %s',
  async (width, pathname, hasBothPanes) => {
    const { view, router, find } = await renderAt(width, '/main/settings')

    await expect.poll(() => router.state.location.pathname).toBe(pathname)
    await expect
      .poll(
        () =>
          view.container.querySelectorAll(
            '[data-slot="settings-sidebar-scroll-area"]',
          ).length,
      )
      .toBe(1)

    if (hasBothPanes) {
      const list = find('[data-slot="settings-sidebar-scroll-area"]')!
      const content = find('[data-slot="settings-content-scroll-area"]')!

      await expect
        .poll(() => list.getBoundingClientRect().width)
        .toBeLessThan(289)
      expect(list.getBoundingClientRect().width).toBeGreaterThanOrEqual(232)
      expect(content.getBoundingClientRect().right).toBeLessThanOrEqual(width)
    }

    await view.unmount()
  },
)

test.each([
  [599, true],
  [600, false],
  [899, false],
])(
  'at %ipx a page of the settings hub is a subpage: %s',
  async (width, isSubpage) => {
    const { view, isDockHidden, backLink } = await renderAt(
      width,
      '/main/settings/system/proxy',
    )

    await expect.poll(isDockHidden).toBe(isSubpage)
    await expect
      .poll(() => Boolean(backLink(m.navbar_label_settings)))
      .toBe(isSubpage)

    await view.unmount()
  },
)

test.each([360, 600, 1200])(
  'at %ipx the sync Beta badge fits the navigation row and page bar',
  async (width) => {
    const compact = width < 600
    const { view, router, find } = await renderAt(
      width,
      compact ? '/main/settings' : '/main/settings/sync',
    )

    const badge = '[data-slot="feature-beta-badge"]'
    const checkBadge = async (element: HTMLElement, container: Element) => {
      expect(element).toBeVisible()
      expect(element).toHaveTextContent(m.common_feature_beta())
      expect(element.scrollWidth).toBeLessThanOrEqual(element.clientWidth)
      // On compact screens the new page slides in from the right.
      await expect
        .poll(() => element.getBoundingClientRect().right)
        .toBeLessThanOrEqual(width)

      const rect = element.getBoundingClientRect()
      const bounds = container.getBoundingClientRect()
      expect(rect.left).toBeGreaterThanOrEqual(Math.max(0, bounds.left))
      expect(rect.right).toBeLessThanOrEqual(bounds.right)
      expect(rect.top).toBeGreaterThanOrEqual(Math.max(0, bounds.top))
      expect(rect.bottom).toBeLessThanOrEqual(
        Math.min(innerHeight, bounds.bottom),
      )
    }

    const link = view.getByRole('link', {
      name: m.settings_label_sync_description(),
      exact: false,
    })
    await expect.element(link).toBeVisible()
    const row = link.element()
    row.scrollIntoView({ block: 'center', behavior: 'instant' })
    const trailing = row.querySelector<HTMLElement>(
      `[data-slot="navigation-list-item-trailing"] ${badge}`,
    )!
    await checkBadge(trailing, row)

    if (compact) {
      await router.navigate({ to: '/main/settings/sync' })
    } else {
      expect(row).toHaveAttribute('aria-current', 'page')
      expect(getComputedStyle(trailing).boxShadow).toContain('inset')
    }

    const bar = '[data-slot="page-title"]'
    await expect.poll(() => find(`${bar} ${badge}`)).not.toBeNull()
    const action = find(`${bar} ${badge}`)!
    expect(action.closest('h1')).toBeNull()
    await checkBadge(action, action.closest(bar)!)

    await view.unmount()
  },
)

test('a deeper page and a hub without a sidebar keep the way back at 600px', async () => {
  const deeper = await renderAt(600, '/main/settings/system/proxy/detail')

  await expect.poll(deeper.isDockHidden).toBe(true)
  expect(deeper.backLink(() => 'System proxy')).not.toBeNull()
  await deeper.view.unmount()

  const connections = await renderAt(600, '/main/connections/list')

  await expect.poll(connections.isDockHidden).toBe(true)
  expect(connections.backLink(() => 'Connections')).not.toBeNull()
  await connections.view.unmount()
})

test.each([
  [599, true],
  [600, false],
])('at %ipx a way back to the profiles hub shows: %s', async (width, shows) => {
  const { view, find } = await renderAt(width, '/main/profiles/global')

  await expect.poll(() => Boolean(find('a[href="/main/profiles"]'))).toBe(shows)

  await view.unmount()
})

test.each([
  [599, '/main/proxies'],
  [600, '/main/proxies/group/Proxy'],
  [899, '/main/proxies/group/Proxy'],
  [900, '/main/proxies'],
])('at %ipx the proxies hub opens %s', async (width, pathname) => {
  const { view, router } = await renderAt(width, '/main/proxies')

  await expect.poll(() => router.state.location.pathname).toBe(pathname)

  await view.unmount()
})

test.each([
  [599, false],
  [600, true],
])('at %ipx the more page is a card grid: %s', async (width, isGrid) => {
  const { view, find } = await renderAt(width, '/main/more')

  await expect
    .element(view.getByRole('navigation', { name: m.more_navigation() }))
    .toBeVisible()
  expect(Boolean(find('[data-slot="more-card-grid"]'))).toBe(isGrid)

  await view.unmount()
})

test.each([599, 600, 899, 900])(
  'at %ipx the settings rows keep their description',
  async (width) => {
    const { view } = await renderAt(width, '/main/settings')

    await expect
      .poll(
        () =>
          view.container.querySelector(
            '[data-slot="settings-sidebar-scroll-area"]',
          )?.textContent,
      )
      .toContain(m.settings_label_proxy_description())
    expect(
      view.container.querySelector(
        '[data-slot="settings-sidebar-scroll-area"] h1',
      ) !== null,
    ).toBe(width < 600)

    await view.unmount()
  },
)
