import { afterEach, expect, test, vi } from 'vitest'
import { render } from 'vitest-browser-react'
import '@/assets/styles/tailwind.css'
import '@nyanpasu/theme/styles/theme.css'
import { page } from 'vitest/browser'
import { ScrollArea } from '@nyanpasu/ui/scroll-area'
import { SnackbarProvider } from '@nyanpasu/ui/snackbar'
import { BlockTaskProvider } from '@/components/providers/block-task-provider'
import { Route as TrayProxiesGroupNameRoute } from '@/pages/(tray-menu)/tray-menu/proxies/group/$name'
import { Route as TrayProxiesIndexRoute } from '@/pages/(tray-menu)/tray-menu/proxies/index'
import { m } from '@/paraglide/messages'
import type { WindowAdapter } from '@nyanpasu/platform'
import { PlatformProvider } from '@nyanpasu/platform/react'
import type {
  Proxies_Serialize,
  Proxy_Serialize,
  ProxyGroup_Serialize,
} from '@nyanpasu/rpc/types'
import { QueryClient } from '@tanstack/react-query'
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from '@tanstack/react-router'
import { mockIPC } from '@tauri-apps/api/mocks'
import { TestQueryProvider } from './query-provider'

vi.hoisted(() => {
  vi.stubGlobal('isTauri', true)
})

const node = (
  name: string,
  options: {
    delay?: number
    extra?: Proxy_Serialize['extra']
    now?: string | null
    all?: string[] | null
    type?: string
    provider?: string | null
  } = {},
): Proxy_Serialize => ({
  name,
  type: options.type ?? 'Shadowsocks',
  history:
    options.delay === undefined
      ? []
      : [{ time: '2026-10-25T10:00:00Z', delay: options.delay }],
  extra: options.extra,
  udp: true,
  id: null,
  now: options.now ?? null,
  all: options.all ?? null,
  testUrl: null,
  expectedStatus: null,
  fixed: null,
  hidden: null,
  icon: null,
  emptyFallback: null,
  provider: options.provider ?? null,
})

const group = (
  name: string,
  options: Partial<ProxyGroup_Serialize> = {},
): ProxyGroup_Serialize => ({
  name,
  type: 'Selector',
  all: [],
  now: null,
  fixed: null,
  delayKey: '',
  expectedStatus: null,
  hidden: false,
  iconConfigured: false,
  capabilities: { select: true, clearFixed: true },
  ...options,
})

const sample = (delay: number) => ({
  alive: delay > 0,
  history: [{ time: '2026-10-25T10:00:00Z', delay }],
})

const makeWindowAdapter = () => {
  const close = vi.fn(async () => {})
  const adapter = {
    label: () => 'tray-menu',
    close,
  } as unknown as WindowAdapter
  return { adapter, close }
}

interface RenderOptions {
  path: string
  proxies: Proxies_Serialize
  mode?: 'rule' | 'global' | 'direct'
  onSelectProxy?: (params: { group: string; name: string }) => Promise<void>
  onClearFixed?: (params: { group: string }) => Promise<void>
  onGroupDelay?: (
    params: Record<string, unknown>,
  ) => Promise<Record<string, number>>
  onProxyDelay?: (params: Record<string, unknown>) => Promise<{ delay: number }>
}

