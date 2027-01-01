// Tailwind's flex/sr-only utilities keep the badge and sr-only label
// space-separated in the accessible name, and h-dvh sizes the scroll viewport.
import '@/assets/styles/tailwind.css'
import '@nyanpasu/theme/styles/theme.css'
import type { ReactNode } from 'react'
import { expect, test, vi } from 'vitest'
import { render } from 'vitest-browser-react'
import { page, userEvent } from 'vitest/browser'
import { TooltipProvider } from '@nyanpasu/ui/tooltip'
import { m } from '@/paraglide/messages'
import type { ClashRule } from '@nyanpasu/rpc/types'
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from '@tanstack/react-router'
import { Route as RulesIndexRoute } from '../src/pages/(main)/main/rules/index'
import { Route as RulesListRoute } from '../src/pages/(main)/main/rules/list/index'
import { Route as RulesRoute } from '../src/pages/(main)/main/rules/route'

const backend = vi.hoisted(() => ({
  rules: [] as ClashRule[],
  failed: false,
  retry: vi.fn(),
}))

vi.mock('@nyanpasu/query', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@nyanpasu/query')>()),
  useClashRules: () => ({
    data: backend.failed ? undefined : { rules: backend.rules },
    isError: backend.failed,
    refetch: backend.retry,
  }),
  useClashProxies: () => ({ proxies: { data: { groups: [] } } }),
  useProxyGroupIcons: () => ({}),
  useCurrentProfileUid: () => 'profile',
  useCachedIcon: () => undefined,
  useTrayIcon: () => undefined,
  useWidgetIcon: () => undefined,
  useClashConnectionDetails: () => ({ data: null, isLoading: false }),
  ClashConnectionDetailsFreezeBoundary: ({
    children,
  }: {
    frozen: boolean
    children: ReactNode
  }) => children,
  ClashWSFreezeBoundary: ({
    children,
  }: {
    frozen: boolean
    children: ReactNode
  }) => children,
}))

vi.mock('../src/pages/(main)/main/rules/list/_modules/use-rule-stats', () => ({
  useRuleStats: (rules: ClashRule[]) => ({
    live: new Map(
      rules.map((rule, index) => [
        `${rule.type},${rule.payload}`,
        {
          connections: index + 1,
          downloadSpeed: 0,
          uploadSpeed: 0,
        },
      ]),
    ),
    totals: undefined,
  }),
}))

const rootRoute = createRootRoute({
  component: () => (
    <div className="flex h-dvh w-dvw flex-col">
      <Outlet />
    </div>
  ),
})

const rulesRoute = RulesRoute.update({
  id: '/main/rules',
  path: '/main/rules',
  getParentRoute: () => rootRoute,
} as never)

const rulesIndexRoute = RulesIndexRoute.update({
  id: '/main/rules/',
  path: '/',
  getParentRoute: () => rulesRoute,
} as never)

const rulesListRoute = RulesListRoute.update({
  id: '/main/rules/list/',
  path: '/list/',
  getParentRoute: () => rulesRoute,
} as never)

const connectionsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/main/connections/list',
  component: () => <div data-testid="connections-target" />,
})

function makeRules() {
  return Array.from({ length: 120 }, (_, index) => ({
    type: 'DomainSuffix',
    payload: `rule-${index}.example`,
    proxy: 'Proxy',
  })) as ClashRule[]
}

async function openRules(distinctGroups = false, width = 1280) {
  await page.viewport(width, 800)

  backend.rules = makeRules().map((rule, index) =>
    distinctGroups ? { ...rule, proxy: `Group ${index}` } : rule,
  )

  const router = createRouter({
    routeTree: rootRoute.addChildren([
      rulesRoute.addChildren([rulesIndexRoute, rulesListRoute]),
      connectionsRoute,
    ]),
    history: createMemoryHistory({ initialEntries: ['/main/rules/list'] }),
  })

  const view = await render(
    <TooltipProvider>
      <RouterProvider router={router} />
    </TooltipProvider>,
  )

  if (!backend.failed) {
    await expect.element(view.getByText('rule-0.example')).toBeVisible()
  }

  return { view, router }
}

