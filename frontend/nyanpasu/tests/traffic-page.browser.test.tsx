import type { ReactNode } from 'react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { render } from 'vitest-browser-react'
import { page, userEvent } from 'vitest/browser'
import { TooltipProvider } from '@nyanpasu/ui/tooltip'
import {
  keepReturn,
  type ReturnTicket,
} from '@/components/router/cross-navigation'
import { m } from '@/paraglide/messages'
import { getLocale, locales, overwriteGetLocale } from '@/paraglide/runtime'
import {
  dimensionName,
  largest,
  regionName,
  usageLabel,
} from '@/utils/traffic-usage'
import type {
  Dimension,
  ReportRequest,
  Topology,
  TopologyRequest,
  TrafficReport,
  UsageGroup,
  UsagePage,
} from '@nyanpasu/rpc/types'
import { focusManager, QueryClient } from '@tanstack/react-query'
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
  useNavigate,
  type AnyRoute,
} from '@tanstack/react-router'
import { clearMocks, mockIPC } from '@tauri-apps/api/mocks'
import { Route as indexRoute } from '../src/pages/(main)/main/topology'
import {
  LAYER_TEMPLATES,
  type LayerTemplate,
  type TrafficSearch,
} from '../src/pages/(main)/main/topology/_modules/search'
import TrafficLayout from '../src/pages/(main)/main/topology/_modules/traffic-layout'
import { TRAFFIC_VIEW_KV_KEY } from '../src/pages/(main)/main/topology/_modules/view-settings'
import { Route as rankingsRoute } from '../src/pages/(main)/main/topology/$dimension'
import { Route as flowRoute } from '../src/pages/(main)/main/topology/flow'
import { Route as mapRoute } from '../src/pages/(main)/main/topology/map'
import { Route as meowRoute } from '../src/pages/(main)/main/topology/meow'
import { Route as overviewRoute } from '../src/pages/(main)/main/topology/overview'
import { Route as trafficRoute } from '../src/pages/(main)/main/topology/route'
import {
  DEFAULT_TEST_CAPABILITIES,
  TestQueryProvider as QueryClientProvider,
} from './query-provider'

const productionTrafficRouteComponent = trafficRoute.options.component

// Generated commands take the desktop IPC path that `mockIPC` serves.
beforeEach(async () => {
  vi.stubGlobal('isTauri', true)
  await page.viewport(1280, 900)
})
afterEach(() => vi.unstubAllGlobals())

const backend = vi.hoisted(() => ({
  retention: '7d',
  core: 'mihomo',
  // The `refetchInterval` of every `useTrafficReport` call.
  intervals: [] as unknown[],
}))

vi.mock('@nyanpasu/query', async (importOriginal) => {
  const original = await importOriginal<typeof import('@nyanpasu/query')>()

  return {
    ...original,
    // Traffic reports use RPC, not live connection-detail frames. Keep the real
    // animated outlet while leaving that independent stream boundary out here.
    ClashConnectionDetailsFreezeBoundary: ({
      children,
    }: {
      children: ReactNode
    }) => children,
    useTrafficReport: (
      ...args: Parameters<typeof original.useTrafficReport>
    ) => {
      backend.intervals.push(args[1]?.refetchInterval)
      return original.useTrafficReport(...args)
    },
    useSetting: (key: string) => ({
      value: key === 'core' ? backend.core : backend.retention,
    }),
    useProfile: () => ({
      query: { data: { items: [{ uid: 'main', name: 'Main profile' }] } },
    }),
    useProfileListing: () => ({
      data: { items: [{ uid: 'main', name: 'Main profile' }] },
    }),
  }
})

const usage = (upload: number, download: number, connections: number) => ({
  bytes: { upload, download },
  connections,
})

const group = (key: string, bytes = 1024): UsageGroup => ({
  key,
  usage: usage(bytes, bytes * 2, 3),
  current_rate: null,
})

const ranking = (
  dimension: TrafficReport['rankings'][number]['dimension'],
  groups: UsageGroup[],
  distinct = groups.length,
) => ({ dimension, distinct, groups, other: usage(512, 512, 1) })

const report: TrafficReport = {
  total: usage(1024, 4096, 12),
  current_rate: null,
  rankings: [
    ranking('source', [group('192.168.1.2', 4096), group('unknown', 512)], 7),
    ranking('inbound', [group('mixed')]),
    ranking('target', [group('example.com', 4096), group('api.example.com')]),
    ranking('exit', [group('Node-A')]),
    ranking('process', [group('C:/Tools/curl.exe')], 3),
  ],
  topology: null,
}

const nodeId = (layer: number, key: string | null) =>
  JSON.stringify([layer, key])

// Every layer has one value and the node that merges the rest; every node
// reaches every node of the next layer.
function topologyFor({ layers }: TopologyRequest): Topology {
  const keys = (dimension: Dimension, index: number) =>
    dimension === 'source_region'
      ? ['CN', null]
      : dimension === 'destination_region'
        ? ['US', 'unknown']
        : dimension === 'destination_basis'
          ? rpc.basisKeys
          : [
              `${dimension}-${index}`,
              ...Array.from(
                {
                  length:
                    dimension === 'exit'
                      ? (rpc.extraExitNodes ?? rpc.extraNodes)
                      : rpc.extraNodes,
                },
                (_, extra) => `${dimension}-${index}-${extra}`,
              ),
              null,
            ]
  const nodes = layers.flatMap((dimension, layer) =>
    keys(dimension, layer).map((key) => ({
      id: nodeId(layer, key),
      layer,
      key,
      usage: usage(1024, 2048, 3),
    })),
  )
  const edges = nodes.flatMap((source) =>
    nodes
      .filter((target) => target.layer === source.layer + 1)
      .map((target) => ({
        source: source.id,
        target: target.id,
        usage: usage(512, 512, 1),
      })),
  )

  return { nodes, edges }
}

type RpcCall = { method: string; params: Record<string, unknown> }

const rpc = vi.hoisted(() => ({
  reports: [] as ReportRequest[],
  pages: [] as Array<Record<string, unknown>>,
  unavailable: false,
  // Pending while set: no traffic report has arrived yet.
  holdReport: undefined as Promise<void> | undefined,
  releaseReport: undefined as (() => void) | undefined,
  // Pending while set: the map's report does not arrive until it resolves.
  holdMap: undefined as Promise<void> | undefined,
  emptyTopology: false,
  usageError: false,
  // Nodes besides the first and the merged one in each layer of a flow.
  extraNodes: 0,
  // The same for the exit layer; the default follows `extraNodes`.
  extraExitNodes: undefined as number | undefined,
  // How the map's destination regions were located.
  basisKeys: ['dialed', 'resolved'],
  // The KV store, by key.
  storage: new Map<string, string>(),
  storageRevision: 0,
}))

function mockBackend(pages: Record<string, UsagePage> = {}) {
  mockIPC(async (command, args) => {
    if (command !== 'call_rpc') return

    const { method, params } = args as RpcCall

    if (method === 'query_traffic_report') {
      rpc.reports.push(params.request as ReportRequest)

      if (rpc.unavailable) throw new Error('traffic recording is unavailable')

      const { topology } = params.request as ReportRequest

      if (rpc.holdReport) await rpc.holdReport
      if (topology?.layers.includes('source_region')) await rpc.holdMap

      return {
        ...report,
        topology:
          topology &&
          (rpc.emptyTopology
            ? { nodes: [], edges: [] }
            : topologyFor(topology)),
      }
    }

    if (method === 'query_traffic_usage') {
      rpc.pages.push(params)

      if (rpc.usageError) throw new Error('traffic recording is unavailable')

      const after = params.after as { key: string } | null

      return (
        pages[after?.key ?? ''] ?? {
          total: report.total,
          groups:
            report.rankings.find(
              ({ dimension }) => dimension === params.groupBy,
            )?.groups ?? [],
          other: usage(0, 0, 0),
          next: null,
        }
      )
    }

    if (method === 'get_storage_item') {
      return {
        value: rpc.storage.get(params.key as string) ?? null,
        revision: rpc.storageRevision,
      }
    }

    if (method === 'set_storage_item') {
      rpc.storage.set(params.key as string, params.value as string)
      rpc.storageRevision += 1
      return rpc.storageRevision
    }

    throw new Error(`unexpected rpc ${method}`)
  })
}

function TestTrafficLayout({
  onViewConnections,
  toolbarStart,
}: {
  onViewConnections?: () => void
  toolbarStart?: ReactNode
}) {
  const search = trafficRoute.useSearch()
  const navigate = useNavigate()

  return (
    <TrafficLayout
      search={search}
      onSearchChange={(update) =>
        navigate({
          to: '.',
          search: (previous) => ({
            ...previous,
            ...update,
            view: undefined,
          }),
          state: keepReturn,
        })
      }
      onViewConnections={onViewConnections}
      toolbarStart={toolbarStart}
    />
  )
}

