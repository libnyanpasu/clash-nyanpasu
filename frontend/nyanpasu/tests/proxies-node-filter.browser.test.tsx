import '@/assets/styles/tailwind.css'
import '@nyanpasu/theme/styles/theme.css'
import { useState } from 'react'
import { expect, test, vi } from 'vitest'
import { render } from 'vitest-browser-react'
import { page, userEvent } from 'vitest/browser'
import { AppContentScrollArea } from '@nyanpasu/ui/scroll-area'
import { SnackbarProvider } from '@nyanpasu/ui/snackbar'
import { TooltipProvider } from '@nyanpasu/ui/tooltip'
import { BlockTaskProvider } from '@/components/providers/block-task-provider'
import ContextMenuProvider from '@/components/providers/context-menu-provider'
import { Route as GroupRoute } from '@/pages/(main)/main/proxies/group/$name'
import { Route as ProxiesRoute } from '@/pages/(main)/main/proxies/route'
import { m } from '@/paraglide/messages'
import { QueryClient } from '@tanstack/react-query'
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from '@tanstack/react-router'
import { AllPermissions } from './all-permissions'
import { TestQueryProvider } from './query-provider'

const data = vi.hoisted(() => {
  const node = (name: string, delay: number) => ({
    name,
    type: 'Vless',
    provider: null,
    now: null,
    all: null,
    history: [{ time: '2026-10-25T10:00:00Z', delay }],
  })

  return {
    proxies: {
      global: null,
      groups: [
        {
          name: 'Group',
          type: 'Selector',
          all: ['Charlie', 'Alpha', 'Bravo'],
          now: 'Charlie',
          fixed: null,
          expectedStatus: null,
          capabilities: { select: true, clearFixed: false },
        },
      ],
      nodes: {
        Charlie: node('Charlie', 90),
        Alpha: node('Alpha', 40),
        Bravo: node('Bravo', 0),
      },
    },
  }
})

vi.mock('@nyanpasu/query', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@nyanpasu/query')>()),
  useClashProxies: () => ({
    proxies: { data: data.proxies },
    selectProxy: async () => {},
    clearProxyFixed: async () => {},
    updateProxiesDelay: { mutateAsync: async () => {} },
  }),
  useProxyMode: () => ({ value: { rule: true } }),
  useKvStorage: <T,>(_key: string, initial: T) => {
    const [value, setValue] = useState(initial)

    return [
      value,
      async (next: T) => {
        setValue(next)
        return true
      },
    ]
  },
}))

vi.mock('@/pages/(main)/main/proxies/_modules/hooks', () => ({
  useGroupTrafficSpeed: () => ({ download: 0, upload: 0 }),
}))

const renderAt = async (width: number) => {
  await page.viewport(width, 800)

  const root = createRootRoute({ component: Outlet })
  const main = createRoute({ getParentRoute: () => root, id: '(main)' })
  const proxies = createRoute({
    getParentRoute: () => main,
    path: '/main/proxies',
    component: () => (
      <AppContentScrollArea className="h-dvh">
        <Outlet />
      </AppContentScrollArea>
    ),
    validateSearch: ProxiesRoute.options.validateSearch,
    staticData: ProxiesRoute.options.staticData,
  })
  const group = createRoute({
    getParentRoute: () => proxies,
    path: 'group/$name',
    component: GroupRoute.options.component,
    staticData: GroupRoute.options.staticData,
  })
  const router = createRouter({
    routeTree: root.addChildren([
      main.addChildren([proxies.addChildren([group])]),
    ]),
    history: createMemoryHistory({
      initialEntries: ['/main/proxies/group/Group'],
    }),
  })

  const view = await render(<RouterProvider router={router} />, {
    wrapper: ({ children }) => (
      <AllPermissions>
        <TestQueryProvider client={new QueryClient()}>
          <SnackbarProvider>
            <TooltipProvider>
              <ContextMenuProvider>
                <BlockTaskProvider>{children}</BlockTaskProvider>
              </ContextMenuProvider>
            </TooltipProvider>
          </SnackbarProvider>
        </TestQueryProvider>
      </AllPermissions>
    ),
  })

  const find = (selector: string) =>
    document.querySelector<HTMLElement>(selector)

  const names = () =>
    [...document.querySelectorAll('[data-slot="proxies-virtual-item"]')]
      .map((item) => ({
        top: item.getBoundingClientRect().top,
        left: item.getBoundingClientRect().left,
        name: ['Alpha', 'Bravo', 'Charlie'].find((name) =>
          item.textContent?.includes(name),
        ),
      }))
      .sort((a, b) => a.top - b.top || a.left - b.left)
      .map((item) => item.name)

  return { view, find, names }
}

