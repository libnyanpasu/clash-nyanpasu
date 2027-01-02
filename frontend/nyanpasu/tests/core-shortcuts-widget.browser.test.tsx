import '@/assets/styles/tailwind.css'
import '@nyanpasu/theme/styles/theme.css'
import { createElement, type ComponentProps, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'
import { DndGridProvider } from '@nyanpasu/ui/dnd-grid'
import { TooltipProvider } from '@nyanpasu/ui/tooltip'
import { BlockTaskProvider } from '@/components/providers/block-task-provider'
import { CoreShortcutsWidget } from '@/components/widgets/legacy-widgets'
import { DashboardProvider } from '@/components/widgets/provider'
import { m } from '@/paraglide/messages'
import { DndContext } from '@dnd-kit/core'
import { KvStorageProvider, RpcProvider } from '@nyanpasu/query/provider'
import {
  createIconTransport,
  createRpcClient,
  type RpcEventTransport,
} from '@nyanpasu/rpc'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

vi.mock('@tanstack/react-router', async (importOriginal) => {
  const original =
    await importOriginal<typeof import('@tanstack/react-router')>()
  return {
    ...original,
    Link: ({
      children,
      to,
      search,
      ...props
    }: ComponentProps<'a'> & {
      to?: string
      search?: Record<string, unknown>
      children: ReactNode
    }) => {
      const query = search
        ? `?${new URLSearchParams(
            Object.entries(search)
              .filter(([, value]) => value != null)
              .map(([key, value]) => [key, String(value)]),
          ).toString()}`
        : ''
      return createElement(
        'a',
        { href: `${to ?? ''}${query}`, ...props },
        children,
      )
    },
  }
})

// Reads that carry the daemon's directories, the core's controller endpoint
// and failure text, or any other diagnostic text: an ordinary dashboard must
// not issue them.
const PROTECTED_READS = [
  'get_core_status',
  'status_service',
  'get_configuration_status',
]

const events: RpcEventTransport = {
  listen: async () => () => {},
  once: async () => () => {},
  emit: async () => {},
  listenResync: () => () => {},
  dispose: () => {},
}

function mountWidget(
  onTestFinished: (fn: () => void) => void,
  summaries: {
    core: unknown
    service: unknown
    appSettings?: Record<string, unknown>
    clashSettings?: Record<string, unknown>
    restartError?: Error
    restartGate?: Promise<void>
  },
  size: { w: number; h: number; width: number; height: number } = {
    w: 4,
    h: 3,
    width: 340,
    height: 240,
  },
) {
  const invoke = vi.fn(async (method: string) => {
    if (PROTECTED_READS.includes(method)) {
      throw new Error(`Protected read on ordinary bootstrap: ${method}`)
    }
    switch (method) {
      case 'get_core_status_summary':
        return summaries.core
      case 'get_service_status_summary':
        return summaries.service
      case 'get_app_settings':
        return {
          core: 'mihomo-alpha',
          enable_service_mode: false,
          enable_system_proxy: false,
          ...(summaries.appSettings ?? {}),
        }
      case 'get_clash_settings':
        return {
          enable_tun_mode: false,
          ...(summaries.clashSettings ?? {}),
        }
      case 'list_core_slots_summary':
        return [
          { core: 'mihomo-alpha', version: 'alpha-8800161', source: 'managed' },
        ]
      case 'inspect_core_catalog_summary':
        return []
      case 'restart_sidecar':
        await summaries.restartGate
        if (summaries.restartError) {
          throw summaries.restartError
        }
        return null
      case 'get_storage_item':
        return { value: null, revision: 0 }
      default:
        return null
    }
  })
  const rpc = createRpcClient({
    icons: createIconTransport(false),
    commands: {
      invoke: async <T,>(method: string) => (await invoke(method)) as T,
    },
    events,
  })
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  const container = document.createElement('div')
  // The widget is a size container, so its host must give it a definite size.
  container.style.width = `${size.width}px`
  container.style.height = `${size.height}px`
  document.body.append(container)
  const root = createRoot(container)
  root.render(
    <RpcProvider rpc={rpc}>
      <QueryClientProvider client={client}>
        <BlockTaskProvider>
          <KvStorageProvider>
            <DashboardProvider>
              <TooltipProvider>
                <DndContext>
                  <DndGridProvider
                    value={{
                      displayItems: [
                        { id: 'core', x: 0, y: 0, w: size.w, h: size.h },
                      ],
                      getItemRect: () => ({
                        left: 0,
                        top: 0,
                        width: size.width,
                        height: size.height,
                      }),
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
                    <CoreShortcutsWidget id="core" onCloseClick={() => {}} />
                  </DndGridProvider>
                </DndContext>
              </TooltipProvider>
            </DashboardProvider>
          </KvStorageProvider>
        </BlockTaskProvider>
      </QueryClientProvider>
    </RpcProvider>,
  )
  onTestFinished(() => {
    root.unmount()
    client.clear()
    container.remove()
    rpc.dispose()
  })
  return {
    container,
    invoke,
    badge: () =>
      container
        .querySelector('[data-slot="core-status-badge"]')
        ?.textContent?.trim(),
    pill: () =>
      container
        .querySelector('[data-slot="core-status-text"]')
        ?.textContent?.trim(),
    headline: () =>
      container
        .querySelector('[data-slot="core-issue-headline"]')
        ?.textContent?.trim(),
    shapeState: () =>
      container
        .querySelector('[data-slot="status-shape"]')
        ?.getAttribute('data-state'),
    restartButton: () =>
      container.querySelector<HTMLButtonElement>('[data-slot="core-restart"]'),
    detail: () =>
      container
        .querySelector('[data-slot="core-issue-detail"]')
        ?.textContent?.trim(),
    primaryAction: () =>
      container.querySelector('[data-slot="core-issue-primary-action"]'),
    secondaryAction: () =>
      container.querySelector('[data-slot="core-issue-secondary-action"]'),
  }
}

const service = (
  status: string,
  phase: string,
  overrides: Record<string, unknown> = {},
) => ({
  name: 'nyanpasu-service',
  version: '2.0.3',
  status,
  server_reported: status === 'running',
  phase,
  compat: { kind: 'compatible', server_version: '2.0.3' },
  restart_attempts: 0,
  ...overrides,
})

const core = (
  host: 'local' | 'service',
  state: unknown,
  overrides: Record<string, unknown> = {},
) => ({
  controller: 'NamedPipe',
  host,
  connectivity: { kind: 'connected' },
  generation: 1,
  state,
  state_changed_at: Date.now() - 3 * 60 * 60 * 1000,
  revision: null,
  healthy: true,
  ...overrides,
})

test('the dashboard core widget bootstraps from the safe summaries only', async ({
  onTestFinished,
}) => {
  const widget = mountWidget(onTestFinished, {
    core: core('local', { Running: { epoch: 1 } }),
    service: service('not_installed', 'not_installed'),
  })

  await expect
    .poll(widget.badge)
    .toBe(m.dashboard_widget_core_status_host_local())
  await expect.poll(widget.pill).toBe(m.dashboard_widget_core_status_running())
  expect(
    widget.container.querySelector('[data-slot="core-control-channel"]'),
  ).not.toBeNull()
  const methods = widget.invoke.mock.calls.map(([method]) => method)
  expect(methods).toContain('get_core_status_summary')
  expect(methods).toContain('list_core_slots_summary')
  expect(methods).toContain('get_service_status_summary')
  for (const protectedRead of PROTECTED_READS) {
    expect(methods).not.toContain(protectedRead)
  }
})

test('a user-stopped core shows not running with start action and logs link when flagged', async ({
  onTestFinished,
}) => {
  const widget = mountWidget(onTestFinished, {
    core: core('service', {
      Stopped: { has_reason: true, reason_kind: 'user' },
    }),
    service: service('running', 'ready'),
  })

  await expect
    .poll(widget.badge)
    .toBe(m.dashboard_widget_core_status_host_service())
  await expect
    .poll(widget.pill)
    .toBe(m.dashboard_widget_core_status_not_running())
  expect(widget.headline()).toBe(m.dashboard_widget_core_issue_not_running())
  expect(widget.primaryAction()?.textContent?.trim()).toBe(
    m.dashboard_widget_core_action_start(),
  )
  expect(widget.secondaryAction()?.getAttribute('href')).toBe(
    '/main/logs/list?source=core&view=process',
  )
  expect(
    widget.invoke.mock.calls.some(([method]) =>
      PROTECTED_READS.includes(method),
    ),
  ).toBe(false)
})

test('a crashed core shows stopped error pill, restart again button, and logs link', async ({
  onTestFinished,
}) => {
  const widget = mountWidget(onTestFinished, {
    core: core('local', {
      Stopped: { has_reason: true, reason_kind: 'error' },
    }),
    service: service('not_installed', 'not_installed'),
    appSettings: { enable_system_proxy: true },
  })

  await expect.poll(widget.pill).toBe(m.dashboard_widget_core_status_stopped())
  expect(widget.headline()).toBe(m.dashboard_widget_core_issue_crashed())
  expect(widget.detail()).toBe(
    `${m.dashboard_widget_core_issue_crashed_detail()} · ${m.dashboard_widget_core_issue_network_at_risk_proxy()}`,
  )
  expect(widget.primaryAction()?.textContent?.trim()).toBe(
    m.dashboard_widget_core_action_restart_again(),
  )
  expect(widget.secondaryAction()?.getAttribute('href')).toBe(
    '/main/logs/list?source=core&view=process',
  )
})

test('service unreachable shows error badge, unknown pill, and service settings action', async ({
  onTestFinished,
}) => {
  const widget = mountWidget(onTestFinished, {
    core: core(
      'service',
      { Running: { epoch: 1 } },
      { connectivity: { kind: 'degraded', desired: 'service' } },
    ),
    service: service('running', 'ready'),
  })

  await expect
    .poll(widget.badge)
    .toBe(m.dashboard_widget_core_status_host_unreachable())
  expect(widget.pill()).toBe(m.dashboard_widget_core_status_unknown())
  expect(widget.headline()).toBe(
    m.dashboard_widget_core_issue_service_unreachable(),
  )
  expect(widget.primaryAction()?.getAttribute('href')).toBe(
    '/main/settings/system/service',
  )
})

test('unresponsive control channel shows unresponsive pill and restarts core on click', async ({
  onTestFinished,
}) => {
  const widget = mountWidget(onTestFinished, {
    core: core('local', { Running: { epoch: 1 } }, { healthy: false }),
    service: service('not_installed', 'not_installed'),
    appSettings: { enable_system_proxy: true },
  })

  await expect
    .poll(widget.pill)
    .toBe(m.dashboard_widget_core_status_unresponsive())
  expect(widget.headline()).toBe(m.dashboard_widget_core_issue_unresponsive())
  expect(widget.detail()).toBe(
    m.dashboard_widget_core_issue_network_at_risk_proxy(),
  )
  expect(widget.secondaryAction()?.getAttribute('href')).toBe(
    '/main/settings/clash/control',
  )

  ;(widget.primaryAction() as HTMLButtonElement).click()
  await expect
    .poll(() =>
      widget.invoke.mock.calls.some(([method]) => method === 'restart_sidecar'),
    )
    .toBe(true)
})

test('incompatible service fallback shows tertiary host badge and navigates to service settings', async ({
  onTestFinished,
}) => {
  const widget = mountWidget(onTestFinished, {
    core: core('local', { Running: { epoch: 1 } }),
    service: service('running', 'incompatible', {
      compat: {
        kind: 'incompatible',
        server_version: '1.9.0',
        reason: 'version',
        bundled_version: '2.1.0',
      },
    }),
    appSettings: { enable_service_mode: true },
  })

  await expect
    .poll(widget.badge)
    .toBe(m.dashboard_widget_core_status_host_fallback())
  expect(widget.pill()).toBe(m.dashboard_widget_core_status_running())
  expect(widget.headline()).toBe(
    m.dashboard_widget_core_issue_fallback_incompatible(),
  )
  expect(widget.primaryAction()?.textContent?.trim()).toBe(
    m.dashboard_widget_core_action_go_update(),
  )
  expect(widget.primaryAction()?.getAttribute('href')).toBe(
    '/main/settings/system/service',
  )
})

test('restarting core shows attempt count and links to core logs', async ({
  onTestFinished,
}) => {
  const widget = mountWidget(onTestFinished, {
    core: core('service', { Restarting: { epoch: 2, attempt: 2 } }),
    service: service('running', 'ready'),
  })

  await expect
    .poll(widget.pill)
    .toBe(m.dashboard_widget_core_status_restarting())
  expect(widget.headline()).toBe(m.dashboard_widget_core_issue_restarting())
  expect(widget.detail()).toBe(
    m.dashboard_widget_core_issue_restarting_detail({ attempt: 2 }),
  )
  expect(widget.primaryAction()?.getAttribute('href')).toBe(
    '/main/logs/list?source=core&view=process',
  )
})

test('a healthy core restarts from its bottom line, turning the shape faster meanwhile', async ({
  onTestFinished,
}) => {
  let release = () => {}
  const widget = mountWidget(onTestFinished, {
    core: core('local', { Running: { epoch: 1 } }),
    service: service('not_installed', 'not_installed'),
    restartGate: new Promise<void>((resolve) => {
      release = resolve
    }),
  })

  await expect.poll(widget.shapeState).toBe('active')
  expect(widget.restartButton()?.textContent?.trim()).toBe(
    m.dashboard_widget_core_action_restart_again(),
  )
  expect(widget.headline()).toBeUndefined()

  widget.restartButton()!.click()

  await expect.poll(widget.shapeState).toBe('running')
  expect(widget.restartButton()?.disabled).toBe(true)
  await expect
    .poll(() =>
      widget.invoke.mock.calls.some(([method]) => method === 'restart_sidecar'),
    )
    .toBe(true)

  release()

  await expect.poll(widget.shapeState).toBe('active')
})

test('a crashed core shows the error shape', async ({ onTestFinished }) => {
  const widget = mountWidget(onTestFinished, {
    core: core('local', {
      Stopped: { has_reason: true, reason_kind: 'error' },
    }),
    service: service('not_installed', 'not_installed'),
  })

  await expect.poll(widget.shapeState).toBe('error')
})

test.for([
  { name: 'healthy', state: { Running: { epoch: 1 } } },
  {
    name: 'crashed',
    state: { Stopped: { has_reason: true, reason_kind: 'error' } },
  },
  { name: 'restarting', state: { Restarting: { epoch: 2, attempt: 2 } } },
])(
  'a $name core fits the minimum size without clipping',
  async ({ state }, { onTestFinished }) => {
    const widget = mountWidget(
      onTestFinished,
      {
        core: core('local', state),
        service: service('not_installed', 'not_installed'),
      },
      { w: 4, h: 2, width: 304, height: 144 },
    )

    await expect
      .poll(() => widget.badge())
      .toBe(m.dashboard_widget_core_status_host_local())

    const root = widget.container.querySelector('[data-slot="widget-root"]')!
    const card = root.querySelector('[data-slot="current-core-card"]')!
    expect(card.scrollHeight).toBeLessThanOrEqual(card.clientHeight)
    const bounds = root.getBoundingClientRect()
    for (const slot of [
      'core-name',
      'core-version',
      'core-running-row',
      'core-issue-row',
    ]) {
      const element = root.querySelector(`[data-slot="${slot}"]`)
      if (!element) continue
      const rect = element.getBoundingClientRect()
      expect(rect.height, slot).toBeGreaterThan(0)
      expect(rect.right, slot).toBeLessThanOrEqual(bounds.right)
      expect(rect.bottom, slot).toBeLessThanOrEqual(bounds.bottom)
    }
  },
)