function initialEntry(
  initial?: Partial<TrafficSearch>,
  path = '/main/topology',
) {
  const params = new URLSearchParams()

  for (const [key, value] of Object.entries(initial ?? {})) {
    if (value === undefined) continue

    params.set(key, typeof value === 'string' ? value : JSON.stringify(value))
  }

  const query = params.toString()
  return `${path}${query ? `?${query}` : ''}`
}

function createTestRoute(
  fileRoute: { options: object },
  id: string,
  path: string,
  parentRoute: AnyRoute,
) {
  const getParentRoute = () => parentRoute
  const route = createRoute({
    ...fileRoute.options,
    path,
    getParentRoute,
  } as never)

  return route.update({ id, path, getParentRoute } as never)
}

async function openRoute(
  onTestFinished: (fn: () => void | Promise<void>) => void,
  initial?: Partial<TrafficSearch>,
  props?: { onViewConnections?: () => void; toolbarStart?: ReactNode },
  initialState?: { returnTo: ReturnTicket },
  options?: {
    allowMeow?: boolean
    initialPath?: '/main/topology' | '/main/topology/overview'
    path?: string
  },
) {
  const rootRoute = createRootRoute({
    component: () => (
      <div className="flex h-dvh w-dvw">
        <Outlet />
      </div>
    ),
  })
  const topologyRoute = createTestRoute(
    trafficRoute,
    '/main/topology',
    '/main/topology',
    rootRoute,
  ).update({
    component: props
      ? () => <TestTrafficLayout {...props} />
      : productionTrafficRouteComponent,
  } as never)
  const routeTree = rootRoute.addChildren([
    topologyRoute.addChildren([
      createTestRoute(indexRoute, '/', '/', topologyRoute),
      createTestRoute(overviewRoute, '/overview/', '/overview/', topologyRoute),
      createTestRoute(flowRoute, '/flow/', '/flow/', topologyRoute),
      createTestRoute(mapRoute, '/map/', '/map/', topologyRoute),
      createTestRoute(meowRoute, '/meow/', '/meow/', topologyRoute),
      createTestRoute(
        rankingsRoute,
        '/$dimension/',
        '/$dimension/',
        topologyRoute,
      ),
    ] as never),
  ] as never)
  const history = createMemoryHistory({
    initialEntries: [
      options?.path ??
        initialEntry(
          initial,
          options?.initialPath ??
            (initial?.view ? '/main/topology' : '/main/topology/overview'),
        ),
    ],
  })
  if (initialState) history.replace(history.location.href, initialState)
  const router = createRouter({
    routeTree: routeTree as unknown as AnyRoute,
    history,
    context: {},
  })
  await router.load()
  const queries = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const commands = [
    {
      name: 'get_app_settings',
      permission: { resource: 'settings' as const, access: 'read' as const },
      effect: 'query' as const,
      sensitive: false,
      allowed: true,
    },
    ...['get_meow_statistics', 'query_meow_traffic_ledger'].map((name) => ({
      name,
      permission: { resource: 'traffic' as const, access: 'read' as const },
      effect: 'query' as const,
      sensitive: true,
      allowed: true,
    })),
  ]
  const view = await render(
    <QueryClientProvider
      client={queries}
      capabilities={{
        ...DEFAULT_TEST_CAPABILITIES,
        commands: options?.allowMeow ? commands : [],
      }}
    >
      <TooltipProvider>
        <RouterProvider router={router} />
      </TooltipProvider>
    </QueryClientProvider>,
  )

  onTestFinished(async () => {
    rpc.releaseReport?.()
    rpc.releaseReport = undefined
    rpc.holdReport = undefined
    await view.unmount()
    queries.clear()
    clearMocks()
    // The KV store caches what it reads.
    localStorage.removeItem(`nyanpasu-kv-:${btoa(TRAFFIC_VIEW_KV_KEY)}`)
    rpc.storage.clear()
    rpc.reports = []
    rpc.pages = []
    rpc.unavailable = false
    rpc.holdReport = undefined
    rpc.holdMap = undefined
    rpc.emptyTopology = false
    rpc.usageError = false
    rpc.extraNodes = 0
    rpc.extraExitNodes = undefined
    rpc.basisKeys = ['dialed', 'resolved']
    backend.retention = '7d'
    backend.core = 'mihomo'
    backend.intervals = []
  })

  return { view, router }
}

async function renderHub(
  onTestFinished: (fn: () => void | Promise<void>) => void,
  allowMeow: boolean,
) {
  // Mobile shows the hub at the bare parent URL instead of redirecting.
  await page.viewport(390, 900)
  onTestFinished(() => page.viewport(1280, 900))
  return openRoute(onTestFinished, undefined, undefined, undefined, {
    allowMeow,
    initialPath: '/main/topology',
  })
}

async function open(
  onTestFinished: (fn: () => void | Promise<void>) => void,
  initial?: Partial<TrafficSearch>,
  props?: { onViewConnections?: () => void; toolbarStart?: ReactNode },
) {
  return (await openRoute(onTestFinished, initial, props)).view
}

const last = () => rpc.reports.at(-1)!

// A closed dropdown menu keeps the page hidden from role queries until its
// exit animation finishes, so wait for the portal to unmount before the next
// assertion.
const chooseToolbarMenu = async (
  view: Awaited<ReturnType<typeof open>>,
  menu: string,
  option: string | RegExp,
) => {
  await view.getByRole('button', { name: menu }).click()
  await view.getByRole('menuitemradio', { name: option }).click()
  await expect.poll(() => document.querySelector('[role="menu"]')).toBeNull()
}

const sidebarItem = (view: Awaited<ReturnType<typeof open>>, name: string) =>
  view
    .getByRole('complementary', { name: m.traffic_sidebar() })
    .getByRole('link', { name })

test('the first request is the last hour of everything, unfiltered', async ({
  onTestFinished,
}) => {
  mockBackend()
  const view = await open(onTestFinished)

  await expect.poll(() => rpc.reports.length).toBeGreaterThan(0)
  expect(rpc.reports[0]).toEqual({
    query: { range: 'last_hour', scope: 'all', filters: [] },
    metric: 'bytes',
    rankings: ['process', 'target', 'exit', 'source', 'inbound'],
    ranking_limit: 5,
    topology: null,
  })
  // Overview uses one report for its cards and all five rankings.
  expect(rpc.reports.every((r) => r.rankings.length === 5)).toBe(true)
  expect(rpc.reports.every((r) => r.ranking_limit === 5)).toBe(true)
  // The exit and the inbound have one value each, so they share a card.
  await expect
    .poll(() =>
      [...document.querySelectorAll('[data-slot="traffic-ranking"] h2')].map(
        (title) => title.textContent,
      ),
    )
    .toEqual([
      m.traffic_rank_process(),
      m.traffic_rank_target(),
      m.traffic_rank_source(),
    ])
  const single = view.getByRole('group', { name: m.traffic_rank_single() })
  await expect
    .element(single.getByRole('button', { name: /Node-A/ }))
    .toBeInTheDocument()
  await expect
    .element(single.getByRole('button', { name: /mixed/ }))
    .toBeInTheDocument()
  await expect
    .element(
      view.getByRole('heading', { name: m.traffic_overview(), level: 1 }),
    )
    .toBeInTheDocument()

  // No current rate here; devices count the distinct sources, not the rows.
  await expect
    .poll(() =>
      [...document.querySelectorAll('[data-slot="traffic-stat"]')].map(
        (card) => card.textContent,
      ),
    )
    .toEqual([
      expect.stringContaining('5.00 KiB'),
      expect.stringContaining('12'),
      `${m.traffic_stat_rate()}—`,
      `${dimensionName('process')}3`,
      `${dimensionName('target')}2`,
      `${dimensionName('exit')}1`,
      `${dimensionName('source')}7`,
      `${dimensionName('inbound')}1`,
    ])
})

test('the route stores category selection and filters in search state', async ({
  onTestFinished,
}) => {
  mockBackend()
  const { view, router } = await openRoute(onTestFinished, {
    range: 'last7_days',
    scope: 'closed',
  })
  const routeSearch = () =>
    router.state.location.search as Record<string, unknown>

  await expect
    .element(
      view.getByRole('heading', { name: m.traffic_overview(), level: 1 }),
    )
    .toBeInTheDocument()
  expect(routeSearch()).toEqual(
    expect.objectContaining({
      range: 'last7_days',
      scope: 'closed',
    }),
  )
  expect(routeSearch()).not.toHaveProperty('view')

  await sidebarItem(view, dimensionName('process')).click()
  await expect
    .poll(() => router.state.location.pathname.replace(/\/$/, ''))
    .toBe('/main/topology/process')
  // The exiting overview has its own source row until its animation finishes.
  await expect
    .poll(() =>
      document.querySelector('[data-slot="traffic-overview-masonry"]'),
    )
    .toBeNull()
  await sidebarItem(view, dimensionName('source')).click()
  await expect
    .poll(() => router.state.location.pathname.replace(/\/$/, ''))
    .toBe('/main/topology/source')
  expect(routeSearch()).not.toHaveProperty('view')
  const sourceRow = view.getByRole('button', { name: /192\.168\.1\.2/ })
  await expect.element(sourceRow).toBeInTheDocument()
  await sourceRow.click()
  await expect
    .poll(() => routeSearch().filters)
    .toEqual([{ d: 'source', v: '192.168.1.2' }])

  await sidebarItem(view, m.topology_flow()).click()
  await expect
    .poll(() => router.state.location.pathname.replace(/\/$/, ''))
    .toBe('/main/topology/flow')
  await expect
    .poll(() => routeSearch())
    .toEqual(
      expect.objectContaining({
        range: 'last7_days',
        scope: 'closed',
        filters: [{ d: 'source', v: '192.168.1.2' }],
      }),
    )
  expect(routeSearch()).not.toHaveProperty('view')
  await expect
    .poll(() => last().topology?.layers)
    .toEqual(['origin', 'rule', 'chain', 'exit'])
})

