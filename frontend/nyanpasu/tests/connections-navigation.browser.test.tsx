import '@/assets/styles/tailwind.css'
import '@nyanpasu/theme/styles/theme.css'
import type { ReactNode } from 'react'
import { expect, test, vi } from 'vitest'
import { render } from 'vitest-browser-react'
import { page } from 'vitest/browser'
import { m } from '@/paraglide/messages'
import type {
  ClashConnection_Serialize,
  ClashConnectionDetails_Serialize,
  ClashRule,
} from '@nyanpasu/rpc/types'
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
  type AnyRoute,
} from '@tanstack/react-router'
import { BackButton } from '../src/components/page-title'
import { Route as ConnectionsIndexRoute } from '../src/pages/(main)/main/connections/index'
import { Route as ConnectionsListRoute } from '../src/pages/(main)/main/connections/list/index'
import { Route as ConnectionsRoute } from '../src/pages/(main)/main/connections/route'

const backend = vi.hoisted(() => ({
  rules: [] as ClashRule[],
  details: null as ClashConnectionDetails_Serialize | null,
}))

vi.mock('@nyanpasu/query', async (importOriginal) => {
  const original = await importOriginal<typeof import('@nyanpasu/query')>()
  const Through = ({ children }: { children: ReactNode }) => children

  return {
    ...original,
    ClashWSFreezeBoundary: Through,
    ClashConnectionDetailsFreezeBoundary: Through,
    useClashRules: () => ({ data: { rules: backend.rules } }),
    useClashConnectionDetails: () => ({ data: backend.details }),
    useClashProxies: () => ({ proxies: { data: { groups: [] } } }),
    useProxyGroupIcons: () => ({}),
  }
})

const makeConnection = (
  id: string,
  chains: string[],
): ClashConnection_Serialize => ({
  id,
  metadata: { _extra: {} },
  upload: 0,
  download: 0,
  start: '2026-10-03T00:00:00Z',
  chains,
  rule: 'MATCH',
  rulePayload: '',
  _extra: {},
  downloadSpeed: 0,
  uploadSpeed: 0,
})

const connectionDetails = (
  connections: ClashConnection_Serialize[],
): ClashConnectionDetails_Serialize => ({ sequence: 1, connections })

const seed = () => {
  backend.rules = [
    { type: 'DomainSuffix', payload: 'a.example', proxy: 'Proxy' },
    { type: 'DomainSuffix', payload: 'b.example', proxy: 'DIRECT' },
    { type: 'DomainSuffix', payload: 'c.example', proxy: 'Proxy' },
  ] as ClashRule[]
  backend.details = connectionDetails([
    makeConnection('one', ['Proxy', 'node-a']),
    makeConnection('two', ['Proxy', 'node-b']),
    makeConnection('three', ['DIRECT']),
  ])
}

// The production route options are typed against the app's registered tree;
// the test tree mirrors their paths instead.
function createTestRoute(
  fileRoute: { options: object },
  path: string,
  parentRoute: AnyRoute,
) {
  const getParentRoute = () => parentRoute

  return createRoute({
    ...fileRoute.options,
    path,
    getParentRoute,
  } as never)
}

function createTree(initialEntry: string) {
  // The app's shell: a header, the routed content in a clipped flex column
  // and, on mobile, the bottom navbar. The hub must fit between them.
  const root = createRootRoute({
    component: () => (
      <div className="flex h-dvh max-h-dvh min-h-dvh flex-col overflow-hidden">
        <header className="h-14 shrink-0" />
        <div className="flex min-h-0 flex-1 flex-col">
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
            <Outlet />
          </div>
        </div>
        <nav className="h-16 shrink-0" />
      </div>
    ),
  })

  const connections = createTestRoute(
    ConnectionsRoute,
    '/main/connections',
    root,
  )

  const hub = createTestRoute(ConnectionsIndexRoute, '/', connections)

  const list = createTestRoute(
    {
      options: {
        component: () => (
          <div data-testid="connections-list">
            <BackButton />
          </div>
        ),
        staticData: ConnectionsListRoute.options.staticData,
      },
    },
    '/list',
    connections,
  )

  const router = createRouter({
    routeTree: root.addChildren([connections.addChildren([hub, list])]),
    history: createMemoryHistory({ initialEntries: [initialEntry] }),
  })

  return router
}

