import '@/assets/styles/tailwind.css'
import '@nyanpasu/theme/styles/theme.css'
import type { PropsWithChildren, ReactNode } from 'react'
import { beforeEach, expect, test, vi } from 'vitest'
import { render } from 'vitest-browser-react'
import { page, userEvent } from 'vitest/browser'
import { m } from '@/paraglide/messages'
import { createQueryBindings } from '@nyanpasu/query'
import type { RpcClient } from '@nyanpasu/rpc'
import type {
  CoreLogQuery,
  CoreLogRow,
  CoreLogStatus,
  MeowLogbookQuery,
  RpcDescribeResponse,
} from '@nyanpasu/rpc/types'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from '@tanstack/react-router'
import { CapabilitiesProvider } from '../src/components/auth/capabilities'
import { Route as LogsListRoute } from '../src/pages/(main)/main/logs/list'
import { LogFollowButton } from '../src/pages/(main)/main/logs/list/_modules/log-viewer'
import { Route as LogsRoute } from '../src/pages/(main)/main/logs/route'
import { DEFAULT_TEST_CAPABILITIES } from './query-provider'

const mocked = vi.hoisted(() => ({
  queryCoreLogs: vi.fn(),
  getCoreLogStatus: vi.fn(),
  queryMeowLogbook: vi.fn(),
  getAppSettings: vi.fn(),
  getCoreProcessLogInfo: vi.fn(),
  listLogFiles: vi.fn(),
  openLogSession: vi.fn(),
  closeLogSession: vi.fn(),
  queryLogs: vi.fn(),
}))

vi.mock('@nyanpasu/query/provider/rpc-provider', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('@nyanpasu/query/provider/rpc-provider')
  >()),
  useRpc: () => rpc,
  useQueryApi: () => queryApi,
}))

// The outlet freezes the clash streams of a leaving page; none run here.
vi.mock('@nyanpasu/query', async (importOriginal) => {
  const Through = ({ children }: { children: ReactNode }) => children

  return {
    ...(await importOriginal<typeof import('@nyanpasu/query')>()),
    ClashWSFreezeBoundary: Through,
    ClashConnectionDetailsFreezeBoundary: Through,
  }
})

vi.mock('../src/components/providers/context-menu-provider', () => ({
  RegisterContextMenu: ({ children }: PropsWithChildren) => children,
  RegisterContextMenuTrigger: ({ children }: PropsWithChildren) => children,
  RegisterContextMenuContent: () => null,
}))

const rpc = {
  ...mocked,
  events: { coreLogsChanged: { listen: async () => () => {} } },
  listenResync: () => () => {},
}
const queryApi = { ...rpc, ...createQueryBindings(rpc as unknown as RpcClient) }

const cursor = (sequence: number) => ({ generation: 'session', sequence })
const status: CoreLogStatus = {
  generation: 'session',
  version: 220,
  first: cursor(1),
  head: cursor(220),
  bytes: 22000,
  discarded: 0,
  error: null,
}
const rows: CoreLogRow[] = Array.from({ length: 40 }, (_, index) => ({
  id: cursor(181 + index),
  truncated: false,
  record: {
    source: {
      capture: 'capture',
      instance_id: 'instance',
      core_kind: 'Mihomo',
    },
    received_at: index,
    time: null,
    type: 'info',
    payload: `record ${index}`,
  },
}))

beforeEach(() => {
  vi.clearAllMocks()
  mocked.getAppSettings.mockResolvedValue({ core: 'meow' })
  mocked.getCoreLogStatus.mockResolvedValue(status)
  mocked.queryCoreLogs.mockImplementation(async (_query: CoreLogQuery) => ({
    rows,
    cursor: cursor(181),
    more: false,
    status,
  }))
  mocked.queryMeowLogbook.mockImplementation(
    async (_query: MeowLogbookQuery) => ({
      enabled: true,
      entries: [],
      more: false,
    }),
  )
  mocked.listLogFiles.mockResolvedValue([
    { id: 'archive.log', name: 'archive.log', bytes: '100' },
  ])
  mocked.openLogSession.mockResolvedValue({ id: 'session', lease_ms: 60000 })
  mocked.closeLogSession.mockResolvedValue(null)
  mocked.queryLogs.mockResolvedValue({
    rows: [],
    cursor: null,
    head: null,
    start: '0',
    file: 'archive.log',
    building: false,
    more: false,
    partial: false,
    malformed: '0',
    truncated: '0',
    indexed_bytes: '100',
    file_bytes: '100',
  })
})