test('a legacy source view opens the source ranking with its state', async ({
  onTestFinished,
}) => {
  mockBackend()
  const returnTo: ReturnTicket = {
    page: 'connections',
    href: '/main/connections/list/',
    index: 0,
  }
  const { view, router } = await openRoute(
    onTestFinished,
    {
      view: 'source',
      range: 'last7_days',
      scope: 'closed',
    },
    undefined,
    { returnTo },
  )

  await expect
    .poll(() => router.state.location.pathname.replace(/\/$/, ''))
    .toBe('/main/topology/source')
  expect(router.state.location.search).toEqual(
    expect.objectContaining({ range: 'last7_days', scope: 'closed' }),
  )
  expect(router.state.location.search).not.toHaveProperty('view')
  expect(router.state.location.state.returnTo).toEqual(returnTo)
  await expect
    .element(sidebarItem(view, dimensionName('source')))
    .toHaveAttribute('data-active', 'true')
  await expect
    .element(view.getByRole('button', { name: /192\.168\.1\.2/ }))
    .toBeInTheDocument()
  expect(rpc.pages.at(-1)).toEqual(
    expect.objectContaining({ groupBy: 'source' }),
  )
  expect(rpc.reports.every(({ topology }) => topology === null)).toBe(true)
})

test('a cold map URL shows loading until its first report arrives', async ({
  onTestFinished,
}) => {
  let releaseReport!: () => void
  rpc.holdReport = new Promise<void>((resolve) => (releaseReport = resolve))
  rpc.releaseReport = releaseReport
  mockBackend()
  const { view, router } = await openRoute(onTestFinished, { view: 'map' })

  await expect.poll(() => rpc.reports.length).toBeGreaterThan(0)
  expect(router.state.location.pathname.replace(/\/$/, '')).toBe(
    '/main/topology/map',
  )
  expect(rpc.reports[0].topology).toEqual({
    layers: ['source_region', 'destination_region', 'destination_basis'],
    limit_per_layer: null,
  })
  await expect
    .element(view.getByText(m.traffic_loading_more()))
    .toBeInTheDocument()
  await expect
    .element(
      view.getByRole('button', {
        name: new RegExp(`^${regionName('US')}`),
      }),
    )
    .not.toBeInTheDocument()

  releaseReport()
  rpc.releaseReport = undefined
  rpc.holdReport = undefined

  await expect
    .element(
      view.getByRole('button', {
        name: new RegExp(`^${regionName('US')}`),
      }),
    )
    .toBeInTheDocument()
  await expect
    .element(view.getByText(m.traffic_loading_more()))
    .not.toBeInTheDocument()
})

test('a cold flow URL shows loading until its first report arrives', async ({
  onTestFinished,
}) => {
  let releaseReport!: () => void
  rpc.holdReport = new Promise<void>((resolve) => (releaseReport = resolve))
  rpc.releaseReport = releaseReport
  mockBackend()
  const { view, router } = await openRoute(onTestFinished, { view: 'flow' })

  await expect.poll(() => rpc.reports.length).toBeGreaterThan(0)
  expect(router.state.location.pathname.replace(/\/$/, '')).toBe(
    '/main/topology/flow',
  )
  expect(rpc.reports[0].topology).toEqual({
    layers: ['origin', 'rule', 'chain', 'exit'],
    limit_per_layer: 7,
  })
  await expect
    .element(view.getByText(m.traffic_loading_more()))
    .toBeInTheDocument()
  await expect.element(node(view, 'rule', 'rule-1')).not.toBeInTheDocument()

  releaseReport()
  rpc.releaseReport = undefined
  rpc.holdReport = undefined

  await expect.element(node(view, 'rule', 'rule-1')).toBeInTheDocument()
  await expect
    .element(view.getByText(m.traffic_loading_more()))
    .not.toBeInTheDocument()
})

test('the scope and the time range change the next request', async ({
  onTestFinished,
}) => {
  mockBackend()
  const view = await open(onTestFinished)
  await expect.poll(() => rpc.reports.length).toBeGreaterThan(0)

  await view.getByRole('radio', { name: m.traffic_scope_active() }).click()
  await expect.poll(() => last().query.scope).toBe('active')

  await view.getByRole('radio', { name: m.traffic_scope_closed() }).click()
  await expect.poll(() => last().query.scope).toBe('closed')

  const rangeTrigger = view.getByRole('button', {
    name: m.traffic_range_label(),
  })
  await rangeTrigger.click()
  await expect
    .element(
      view.getByRole('menuitemradio', {
        name: m.traffic_range_last_hour(),
      }),
    )
    .toHaveAttribute('aria-checked', 'true')
  await userEvent.keyboard('{Escape}')
  await expect.poll(() => document.querySelector('[role="menu"]')).toBeNull()
  await expect.poll(() => document.activeElement).toBe(rangeTrigger.element())

  await chooseToolbarMenu(
    view,
    m.traffic_range_label(),
    m.traffic_range_last6_hours(),
  )
  await expect.poll(() => last().query.range).toBe('last6_hours')
  expect(last().query.scope).toBe('closed')
})

test('polls every 2 s up to 24 hours, every 10 s beyond, and not when paused', async ({
  onTestFinished,
}) => {
  mockBackend()
  const view = await open(onTestFinished)
  await expect.poll(() => backend.intervals.at(-1)).toBe(2_000)

  await view.getByRole('button', { name: m.topology_pause() }).click()
  await expect.poll(() => backend.intervals.at(-1)).toBe(false)
  await expect
    .element(view.getByRole('button', { name: m.topology_resume() }))
    .toHaveAttribute('aria-pressed', 'true')

  await view.getByRole('button', { name: m.topology_resume() }).click()
  await expect.poll(() => backend.intervals.at(-1)).toBe(2_000)

  await chooseToolbarMenu(
    view,
    m.traffic_range_label(),
    m.traffic_range_last7_days(),
  )
  await expect.poll(() => backend.intervals.at(-1)).toBe(10_000)
})

test('sidebar changes preserve traffic state and the paused report', async ({
  onTestFinished,
}) => {
  mockBackend()
  const view = await open(onTestFinished, {
    range: 'last7_days',
    scope: 'closed',
    filters: [
      { d: 'target', v: 'example.com' },
      { d: 'exit', v: 'Node-A' },
    ],
    metric: 'connections',
    layers: 'process',
    limit: 10,
  })
  await expect.poll(() => rpc.reports.length).toBeGreaterThan(0)
  await expect.poll(() => backend.intervals.at(-1)).toBe(10_000)

  await view.getByRole('button', { name: m.topology_pause() }).click()
  await expect.poll(() => backend.intervals.at(-1)).toBe(false)

  await sidebarItem(view, dimensionName('process')).click()
  await expect
    .element(
      view.getByRole('heading', { name: dimensionName('process'), level: 1 }),
    )
    .toBeInTheDocument()

  await sidebarItem(view, m.topology_flow()).click()
  await expect
    .poll(() => last().topology?.layers)
    .toEqual(['process', 'target', 'exit'])
  expect(last()).toEqual(
    expect.objectContaining({
      query: {
        range: 'last7_days',
        scope: 'closed',
        filters: [
          { dimension: 'target', value: 'example.com' },
          { dimension: 'exit', value: 'Node-A' },
        ],
      },
      metric: 'connections',
      ranking_limit: 5,
      topology: {
        layers: ['process', 'target', 'exit'],
        limit_per_layer: 10,
      },
    }),
  )
  await expect.poll(() => backend.intervals.at(-1)).toBe(false)
  await expect
    .element(view.getByRole('button', { name: m.topology_resume() }))
    .toHaveAttribute('aria-pressed', 'true')
})