async function renderTrayRoute(options: RenderOptions) {
  let state = options.proxies
  const windowMock = makeWindowAdapter()
  const calls: Array<{ method: string; params: Record<string, unknown> }> = []

  mockIPC(
    async (command, args) => {
      const wire = args as { method: string; params: Record<string, unknown> }
      const method = command === 'call_rpc' ? wire.method : command
      const params = wire.params ?? {}
      calls.push({ method, params })

      switch (method) {
        case 'get_proxies':
        case 'mutate_proxies':
          return state
        case 'clash_api_get_settings':
        case 'clash_api_get_configs':
        case 'get_clash_info':
        case 'get_runtime_config':
          return { mode: options.mode ?? 'rule' }
        case 'get_proxy_group_icons':
          return {}
        case 'select_proxy': {
          const payload = params as { group: string; name: string }
          await options.onSelectProxy?.(payload)
          state = {
            ...state,
            global:
              state.global?.name === payload.group
                ? { ...state.global, now: payload.name }
                : state.global,
            groups: state.groups.map((item) =>
              item.name === payload.group
                ? { ...item, now: payload.name }
                : item,
            ),
          }
          return { status: 'committed', value: null, commits: [] }
        }
        case 'clear_proxy_fixed': {
          const payload = params as { group: string }
          await options.onClearFixed?.(payload)
          state = {
            ...state,
            groups: state.groups.map((item) =>
              item.name === payload.group ? { ...item, fixed: null } : item,
            ),
          }
          return { status: 'committed', value: null, commits: [] }
        }
        case 'clash_api_get_group_delay': {
          const result = (await options.onGroupDelay?.(params)) ?? {}
          return result
        }
        case 'clash_api_get_proxy_delay': {
          const result = (await options.onProxyDelay?.(params)) ?? { delay: 55 }
          return result
        }
        case 'get_app_settings':
          return {
            default_latency_test: 'https://www.gstatic.com/generate_204',
          }
        default:
          throw new Error(`Unexpected RPC ${method}`)
      }
    },
    { shouldMockEvents: true },
  )

  const queries = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })

  const rootRoute = createRootRoute({
    component: () => (
      <PlatformProvider
        platform={{ surface: 'desktop', clientOs: 'linux' }}
        bridge="tauri"
        window={windowMock.adapter}
      >
        <TestQueryProvider client={queries}>
          <BlockTaskProvider>
            <SnackbarProvider>
              <div className="h-[480px] w-[240px] overflow-hidden">
                <Outlet />
              </div>
            </SnackbarProvider>
          </BlockTaskProvider>
        </TestQueryProvider>
      </PlatformProvider>
    ),
  })

  const trayRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/tray-menu',
    staticData: { crumb: { title: () => m.tray_menu_open_dashboard() } },
    component: () => <Outlet />,
  })

  const proxiesRoute = createRoute({
    getParentRoute: () => trayRoute,
    path: 'proxies',
    staticData: { crumb: { title: () => m.tray_menu_proxies() } },
    component: () => <Outlet />,
  })

  const proxiesIndexRoute = createRoute({
    getParentRoute: () => proxiesRoute,
    path: '/',
    component: TrayProxiesIndexRoute.options.component,
  })

  const groupLayoutRoute = createRoute({
    getParentRoute: () => proxiesRoute,
    path: 'group',
    component: () => (
      <ScrollArea className="h-[480px] w-[240px]">
        <Outlet />
      </ScrollArea>
    ),
  })

  const groupNameRoute = createRoute({
    getParentRoute: () => groupLayoutRoute,
    path: '$name',
    staticData: { crumb: { title: ({ params }) => params.name } },
    component: TrayProxiesGroupNameRoute.options.component,
  })

  const router = createRouter({
    routeTree: rootRoute.addChildren([
      trayRoute.addChildren([
        proxiesRoute.addChildren([
          proxiesIndexRoute,
          groupLayoutRoute.addChildren([groupNameRoute]),
        ]),
      ]),
    ]),
    history: createMemoryHistory({ initialEntries: [options.path] }),
  })

  const view = await render(<RouterProvider router={router} />)

  return { view, calls, windowMock, router }
}

afterEach(() => {
  vi.clearAllMocks()
})