test.each([599, 600, 899])(
  'at %ipx the drawer holds sorting and hiding',
  async (width) => {
    const { view, find, names } = await renderAt(width)
    const button = () =>
      find('[data-slot="proxies-node-filter-button"]') as HTMLButtonElement

    await expect.poll(names).toEqual(['Charlie', 'Alpha', 'Bravo'])
    expect(button().getAttribute('aria-label')).toBe(m.common_filter_and_sort())
    expect(find('[data-slot="proxies-node-filter-marker"]')).toBeNull()
    expect(find('[data-slot="proxies-node-sort-button"]')).toBeNull()
    expect(find('[data-slot="proxies-node-hide-unavailable"]')).toBeNull()
    expect(find('[data-slot="proxies-node-search-button"]')).not.toBeNull()
    expect(find('[data-slot="proxies-locate-current-node"]')).not.toBeNull()

    await userEvent.click(button())

    await view.getByRole('radio', { name: m.proxies_node_sort_name() }).click()
    await expect.poll(names).toEqual(['Alpha', 'Bravo', 'Charlie'])

    await view
      .getByRole('switch', { name: m.proxies_node_hide_unavailable() })
      .click()
    await expect.poll(names).toEqual(['Alpha', 'Charlie'])
    await expect
      .poll(() => find('[data-slot="proxies-node-filter-marker"]'))
      .not.toBeNull()
    expect(button().getAttribute('aria-label')).toBe(
      m.proxies_node_filter_button_hidden(),
    )
    expect(find('[role="dialog"]')).not.toBeNull()

    await userEvent.keyboard('{Escape}')
    await expect.poll(() => find('[role="dialog"]')).toBeNull()
    await expect.poll(() => document.activeElement).toBe(button())

    await view.unmount()
  },
)

// The header goes by its own width: too narrow, the search covers its row.
test.each([
  [599, '[data-slot="proxies-node-search-overlay"]'],
  [899, '[data-slot="proxies-node-search-field"]'],
])('at %ipx the search still opens', async (width, selector) => {
  const { view, find } = await renderAt(width)

  await view
    .getByRole('button', { name: m.proxies_node_search_placeholder() })
    .click()

  await expect.poll(() => find(selector)).not.toBeNull()
  await expect.element(view.getByRole('searchbox')).toHaveFocus()

  await view.unmount()
})

test('at 900px the header keeps its sort and hide buttons', async () => {
  const { view, find } = await renderAt(900)

  await expect
    .poll(() => find('[data-slot="proxies-node-sort-button"]'))
    .not.toBeNull()
  expect(find('[data-slot="proxies-node-hide-unavailable"]')).not.toBeNull()
  expect(find('[data-slot="proxies-node-filter-button"]')).toBeNull()

  await view.unmount()
})

test('a search stays in sight after its field is closed, until removed', async () => {
  const { view, find, names } = await renderAt(599)
  const summary = () => find('[data-slot="proxies-node-search-summary"]')
  const button = () =>
    find('[data-slot="proxies-node-search-button"]') as HTMLButtonElement

  await userEvent.click(button())
  await view.getByRole('searchbox').fill('al')
  await expect.poll(names).toEqual(['Alpha'])
  expect(summary()).toBeNull()

  await userEvent.click(find('[data-slot="proxies-node-search-close"]')!)

  await expect
    .poll(() => summary()?.textContent)
    .toContain(m.proxies_node_search_chip({ query: 'al' }))
  expect(summary()!.textContent).toContain(
    m.proxies_node_search_count({ shown: '1', total: '3' }),
  )
  expect(button().dataset.active).toBe('true')

  await view
    .getByRole('button', {
      name: m.traffic_filter_remove({
        filter: m.proxies_node_search_chip({ query: 'al' }),
      }),
    })
    .click()

  await expect.poll(names).toEqual(['Charlie', 'Alpha', 'Bravo'])
  expect(summary()).toBeNull()
  expect(button().dataset.active).toBe('false')

  await view.unmount()
})