test('a ranking row toggles its filter, and a chip or clear all removes it', async ({
  onTestFinished,
}) => {
  mockBackend()
  const view = await open(onTestFinished)
  const filters = view.getByRole('group', { name: m.traffic_filters_label() })
  const example = view.getByRole('button', { name: /^example\.com/ })
  const mixed = view
    .getByRole('group', { name: m.traffic_rank_single() })
    .getByRole('button', { name: /mixed/ })
  await expect.element(example).toHaveAttribute('aria-pressed', 'false')

  await example.click()
  await expect
    .poll(() => last().query.filters)
    .toEqual([{ dimension: 'target', value: 'example.com' }])
  await expect
    .element(filters.getByText(`${m.traffic_dimension_target()}: example.com`))
    .toBeInTheDocument()
  await expect.element(example).toHaveAttribute('aria-pressed', 'true')

  // Another value of the same dimension replaces the filter.
  await view.getByRole('button', { name: /^api\.example\.com/ }).click()
  await expect
    .poll(() => last().query.filters)
    .toEqual([{ dimension: 'target', value: 'api.example.com' }])

  await mixed.click()
  await expect.poll(() => last().query.filters).toHaveLength(2)

  await view
    .getByRole('button', {
      name: m.traffic_filter_remove({
        filter: `${m.traffic_dimension_target()}: api.example.com`,
      }),
    })
    .click()
  await expect
    .poll(() => last().query.filters)
    .toEqual([{ dimension: 'inbound', value: 'mixed' }])

  // The same row again takes the filter off.
  await mixed.click()
  await expect.poll(() => last().query.filters).toEqual([])

  await view.getByRole('button', { name: /^example\.com/ }).click()
  await mixed.click()
  await expect.poll(() => last().query.filters).toHaveLength(2)
  await view.getByRole('button', { name: m.traffic_filter_clear_all() }).click()
  await expect.poll(() => last().query.filters).toEqual([])
  await expect
    .element(view.getByRole('button', { name: m.traffic_filter_clear_all() }))
    .not.toBeInTheDocument()
})

test('a filtered value outside the top groups stays pinned below them', async ({
  onTestFinished,
}) => {
  mockBackend()
  const view = await open(onTestFinished, {
    filters: [{ d: 'target', v: 'elsewhere.com' }],
  })
  const pinned = view.getByRole('button', { name: /^elsewhere\.com/ })

  await expect.element(pinned).toHaveAttribute('aria-pressed', 'true')
  await expect
    .element(view.getByRole('button', { name: /^example\.com/ }))
    .toHaveAttribute('aria-pressed', 'false')

  await pinned.click()
  await expect.poll(() => last().query.filters).toEqual([])
})

test('labels: process file name, monospace addresses, unknown and deleted profile', async ({
  onTestFinished,
}) => {
  mockBackend()
  const view = await open(onTestFinished, {
    filters: [
      { d: 'profile', v: 'main' },
      { d: 'rule', v: 'Match' },
    ],
  })

  // The path only shows in the tooltip.
  await expect
    .element(view.getByRole('button', { name: /^curl\.exe/ }))
    .toBeInTheDocument()
  expect(document.body.textContent).not.toContain('C:/Tools/curl.exe')
  await expect.element(view.getByText('192.168.1.2')).toHaveClass('font-mono')
  await expect
    .element(view.getByText(m.topology_unknown(), { exact: true }))
    .toBeInTheDocument()
  await expect
    .element(view.getByText(`${m.traffic_dimension_profile()}: Main profile`))
    .toBeInTheDocument()
})

test('a profile that is gone shows its uid and says so', async ({
  onTestFinished,
}) => {
  mockBackend()
  const view = await open(onTestFinished, {
    filters: [{ d: 'profile', v: 'gone' }],
  })

  await expect
    .element(
      view.getByText(
        `${m.traffic_dimension_profile()}: ${m.traffic_profile_deleted({ uid: 'gone' })}`,
      ),
    )
    .toBeInTheDocument()
})

test('ranges longer than the retention are disabled, except all time', async ({
  onTestFinished,
}) => {
  backend.retention = '1d'
  mockBackend()
  const view = await open(onTestFinished)

  await view.getByRole('button', { name: m.traffic_range_label() }).click()
  const option = (name: string | RegExp) =>
    view.getByRole('menuitemradio', { name })

  await expect
    .element(option(m.traffic_range_last24_hours()))
    .not.toHaveAttribute('aria-disabled', 'true')
  await expect
    .element(option(m.traffic_range_all()))
    .not.toHaveAttribute('aria-disabled', 'true')
  for (const name of [
    m.traffic_range_last7_days(),
    m.traffic_range_last30_days(),
  ]) {
    await expect
      .element(option(new RegExp(name)))
      .toHaveAttribute('aria-disabled', 'true')
    await expect
      .element(option(new RegExp(name)))
      .toHaveAttribute('data-disabled', '')
  }
  await expect
    .element(view.getByText(m.traffic_range_beyond_retention()).first())
    .toBeInTheDocument()
})

test('a 7 day retention only disables the 30 day range', async ({
  onTestFinished,
}) => {
  backend.retention = '7d'
  mockBackend()
  const view = await open(onTestFinished)

  await view.getByRole('button', { name: m.traffic_range_label() }).click()

  await expect
    .element(
      view.getByRole('menuitemradio', {
        name: new RegExp(m.traffic_range_last30_days()),
      }),
    )
    .toHaveAttribute('aria-disabled', 'true')
  await expect
    .element(
      view.getByRole('menuitemradio', { name: m.traffic_range_last7_days() }),
    )
    .not.toHaveAttribute('aria-disabled', 'true')
})

test('unavailable recording shows the error card instead of the figures', async ({
  onTestFinished,
}) => {
  rpc.unavailable = true
  mockBackend()
  const view = await open(onTestFinished)

  await expect
    .element(view.getByRole('status'))
    .toHaveTextContent(m.traffic_unavailable())
  await expect
    .element(view.getByText(m.traffic_rank_view_all()))
    .not.toBeInTheDocument()
})

test('view all opens the full ranking, which pages through every value', async ({
  onTestFinished,
}) => {
  const cursor = { usage: usage(1, 2, 1), key: 'first.example' }
  const empty = usage(0, 0, 0)
  mockBackend({
    '': {
      total: empty,
      groups: [group('first.example', 4096)],
      other: empty,
      next: cursor,
    },
    'first.example': {
      total: empty,
      groups: [group('second.example')],
      other: empty,
      next: null,
    },
  })
  const { view, router } = await openRoute(onTestFinished, {
    scope: 'closed',
    filters: [
      { d: 'target', v: 'example.com' },
      { d: 'inbound', v: 'mixed' },
    ],
  })

  // The host card is the second.
  await view
    .getByRole('link', { name: m.traffic_rank_view_all() })
    .nth(1)
    .click()
  await expect
    .poll(() => router.state.location.pathname.replace(/\/$/, ''))
    .toBe('/main/topology/target')

  // A ranked row reads its place first.
  await expect
    .element(view.getByRole('button', { name: /second\.example/ }))
    .toBeInTheDocument()
  expect(rpc.pages).toEqual([
    {
      // The dimension's own filter changes nothing the backend lists.
      query: {
        range: 'last_hour',
        scope: 'closed',
        filters: [{ dimension: 'inbound', value: 'mixed' }],
      },
      groupBy: 'target',
      metric: 'bytes',
      after: null,
      limit: 50,
    },
    expect.objectContaining({ after: cursor }),
  ])

  await view.getByRole('button', { name: /second\.example/ }).click()
  await expect
    .poll(() => last().query.filters)
    .toEqual([
      { dimension: 'target', value: 'second.example' },
      { dimension: 'inbound', value: 'mixed' },
    ])
  // Picking a value keeps the pages read so far.
  expect(rpc.pages).toHaveLength(2)
})

test('a category paginates all values and replaces its selected filter', async ({
  onTestFinished,
}) => {
  const cursor = { usage: usage(1, 2, 1), key: '10.0.0.2' }
  const empty = usage(0, 0, 0)
  mockBackend({
    '': {
      total: empty,
      groups: [group('10.0.0.2')],
      other: empty,
      next: cursor,
    },
    '10.0.0.2': {
      total: empty,
      groups: [group('10.0.0.3')],
      other: empty,
      next: null,
    },
  })
  const view = await open(onTestFinished, {
    view: 'source',
    filters: [
      { d: 'source', v: '192.168.1.2' },
      { d: 'target', v: 'example.com' },
    ],
  })

  await expect
    .element(view.getByRole('button', { name: /10\.0\.0\.3/ }))
    .toBeInTheDocument()
  expect(rpc.pages).toEqual([
    {
      query: {
        range: 'last_hour',
        scope: 'all',
        filters: [{ dimension: 'target', value: 'example.com' }],
      },
      groupBy: 'source',
      metric: 'bytes',
      after: null,
      limit: 50,
    },
    expect.objectContaining({ after: cursor }),
  ])

  await view.getByRole('button', { name: /10\.0\.0\.3/ }).click()
  await expect
    .poll(() => last().query.filters)
    .toEqual([
      { dimension: 'source', value: '10.0.0.3' },
      { dimension: 'target', value: 'example.com' },
    ])
})