test('group list resolves delayKey, nested hidden groups, failed/untested states, now, and pin', async () => {
  const proxies: Proxies_Serialize = {
    global: group('GLOBAL', { now: 'hk-1', all: ['hk-1'] }),
    groups: [
      group('Main', {
        now: 'HiddenAuto',
        fixed: 'HiddenAuto',
        all: ['HiddenAuto'],
        delayKey: 'Main',
      }),
      group('Failed', {
        now: 'jp-1',
        all: ['jp-1'],
        delayKey: 'Failed',
      }),
      group('Untested', {
        now: 'us-1',
        all: ['us-1'],
      }),
      group('HiddenAuto', {
        type: 'URLTest',
        hidden: true,
        now: 'leaf-1',
        all: ['leaf-1'],
        delayKey: 'HiddenAuto',
      }),
    ],
    nodes: {
      // Stale history on the group itself must not override the selected member's delay.
      Main: node('Main', {
        delay: 999,
        now: 'HiddenAuto',
        all: ['HiddenAuto'],
      }),
      HiddenAuto: node('HiddenAuto', {
        type: 'URLTest',
        now: 'leaf-1',
        all: ['leaf-1'],
      }),
      'leaf-1': node('leaf-1', {
        delay: 888,
        extra: { HiddenAuto: sample(42), '': sample(300) },
      }),
      'jp-1': node('jp-1', {
        delay: 120,
        extra: { Failed: sample(0) },
      }),
      'us-1': node('us-1'),
      'hk-1': node('hk-1', { delay: 64 }),
    },
  }

  await renderTrayRoute({ path: '/tray-menu/proxies', proxies })

  const mainLink = page.getByRole('link', { name: /Main/ })
  await expect.element(mainLink.getByText('42 ms')).toBeInTheDocument()
  await expect.element(mainLink.getByText('HiddenAuto')).toBeInTheDocument()
  expect(
    mainLink.element().querySelector('[data-slot="group-summary-fixed-icon"]'),
  ).not.toBeNull()

  const failedLink = page.getByRole('link', { name: /Failed/ })
  await expect.element(failedLink.getByText('∞')).toBeInTheDocument()
  expect(
    failedLink
      .element()
      .querySelector('[data-slot="group-summary-fixed-icon"]'),
  ).toBeNull()

  const untestedLink = page.getByRole('link', { name: /Untested/ })
  await expect.element(untestedLink).toBeInTheDocument()
  expect(untestedLink.element().textContent).not.toMatch(/ms|∞/)

  expect(
    document.querySelector('a[href="/tray-menu/proxies/group/HiddenAuto"]'),
  ).toBeNull()
})

test('group list shows GLOBAL in global mode and message in direct mode', async () => {
  const proxies: Proxies_Serialize = {
    global: group('GLOBAL', { now: 'hk-1', all: ['hk-1'] }),
    groups: [group('RuleGroup', { now: 'hk-1', all: ['hk-1'] })],
    nodes: { 'hk-1': node('hk-1', { delay: 33 }) },
  }

  const globalView = await renderTrayRoute({
    path: '/tray-menu/proxies',
    proxies,
    mode: 'global',
  })
  await expect
    .element(page.getByRole('link', { name: /GLOBAL/ }))
    .toBeInTheDocument()
  await expect
    .element(page.getByRole('link', { name: /RuleGroup/ }))
    .not.toBeInTheDocument()
  await globalView.view.unmount()

  await renderTrayRoute({
    path: '/tray-menu/proxies',
    proxies,
    mode: 'direct',
  })
  await expect
    .element(page.getByText(m.proxies_group_direct_message()))
    .toBeInTheDocument()
})

