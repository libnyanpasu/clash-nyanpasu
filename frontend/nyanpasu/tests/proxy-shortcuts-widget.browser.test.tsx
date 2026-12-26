import '@fontsource-variable/inter'
import '@/assets/styles/index.css'
import '@/assets/styles/tailwind.css'
import '@nyanpasu/theme/styles/theme.css'
import { useState } from 'react'
import { expect, test, type TestContext } from 'vitest'
import { render } from 'vitest-browser-react'
import { DndGridProvider } from '@nyanpasu/ui/dnd-grid'
import { TooltipProvider } from '@nyanpasu/ui/tooltip'
import { BlockTaskProvider } from '@/components/providers/block-task-provider'
import type { DashboardItem } from '@/components/widgets/consts'
import { ProxyShortcutsWidget } from '@/components/widgets/legacy-widgets'
import { DashboardProvider } from '@/components/widgets/provider'
import { WidgetId } from '@/components/widgets/widget-config'
import { m } from '@/paraglide/messages'
import { DndContext } from '@dnd-kit/core'
import type { PlatformInfo } from '@nyanpasu/platform'
import { PlatformProvider } from '@nyanpasu/platform/react'
import {
  createIconTransport,
  createRpcClient,
  type RpcEventTransport,
} from '@nyanpasu/rpc'
import { QueryClient } from '@tanstack/react-query'
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from '@tanstack/react-router'
import { TestQueryProvider } from './query-provider'

const items: DashboardItem[] = [
  { id: 'p', type: WidgetId.ProxyShortcuts, x: 0, y: 0, w: 3, h: 2 },
]
const ctl: { setW: (width: number) => void } = { setW: () => {} }
const size = { height: 190 }

function Scene() {
  const [w, setW] = useState(255)
  const { height } = size
  ctl.setW = setW
  return (
    <BlockTaskProvider>
      <DashboardProvider>
        <DndContext>
          <DndGridProvider
            value={{
              displayItems: items,
              getItemRect: () => ({ left: 0, top: 0, width: w, height }),
              dropInfoMap: {},
              activeItemId: null,
              resizingItemId: null,
              disabled: true,
              sourceOnly: false,
              dragIdPrefix: '',
              isOverlay: false,
              constraintsMapRef: { current: {} },
              onResizeStart: () => {},
              onResizeMove: () => {},
              onResizeEnd: () => {},
            }}
          >
            <TooltipProvider>
              <div
                style={{ width: 600, height, position: 'relative' }}
                id="host"
              >
                <ProxyShortcutsWidget id="p" />
              </div>
            </TooltipProvider>
          </DndGridProvider>
        </DndContext>
      </DashboardProvider>
    </BlockTaskProvider>
  )
}

async function renderWidget(
  onTestFinished: TestContext['onTestFinished'],
  responses: Record<string, unknown> = {},
  platform: PlatformInfo = { surface: 'desktop', clientOs: 'linux' },
) {
  const invoke = async (method: string) => {
    if (method in responses) {
      const response = responses[method]
      return typeof response === 'function' ? await response() : response
    }
    switch (method) {
      case 'get_app_settings':
        return { enable_system_proxy: false }
      case 'get_clash_settings':
        return { enable_tun_mode: false }
      case 'get_sys_proxy':
        return { enable: false, server: ':0', bypass: '' }
      case 'clash_api_get_settings':
        return { 'mixed-port': 7890 }
      default:
        return null
    }
  }
  const events: RpcEventTransport = {
    listen: async () => () => {},
    once: async () => () => {},
    emit: async () => {},
    listenResync: () => () => {},
    dispose: () => {},
  }
  const rpc = createRpcClient({
    icons: createIconTransport(false),
    commands: { invoke: async (m: string) => invoke(m) as never },
    events,
  })
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } },
  })
  const rootRoute = createRootRoute({ component: Outlet })
  const route = createRoute({
    getParentRoute: () => rootRoute,
    path: '/main/dashboard',
    component: Scene,
  })
  const router = createRouter({
    routeTree: rootRoute.addChildren([route]),
    history: createMemoryHistory({ initialEntries: ['/main/dashboard'] }),
  })
  const screen = await render(
    <PlatformProvider platform={platform}>
      <TestQueryProvider client={queryClient} rpc={rpc}>
        <RouterProvider router={router} />
      </TestQueryProvider>
    </PlatformProvider>,
  )
  onTestFinished(async () => {
    await screen.unmount()
    queryClient.clear()
  })
}

const tile = (label: string) =>
  document.querySelector<HTMLElement>(
    `#host [data-slot="proxy-status-tile"][aria-label="${label}"]`,
  )

const tileState = (label: string) => tile(label)?.dataset.state

const tileText = (label: string) =>
  tile(label)?.querySelector('[data-slot="proxy-status-tile-state"]')
    ?.textContent

const systemLabel = m.settings_system_proxy_system_proxy_label()
const tunLabel = m.settings_system_proxy_tun_mode_label()

test('the proxy tiles settle instead of flickering in a narrow widget', async ({
  onTestFinished,
}) => {
  await renderWidget(onTestFinished)
  await expect
    .poll(() => tileText(systemLabel))
    .toBe(m.dashboard_widget_proxy_shortcuts_state_off())
  await document.fonts.load('700 16px "Inter Variable"')
  const host = document.getElementById('host')!
  let mutations = 0
  const observer = new MutationObserver((records) => {
    mutations += records.length
  })
  observer.observe(host, {
    subtree: true,
    childList: true,
    attributes: true,
    characterData: true,
  })
  onTestFinished(() => observer.disconnect())

  for (const width of [190, 220, 255]) {
    ctl.setW(width)
    await new Promise((resolve) => setTimeout(resolve, 100))
    mutations = 0
    await new Promise((resolve) => setTimeout(resolve, 200))

    expect(mutations, `${width}px`).toBe(0)
  }
})

