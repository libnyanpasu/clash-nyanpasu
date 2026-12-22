import '@/assets/styles/tailwind.css'
import '@nyanpasu/theme/styles/theme.css'
import { useSyncExternalStore, type PropsWithChildren } from 'react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { render } from 'vitest-browser-react'
import { page, userEvent } from 'vitest/browser'
import { TooltipProvider } from '@nyanpasu/ui/tooltip'
import ContextMenuProvider from '@/components/providers/context-menu-provider'
import { m } from '@/paraglide/messages'
import type { ClashConnection_Serialize } from '@nyanpasu/rpc/types'
import { QueryClient } from '@tanstack/react-query'
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from '@tanstack/react-router'
import { clearMocks, mockIPC } from '@tauri-apps/api/mocks'
import { MobileNavbarDock } from '../src/pages/(main)/_modules/navbar'
import { Route as ConnectionsIndexRoute } from '../src/pages/(main)/main/connections'
import { Route as ListRoute } from '../src/pages/(main)/main/connections/list'
import { mockActiveConnections } from '../src/pages/(main)/main/connections/list/_modules/mock-connections'
import { Route as ConnectionsRoute } from '../src/pages/(main)/main/connections/route'
import { AllPermissions } from './all-permissions'
import { TestQueryProvider } from './query-provider'

// Generated commands take the desktop IPC path that `mockIPC` serves.
beforeEach(() => vi.stubGlobal('isTauri', true))
afterEach(() => {
  clearMocks()
  localStorage.clear()
  vi.unstubAllGlobals()
})

vi.mock('@tauri-apps/api/webviewWindow', () => ({
  getCurrentWebviewWindow: () => ({ isMinimized: async () => false }),
}))

const stream = vi.hoisted(() => {
  let frame: { connections: unknown[] } | null = null
  const listeners = new Set<() => void>()
  return {
    get: () => frame,
    publish(next: { connections: unknown[] }) {
      frame = next
      listeners.forEach((listener) => listener())
    },
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
})

const outbounds = vi.hoisted(() => ({ names: ['Proxy'] }))

vi.mock('@nyanpasu/query', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@nyanpasu/query')>()),
  useClashConnectionDetails: () => {
    const data = useSyncExternalStore(stream.subscribe, stream.get)
    return { data, isLoading: data === null }
  },
  // Route transitions freeze the connection frames, which the test publishes.
  ClashConnectionDetailsFreezeBoundary: ({ children }: PropsWithChildren) =>
    children,
  useClashConnections: () => ({ data: [] }),
  useClashRules: () => ({
    data: {
      rules: outbounds.names.map((proxy) => ({
        type: 'Match',
        payload: '',
        proxy,
      })),
    },
  }),
  useTrafficSummary: () => ({ data: undefined }),
}))

const [connection] = mockActiveConnections(0) as [ClashConnection_Serialize]
const host = connection.metadata!.host!