test('group detail shows active highlight, pin, nested leaf delayKey, failed and untested states', async () => {
  const proxies: Proxies_Serialize = {
    global: null,
    groups: [
      group('Main', {
        now: 'Auto',
        fixed: 'Auto',
        all: ['Auto', 'node-fail', 'node-untested'],
        delayKey: 'Main',
      }),
      group('Auto', {
        type: 'URLTest',
        now: 'leaf-1',
        all: ['leaf-1'],
        delayKey: 'Auto',
      }),
    ],
    nodes: {
      Auto: node('Auto', {
        type: 'URLTest',
        delay: 777,
        now: 'leaf-1',
        all: ['leaf-1'],
      }),
      'leaf-1': node('leaf-1', {
        delay: 555,
        extra: { Auto: sample(38), Main: sample(210) },
      }),
      'node-fail': node('node-fail', {
        delay: 90,
        extra: { Main: sample(0) },
      }),
      'node-untested': node('node-untested'),
    },
  }

  const { view } = await renderTrayRoute({
    path: '/tray-menu/proxies/group/Main',
    proxies,
  })

  const activeItem = view.container.querySelector(
    '[data-slot="proxies-virtual-item"][data-active="true"]',
  )!
  await expect.poll(() => activeItem?.textContent).toContain('Auto')
  expect(
    activeItem.querySelector('[data-slot="tray-menu-action-button"]'),
  ).toHaveAttribute('data-checked', 'true')
  expect(
    activeItem.querySelector('[data-slot="tray-menu-action-button"]'),
  ).toHaveAttribute('aria-pressed', 'true')
  expect(
    activeItem.querySelector('[data-slot="tray-menu-proxy-fixed-icon"]'),
  ).not.toBeNull()
  expect(
    activeItem.querySelector('[data-slot="proxy-node-leaf"]')?.textContent,
  ).toBe('→ leaf-1')
  expect(
    activeItem.querySelector('[data-slot="proxy-node-delay"]')?.textContent,
  ).toBe('38 ms')

  const failItem = Array.from(
    view.container.querySelectorAll('[data-slot="proxies-virtual-item"]'),
  ).find((el) => el.textContent?.includes('node-fail'))!
  expect(failItem.textContent).toContain('∞')
  expect(
    failItem.querySelector('[data-slot="tray-menu-action-button"]'),
  ).toHaveAttribute('data-checked', 'false')

  const untestedItem = Array.from(
    view.container.querySelectorAll('[data-slot="proxies-virtual-item"]'),
  ).find((el) => el.textContent?.includes('node-untested'))!
  expect(untestedItem.textContent).not.toMatch(/ms|∞/)
})

test('selecting a node closes on success and stays open with an error snackbar on failure', async () => {
  const proxies: Proxies_Serialize = {
    global: null,
    groups: [
      group('Main', {
        now: 'node-a',
        all: ['node-a', 'node-b'],
      }),
    ],
    nodes: {
      'node-a': node('node-a', { delay: 20 }),
      'node-b': node('node-b', { delay: 40 }),
    },
  }

  const failing = await renderTrayRoute({
    path: '/tray-menu/proxies/group/Main',
    proxies,
    onSelectProxy: async () => {
      throw new Error('core rejected')
    },
  })

  await page.getByRole('button', { name: 'node-b' }).click()
  await expect
    .element(
      page.getByText(
        m.proxies_select_failed_message({ group: 'Main', name: 'node-b' }),
      ),
    )
    .toBeInTheDocument()
  expect(failing.windowMock.close).not.toHaveBeenCalled()
  await failing.view.unmount()

  const succeeding = await renderTrayRoute({
    path: '/tray-menu/proxies/group/Main',
    proxies,
  })
  await page.getByRole('button', { name: 'node-b' }).click()
  await expect.poll(() => succeeding.windowMock.close).toHaveBeenCalledOnce()
})

test('non-selectable group ignores selection, stays readable, and still allows single-node delay test', async () => {
  const proxies: Proxies_Serialize = {
    global: null,
    groups: [
      group('Auto', {
        type: 'URLTest',
        now: 'node-a',
        all: ['node-a'],
        delayKey: 'Auto',
        expectedStatus: '*',
        capabilities: { select: false, clearFixed: false },
      }),
    ],
    nodes: {
      'node-a': node('node-a', {
        delay: 50,
        provider: 'sub-1',
        extra: { Auto: sample(50) },
      }),
    },
  }

  const delayDone = Promise.withResolvers<{ delay: number }>()
  const { calls, windowMock } = await renderTrayRoute({
    path: '/tray-menu/proxies/group/Auto',
    proxies,
    onProxyDelay: () => delayDone.promise,
  })

  const selectBtn = page.getByRole('button', { name: 'node-a', exact: true })
  await expect.element(selectBtn).toHaveAttribute('aria-disabled', 'true')
  await expect.element(selectBtn).toHaveAttribute('aria-pressed', 'true')
  const selectBtnElement = selectBtn.element() as HTMLElement
  selectBtnElement.click()
  expect(calls.filter((call) => call.method === 'select_proxy')).toHaveLength(0)

  const delayBtn = page.getByRole('button', {
    name: `${m.proxies_node_action_test_delay()}: node-a`,
  })
  await delayBtn.click()
  await expect.element(delayBtn).toHaveAttribute('aria-busy', 'true')
  delayDone.resolve({ delay: 23 })

  await expect
    .poll(() =>
      calls.find((call) => call.method === 'clash_api_get_proxy_delay'),
    )
    .toMatchObject({
      params: {
        name: 'node-a',
        provider: 'sub-1',
        group: 'Auto',
        expected: null,
      },
    })
  await expect.element(delayBtn.getByText('23 ms')).toBeInTheDocument()
  expect(windowMock.close).not.toHaveBeenCalled()
})