test('a failed rules read offers a keyboard retry', async ({
  onTestFinished,
}) => {
  backend.failed = true
  onTestFinished(() => {
    backend.failed = false
  })
  const { view } = await openRules()
  onTestFinished(() => view.unmount())

  const alert = view.getByRole('alert')
  await expect.element(alert).toBeVisible()
  alert.getByRole('button').element().focus()
  await userEvent.keyboard('{Enter}')
  expect(backend.retry).toHaveBeenCalledOnce()
})

test('rules surface sorts by connections and jumps to filtered connections', async ({
  onTestFinished,
}) => {
  const { view, router } = await openRules()
  onTestFinished(() => view.unmount())

  await view.getByRole('button', { name: m.rules_column_connections() }).click()
  await expect.element(view.getByText('rule-119.example')).toBeVisible()

  const connections = view.getByRole('button', {
    name: `120 ${m.rules_view_connections()}`,
  })
  await connections.click()
  await expect
    .poll(() => router.state.location.pathname)
    .toBe('/main/connections/list')
  expect(router.state.location.search).toEqual({
    scope: 'active',
    filters: [{ d: 'rule', v: 'DomainSuffix,rule-119.example' }],
  })
})

test('a narrow rules list shows cards that sort from the drawer and jump', async ({
  onTestFinished,
}) => {
  const { view, router } = await openRules(false, 414)
  onTestFinished(async () => {
    await view.unmount()
    await page.viewport(1280, 800)
  })

  expect(view.container.querySelector('[data-slot="rules-header"]')).toBeNull()
  expect(
    view.container.querySelector('[data-slot="rules-card"]'),
  ).not.toBeNull()

  await view.getByRole('button', { name: m.common_filter_and_sort() }).click()
  await view.getByRole('radio', { name: m.rules_column_connections() }).click()
  await userEvent.keyboard('{Escape}')
  await expect.poll(() => document.querySelector('[role="dialog"]')).toBeNull()
  await expect.element(view.getByText('rule-119.example')).toBeVisible()

  await view
    .getByRole('button', { name: `120 ${m.rules_view_connections()}` })
    .click()
  await expect
    .poll(() => router.state.location.pathname)
    .toBe('/main/connections/list')
  expect(router.state.location.search).toEqual({
    scope: 'active',
    filters: [{ d: 'rule', v: 'DomainSuffix,rule-119.example' }],
  })
})

test('selecting a sidebar item keeps the sidebar expanded', async ({
  onTestFinished,
}) => {
  const { view, router } = await openRules()
  onTestFinished(() => view.unmount())

  const toggle = view.container.querySelector<HTMLButtonElement>(
    '[data-slot="navigation-sidebar-toggle"]',
  )!
  toggle.click()
  await expect.poll(() => toggle.getAttribute('aria-expanded')).toBe('true')
  await view.getByRole('link', { name: 'Proxy', exact: true }).click()
  await expect
    .poll(() => router.state.location.search)
    .toEqual({ proxy: 'Proxy' })
  expect(toggle.getAttribute('aria-expanded')).toBe('true')
})