const templateName = (template: LayerTemplate) =>
  LAYER_TEMPLATES[template].map(dimensionName).join(' → ')

const node = (
  view: Awaited<ReturnType<typeof open>>,
  dimension: Dimension,
  key: string,
) =>
  view.getByRole('button', {
    name: new RegExp(`^${dimensionName(dimension)}: ${key},`),
  })

// The browser tests run without the stylesheet, so the positioned nodes are not
// where they are drawn; the events go to the elements directly.
// A node of the flow is an SVG element, which has no `click()` of its own.
const press = (locator: { element: () => Element }) =>
  locator
    .element()
    .dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))

test('the template and the metric change the topology of the same request', async ({
  onTestFinished,
}) => {
  mockBackend()
  const view = await open(onTestFinished, { view: 'flow' })
  await expect.poll(() => rpc.reports.length).toBeGreaterThan(0)

  const pick = async (template: LayerTemplate) => {
    await chooseToolbarMenu(
      view,
      m.traffic_layers_label(),
      templateName(template),
    )
  }

  await pick('source')
  await expect
    .poll(() => last().topology?.layers)
    .toEqual(['source', 'target', 'exit'])
  expect(last().topology?.limit_per_layer).toBe(7)
  // The cards share the one request; the topology rides along.
  expect(last().rankings).toHaveLength(5)

  await pick('inbound')
  await expect
    .poll(() => last().topology?.layers)
    .toEqual(['inbound', 'rule', 'exit'])

  await pick('process')
  await expect
    .poll(() => last().topology?.layers)
    .toEqual(['process', 'target', 'exit'])

  await chooseToolbarMenu(
    view,
    m.traffic_metric_label(),
    m.traffic_metric_connections(),
  )
  await expect.poll(() => last().metric).toBe('connections')
  expect(last().topology?.layers).toEqual(['process', 'target', 'exit'])

  // The nodes are drawn from the ones the backend returned.
  await expect.element(node(view, 'process', 'process-0')).toBeInTheDocument()
  await expect.element(node(view, 'exit', 'exit-2')).toBeInTheDocument()
})

test('a node filters by its layer, the merged node does nothing', async ({
  onTestFinished,
}) => {
  mockBackend()
  const view = await open(onTestFinished, { view: 'flow' })
  await expect.element(node(view, 'rule', 'rule-1')).toBeInTheDocument()

  // The merged node is no button, and a click on it changes nothing.
  await expect
    .element(
      view.getByRole('button', {
        name: new RegExp(`^${dimensionName('rule')}: ${m.topology_other()}`),
      }),
    )
    .not.toBeInTheDocument()
  await press(view.getByText(m.topology_other()).nth(1))

  await press(node(view, 'rule', 'rule-1'))
  await expect
    .poll(() => last().query.filters)
    .toEqual([{ dimension: 'rule', value: 'rule-1' }])
  await expect
    .element(node(view, 'rule', 'rule-1'))
    .toHaveAttribute('aria-pressed', 'true')

  // Another layer adds its own, the same node again takes it off.
  await press(node(view, 'exit', 'exit-3'))
  await expect
    .poll(() => last().query.filters)
    .toEqual([
      { dimension: 'rule', value: 'rule-1' },
      { dimension: 'exit', value: 'exit-3' },
    ])
  await press(node(view, 'rule', 'rule-1'))
  await expect
    .poll(() => last().query.filters)
    .toEqual([{ dimension: 'exit', value: 'exit-3' }])
})

test('the flow and the map show the top rankings their picks filter', async ({
  onTestFinished,
}) => {
  mockBackend()
  const view = await open(onTestFinished, { view: 'flow' })
  const rankings = view.getByRole('region', { name: m.traffic_view_rankings() })

  await expect.element(node(view, 'rule', 'rule-1')).toBeInTheDocument()
  await expect
    .poll(() =>
      [
        ...document.querySelectorAll(
          '[data-slot="traffic-view-rankings"] [data-slot="traffic-ranking"] h2',
        ),
      ].map((title) => title.textContent),
    )
    .toEqual([
      m.traffic_rank_process(),
      m.traffic_rank_target(),
      m.traffic_rank_exit(),
    ])

  // A node filters the rankings beside it, and a ranking row the drawing.
  await press(node(view, 'rule', 'rule-1'))
  await expect
    .poll(() => last().query.filters)
    .toEqual([{ dimension: 'rule', value: 'rule-1' }])
  await rankings.getByRole('button', { name: /^example\.com/ }).click()
  await expect
    .poll(() => last().query.filters)
    .toEqual([
      { dimension: 'rule', value: 'rule-1' },
      { dimension: 'target', value: 'example.com' },
    ])
  expect(last().topology).not.toBeNull()

  await sidebarItem(view, m.topology_geo_map()).click()
  await expect
    .element(
      view
        .getByRole('region', { name: m.traffic_view_rankings() })
        .getByRole('button', { name: /^example\.com/ }),
    )
    .toHaveAttribute('aria-pressed', 'true')
})

// The view rankings' card titles, in their order.
const viewRankingTitles = () =>
  [
    ...document.querySelectorAll(
      '[data-slot="traffic-view-rankings"] [data-slot="traffic-ranking"] h2',
    ),
  ].map((title) => title.textContent)

test('the view settings choose the rankings of the flow and the map alike', async ({
  onTestFinished,
}) => {
  mockBackend()
  const view = await open(onTestFinished, { view: 'flow' })
  const settings = view.getByRole('button', { name: m.traffic_view_settings() })

  await expect
    .poll(viewRankingTitles)
    .toEqual([
      m.traffic_rank_process(),
      m.traffic_rank_target(),
      m.traffic_rank_exit(),
    ])

  await settings.click()
  // The menu stays open to pick several.
  await view
    .getByRole('menuitemcheckbox', { name: m.traffic_rank_exit() })
    .click()
  await view
    .getByRole('menuitemcheckbox', { name: m.traffic_rank_source() })
    .click()
  await expect
    .poll(viewRankingTitles)
    .toEqual([
      m.traffic_rank_process(),
      m.traffic_rank_target(),
      m.traffic_rank_source(),
    ])
  await expect
    .poll(() => JSON.parse(rpc.storage.get(TRAFFIC_VIEW_KV_KEY) ?? 'null'))
    .toEqual({
      rankings: ['process', 'target', 'source'],
      flowGraph: 'sankey',
    })
  await userEvent.keyboard('{Escape}')
  await expect.poll(() => document.querySelector('[role="menu"]')).toBeNull()

  await sidebarItem(view, m.topology_geo_map()).click()
  await expect
    .poll(viewRankingTitles)
    .toEqual([
      m.traffic_rank_process(),
      m.traffic_rank_target(),
      m.traffic_rank_source(),
    ])
  // The drawing is the flow page's alone.
  await settings.click()
  await expect
    .element(
      view.getByRole('menuitemcheckbox', { name: m.traffic_rank_source() }),
    )
    .toHaveAttribute('aria-checked', 'true')
  expect(
    view
      .getByRole('menuitemradio', { name: m.traffic_flow_graph_sankey() })
      .elements(),
  ).toHaveLength(0)
})

test('the flow page draws its paths as cards when the settings say so', async ({
  onTestFinished,
}) => {
  rpc.storage.set(
    TRAFFIC_VIEW_KV_KEY,
    JSON.stringify({ rankings: ['process'], flowGraph: 'cards' }),
  )
  mockBackend()
  const view = await open(onTestFinished, { view: 'flow' })

  await expect
    .poll(() => document.querySelector('[data-slot="flow-card-graph"]'))
    .not.toBeNull()
  expect(document.querySelector('[data-slot="sankey"]')).toBeNull()
  await expect.poll(viewRankingTitles).toEqual([m.traffic_rank_process()])

  // Its nodes filter like the diagram's.
  await press(node(view, 'rule', 'rule-1'))
  await expect
    .poll(() => last().query.filters)
    .toEqual([{ dimension: 'rule', value: 'rule-1' }])

  await chooseToolbarMenu(
    view,
    m.traffic_view_settings(),
    m.traffic_flow_graph_sankey(),
  )
  await expect
    .poll(() => document.querySelector('[data-slot="sankey"]'))
    .not.toBeNull()
  expect(document.querySelector('[data-slot="flow-card-graph"]')).toBeNull()
  await expect
    .poll(() => JSON.parse(rpc.storage.get(TRAFFIC_VIEW_KV_KEY) ?? 'null'))
    .toEqual({ rankings: ['process'], flowGraph: 'sankey' })
})