const renderAt = async (width: number, entry = '/main/connections/list') => {
  await page.viewport(width, 800)
  mockIPC((_, args) =>
    (args as { method?: string })?.method === 'get_storage_item'
      ? { value: null, revision: 0 }
      : null,
  )
  stream.publish({ connections: [connection] })

  const root = createRootRoute({
    component: () => (
      <div className="relative flex h-dvh flex-col">
        <Outlet />
        <MobileNavbarDock />
      </div>
    ),
  })
  // The page reads its search by route id, so the tree keeps the app's ids.
  const main = createRoute({ getParentRoute: () => root, id: '(main)' })
  const connections = createRoute({
    getParentRoute: () => main,
    path: '/main/connections',
    component: ConnectionsRoute.options.component,
    validateSearch: ConnectionsRoute.options.validateSearch,
    staticData: ConnectionsRoute.options.staticData,
  })
  const hub = createRoute({
    getParentRoute: () => connections,
    path: '/',
    component: ConnectionsIndexRoute.options.component,
  })
  const list = createRoute({
    getParentRoute: () => connections,
    path: 'list',
  })
  const listIndex = createRoute({
    getParentRoute: () => list,
    path: '/',
    component: ListRoute.options.component,
    staticData: ListRoute.options.staticData,
  })
  const router = createRouter({
    routeTree: root.addChildren([
      main.addChildren([
        connections.addChildren([hub, list.addChildren([listIndex])]),
      ]),
    ]),
    history: createMemoryHistory({ initialEntries: [entry] }),
  })

  const view = await render(<RouterProvider router={router} />, {
    wrapper: ({ children }) => (
      <AllPermissions>
        <TestQueryProvider
          kvPersistence="local"
          client={
            new QueryClient({ defaultOptions: { queries: { retry: false } } })
          }
        >
          <TooltipProvider>
            <ContextMenuProvider>
              <>{children}</>
            </ContextMenuProvider>
          </TooltipProvider>
        </TestQueryProvider>
      </AllPermissions>
    ),
  })

  const find = (selector: string) =>
    document.querySelector<HTMLElement>(selector)

  return {
    view,
    router,
    find,
    card: () => find('[data-slot="connection-card"]'),
    pane: () => find('[data-slot="connections-detail-pane"]'),
    dialog: () => find('[role="dialog"]'),
    backLink: () =>
      find(
        `a[aria-label="${m.navigation_return_to({ page: m.navbar_label_connections() })}"]`,
      ),
    isDockHidden: () =>
      find('[data-slot="app-navbar-mobile"]')?.hasAttribute('data-hidden'),
  }
}

const openCard = async (card: () => HTMLElement | null) => {
  await expect.poll(card).not.toBeNull()
  await userEvent.click(
    card()!.querySelector('[data-slot="connection-card-open"]')!,
  )
}

test.each([600, 899])(
  'at %ipx the details show beside the list and stay after it ends',
  async (width) => {
    const { view, find, card, pane, dialog, backLink, isDockHidden } =
      await renderAt(width)

    await expect
      .poll(() => pane()?.textContent)
      .toContain(m.connections_detail_empty())
    await expect.poll(isDockHidden).toBe(false)
    expect(backLink()).toBeNull()
    expect(find('[data-slot="data-page-dock"]')).toBeNull()
    expect(
      find(
        '[data-slot="connections-list-header"] [data-slot="connections-search"]',
      ),
    ).not.toBeNull()

    await openCard(card)

    await expect.poll(() => pane()?.textContent).toContain(connection.id)
    expect(dialog()).toBeNull()
    expect(card()!.dataset.selected).toBe('')

    stream.publish({ connections: [] })

    await expect
      .poll(() => pane()?.textContent)
      .toContain(m.connections_tab_closed())
    expect(pane()!.textContent).toContain(connection.id)

    await view.unmount()
  },
)

test('at 599px the details open in a dialog over a subpage', async () => {
  const { view, card, pane, dialog, backLink, isDockHidden } =
    await renderAt(599)

  await expect.poll(isDockHidden).toBe(true)
  expect(backLink()).not.toBeNull()

  await openCard(card)

  await expect.poll(() => dialog()?.textContent).toContain(connection.id)
  expect(pane()).toBeNull()

  await view.unmount()
})

test('at 900px the table keeps its dock and has no pane', async () => {
  const { view, find, pane } = await renderAt(900)

  await expect.poll(() => find('[data-slot="data-page-dock"]')).not.toBeNull()
  await expect.poll(() => find('tbody')?.textContent).toContain(host)
  expect(pane()).toBeNull()

  await view.unmount()
})

test.each([
  [599, '/main/connections'],
  [600, '/main/connections/list'],
])('at %ipx the hub opens %s', async (width, pathname) => {
  const { view, router } = await renderAt(width, '/main/connections')

  await expect.poll(() => router.state.location.pathname).toBe(pathname)

  await view.unmount()
})