const command = (name: string, resource: 'logs' | 'settings') =>
  ({
    name,
    effect: 'query',
    permission: { resource, access: 'read' },
    sensitive: false,
    allowed: true,
  }) as const

const capabilities: RpcDescribeResponse = {
  ...DEFAULT_TEST_CAPABILITIES,
  commands: [
    command('query_meow_logbook', 'logs'),
    command('get_app_settings', 'settings'),
    command('open_log_session', 'logs'),
  ],
}

const renderAt = async (width: number, entry = '/main/logs/list') => {
  await page.viewport(width, 800)

  const root = createRootRoute({
    component: () => (
      <div className="flex h-dvh flex-col">
        <Outlet />
      </div>
    ),
  })
  // The page reads its search by route id, so the tree keeps the app's ids.
  const main = createRoute({ getParentRoute: () => root, id: '(main)' })
  const logs = createRoute({
    getParentRoute: () => main,
    path: '/main/logs',
    component: LogsRoute.options.component,
    validateSearch: LogsRoute.options.validateSearch,
    staticData: LogsRoute.options.staticData,
  })
  const list = createRoute({ getParentRoute: () => logs, path: 'list' })
  const listIndex = createRoute({
    getParentRoute: () => list,
    path: '/',
    component: LogsListRoute.options.component,
    staticData: LogsListRoute.options.staticData,
  })
  const router = createRouter({
    routeTree: root.addChildren([
      main.addChildren([logs.addChildren([list.addChildren([listIndex])])]),
    ]),
    history: createMemoryHistory({ initialEntries: [entry] }),
  })
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })

  const view = await render(<RouterProvider router={router} />, {
    wrapper: ({ children }) => (
      <CapabilitiesProvider snapshot={capabilities}>
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      </CapabilitiesProvider>
    ),
  })

  const find = (selector: string) =>
    document.querySelector<HTMLElement>(selector)

  return {
    view,
    router,
    find,
    button: () => find('[data-slot="logs-filter-button"]') as HTMLButtonElement,
    marker: () => find('[data-slot="logs-filter-marker"]'),
    summary: () => find('[data-slot="logs-view-summary"]')?.textContent,
  }
}