test('hovering a node leaves only its adjacent edges lit', async ({
  onTestFinished,
}) => {
  mockBackend()
  const view = await open(onTestFinished, { view: 'flow' })
  const target = node(view, 'rule', 'rule-1')
  await expect.element(target).toBeInTheDocument()

  const bands = () => [
    ...document.querySelectorAll('[data-slot="sankey-bands"] path'),
  ]

  // Three gaps of two by two edges.
  await expect.poll(() => bands().length).toBe(12)

  // Without the stylesheet the nodes are not absolutely positioned and spill
  // over the rankings below the drawing, which would take the pointer.
  document.querySelector<HTMLElement>(
    '[data-slot="traffic-view-rankings"]',
  )!.style.pointerEvents = 'none'

  // Move the real pointer onto the node: a cursor left over the page by an
  // earlier test would otherwise fire a mouseover on whichever node renders
  // under it and override the highlight.
  await target.hover()
  // Two edges come in and two go out; the other eight are dimmed.
  await expect
    .poll(() => [
      bands().filter((path) => !path.hasAttribute('data-dim')).length,
      bands().filter((path) => path.hasAttribute('data-dim')).length,
    ])
    .toEqual([4, 8])
})

test('a large flow is drawn and still highlights', async ({
  onTestFinished,
}) => {
  mockBackend()
  rpc.extraNodes = 20
  const view = await open(onTestFinished, { view: 'flow' })
  const target = node(view, 'rule', 'rule-1')
  await expect.element(target).toBeInTheDocument()

  const bands = () => [
    ...document.querySelectorAll('[data-slot="sankey-bands"] path'),
  ]
  // Three gaps of 22 by 22 edges.
  await expect.poll(() => bands().length).toBe(1452)

  await target.hover()
  // 22 edges come in and 22 go out of the node; the rest is dimmed.
  await expect
    .poll(() => bands().filter((path) => !path.hasAttribute('data-dim')).length)
    .toBe(44)
})

test('a dense flow of few rows is drawn from the top of its columns', async ({
  onTestFinished,
}) => {
  mockBackend()
  // Three columns of 16 nodes and an exit column of 2: the 544 edges make it
  // large, and 16 rows would otherwise still centre the short exit column.
  rpc.extraNodes = 14
  rpc.extraExitNodes = 0
  const view = await open(onTestFinished, { view: 'flow' })
  const target = node(view, 'exit', 'exit-3')
  await expect.element(target).toBeInTheDocument()

  const bands = () => [
    ...document.querySelectorAll('[data-slot="sankey-bands"] path'),
  ]
  await expect.poll(() => bands().length).toBe(544)
  const rect = target.element().querySelector('rect')
  expect(rect?.getAttribute('y')).not.toBeNull()
  expect(rect?.y.baseVal.value).toBe(0)
})

test('the largest value does not spread the values into a call', () => {
  const values = Array.from({ length: 300_000 }, (_, index) => index)

  expect(largest(values, 1)).toBe(299_999)
  expect(largest([], 1)).toBe(1)
  expect(largest([0, 0], 1)).toBe(1)
})

test('a paused report is not refetched when the window regains focus', async ({
  onTestFinished,
}) => {
  mockBackend()
  const view = await open(onTestFinished)
  await expect.poll(() => rpc.reports.length).toBeGreaterThan(0)
  const refocus = () => {
    focusManager.setFocused(false)
    focusManager.setFocused(true)
  }

  // Polling, a focus refetches: the control for the paused case below.
  const polling = rpc.reports.length
  refocus()
  await expect.poll(() => rpc.reports.length).toBeGreaterThan(polling)

  await view.getByRole('button', { name: m.topology_pause() }).click()
  await expect.poll(() => backend.intervals.at(-1)).toBe(false)
  const paused = rpc.reports.length
  refocus()
  await new Promise((resolve) => setTimeout(resolve, 300))
  expect(rpc.reports.length).toBe(paused)
})

test('the header controls keep their names', async ({ onTestFinished }) => {
  mockBackend()
  const view = await open(onTestFinished, { view: 'flow' })
  await expect.element(node(view, 'rule', 'rule-1')).toBeInTheDocument()

  await expect
    .element(view.getByRole('radiogroup', { name: m.topology_view() }))
    .not.toBeInTheDocument()
  await expect
    .element(sidebarItem(view, m.topology_flow()))
    .toHaveAttribute('data-active', 'true')
  await expect
    .element(view.getByRole('button', { name: m.traffic_layers_label() }))
    .toBeInTheDocument()
  await expect.element(limitSelect(view)).toBeInTheDocument()
})

test('the toolbar shows the connections on demand and starts with its slot', async ({
  onTestFinished,
}) => {
  mockBackend()
  const onViewConnections = vi.fn()
  const view = await open(onTestFinished, undefined, {
    onViewConnections,
    toolbarStart: <span data-testid="toolbar-start">back</span>,
  })

  await view.getByRole('button', { name: m.traffic_view_connections() }).click()
  expect(onViewConnections).toHaveBeenCalledTimes(1)

  // The slot leads the controls, before the scope.
  const start = view.getByTestId('toolbar-start').element()
  const scope = view
    .getByRole('radiogroup', { name: m.traffic_scope_label() })
    .element()
  const scopeGroup = scope.closest('[data-slot="traffic-scope"]')
  expect(start.closest('[data-slot=traffic-toolbar]')).not.toBeNull()
  expect(start.parentElement!.firstElementChild).toBe(start)
  expect(scopeGroup?.contains(scope)).toBe(true)
  expect(start.nextElementSibling).toBe(scopeGroup)
})

test('desktop traffic URLs redirect to the overview and keep traffic state', async ({
  onTestFinished,
}) => {
  mockBackend()
  const { view, router } = await openRoute(
    onTestFinished,
    {
      range: 'last7_days',
      scope: 'closed',
      filters: [{ d: 'target', v: 'example.com' }],
    },
    undefined,
    undefined,
    { initialPath: '/main/topology' },
  )

  await expect
    .poll(() => router.state.location.pathname.replace(/\/$/, ''))
    .toBe('/main/topology/overview')
  expect(router.state.location.search).toEqual(
    expect.objectContaining({
      range: 'last7_days',
      scope: 'closed',
      filters: [{ d: 'target', v: 'example.com' }],
    }),
  )
  expect(router.state.location.search).not.toHaveProperty('view')
  await expect
    .element(
      view.getByRole('heading', { name: m.traffic_overview(), level: 1 }),
    )
    .toBeInTheDocument()
})

test('the desktop index opens the overview route', async ({
  onTestFinished,
}) => {
  mockBackend()
  const { view, router } = await openRoute(
    onTestFinished,
    undefined,
    undefined,
    undefined,
    { initialPath: '/main/topology' },
  )

  await expect
    .poll(() => router.state.location.pathname.replace(/\/$/, ''))
    .toBe('/main/topology/overview')
  await expect
    .element(
      view.getByRole('heading', { name: m.traffic_overview(), level: 1 }),
    )
    .toBeInTheDocument()
})

test('a legacy overview or bare traffic search opens the overview route', async ({
  onTestFinished,
}) => {
  mockBackend()
  for (const path of [
    '/main/topology?view=overview',
    '/main/topology?range=last7_days',
  ]) {
    const { view, router } = await openRoute(
      onTestFinished,
      undefined,
      undefined,
      undefined,
      { path },
    )

    await expect
      .poll(() => router.state.location.pathname.replace(/\/$/, ''))
      .toBe('/main/topology/overview')
    expect(router.state.location.search).not.toHaveProperty('view')
    await expect
      .element(
        view.getByRole('heading', { name: m.traffic_overview(), level: 1 }),
      )
      .toBeInTheDocument()
    await view.unmount()
  }
})

test('legacy views open their child routes', async ({ onTestFinished }) => {
  mockBackend()
  for (const [view, pathname] of [
    ['flow', '/main/topology/flow'],
    ['map', '/main/topology/map'],
    ['process', '/main/topology/process'],
  ] as const) {
    const { view: page, router } = await openRoute(
      onTestFinished,
      undefined,
      undefined,
      undefined,
      { path: `/main/topology?view=${view}` },
    )

    await expect
      .poll(() => router.state.location.pathname.replace(/\/$/, ''))
      .toBe(pathname)
    expect(router.state.location.search).not.toHaveProperty('view')
    await page.unmount()
  }
})

test('the hub lists the Meow page only for a permitted Meow core', async ({
  onTestFinished,
}) => {
  mockBackend()
  const { view: hidden, router: hiddenRouter } = await renderHub(
    onTestFinished,
    false,
  )
  await expect
    .poll(() => document.querySelector('[data-slot="traffic-navigation"]'))
    .not.toBeNull()

  expect(
    hidden
      .getByRole('navigation', { name: m.traffic_sidebar() })
      .getByRole('link', { name: m.meow_traffic_title() })
      .query(),
  ).toBeNull()
  expect(hiddenRouter.state.location.pathname.replace(/\/$/, '')).toBe(
    '/main/topology',
  )
  await hidden.unmount()

  backend.core = 'meow-alpha'
  const { view: shown } = await renderHub(onTestFinished, true)

  await expect
    .element(
      shown
        .getByRole('navigation', { name: m.traffic_sidebar() })
        .getByRole('link', { name: m.meow_traffic_title() }),
    )
    .toBeInTheDocument()
})