async function open(initialEntry: string) {
  const router = createTree(initialEntry)
  const view = await render(<RouterProvider router={router} />)

  return { view, router }
}

test('the mobile hub lists every outbound with its active count', async ({
  onTestFinished,
}) => {
  await page.viewport(414, 896)
  onTestFinished(() => page.viewport(414, 896))
  seed()

  const { view } = await open('/main/connections')
  onTestFinished(() => view.unmount())

  await expect
    .element(view.getByText(m.connections_all_connections()))
    .toBeVisible()
  await expect
    .element(view.getByText(m.connections_nav_outbound()))
    .toBeVisible()
  await expect
    .element(view.getByText(m.connections_nav_hub_description()))
    .toBeVisible()

  // The two distinct outbound names, not the three rules that mention them.
  const proxy = view.getByRole('link', { name: /^Proxy/ })
  const direct = view.getByRole('link', { name: /^DIRECT/ })
  await expect.element(proxy).toBeVisible()
  await expect.element(direct).toBeVisible()

  // Counted per chain: two connections pass through Proxy, one through DIRECT.
  expect(proxy.element().textContent).toContain(
    m.connections_nav_active_count({ count: 2 }),
  )
  expect(direct.element().textContent).toContain(
    m.connections_nav_active_count({ count: 1 }),
  )
})

test('the mobile hub opens the list with the selected outbound', async ({
  onTestFinished,
}) => {
  await page.viewport(414, 896)
  onTestFinished(() => page.viewport(414, 896))
  seed()

  const { view, router } = await open('/main/connections')
  onTestFinished(() => view.unmount())

  await view.getByRole('link', { name: /^Proxy/ }).click()

  await expect
    .poll(() => router.state.location.pathname)
    .toBe('/main/connections/list')
  expect(router.state.location.search).toEqual({ proxy: 'Proxy' })
})

test('the list page goes back to the unselected hub', async ({
  onTestFinished,
}) => {
  await page.viewport(414, 896)
  onTestFinished(() => page.viewport(414, 896))
  seed()

  const { view, router } = await open('/main/connections/list?proxy=Proxy')
  onTestFinished(() => view.unmount())

  await view
    .getByRole('link', {
      name: m.navigation_return_to({ page: m.navbar_label_connections() }),
    })
    .click()

  await expect
    .poll(() => router.state.location.pathname)
    .toBe('/main/connections')
  // A selection here would send the hub back to the list by the old-URL rule.
  expect(router.state.location.search).toEqual({})
})

test('desktop sends the hub to the list page', async ({ onTestFinished }) => {
  await page.viewport(1280, 800)
  onTestFinished(() => page.viewport(414, 896))
  seed()

  const { view, router } = await open('/main/connections')
  onTestFinished(() => view.unmount())

  await expect
    .poll(() => router.state.location.pathname)
    .toBe('/main/connections/list')
  await expect.element(view.getByTestId('connections-list')).toBeInTheDocument()
})

test('an old selected URL redirects to the list with its search', async ({
  onTestFinished,
}) => {
  await page.viewport(1280, 800)
  onTestFinished(() => page.viewport(414, 896))
  seed()

  const { view, router } = await open(
    '/main/connections?proxy=Proxy&scope=closed&q=test',
  )
  onTestFinished(() => view.unmount())

  await expect
    .poll(() => router.state.location.pathname)
    .toBe('/main/connections/list')
  expect(router.state.location.search).toEqual({
    proxy: 'Proxy',
    scope: 'closed',
    q: 'test',
  })
})