test('group delay test uses GLOBAL in global mode and passes expectedStatus', async () => {
  const proxies: Proxies_Serialize = {
    global: group('GLOBAL', {
      now: 'node-a',
      all: ['node-a'],
      expectedStatus: '204',
    }),
    groups: [group('RuleGroup', { now: 'node-a', all: ['node-a'] })],
    nodes: {
      'node-a': node('node-a', { delay: 100 }),
    },
  }

  const { calls } = await renderTrayRoute({
    path: '/tray-menu/proxies/group/RuleGroup',
    proxies,
    mode: 'global',
    onGroupDelay: async () => ({ 'node-a': 31 }),
  })

  await page
    .getByRole('button', { name: m.proxies_group_delay_test_title() })
    .click()

  await expect
    .poll(() =>
      calls.find((call) => call.method === 'clash_api_get_group_delay'),
    )
    .toMatchObject({
      params: {
        group: 'GLOBAL',
        expected: '204',
      },
    })
})

test('clear fixed button reports failure in snackbar without closing the tray menu', async () => {
  const proxies: Proxies_Serialize = {
    global: null,
    groups: [
      group('Auto', {
        type: 'URLTest',
        now: 'node-a',
        fixed: 'node-a',
        all: ['node-a'],
        capabilities: { select: true, clearFixed: true },
      }),
    ],
    nodes: {
      'node-a': node('node-a', { delay: 50 }),
    },
  }

  const { windowMock } = await renderTrayRoute({
    path: '/tray-menu/proxies/group/Auto',
    proxies,
    onClearFixed: async () => {
      throw new Error('clear failed')
    },
  })

  await page
    .getByRole('button', { name: m.proxies_group_clear_fixed_button() })
    .click()

  await expect
    .element(
      page.getByText(m.proxies_clear_fixed_failed_message({ group: 'Auto' })),
    )
    .toBeInTheDocument()
  expect(windowMock.close).not.toHaveBeenCalled()
})

test('single-node and group delay test failures show an error snackbar without closing', async () => {
  const proxies: Proxies_Serialize = {
    global: null,
    groups: [
      group('Main', {
        now: 'node-a',
        all: ['node-a'],
      }),
    ],
    nodes: {
      'node-a': node('node-a', { delay: 50 }),
    },
  }

  const { calls, windowMock } = await renderTrayRoute({
    path: '/tray-menu/proxies/group/Main',
    proxies,
    onProxyDelay: async () => {
      throw new Error('timeout')
    },
    onGroupDelay: async () => {
      throw new Error('group timeout')
    },
  })

  await page
    .getByRole('button', {
      name: `${m.proxies_node_action_test_delay()}: node-a`,
    })
    .click()
  await expect
    .element(page.getByText(`node-a: ${m.proxies_delay_history_failed()}`))
    .toBeInTheDocument()
  expect(calls.filter((call) => call.method === 'select_proxy')).toHaveLength(0)
  expect(windowMock.close).not.toHaveBeenCalled()

  await page
    .getByRole('button', { name: m.proxies_group_delay_test_title() })
    .click()
  await expect
    .element(page.getByRole('alert'))
    .toHaveTextContent(m.proxies_group_delay_test_title())
  expect(windowMock.close).not.toHaveBeenCalled()
})