test.each([599, 600, 899])(
  'at %ipx the drawer holds the source, level, file and filters',
  async (width) => {
    const { view, router, find, button, marker, summary } =
      await renderAt(width)

    await expect.poll(button).not.toBeNull()
    expect(button().getAttribute('aria-label')).toBe(m.logs_filters())
    expect(marker()).toBeNull()
    expect(find('[data-slot="data-page-controls"]')).toBeNull()
    expect(find('[data-slot="logs-search"]')).not.toBeNull()
    await expect.poll(summary).toBe(m.logs_source_core())

    await userEvent.click(button())

    await view.getByRole('radio', { name: 'Error', exact: true }).click()
    await expect
      .poll(() => router.state.location.search)
      .toEqual({ level: 'error' })
    await expect.poll(marker).not.toBeNull()
    expect(button().getAttribute('aria-label')).toBe(m.logs_filters_active())

    // Another source remounts the viewer under the drawer.
    await view.getByRole('radio', { name: m.logs_source_app() }).click()
    await expect
      .poll(() => router.state.location.search)
      .toEqual({ level: 'error', source: 'app' })
    await expect.poll(summary).toContain(m.logs_current_file())
    expect(find('[role="dialog"]')).not.toBeNull()
    expect(find('[data-slot="logs-filter-scroll-area"]')).not.toBeNull()

    // Files live on an in-drawer sub-page; choosing one returns to root.
    await view
      .getByRole('button', { name: new RegExp(m.logs_file_label()) })
      .click()
    await expect
      .poll(() => find('[data-slot="logs-drawer-files-pane"]'))
      .not.toBeNull()
    await view.getByRole('radio', { name: /archive\.log/ }).click()
    await expect
      .poll(() => mocked.openLogSession.mock.lastCall?.[1])
      .toMatchObject({ file: 'archive.log' })
    await expect
      .poll(() => find('[data-slot="logs-drawer-root-pane"]'))
      .not.toBeNull()
    await expect.poll(summary).toContain('archive.log')

    // Filter fields live on their own sub-page; applying returns to root.
    await view
      .getByRole('button', { name: new RegExp(m.logs_filter_target_time()) })
      .click()
    await expect
      .poll(() => find('[data-slot="logs-drawer-filter-pane"]'))
      .not.toBeNull()
    await view.getByRole('textbox', { name: m.logs_target_label() }).fill('dns')
    await view.getByRole('button', { name: m.common_apply() }).click()
    await expect
      .poll(() => JSON.stringify(mocked.queryLogs.mock.lastCall))
      .toContain('"target":"dns"')
    await expect
      .poll(() => find('[data-slot="logs-drawer-root-pane"]'))
      .not.toBeNull()
    expect(find('[role="dialog"]')).not.toBeNull()

    await userEvent.keyboard('{Escape}')
    await expect.poll(() => find('[role="dialog"]')).toBeNull()
    await expect.poll(() => document.activeElement).toBe(button())

    await view.unmount()
  },
)

test('Escape closes a calendar before returning to drawer root and then closing the drawer', async () => {
  const { view, find, button } = await renderAt(
    599,
    '/main/logs/list?source=app',
  )
  await expect.poll(button).not.toBeNull()
  await userEvent.click(button())

  await view
    .getByRole('button', { name: new RegExp(m.logs_filter_target_time()) })
    .click()
  await expect
    .poll(() => find('[data-slot="logs-drawer-filter-pane"]'))
    .not.toBeNull()

  await view
    .getByRole('button', { name: new RegExp(m.date_time_open_calendar()) })
    .first()
    .click()
  const calendar = () => find('[data-slot="date-picker-popover"]')
  await expect.poll(calendar).not.toBeNull()
  // The calendar opens within the window, not clipped by the drawer.
  await expect
    .poll(() => {
      const day = calendar()!.querySelector(
        'td [role="button"]:not([data-outside-month])',
      )!
      const { x, y, width, height } = day.getBoundingClientRect()
      const hit = document.elementFromPoint(x + width / 2, y + height / 2)
      return calendar()!.contains(hit)
    })
    .toBe(true)

  await userEvent.keyboard('{Escape}')
  await expect.poll(calendar).toBeNull()
  expect(find('[data-slot="logs-drawer-filter-pane"]')).not.toBeNull()

  // Picking a day closes the calendar alone.
  await view
    .getByRole('button', { name: new RegExp(m.date_time_open_calendar()) })
    .first()
    .click()
  await expect.poll(calendar).not.toBeNull()
  await userEvent.click(
    calendar()!.querySelector('td [role="button"]:not([data-outside-month])')!,
  )
  await expect.poll(calendar).toBeNull()
  expect(find('[data-slot="logs-drawer-filter-pane"]')).not.toBeNull()

  // Escape on a sub-page returns to drawer root first.
  await userEvent.keyboard('{Escape}')
  await expect
    .poll(() => find('[data-slot="logs-drawer-root-pane"]'))
    .not.toBeNull()
  expect(find('[role="dialog"]')).not.toBeNull()

  // A second Escape closes the drawer.
  await userEvent.keyboard('{Escape}')
  await expect.poll(() => find('[role="dialog"]')).toBeNull()

  await view.unmount()
})