test('the mobile hub groups its pages and opens one with the traffic state', async ({
  onTestFinished,
}) => {
  mockBackend()
  await page.viewport(390, 900)
  onTestFinished(() => page.viewport(1280, 900))
  const search = {
    range: 'last7_days' as const,
    scope: 'closed' as const,
    filters: [{ d: 'target' as const, v: 'example.com' }],
  }
  const { view, router } = await openRoute(
    onTestFinished,
    search,
    undefined,
    undefined,
    { initialPath: '/main/topology/overview' },
  )
  const back = view.getByRole('link', {
    name: m.navigation_return_to({ page: m.topology_title() }),
  })
  back
    .element()
    .dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
  await expect
    .poll(() => router.state.location.pathname.replace(/\/$/, ''))
    .toBe('/main/topology')
  expect(router.state.location.search).toEqual(expect.objectContaining(search))
  // The page slides out back to the hub in its own frame, rather than
  // vanishing or turning into the hub first.
  await expect
    .poll(() =>
      document.querySelector('[data-outlet-leaving] [data-slot="page-title"]'),
    )
    .not.toBeNull()

  const navigation = view.getByRole('navigation', { name: m.traffic_sidebar() })

  for (const label of [
    m.traffic_group_primary(),
    m.traffic_group_analysis(),
    m.traffic_group_rankings(),
  ]) {
    await expect
      .element(navigation.getByRole('heading', { name: label }))
      .toBeInTheDocument()
  }
  await expect
    .poll(() => document.querySelector('[data-slot="traffic-toolbar"]'))
    .toBeNull()
  expect(
    view.getByRole('complementary', { name: m.traffic_sidebar() }).query(),
  ).toBeNull()

  await navigation.getByRole('link', { name: m.topology_flow() }).click()
  await expect
    .poll(() => router.state.location.pathname.replace(/\/$/, ''))
    .toBe('/main/topology/flow')
  expect(router.state.location.search).toEqual(expect.objectContaining(search))

  view
    .getByRole('link', {
      name: m.navigation_return_to({ page: m.topology_title() }),
    })
    .element()
    .dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
  await expect
    .poll(() => router.state.location.pathname.replace(/\/$/, ''))
    .toBe('/main/topology')
  expect(router.state.location.search).toEqual(expect.objectContaining(search))
})

test('without a handler the toolbar has no connections button', async ({
  onTestFinished,
}) => {
  mockBackend()
  const view = await open(onTestFinished, undefined, {})
  await expect
    .element(view.getByRole('button', { name: m.topology_pause() }))
    .toBeInTheDocument()

  expect(
    document.querySelector('[data-slot=traffic-view-connections]'),
  ).toBeNull()
})

test('the toolbar metric orders the rankings and the full list', async ({
  onTestFinished,
}) => {
  mockBackend({
    '': {
      total: usage(0, 0, 0),
      groups: [],
      other: usage(0, 0, 0),
      next: null,
    },
  })
  const view = await open(onTestFinished)
  const toolbar = () =>
    document.querySelector<HTMLElement>('[data-slot="traffic-toolbar"]')!
  const host = view.getByRole('button', { name: /^api\.example\.com/ })

  await expect.element(host).toBeInTheDocument()
  expect(host.element().textContent).toContain('api.example.com3.00 KiB')

  const metric = view.getByRole('button', { name: m.traffic_metric_label() })
  expect(toolbar().contains(metric.element())).toBe(true)
  await chooseToolbarMenu(
    view,
    m.traffic_metric_label(),
    m.traffic_metric_connections(),
  )

  await expect.poll(() => last().metric).toBe('connections')
  // A row leads with the metric and ends its second line with the other one.
  await expect
    .poll(() => host.element().textContent)
    .toContain(`api.example.com${m.topology_connection_count({ count: 3 })}`)
  expect(host.element().textContent).toMatch(/3\.00 KiB$/)

  await view
    .getByRole('link', { name: m.traffic_rank_view_all() })
    .nth(1)
    .click()
  await expect
    .poll(() => rpc.pages.at(-1))
    .toEqual(expect.objectContaining({ metric: 'connections' }))
})

test('the map asks for every region and a region filters the destination', async ({
  onTestFinished,
}) => {
  mockBackend()
  const view = await open(onTestFinished, { view: 'map' })

  await expect.poll(() => rpc.reports.length).toBeGreaterThan(0)
  expect(rpc.reports.every((r) => r.topology?.limit_per_layer === null)).toBe(
    true,
  )
  expect(last().topology).toEqual({
    layers: ['source_region', 'destination_region', 'destination_basis'],
    limit_per_layer: null,
  })

  // The destination totals are the second layer's nodes.
  await view
    .getByRole('button', { name: new RegExp(`^${regionName('US')}`) })
    .first()
    .click()
  await expect
    .poll(() => last().query.filters)
    .toEqual([{ dimension: 'destination_region', value: 'US' }])
})

test('the measured-only switch filters the map by how destinations were located', async ({
  onTestFinished,
}) => {
  mockBackend()
  const { view, router } = await openRoute(onTestFinished, { view: 'map' })
  await expect.poll(() => rpc.reports.length).toBeGreaterThan(0)
  // Each region and each basis carries three connections.
  await expect
    .element(
      view.getByText(
        m.topology_geo_coverage({ dialed: 3, resolved: 3, total: 6 }),
      ),
    )
    .toBeInTheDocument()

  const measuredOnly = view.getByRole('button', {
    name: m.topology_geo_dialed_only(),
  })
  await expect.element(measuredOnly).toHaveAttribute('aria-pressed', 'false')
  await measuredOnly.click()
  await expect
    .poll(() => last().query.filters)
    .toEqual([{ dimension: 'destination_basis', value: 'dialed' }])
  await expect
    .poll(() => router.state.location.pathname.replace(/\/$/, ''))
    .toBe('/main/topology/map')
  await expect.element(measuredOnly).toHaveAttribute('aria-pressed', 'true')

  await measuredOnly.click()
  await expect.poll(() => last().query.filters).toEqual([])
})

test('a region placed only by local DNS says so', async ({
  onTestFinished,
}) => {
  rpc.basisKeys = ['resolved']
  mockBackend()
  const view = await open(onTestFinished, { view: 'map' })

  await expect
    .element(
      view.getByRole('button', {
        name: new RegExp(
          `^${regionName('US')} · .+ · ${m.topology_geo_basis_resolved()}$`,
        ),
      }),
    )
    .toBeInTheDocument()
  await expect
    .element(
      view.getByText(
        m.topology_geo_coverage({ dialed: 0, resolved: 3, total: 6 }),
      ),
    )
    .toBeInTheDocument()
})

const limitSelect = (view: Awaited<ReturnType<typeof open>>) =>
  view.getByRole('button', { name: m.traffic_limit_label() })

test('the limit of nodes per layer changes the request, all asks for none', async ({
  onTestFinished,
}) => {
  mockBackend()
  const { view, router } = await openRoute(onTestFinished, { view: 'flow' })
  await expect.poll(() => rpc.reports.length).toBeGreaterThan(0)

  const pick = async (name: string) => {
    await chooseToolbarMenu(view, m.traffic_limit_label(), name)
  }

  await pick(m.traffic_limit_top({ count: 10 }))
  await expect
    .poll(() => router.state.location.pathname.replace(/\/$/, ''))
    .toBe('/main/topology/flow')
  await expect.poll(() => last().topology?.limit_per_layer).toBe(10)

  await pick(m.traffic_limit_all())
  await expect.poll(() => last().topology?.limit_per_layer).toBeNull()
  expect(last().topology?.layers).toEqual(['origin', 'rule', 'chain', 'exit'])

  await pick(m.traffic_limit_top({ count: 5 }))
  await expect.poll(() => last().topology?.limit_per_layer).toBe(5)

  // The map has no limit to choose: it places every region.
  await sidebarItem(view, m.topology_geo_map()).click()
  await expect
    .poll(() => last().topology?.layers)
    .toEqual(['source_region', 'destination_region', 'destination_basis'])
  expect(last().topology?.limit_per_layer).toBeNull()
  await expect.element(limitSelect(view)).not.toBeInTheDocument()
})

