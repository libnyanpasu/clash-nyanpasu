import type { ComponentType, PropsWithChildren, ReactNode } from 'react'
import { beforeEach, expect, test, vi } from 'vitest'
import { render } from 'vitest-browser-react'
import { page } from 'vitest/browser'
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
import { CapabilitiesProvider } from '../src/components/auth/capabilities'
import { Route } from '../src/pages/(main)/main/logs/list'
import { m } from '../src/paraglide/messages'
import { AllPermissions } from './all-permissions'
import { DEFAULT_TEST_CAPABILITIES } from './query-provider'

const mocked = vi.hoisted(() => ({
  queryCoreLogs: vi.fn(),
  getCoreLogStatus: vi.fn(),
  navigate: vi.fn(),
  source: 'core' as 'core' | 'app' | 'service' | 'logbook',
  queryMeowLogbook: vi.fn(),
  getAppSettings: vi.fn(),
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

vi.mock('../src/pages/(main)/main/logs/route', () => ({
  Route: {
    useSearch: () => ({ source: mocked.source }),
    useNavigate: () => mocked.navigate,
  },
}))

vi.mock('@/components/page-title', () => ({
  BackButton: () => null,
  // A narrow window has the page actions in the page title.
  PageTitle: ({ actions }: { actions?: ReactNode }) => actions,
}))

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
const CoreLogsPage = Route.options.component as ComponentType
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
const rows = (start: number, count: number): CoreLogRow[] =>
  Array.from({ length: count }, (_, index) => ({
    id: cursor(start + index),
    truncated: false,
    record: {
      source: {
        capture: 'capture',
        instance_id: 'instance',
        core_kind: 'Mihomo',
      },
      received_at: start + index,
      time: null,
      type: 'info',
      payload: `record ${start + index}`,
    },
  }))

beforeEach(() => {
  vi.clearAllMocks()
  mocked.source = 'core'
  mocked.getCoreLogStatus.mockResolvedValue(status)
  mocked.queryCoreLogs.mockImplementation(async (query: CoreLogQuery) => ({
    rows: query.direction === 'latest' ? rows(201, 20) : [],
    cursor: cursor(201),
    more: query.direction === 'latest',
    status,
  }))
})

test.for(['app', 'service'] as const)(
  '%s footer selects current and archived files through the dropdown menu',
  async (source, { onTestFinished }) => {
    // The file menu is in the dock of a wide window.
    await page.viewport(1280, 800)
    onTestFinished(() => page.viewport(414, 896))
    mocked.source = source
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
    const view = await render(<CoreLogsPage />, { wrapper: AllPermissions })
    onTestFinished(() => view.unmount())
    await expect.poll(() => mocked.openLogSession.mock.calls.length).toBe(1)
    const select = view.getByRole('button', { name: m.logs_file_label() })
    expect(select.element().textContent).toContain(m.logs_current_file_short())
    await select.click()
    await view.getByRole('menuitemradio', { name: /archive\.log/ }).click()
    await expect
      .poll(() => mocked.openLogSession.mock.lastCall)
      .toEqual([
        source,
        { request_id: expect.any(String), file: 'archive.log' },
      ])
    await expect.element(select).toHaveTextContent('archive.log')
    await select.click()
    await view
      .getByRole('menuitemradio', {
        name: new RegExp(m.logs_current_file().replace(/[()]/g, '\\$&')),
      })
      .click()
    await expect
      .poll(() => mocked.openLogSession.mock.lastCall)
      .toEqual([source, { request_id: expect.any(String), file: null }])
  },
)

async function mountPage() {
  const view = await render(
    <>
      <style>{`
        [data-slot="scroll-area"] { height: 330px; overflow: hidden; }
        [data-slot="scroll-area-viewport"] { height: 330px; }
        [data-slot="logs-virtual-list"] { position: relative; }
        [data-slot="logs-virtual-item"] { position: absolute; top: 0; width: 100%; height: 110px; }
      `}</style>
      <CoreLogsPage />
    </>,

    { wrapper: AllPermissions },
  )
  const viewport = view.container.querySelector<HTMLDivElement>(
    '[data-slot="scroll-area-viewport"]',
  )!
  return { view, viewport }
}

test('zero discarded logs do not render a stray header or text node', async ({
  onTestFinished,
}) => {
  const { view } = await mountPage()
  onTestFinished(() => view.unmount())
  await expect
    .poll(() => view.container.querySelector('[data-slot="logs-virtual-item"]'))
    .not.toBeNull()
  const panel = view.container.querySelector('[data-slot="core-logs"]')!
  expect(panel.querySelector('[role="status"]')).toBeNull()
  expect(
    [...panel.childNodes]
      .filter((node) => node.nodeType === Node.TEXT_NODE)
      .map((node) => node.textContent)
      .join(''),
  ).toBe('')
})

function pendingLatestPage() {
  let finish!: () => void
  mocked.queryCoreLogs.mockImplementation(
    (query: CoreLogQuery) =>
      new Promise((resolve) => {
        finish = () =>
          resolve({
            rows: query.direction === 'latest' ? rows(201, 20) : [],
            cursor: cursor(201),
            more: false,
            status,
          })
      }),
  )
  return () => finish()
}

test('a fast first page shows neither the loading status nor the empty state', async ({
  onTestFinished,
}) => {
  const finish = pendingLatestPage()
  const flashed = new Set<string>()
  const observer = new MutationObserver(() => {
    const text = document.body.textContent ?? ''
    for (const message of [m.logs_loading(), m.logs_empty_message()])
      if (text.includes(message)) flashed.add(message)
  })
  observer.observe(document.body, {
    childList: true,
    subtree: true,
    characterData: true,
  })
  onTestFinished(() => observer.disconnect())
  const { view } = await mountPage()
  onTestFinished(() => view.unmount())
  await expect.poll(() => mocked.queryCoreLogs.mock.calls.length).toBe(1)
  finish()
  await expect
    .element(view.getByText('record 220', { exact: true }))
    .toBeInTheDocument()
  expect([...flashed]).toEqual([])
})

test('a slow first page announces that logs are loading', async ({
  onTestFinished,
}) => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  onTestFinished(() => {
    vi.useRealTimers()
  })
  const finish = pendingLatestPage()
  const { view } = await mountPage()
  onTestFinished(() => view.unmount())
  await expect.poll(() => mocked.queryCoreLogs.mock.calls.length).toBe(1)
  vi.advanceTimersByTime(1000)
  await expect.element(view.getByText(m.logs_loading())).toBeInTheDocument()
  finish()
  await expect
    .element(view.getByText('record 220', { exact: true }))
    .toBeInTheDocument()
  expect(view.container.textContent).not.toContain(m.logs_loading())
})

test('rows enter when the data adds them, not when scrolling mounts them', async ({
  onTestFinished,
}) => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  onTestFinished(() => {
    vi.useRealTimers()
  })
  const { view, viewport } = await mountPage()
  onTestFinished(() => view.unmount())
  const item = (text: string) =>
    view
      .getByText(text, { exact: true })
      .element()
      .closest('[data-slot="logs-virtual-item"]')!
  await expect
    .element(view.getByText('record 220', { exact: true }))
    .toBeInTheDocument()
  expect(item('record 220').className).toContain('animate-log-row-enter')
  expect(view.container.textContent).not.toContain('record 201')
  vi.advanceTimersByTime(1000)
  viewport.scrollTop = 0
  await expect
    .element(view.getByText('record 201', { exact: true }))
    .toBeInTheDocument()
  expect(item('record 201').className).not.toContain('animate-log-row-enter')
})

test('scrolling to the top loads older records and preserves the visible row', async ({
  onTestFinished,
}) => {
  let finishOlder!: () => void
  mocked.queryCoreLogs.mockImplementation((query: CoreLogQuery) => {
    if (query.direction === 'before') {
      return new Promise((resolve) => {
        finishOlder = () =>
          resolve({
            rows: rows(181, 20),
            cursor: cursor(181),
            more: false,
            status,
          })
      })
    }
    return Promise.resolve({
      rows: query.direction === 'latest' ? rows(201, 20) : [],
      cursor: cursor(201),
      more: query.direction === 'latest',
      status,
    })
  })
  const { view, viewport } = await mountPage()
  onTestFinished(() => view.unmount())
  await expect
    .poll(() => viewport.scrollTop, { timeout: 5_000 })
    .toBeGreaterThan(1000)
  await expect
    .poll(() => viewport.parentElement?.getAttribute('data-scroll-direction'))
    .toBe('down')
  expect(
    mocked.queryCoreLogs.mock.calls.some(
      ([query]) => query.direction === 'before',
    ),
  ).toBe(false)
  viewport.scrollTop = 0
  await expect
    .poll(
      () =>
        mocked.queryCoreLogs.mock.calls.filter(
          ([query]) => query.direction === 'before',
        ).length,
    )
    .toBe(1)
  const rowTop = () =>
    view
      .getByText('record 201', { exact: true })
      .element()
      .getBoundingClientRect().top - viewport.getBoundingClientRect().top
  const top = rowTop()
  finishOlder()
  await expect
    .poll(() => viewport.scrollTop, { timeout: 5_000 })
    .toBeGreaterThan(1000)
  await expect
    .poll(() => Math.abs(rowTop() - top), { timeout: 5_000 })
    .toBeLessThan(2)
  expect(view.container.querySelector('button')?.textContent).not.toBe(
    m.logs_load_older(),
  )
  viewport.scrollTop = 0
  await expect
    .element(view.getByText('record 181', { exact: true }))
    .toBeVisible()
  expect(
    mocked.queryCoreLogs.mock.calls.filter(
      ([query]) => query.direction === 'before',
    ),
  ).toHaveLength(1)
  const scrollTo = vi.spyOn(viewport, 'scrollTo')
  onTestFinished(() => scrollTo.mockRestore())
  await view.getByRole('button', { name: m.logs_follow_latest() }).click()
  await expect
    .poll(() =>
      scrollTo.mock.calls.some((args) => {
        const options: unknown = args[0]
        return (
          typeof options === 'object' &&
          options !== null &&
          'behavior' in options &&
          options.behavior === 'smooth'
        )
      }),
    )
    .toBe(true)
  await expect
    .poll(() => viewport.scrollTop, { timeout: 5_000 })
    .toBeGreaterThan(1000)
})

test('empty filtered pages continue loading until history fills the viewport or ends', async ({
  onTestFinished,
}) => {
  mocked.queryCoreLogs.mockImplementation(async (query: CoreLogQuery) => {
    const lastPage =
      query.direction === 'before' && query.cursor?.sequence === 180
    return {
      rows: lastPage ? rows(160, 2) : [],
      cursor: cursor(query.direction === 'latest' ? 200 : 180),
      more: !lastPage,
      status,
    }
  })
  const { view } = await mountPage()
  onTestFinished(() => view.unmount())
  await expect
    .element(view.getByText('record 160', { exact: true }))
    .toBeVisible()
  expect(
    mocked.queryCoreLogs.mock.calls
      .filter(([query]) => query.direction === 'before')
      .map(([query]) => query.cursor.sequence),
  ).toEqual([200, 180])
})

function mountLogbook(allowed = true) {
  mocked.source = 'logbook'
  const capabilities: RpcDescribeResponse = {
    ...DEFAULT_TEST_CAPABILITIES,
    commands: [
      {
        name: 'query_meow_logbook',
        effect: 'query',
        permission: { resource: 'logs', access: 'read' },
        sensitive: true,
        allowed,
      },
      {
        name: 'get_app_settings',
        effect: 'query',
        permission: { resource: 'settings', access: 'read' },
        sensitive: false,
        allowed: true,
      },
    ],
  }
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  return render(<CoreLogsPage />, {
    wrapper: ({ children }) => (
      <CapabilitiesProvider snapshot={capabilities}>
        <QueryClientProvider client={client}>
          <div style={{ display: 'flex', height: 570 }}>{children}</div>
        </QueryClientProvider>
      </CapabilitiesProvider>
    ),
  })
}

const entry = {
  id: 42,
  time: '2026-01-20T12:00:00Z',
  last: '2026-01-20T12:10:00Z',
  count: 3,
  kind: 'engine.start',
  level: 'info',
  subject: null,
  message: 'Meow started',
  fields: { test: 'example' },
}

test('Meow Logbook filters and pages through persistent events', async ({
  onTestFinished,
}) => {
  // The source tabs and event type are in the dock of a wide window.
  await page.viewport(1280, 800)
  onTestFinished(() => page.viewport(414, 896))
  mocked.getAppSettings.mockResolvedValue({ core: 'meow' })
  mocked.queryMeowLogbook.mockImplementation(
    async ({ before, kind }: MeowLogbookQuery) => ({
      enabled: true,
      entries:
        before === 42
          ? [
              {
                ...entry,
                id: 41,
                kind: 'config.reload',
                message: 'Config reloaded',
              },
            ]
          : [entry],
      more: before === null && kind === null,
    }),
  )
  const view = await mountLogbook()
  onTestFinished(() => view.unmount())
  await expect
    .element(view.getByText(m.logs_source_logbook(), { exact: true }))
    .toBeVisible()
  await expect.element(view.getByText(entry.message)).toBeVisible()
  await expect.element(view.getByText('engine.start · ×3')).toBeVisible()
  await view.getByRole('button', { name: m.logs_view_json() }).click()
  await expect
    .poll(
      () => view.container.querySelector('[data-slot="log-json"]')?.textContent,
    )
    .toContain('"test": "example"')

  await view.getByRole('button', { name: m.logs_load_older() }).click()
  await expect.element(view.getByText('Config reloaded')).toBeVisible()
  expect(mocked.queryMeowLogbook).toHaveBeenLastCalledWith({
    before: 42,
    kind: null,
  })
  await view.getByRole('button', { name: m.logs_logbook_newer() }).click()
  await expect.element(view.getByText(entry.message)).toBeVisible()

  await view
    .getByRole('combobox', { name: m.logs_logbook_event_type() })
    .click()
  await view.getByRole('option', { name: 'engine', exact: true }).click()
  await expect
    .poll(() => mocked.queryMeowLogbook.mock.lastCall)
    .toEqual([{ before: null, kind: 'engine' }])
  await expect
    .element(view.getByRole('button', { name: m.logs_load_older() }))
    .toBeDisabled()
})

test.for([
  { core: 'mihomo', allowed: true },
  { core: 'meow', allowed: false },
])(
  'Logbook is hidden on $core with RPC allowed = $allowed',
  async ({ core, allowed }, { onTestFinished }) => {
    await page.viewport(1280, 800)
    onTestFinished(() => page.viewport(414, 896))
    mocked.getAppSettings.mockResolvedValue({ core })
    const view = await mountLogbook(allowed)
    onTestFinished(() => view.unmount())
    if (allowed)
      await expect.poll(() => mocked.getAppSettings.mock.calls.length).toBe(1)
    await expect
      .element(view.getByText(m.logs_source_logbook(), { exact: true }))
      .not.toBeInTheDocument()
    expect(mocked.queryMeowLogbook).not.toHaveBeenCalled()
  },
)

test('a stale logbook source waits for the core selection, then rewrites to the core view', async ({
  onTestFinished,
}) => {
  let resolveSettings: (value: { core: string }) => void = () => {}
  mocked.getAppSettings.mockImplementation(
    () =>
      new Promise((resolve) => {
        resolveSettings = resolve
      }),
  )
  const pending = await mountLogbook()
  onTestFinished(() => pending.unmount())

  // A pending selection may still name a Meow core, so a direct logbook link
  // is not bounced while the settings load.
  expect(mocked.navigate).not.toHaveBeenCalled()

  resolveSettings({ core: 'meow' })
  await expect
    .poll(() => mocked.queryMeowLogbook.mock.calls.length)
    .toBeGreaterThan(0)
  expect(mocked.navigate).not.toHaveBeenCalled()
  await pending.unmount()

  // With a settled non-Meow core the URL must stop promising the logbook.
  mocked.getAppSettings.mockResolvedValue({ core: 'mihomo' })
  const stale = await mountLogbook()
  onTestFinished(() => stale.unmount())
  await expect.poll(() => mocked.navigate.mock.calls.length).toBe(1)
  const [{ search, replace }] = mocked.navigate.mock.calls[0]
  expect(replace).toBe(true)
  expect(search({ source: 'logbook', level: null })).toEqual({
    source: 'core',
    level: null,
  })
})

test('Meow Alpha distinguishes an unsupported endpoint from a disabled logbook', async ({
  onTestFinished,
}) => {
  mocked.getAppSettings.mockResolvedValue({ core: 'meow-alpha' })
  mocked.queryMeowLogbook.mockResolvedValue(null)
  const unsupported = await mountLogbook()
  await expect
    .element(unsupported.getByText(m.logs_logbook_unsupported()))
    .toBeVisible()
  await unsupported.unmount()

  mocked.queryMeowLogbook.mockResolvedValue({
    enabled: false,
    entries: [],
    more: false,
  })
  const disabled = await mountLogbook()
  onTestFinished(() => disabled.unmount())
  await expect
    .element(disabled.getByText(m.logs_logbook_disabled()))
    .toBeVisible()
})

test('Meow Logbook can retry a failed read', async ({ onTestFinished }) => {
  mocked.getAppSettings.mockResolvedValue({ core: 'meow' })
  mocked.queryMeowLogbook
    .mockRejectedValueOnce(new Error('controller unavailable'))
    .mockResolvedValue({ enabled: true, entries: [entry], more: false })
  const view = await mountLogbook()
  onTestFinished(() => view.unmount())
  await expect
    .element(view.getByText(m.logs_logbook_unavailable()))
    .toBeVisible()
  await view.getByRole('button', { name: m.logs_retry() }).click()
  await expect.element(view.getByText(entry.message)).toBeVisible()
})