test('opening the drawer keeps the list following the newest log', async () => {
  const { view, find, button } = await renderAt(599)
  const viewport = () =>
    find('[data-slot="core-logs"] [data-slot="scroll-area-viewport"]')!
  const distance = () =>
    viewport().scrollHeight - viewport().scrollTop - viewport().clientHeight

  await expect.element(view.getByText('record 39')).toBeVisible()
  await expect.poll(distance).toBeLessThan(2)

  await userEvent.click(button())
  await expect.poll(() => find('[role="dialog"]')).not.toBeNull()
  await userEvent.keyboard('{Escape}')
  await expect.poll(() => find('[role="dialog"]')).toBeNull()

  await expect.poll(distance).toBeLessThan(2)
  expect(find('[data-slot="logs-follow-button"]')).toBeNull()

  await view.unmount()
})

test('the logbook places paging in the compact dock and event type in the drawer', async () => {
  const { view, find, button, marker, summary } = await renderAt(
    599,
    '/main/logs/list?source=logbook',
  )

  // Empty, the logbook still has its title, paging dock, and drawer button.
  await expect.element(view.getByText(m.logs_empty_message())).toBeVisible()
  expect(find('[data-slot="logs-logbook-pager"]')).not.toBeNull()
  // The search field fades out once the core turns out to have a logbook.
  await expect.poll(() => find('[data-slot="logs-search"]')).toBeNull()

  await userEvent.click(button())
  expect(
    view.getByRole('radiogroup', { name: m.logs_level_sidebar() }).query(),
  ).toBeNull()

  await view.getByRole('radio', { name: 'engine' }).click()
  await expect
    .poll(() => mocked.queryMeowLogbook.mock.lastCall)
    .toEqual([{ before: null, kind: 'engine' }])
  await expect.poll(marker).not.toBeNull()
  await expect.poll(summary).toContain('engine')
  expect(find('[role="dialog"]')).not.toBeNull()

  await view.unmount()
})

test('at 900px the dock keeps the sources and there is no drawer button', async () => {
  const { view, find, button } = await renderAt(
    900,
    '/main/logs/list?source=app',
  )

  await expect
    .poll(() =>
      find('[data-slot="data-page-dock"] [data-slot="data-page-controls"]'),
    )
    .not.toBeNull()
  await expect
    .element(view.getByRole('button', { name: m.logs_file_label() }))
    .toBeInTheDocument()
  await expect
    .element(view.getByRole('button', { name: m.logs_filters() }))
    .toHaveAttribute('aria-haspopup', 'dialog')
  expect(button()).toBeNull()

  await view.unmount()
})

test('a disconnected core leads to process output with channel and history choices at 360px', async () => {
  mocked.queryCoreLogs.mockResolvedValue({
    rows: [],
    cursor: null,
    more: false,
    status: { ...status, head: null, first: null },
  })
  mocked.getCoreProcessLogInfo.mockResolvedValue({
    service: false,
    supported: true,
    directory: null,
    files: ['core-000002.jsonl', 'core-000001.jsonl'].map((name) => ({
      name,
      id: name,
      bytes: '420',
      modified_ms: null,
    })),
  })
  const { view, router, find, button } = await renderAt(
    360,
    '/main/logs/list?source=core',
  )
  await view.getByRole('button', { name: m.logs_process_view() }).click()
  await expect
    .poll(() => router.state.location.search)
    .toMatchObject({ source: 'core', view: 'process' })
  await expect
    .poll(() => mocked.openLogSession.mock.lastCall?.[0])
    .toBe('core_process')
  await userEvent.click(button())
  await view
    .getByRole('button', {
      name: new RegExp(m.logs_filter_channel_target_time()),
    })
    .click()
  await expect
    .poll(() => find('[data-slot="logs-drawer-filter-pane"]'))
    .not.toBeNull()
  await view.getByRole('radio', { name: 'stderr' }).click()
  await expect
    .poll(() => router.state.location.search)
    .toMatchObject({ stream: 'stderr' })
  await view
    .getByRole('button', {
      name: m.navigation_return_to({ page: m.logs_filters() }),
    })
    .click()
  await expect
    .poll(() => find('[data-slot="logs-drawer-root-pane"]'))
    .not.toBeNull()
  await view
    .getByRole('button', { name: new RegExp(m.logs_file_label()) })
    .click()
  await view.getByRole('radio', { name: /core-000001/ }).click()
  await expect
    .poll(() => mocked.openLogSession.mock.lastCall?.[1])
    .toMatchObject({ file: 'core-000001.jsonl' })
  await view.unmount()
})