test('the mobile rules index lists every outbound with its rule count', async ({
  onTestFinished,
}) => {
  await page.viewport(414, 896)
  onTestFinished(() => page.viewport(1280, 800))

  backend.rules = [
    {
      type: 'DomainSuffix',
      payload: 'a.example',
      proxy: 'Proxy',
    },
    {
      type: 'DomainSuffix',
      payload: 'b.example',
      proxy: 'Proxy',
    },
    {
      type: 'DomainSuffix',
      payload: 'c.example',
      proxy: 'Direct',
    },
  ] as ClashRule[]

  const router = createRouter({
    routeTree: rootRoute.addChildren([
      rulesRoute.addChildren([rulesIndexRoute, rulesListRoute]),
    ]),
    history: createMemoryHistory({ initialEntries: ['/main/rules'] }),
  })

  const view = await render(
    <TooltipProvider>
      <RouterProvider router={router} />
    </TooltipProvider>,
  )

  expect(
    view.container.querySelector('[data-slot="navigation-sidebar"]'),
  ).toBeNull()

  const hub = view.getByRole('navigation', { name: m.rules_navigation() })
  const all = hub.getByRole('link', { name: /All Groups/ })
  await expect.element(all).toHaveAccessibleName(/3 rules/)
  expect(all.element().getAttribute('href')).toBe('/main/rules/list')

  const proxy = hub.getByRole('link', { name: /^Proxy/ })
  await expect.element(proxy).toHaveAccessibleName(/2 rules/)
  expect(proxy.element().getAttribute('href')).toBe(
    '/main/rules/list?proxy=Proxy',
  )

  await expect
    .element(hub.getByRole('link', { name: /^Direct/ }))
    .toHaveAccessibleName(/1 rule/)

  await proxy.click()
  await expect
    .poll(() => router.state.location.pathname)
    .toBe('/main/rules/list')
  expect(router.state.location.search).toEqual({ proxy: 'Proxy' })

  await view
    .getByRole('link', {
      name: m.navigation_return_to({ page: m.navbar_label_rules() }),
    })
    .click()
  await expect.poll(() => router.state.location.pathname).toBe('/main/rules')
  expect(router.state.location.search).toEqual({})

  onTestFinished(() => view.unmount())
})

test('the desktop rules index redirects to the list', async ({
  onTestFinished,
}) => {
  await page.viewport(1280, 800)
  onTestFinished(() => page.viewport(1280, 800))

  backend.rules = makeRules()

  const router = createRouter({
    routeTree: rootRoute.addChildren([
      rulesRoute.addChildren([rulesIndexRoute, rulesListRoute]),
    ]),
    history: createMemoryHistory({ initialEntries: ['/main/rules'] }),
  })

  const view = await render(
    <TooltipProvider>
      <RouterProvider router={router} />
    </TooltipProvider>,
  )

  await expect
    .poll(() => router.state.location.pathname)
    .toBe('/main/rules/list')

  onTestFinished(() => view.unmount())
})

test('an old rules URL with a selection redirects with its search', async ({
  onTestFinished,
}) => {
  await page.viewport(1280, 800)
  onTestFinished(() => page.viewport(1280, 800))

  backend.rules = makeRules()

  const router = createRouter({
    routeTree: rootRoute.addChildren([
      rulesRoute.addChildren([rulesIndexRoute, rulesListRoute]),
    ]),
    history: createMemoryHistory({
      initialEntries: ['/main/rules?proxy=Proxy&q=example'],
    }),
  })

  const view = await render(
    <TooltipProvider>
      <RouterProvider router={router} />
    </TooltipProvider>,
  )

  await expect
    .poll(() => router.state.location.pathname)
    .toBe('/main/rules/list')
  expect(router.state.location.search).toEqual({
    proxy: 'Proxy',
    q: 'example',
  })

  onTestFinished(() => view.unmount())
})

function findVerticalRulesViewport(container: HTMLElement) {
  const virtualContainer = container.querySelector<HTMLElement>(
    '[data-slot="rules-virtual-container"]',
  )
  let current = virtualContainer?.parentElement ?? null

  while (current) {
    if (current.getAttribute('data-slot') === 'scroll-area-viewport') {
      const overflowY = getComputedStyle(current).overflowY

      if (overflowY === 'auto' || overflowY === 'scroll') {
        return current
      }
    }

    current = current.parentElement
  }

  return null
}