test.for([{ systemProxy: true }, { systemProxy: false }])(
  'a failed TUN listener with system proxy $systemProxy shows it is not running',
  { timeout: 20_000 },
  async ({ systemProxy }, { onTestFinished }) => {
    await renderWidget(onTestFinished, {
      get_app_settings: { enable_system_proxy: systemProxy },
      get_clash_settings: { enable_tun_mode: true },
      get_sys_proxy: {
        enable: systemProxy,
        server: '127.0.0.1:7890',
        bypass: '',
      },
      clash_api_get_settings: { 'mixed-port': 7890, 'tun-enabled': false },
      get_clash_config: { mixed_port: 7890, enable_tun_mode: true },
      get_core_status_summary: {
        controller: 'NamedPipe',
        host: 'local',
        connectivity: { kind: 'connected' },
        generation: 1,
        state: { Running: { epoch: 1 } },
        state_changed_at: 1,
        revision: null,
        healthy: true,
      },
    })
    await expect
      .poll(() => tileText(tunLabel), { timeout: 12_000 })
      .toBe(m.dashboard_widget_proxy_status_tun_inactive())
    expect(tileState(tunLabel)).toBe('error')
    await expect
      .poll(() => tileText(systemLabel))
      .toBe(
        systemProxy
          ? m.dashboard_widget_proxy_shortcuts_state_on()
          : m.dashboard_widget_proxy_shortcuts_state_off(),
      )
  },
)

test('toggling a tile shows the work running and then the proxy on', async ({
  onTestFinished,
}) => {
  let enabled = false
  const patch = Promise.withResolvers<void>()
  await renderWidget(onTestFinished, {
    get_app_settings: () => ({ enable_system_proxy: enabled }),
    patch_system_settings: async () => {
      await patch.promise
      enabled = true
      return null
    },
  })
  await expect.poll(() => tileState(systemLabel)).toBe('idle')
  await expect.poll(() => tile(systemLabel)?.matches(':disabled')).toBe(false)

  tile(systemLabel)!.click()

  await expect.poll(() => tileState(systemLabel)).toBe('running')
  expect(tileText(systemLabel)).toBe(
    m.dashboard_widget_proxy_shortcuts_state_turning_on(),
  )
  expect(tile(systemLabel)!.getAttribute('aria-busy')).toBe('true')

  patch.resolve()

  await expect.poll(() => tileState(systemLabel)).toBe('active')
  expect(tile(systemLabel)!.getAttribute('aria-checked')).toBe('true')
})

test('a system proxy taken by another program shows an error', async ({
  onTestFinished,
}) => {
  await renderWidget(onTestFinished, {
    get_app_settings: { enable_system_proxy: true },
    get_sys_proxy: { enable: true, server: '127.0.0.1:9999', bypass: '' },
  })

  await expect.poll(() => tileState(systemLabel)).toBe('error')
  expect(tileText(systemLabel)).toBe(m.dashboard_widget_proxy_status_occupied())
})

test('three tiles fit the smallest widget', async ({ onTestFinished }) => {
  size.height = 144
  onTestFinished(() => {
    size.height = 190
  })
  await renderWidget(onTestFinished, {
    get_app_settings: { enable_system_proxy: true, core: 'mihomo' },
    get_sys_proxy: { enable: true, server: '127.0.0.1:9999', bypass: '' },
  })
  ctl.setW(224)

  await expect.poll(() => tileState(systemLabel)).toBe('error')
  await expect
    .poll(
      () =>
        document.querySelectorAll('#host [data-slot="proxy-status-tile"]')
          .length,
    )
    .toBe(3)
  await document.fonts.load('600 16px "Inter Variable"')

  const group = document.querySelector<HTMLElement>(
    '#host [data-slot="proxy-shortcut-buttons"]',
  )!
  await expect.poll(() => group.getBoundingClientRect().width).toBe(224)
  expect(group.scrollWidth).toBeLessThanOrEqual(group.clientWidth)
  for (const element of group.querySelectorAll<HTMLElement>(
    '[data-slot="proxy-status-tile"]',
  )) {
    const bounds = element.getBoundingClientRect()
    for (const part of element.querySelectorAll(
      '[data-slot="proxy-status-tile-icon"], [data-slot="proxy-status-tile-label"], [data-slot="proxy-status-tile-state"]',
    )) {
      const rect = part.getBoundingClientRect()
      expect(rect.top).toBeGreaterThanOrEqual(bounds.top)
      expect(rect.bottom).toBeLessThanOrEqual(bounds.bottom)
      expect(rect.right).toBeLessThanOrEqual(bounds.right)
    }
  }
})

test('a router, which has no system proxy, offers no desktop tile', async ({
  onTestFinished,
}) => {
  await renderWidget(
    onTestFinished,
    {},
    { surface: 'browser', clientOs: 'linux', backendHost: 'openwrt' },
  )

  await expect
    .poll(() =>
      document.querySelector('#host [data-slot="proxy-shortcuts-unavailable"]'),
    )
    .not.toBeNull()
  expect(
    document.querySelector('#host [data-slot="proxy-status-tile"]'),
  ).toBeNull()
})