test('desktop dock stays one row at 900px with all five sources and keeps tabs anchored across states', async () => {
  mocked.getCoreProcessLogInfo.mockResolvedValue({
    service: false,
    supported: true,
    directory: null,
    files: [
      {
        id: 'core-000002.jsonl',
        name: 'core-000002.jsonl',
        bytes: '420',
        modified_ms: null,
      },
      {
        id: 'core-000001.jsonl',
        name: 'core-000001.jsonl',
        bytes: '210',
        modified_ms: null,
      },
    ],
  })
  mocked.queryLogs.mockResolvedValue({
    rows: [
      {
        id: 'row-1',
        timestamp: String(Date.now()),
        level: 'info',
        target: 'mihomo',
        message: 'process line',
        raw: JSON.stringify({
          t: 'log',
          stream: 'stderr',
          kind: 'mihomo',
          epoch: 1,
          message: 'process line',
        }),
        truncated: false,
        unparsed: false,
      },
    ],
    cursor: null,
    head: null,
    start: '0',
    file: 'core-000002.jsonl',
    building: false,
    more: false,
    partial: false,
    malformed: '0',
    truncated: '0',
    indexed_bytes: '420',
    file_bytes: '420',
  })

  const { view, router, find } = await renderAt(900, '/main/logs/list')
  await expect
    .poll(() => find('[data-slot="data-page-controls"]'))
    .not.toBeNull()

  const dock = () => find('[data-slot="logs-toolbar"]')!
  const tabs = () => find('[data-slot="data-page-controls"]')!
  const clear = () => find('[data-slot="logs-actions"]')!

  // Wait for all five source tabs to render.
  await expect
    .poll(() => tabs().querySelectorAll('[role="radio"]').length)
    .toBe(5)

  const baselineTabsX = Math.round(tabs().getBoundingClientRect().left)
  const baselineClearX = Math.round(clear().getBoundingClientRect().left)
  expect(dock().getBoundingClientRect().height).toBeLessThanOrEqual(52)

  // Switch across all five sources and confirm tabs/clear never shift and dock stays one row.
  const tabNames = [
    m.logs_process(),
    m.logs_source_logbook(),
    m.logs_source_app(),
    m.logs_source_service(),
    m.logs_source_core(),
  ]

  for (const label of tabNames) {
    await view.getByRole('radio', { name: label, exact: true }).click()
    if (label === m.logs_process()) {
      await expect
        .poll(() => router.state.location.search)
        .toMatchObject({ source: 'core', view: 'process' })
    }
    expect(Math.round(tabs().getBoundingClientRect().left)).toBe(baselineTabsX)
    expect(Math.round(clear().getBoundingClientRect().left)).toBe(
      baselineClearX,
    )
    expect(dock().getBoundingClientRect().height).toBeLessThanOrEqual(52)
  }

  // Trigger non-following state on core logs: follow button joins the row without moving tabs.
  const viewport = () =>
    find('[data-slot="core-logs"] [data-slot="scroll-area-viewport"]')!
  await expect.element(view.getByText('record 39')).toBeVisible()
  viewport().scrollTop = 0
  await expect
    .poll(() => find('[data-slot="logs-follow-button"]'))
    .not.toBeNull()
  expect(Math.round(tabs().getBoundingClientRect().left)).toBe(baselineTabsX)
  expect(Math.round(clear().getBoundingClientRect().left)).toBe(baselineClearX)
  expect(dock().getBoundingClientRect().height).toBeLessThanOrEqual(52)

  await view.unmount()
})