test.for([
  ['wide', 1280],
  ['narrow', 414],
] as const)(
  'rules list scrolls in a %s viewport',
  async ([, width], { onTestFinished }) => {
    const { view } = await openRules(false, width)
    onTestFinished(async () => {
      await view.unmount()
      await page.viewport(1280, 800)
    })

    const viewport = findVerticalRulesViewport(view.container)

    expect(viewport).not.toBeNull()
    expect(viewport!.clientHeight).toBeGreaterThan(0)
    expect(viewport!.scrollHeight).toBeGreaterThan(viewport!.clientHeight)

    viewport!.scrollTop = 600
    viewport!.dispatchEvent(new Event('scroll'))

    await expect.poll(() => viewport!.scrollTop).toBeGreaterThan(0)
    await expect.element(view.getByText('rule-12.example')).toBeVisible()
  },
)

const narrowSearch = (
  router: Awaited<ReturnType<typeof openRules>>['router'],
) => router.state.location.search

test.each([599, 600, 899])(
  'at %ipx the drawer holds the outbound and sort choices',
  async (width) => {
    const { view, router } = await openRules(true, width)
    const find = (selector: string) =>
      document.querySelector<HTMLElement>(selector)
    const button = () =>
      find('[data-slot="rules-filter-button"]') as HTMLButtonElement

    await expect.poll(button).not.toBeNull()
    expect(button().getAttribute('aria-label')).toBe(m.common_filter_and_sort())
    expect(find('[data-slot="rules-filter-marker"]')).toBeNull()
    expect(find('[data-slot="rules-header"]')).toBeNull()

    await userEvent.click(button())

    await view
      .getByRole('radio', { name: m.rules_column_connections() })
      .click()
    await expect
      .poll(() => narrowSearch(router))
      .toEqual({ sort: 'connections' })

    await view.getByRole('radio', { name: 'Group 3', exact: true }).click()
    await expect
      .poll(() => narrowSearch(router))
      .toEqual({ sort: 'connections', proxy: 'Group 3' })
    await expect
      .poll(() => find('[data-slot="rules-filter-marker"]'))
      .not.toBeNull()
    expect(button().getAttribute('aria-label')).toBe(
      m.common_filter_and_sort_outbound({ outbound: 'Group 3' }),
    )
    await expect
      .poll(() => find('[data-slot="page-title-heading"]')?.textContent)
      .toBe('Group 3')

    // Every outbound again stays on the list rather than the hub.
    await view.getByRole('radio', { name: m.rules_list_all_proxies() }).click()
    await expect
      .poll(() => narrowSearch(router))
      .toEqual({ sort: 'connections' })
    expect(router.state.location.pathname).toBe('/main/rules/list')
    expect(find('[role="dialog"]')).not.toBeNull()

    await userEvent.keyboard('{Escape}')
    await expect.poll(() => find('[role="dialog"]')).toBeNull()
    await expect.poll(() => document.activeElement).toBe(button())

    await view.unmount()
    await page.viewport(1280, 800)
  },
)

test('at 900px the header sorts and there is no drawer button', async ({
  onTestFinished,
}) => {
  const { view } = await openRules(false, 900)
  onTestFinished(async () => {
    await view.unmount()
    await page.viewport(1280, 800)
  })

  await expect
    .poll(() => view.container.querySelector('[data-slot="rules-header"]'))
    .not.toBeNull()
  expect(
    view.container.querySelector('[data-slot="rules-filter-button"]'),
  ).toBeNull()
})

test('a search without a match says so and can be cleared', async ({
  onTestFinished,
}) => {
  const { view, router } = await openRules()
  onTestFinished(() => view.unmount())

  await view.getByRole('searchbox').fill('netfilx')

  await expect.element(view.getByText(m.rules_no_match())).toBeVisible()
  await expect
    .element(
      view.getByText(
        m.common_search_no_match_description({ query: 'netfilx' }),
      ),
    )
    .toBeVisible()

  await view.getByRole('button', { name: m.common_clear_search() }).click()

  await expect.element(view.getByText('rule-0.example')).toBeVisible()
  await expect.poll(() => router.state.location.search).toEqual({})
})