const outboundRow = (name: string) =>
  [...document.querySelectorAll<HTMLElement>('[role="dialog"] label')].find(
    (label) => label.textContent === name,
  )

test.each([599, 600, 899])(
  'at %ipx the drawer holds the status, outbound and sort choices',
  async (width) => {
    const { view, router, find } = await renderAt(width)
    const button = () =>
      find('[data-slot="connections-filter-button"]') as HTMLButtonElement

    await expect.poll(button).not.toBeNull()
    expect(button().getAttribute('aria-label')).toBe(
      m.connections_filter_button(),
    )
    expect(find('[data-slot="connections-filter-marker"]')).toBeNull()
    const heading = find('[data-slot="connections-list-header"] h1')
    // The status summary sits under the title instead of squeezing it.
    expect(heading && heading.scrollWidth > heading.clientWidth).not.toBe(true)
    // The tabs moved into the drawer.
    expect(find('[data-slot="data-page-controls"]')).toBeNull()
    await expect
      .poll(() => find('[data-slot="connections-status-summary"]')?.textContent)
      .toContain(m.connections_tab_active())
    await expect
      .poll(() => find('[data-slot="connection-card"]'))
      .not.toBeNull()

    await userEvent.click(button())
    await expect.poll(() => find('[role="dialog"]')).not.toBeNull()

    // Sorting comes from the list, through a portal into the drawer.
    const sort = () =>
      view.getByRole('button', {
        name: new RegExp(`^${m.connections_column_host()}`),
      })
    await sort().click()
    await expect.element(sort()).toHaveAttribute('aria-pressed', 'true')
    await expect
      .poll(() => sort().element().textContent)
      .toContain(m.connections_sort_ascending())
    await sort().click()
    await expect
      .poll(() => sort().element().textContent)
      .toContain(m.connections_sort_descending())

    await userEvent.click(outboundRow('Proxy')!)
    await expect
      .poll(() => router.state.location.search)
      .toEqual({ proxy: 'Proxy' })
    await expect
      .poll(() => find('[data-slot="connections-filter-marker"]'))
      .not.toBeNull()
    expect(button().getAttribute('aria-label')).toBe(
      m.connections_filter_button_outbound({ outbound: 'Proxy' }),
    )

    // The list remounts for the new status; the drawer stays.
    await view.getByRole('radio', { name: m.connections_tab_closed() }).click()
    await expect
      .poll(() => router.state.location.search)
      .toEqual({ proxy: 'Proxy', scope: 'closed' })
    await expect
      .poll(() => find('[data-slot="connections-status-summary"]')?.textContent)
      .toContain(m.connections_tab_closed())
    expect(find('[role="dialog"]')).not.toBeNull()

    await view.unmount()
  },
)

test('at 900px the toolbar keeps its tabs and there is no drawer button', async () => {
  const { view, find } = await renderAt(900)

  await expect
    .poll(() =>
      find('[data-slot="data-page-dock"] [data-slot="data-page-controls"]'),
    )
    .not.toBeNull()
  expect(find('[data-slot="connections-filter-button"]')).toBeNull()

  await view.unmount()
})

test('a long outbound list scrolls inside the drawer', async () => {
  outbounds.names = Array.from({ length: 40 }, (_, index) => `Group ${index}`)
  const { view, find } = await renderAt(600)

  await userEvent.click(
    view.getByRole('button', { name: m.connections_filter_button() }),
  )

  const viewport = () =>
    find(
      '[data-slot="connections-filter-scroll-area"] [data-slot="scroll-area-viewport"]',
    )
  await expect
    .poll(() => viewport() && viewport()!.scrollHeight)
    .toBeGreaterThan(800)
  expect(viewport()!.clientHeight).toBeLessThan(viewport()!.scrollHeight)
  await expect
    .poll(() => find('[role="dialog"]')!.getBoundingClientRect().bottom)
    .toBeLessThanOrEqual(800)

  outbounds.names = ['Proxy']
  await view.unmount()
})