/** The distinct rounded widths that an element takes over the next frames. */
async function sampleWidths(element: () => Element, duration: number) {
  const widths = new Set<number>()
  const start = performance.now()
  while (performance.now() - start < duration) {
    widths.add(Math.round(element().getBoundingClientRect().width))
    await new Promise((resolve) => requestAnimationFrame(resolve))
  }
  return [...widths]
}

test('the file trigger grows to a longer file name instead of snapping', async () => {
  mocked.getCoreProcessLogInfo.mockResolvedValue({
    service: false,
    supported: true,
    directory: null,
    files: ['core-000002.jsonl', 'core-000001-rotated.jsonl'].map((name) => ({
      id: name,
      name,
      bytes: '420',
      modified_ms: null,
    })),
  })

  const { view, find } = await renderAt(
    1120,
    '/main/logs/list?source=core&view=process',
  )
  const trigger = () => find('[data-slot="logs-file-trigger"]')!
  await expect.poll(trigger).not.toBeNull()
  const before = trigger().getBoundingClientRect().width

  await userEvent.click(trigger())
  const sampled = sampleWidths(trigger, 2000)
  await view.getByRole('menuitemradio', { name: /core-000001-rotated/ }).click()
  const widths = await sampled

  await expect
    .poll(() => trigger().getBoundingClientRect().width)
    .toBeGreaterThan(before + 10)
  expect(widths.length).toBeGreaterThan(4)

  await view.unmount()
})

test('closing the file menu returns focus unless the filter was opened meanwhile', async () => {
  const { view, find } = await renderAt(
    1120,
    '/main/logs/list?source=core&view=process',
  )
  const fileTrigger = () => find('[data-slot="logs-file-trigger"]')!
  const menu = () => find('[data-slot="dropdown-menu-content"]')
  await expect.poll(fileTrigger).not.toBeNull()

  await userEvent.click(fileTrigger())
  await expect.poll(menu).not.toBeNull()
  await userEvent.keyboard('{Escape}')
  await expect.poll(menu).toBeNull()
  await expect.poll(() => document.activeElement).toBe(fileTrigger())

  // The menu is still animating out when the filter button is pressed.
  await userEvent.click(fileTrigger())
  await expect.poll(menu).not.toBeNull()
  await userEvent.keyboard('{Escape}')
  find('[data-slot="logs-filter-trigger"]')!.click()
  const form = () => find('[data-slot="logs-filter-popover-form"]')
  await expect.poll(form).not.toBeNull()
  await expect.poll(menu).toBeNull()
  await new Promise((resolve) => setTimeout(resolve, 100))
  expect(form()).not.toBeNull()

  await view.unmount()
})

test('the unread count widens the follow button smoothly', async () => {
  const view = await render(<LogFollowButton onClick={() => {}} />)
  const count = () =>
    view.container.querySelector('[data-slot="logs-follow-unseen"]')!
  await expect.poll(() => count().getBoundingClientRect().width).toBe(0)

  await view.rerender(<LogFollowButton unseen={12} onClick={() => {}} />)
  const widths = await sampleWidths(count, 800)

  expect(Math.max(...widths)).toBeGreaterThan(15)
  expect(widths.length).toBeGreaterThan(4)

  await view.unmount()
})

test('the compact row keeps a gap before the drawer button', async () => {
  const { view, find } = await renderAt(390, '/main/logs/list')
  await expect
    .poll(() => find('[data-slot="logs-filter-button"]'))
    .not.toBeNull()

  const search = find('[data-slot="logs-search"]')!.closest(
    '[data-slot="logs-toolbar"] > *',
  )!
  const button = find('[data-slot="logs-filter-button"]')!
  expect(
    Math.round(
      button.getBoundingClientRect().left -
        search.getBoundingClientRect().right,
    ),
  ).toBe(8)

  await view.unmount()
})