test('a view switch keeps the figures but never draws the other columns', async ({
  onTestFinished,
}) => {
  mockBackend()
  const view = await open(onTestFinished, { view: 'flow' })
  await expect.element(node(view, 'rule', 'rule-1')).toBeInTheDocument()

  let release!: () => void
  rpc.holdMap = new Promise<void>((resolve) => (release = resolve))

  await sidebarItem(view, m.topology_geo_map()).click()
  await expect
    .poll(() => last().topology?.layers)
    .toEqual(['source_region', 'destination_region', 'destination_basis'])

  // The flow's rules are no regions: the map is empty, the page still stands.
  await expect
    .element(view.getByText(m.topology_geo_title()))
    .toBeInTheDocument()
  expect(
    document.querySelectorAll(
      `[aria-label="${m.topology_geo_regions()}"] button`,
    ),
  ).toHaveLength(0)
  const totalSummary = document.querySelector(
    '[data-slot="traffic-content"] > div > p',
  )
  expect(totalSummary?.textContent).toContain('5.00 KiB')
  expect(totalSummary?.textContent).toContain(
    m.topology_connection_count({ count: 12 }),
  )

  release()
  await expect
    .element(
      view
        .getByRole('button', { name: new RegExp(`^${regionName('US')}`) })
        .first(),
    )
    .toBeInTheDocument()

  // And back: the regions are no columns of the flow either.
  rpc.holdMap = undefined
  await sidebarItem(view, m.topology_flow()).click()
  await expect.element(node(view, 'rule', 'rule-1')).toBeInTheDocument()
})

test('region names use reviewed overrides and fall back to Intl', ({
  onTestFinished,
}) => {
  const previousGetLocale = getLocale
  onTestFinished(() => overwriteGetLocale(previousGetLocale))

  const reviewedRegionNames: Record<
    (typeof locales)[number],
    readonly [string, string, string, string]
  > = {
    en: ['Mainland China', 'Hong Kong SAR', 'Taiwan', 'Macao SAR'],
    ja: ['中国大陸', '香港特別行政区', '台湾', 'マカオ特別行政区'],
    ko: ['중국 본토', '홍콩 특별행정구', '대만', '마카오 특별행정구'],
    ru: ['Материковый Китай', 'Гонконг (САР)', 'Тайвань', 'Макао (САР)'],
    'zh-cn': ['中国大陆', '香港特别行政区', '台湾', '澳门特别行政区'],
    'zh-tw': ['中國大陸', '香港特別行政區', '臺灣', '澳門特別行政區'],
  }

  for (const locale of locales) {
    overwriteGetLocale(() => locale)
    const [cn, hk, tw, mo] = reviewedRegionNames[locale]
    expect(regionName('CN')).toBe(cn)
    expect(regionName('hk')).toBe(hk)
    expect(regionName('TW')).toBe(tw)
    expect(regionName('MO')).toBe(mo)
  }

  overwriteGetLocale(previousGetLocale)
  const names = new Intl.DisplayNames([previousGetLocale()], { type: 'region' })

  expect(regionName('US')).toBe(names.of('US'))
  expect(regionName('419')).toBe(names.of('419'))
  expect(regionName('unknown')).toBe(m.topology_unknown())
  // Not region codes: `DisplayNames.of` would throw a RangeError for these.
  expect(regionName('rule-1')).toBe('rule-1')
  expect(regionName('Node-A')).toBe('Node-A')
  expect(regionName('')).toBe('')
})

test('region keys show the region name, and keep the code in the title', async ({
  onTestFinished,
}) => {
  expect(usageLabel('destination_region', 'US')).toEqual({
    text: regionName('US'),
    title: 'US',
    mono: false,
  })

  mockBackend()
  const view = await open(onTestFinished, {
    filters: [{ d: 'destination_region', v: 'US' }],
  })

  await expect
    .element(
      view.getByText(
        `${m.traffic_dimension_destination_region()}: ${regionName('US')}`,
      ),
    )
    .toBeInTheDocument()
})

test('a map without regions says the range is empty', async ({
  onTestFinished,
}) => {
  rpc.emptyTopology = true
  mockBackend()
  const view = await open(onTestFinished, { view: 'map' })

  await expect.element(view.getByText(m.traffic_empty())).toBeInTheDocument()
})

test('the stat card with a hint and a ranking row reveal their tooltip on focus', async ({
  onTestFinished,
}) => {
  mockBackend()
  const view = await open(onTestFinished)

  const cards = () =>
    document.querySelectorAll<HTMLElement>('[data-slot="traffic-stat"]')
  await expect.poll(() => cards().length).toBe(8)
  expect(cards()[1].tabIndex).toBe(0)
  expect(cards()[2].tabIndex).toBe(-1)

  cards()[1].focus()
  await expect
    .element(view.getByText(m.traffic_stat_connections_hint()).first())
    .toBeInTheDocument()

  // The path is more than the row shows; the keyboard reaches it too.
  const row = view.getByRole('button', { name: /^curl\.exe/ })
  await expect.element(row).toBeInTheDocument()
  ;(row.element() as HTMLElement).focus()
  await expect
    .element(view.getByText('C:/Tools/curl.exe').first())
    .toBeInTheDocument()
})

test('a ranking tells when the listing is unavailable or empty', async ({
  onTestFinished,
}) => {
  const empty = usage(0, 0, 0)
  rpc.usageError = true
  mockBackend({ '': { total: empty, groups: [], other: empty, next: null } })
  const view = await open(onTestFinished)

  await view
    .getByRole('link', { name: m.traffic_rank_view_all() })
    .first()
    .click()
  await expect
    .element(view.getByRole('status'))
    .toHaveTextContent(m.traffic_unavailable())
  await expect
    .element(view.getByText(m.traffic_loading_more()))
    .not.toBeInTheDocument()

  rpc.usageError = false
  // Another dimension's listing was never fetched, so it asks again.
  await sidebarItem(view, dimensionName('target')).click()
  await expect.element(view.getByText(m.traffic_empty())).toBeInTheDocument()
})

const slot = (name: string) =>
  document.querySelector<HTMLElement>(`[data-slot="${name}"]`)

test.each([599, 600, 899])(
  'at %ipx the drawer holds the scope, metric and range',
  async (width) => {
    const cleanups: (() => void | Promise<void>)[] = []
    backend.retention = '7d'
    mockBackend()
    await page.viewport(width, 900)
    const { view, router } = await openRoute((fn) => {
      cleanups.push(fn)
    })

    const button = () =>
      slot('traffic-filter-button') as HTMLButtonElement | null
    await expect.poll(button).not.toBeNull()
    // Nothing is left for a dock, so it and the space for it are gone.
    expect(slot('data-page-dock')).toBeNull()
    await expect
      .poll(() => slot('traffic-view-summary')?.textContent)
      .toBe(
        `${m.traffic_scope_all()} · ${m.traffic_metric_bytes()} · ${m.traffic_range_last_hour()}`,
      )

    await userEvent.click(button()!)

    await view
      .getByRole('radio', { name: m.traffic_scope_closed(), exact: true })
      .click()
    await view
      .getByRole('radio', { name: m.traffic_metric_connections() })
      .click()
    await view
      .getByRole('radio', { name: m.traffic_range_last7_days() })
      .click()
    await expect
      .poll(() => router.state.location.search)
      .toMatchObject({
        scope: 'closed',
        metric: 'connections',
        range: 'last7_days',
      })
    await expect
      .poll(() => slot('traffic-view-summary')?.textContent)
      .toBe(
        `${m.traffic_scope_closed()} · ${m.traffic_metric_connections()} · ${m.traffic_range_last7_days()}`,
      )
    await expect
      .element(
        view.getByRole('radio', {
          name: new RegExp(m.traffic_range_last30_days()),
        }),
      )
      .toBeDisabled()
    await expect
      .element(view.getByText(m.traffic_range_beyond_retention()))
      .toBeInTheDocument()
    expect(slot('traffic-filter-scroll-area')).not.toBeNull()

    await userEvent.keyboard('{Escape}')
    await expect
      .poll(() => document.querySelector('[role="dialog"]'))
      .toBeNull()
    await expect.poll(() => document.activeElement).toBe(button())

    for (const cleanup of cleanups) await cleanup()
    await view.unmount()
    await page.viewport(1280, 900)
  },
)

test('below 900px the dock keeps the filter chips alone', async ({
  onTestFinished,
}) => {
  mockBackend()
  await page.viewport(899, 900)
  onTestFinished(() => page.viewport(1280, 900))
  const { router } = await openRoute(onTestFinished, {
    filters: [{ d: 'target', v: 'example.com' }],
  })

  await expect.poll(() => slot('traffic-filters')).not.toBeNull()
  expect(slot('traffic-scope')).toBeNull()

  await userEvent.click(
    slot('traffic-filters')!.querySelector('button[aria-label]')!,
  )
  await expect.poll(() => router.state.location.search.filters).toEqual([])
  await expect.poll(() => slot('data-page-dock')).toBeNull()
})

test('at 900px the dock keeps its controls and there is no drawer button', async ({
  onTestFinished,
}) => {
  mockBackend()
  await page.viewport(900, 900)
  onTestFinished(() => page.viewport(1280, 900))
  await openRoute(onTestFinished)

  await expect.poll(() => slot('traffic-scope')).not.toBeNull()
  expect(slot('traffic-metric-range')).not.toBeNull()
  expect(slot('traffic-filter-button')).toBeNull()
  expect(slot('traffic-view-summary')).toBeNull()
})