test('channel selection updates URL and shows stderr on the desktop filter button', async () => {
  mocked.getCoreProcessLogInfo.mockResolvedValue({
    service: false,
    supported: true,
    directory: null,
    files: [
      {
        id: 'core-000002.jsonl',
        name: 'core-000002.jsonl',
        bytes: '420',
        modified_ms: null,
      },
    ],
  })

  const { view, router, find } = await renderAt(
    1120,
    '/main/logs/list?source=core&view=process',
  )
  await expect
    .poll(() => find('[data-slot="logs-filter-trigger"]'))
    .not.toBeNull()

  const trigger = () => find('[data-slot="logs-filter-trigger"]')!
  expect(trigger().getAttribute('data-active')).toBeNull()

  await userEvent.click(trigger())
  await view.getByRole('radio', { name: 'stderr', exact: true }).click()

  await expect
    .poll(() => router.state.location.search)
    .toMatchObject({ source: 'core', view: 'process', stream: 'stderr' })
  await expect.poll(() => trigger().getAttribute('data-active')).toBe('true')
  await expect.element(view.getByText('stderr').first()).toBeVisible()
  expect(trigger().textContent).toContain('stderr')

  await view.unmount()
})

test('error shows an inline search chip when rows exist and a centered state when empty', async () => {
  mocked.queryLogs.mockRejectedValueOnce(new Error('unavailable'))

  const { view, find } = await renderAt(1120, '/main/logs/list?source=service')
  await expect.poll(() => find('[data-slot="logs-error-state"]')).not.toBeNull()
  expect(find('[data-slot="logs-search-error"]')).toBeNull()
  await view.unmount()

  // With existing rows, a subsequent error renders the inline search chip and keeps tabs anchored.
  mocked.queryCoreLogs.mockResolvedValue({
    rows,
    cursor: cursor(181),
    more: false,
    status: {
      ...status,
      error: {
        kind: 'unavailable',
        message: 'storage temporarily unavailable',
      },
    },
  })
  mocked.getCoreLogStatus.mockResolvedValue({
    ...status,
    error: { kind: 'unavailable', message: 'storage temporarily unavailable' },
  })

  const withRows = await renderAt(1120, '/main/logs/list?source=core')
  await expect
    .poll(() => withRows.find('[data-slot="logs-search-error"]'))
    .not.toBeNull()
  expect(withRows.find('[data-slot="logs-error-state"]')).toBeNull()
  expect(
    withRows
      .find('[data-slot="logs-search-error"] [role="status"]')
      ?.getAttribute('title'),
  ).toBe('storage temporarily unavailable')
  const tabsWithErrorX = Math.round(
    withRows.find('[data-slot="data-page-controls"]')!.getBoundingClientRect()
      .left,
  )

  // Retry succeeds and clears the error chip without shifting the source tabs.
  const recovered = { ...status, version: status.version + 1 }
  mocked.queryCoreLogs.mockResolvedValue({
    rows,
    cursor: cursor(181),
    more: false,
    status: recovered,
  })
  mocked.getCoreLogStatus.mockResolvedValue(recovered)
  await withRows.view.getByRole('button', { name: m.logs_retry() }).click()
  await expect
    .poll(() => withRows.find('[data-slot="logs-search-error"]'))
    .toBeNull()
  expect(
    Math.round(
      withRows.find('[data-slot="data-page-controls"]')!.getBoundingClientRect()
        .left,
    ),
  ).toBe(tabsWithErrorX)
  await withRows.view.unmount()
})

test('old services expose the upgrade instruction without opening a file', async () => {
  mocked.getCoreProcessLogInfo.mockResolvedValue({
    service: true,
    supported: false,
    directory: '/protected/logs',
    files: [],
  })
  const { view } = await renderAt(
    1280,
    '/main/logs/list?source=core&view=process',
  )
  await expect
    .element(view.getByText(m.logs_process_unsupported()))
    .toBeVisible()
  expect(mocked.openLogSession).not.toHaveBeenCalled()
  await expect
    .element(
      view.getByRole('button', {
        name: m.settings_storage_location_copy_path(),
      }),
    )
    .toBeVisible()
})
