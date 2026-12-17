import '@/assets/styles/tailwind.css'
import '@nyanpasu/theme/styles/theme.css'
import { useEffect } from 'react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { render } from 'vitest-browser-react'
import { page } from 'vitest/browser'
import { FirstRunGate } from '@/components/usage-notice/first-run-gate'
import { m } from '@/paraglide/messages'
import { routeTree } from '@/route-tree.gen'
import { queryClient, rpc } from '@/services/rpc'
import { PlatformProvider } from '@nyanpasu/platform/react'
import { createQueryBindings } from '@nyanpasu/query'
import { focusManager, onlineManager, QueryClient } from '@tanstack/react-query'
import {
  createMemoryHistory,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router'
import { DEFAULT_TEST_CAPABILITIES, TestQueryProvider } from './query-provider'

const backend = vi.hoisted(() => ({
  required: vi.fn<() => Promise<boolean>>(),
  createMainWindow: vi.fn<() => Promise<void>>(),
  describe: vi.fn(),
}))
vi.mock('@/services/rpc', async () => {
  const { createDefaultRpcTransport, createRpcClient } =
    await import('@nyanpasu/rpc')
  const { QueryClient } = await import('@tanstack/react-query')
  const { createQueryBindings } = await import('@nyanpasu/query')
  const transport = createDefaultRpcTransport()
  const rpc = createRpcClient({
    ...transport,
    commands: {
      async invoke<T>(method: string): Promise<T> {
        if (method === 'get_usage_notice_required')
          return (await backend.required()) as T
        if (method === 'create_main_window')
          return (await backend.createMainWindow()) as T
        if (method === 'rpc_describe') return (await backend.describe()) as T
        throw new Error('Unexpected test RPC ' + method)
      },
    },
  })
  const bindings = createQueryBindings(rpc)
  return {
    rpc,
    commands: rpc,
    events: rpc.events,
    ...bindings,
    queryClient: new QueryClient({
      defaultOptions: { queries: { retry: false } },
    }),
  }
})
vi.mock('@/components/window/system-titlebar', () => ({
  DefaultHeader: ({ children }: { children: React.ReactNode }) => (
    <header>{children}</header>
  ),
  MacOSHeader: ({ children }: { children: React.ReactNode }) => (
    <header>{children}</header>
  ),
}))

const gateQuery = createQueryBindings(rpc).queries.getUsageNoticeRequired()

beforeEach(() => {
  backend.required.mockReset().mockResolvedValue(true)
  backend.createMainWindow.mockReset().mockResolvedValue(undefined)
  backend.describe.mockReset().mockResolvedValue({
    ...DEFAULT_TEST_CAPABILITIES,
    transport: 'http',
    principal: { kind: 'anonymous' },
    role: 'anonymous',
    permissions: {},
  })
})

afterEach(() => {
  queryClient.clear()
  focusManager.setFocused(undefined)
  onlineManager.setOnline(true)
  vi.useRealTimers()
})

function Probe({ onMount }: { onMount(): void }) {
  useEffect(() => {
    onMount()
  }, [onMount])
  return <p>Original main UI</p>
}

async function open(surface: 'desktop' | 'browser', onMount = vi.fn()) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const view = await render(
    <PlatformProvider
      platform={{ surface, clientOs: 'windows' }}
      bridge={surface === 'desktop' ? 'tauri' : 'none'}
      window={null}
    >
      <TestQueryProvider client={client} rpc={rpc}>
        <FirstRunGate>
          <Probe onMount={onMount} />
        </FirstRunGate>
      </TestQueryProvider>
    </PlatformProvider>,
  )
  return { view, client }
}

test('required on browser shows the desktop host instruction without a window action', async () => {
  await open('browser')
  await expect.element(page.getByText(m.first_run_gate_browser())).toBeVisible()
  await expect
    .element(page.getByText(m.first_run_gate_description()))
    .toBeVisible()
  await expect
    .element(page.getByText('Original main UI'))
    .not.toBeInTheDocument()
  await expect
    .element(
      page.getByRole('button', { name: m.first_run_gate_desktop_action() }),
    )
    .not.toBeInTheDocument()
})

test('the offline desktop can read the gate and retry a failed setup window', async () => {
  onlineManager.setOnline(false)
  backend.createMainWindow.mockRejectedValueOnce(
    new Error('raw window diagnostic'),
  )
  await open('desktop')
  const setup = page.getByRole('button', {
    name: m.first_run_gate_desktop_action(),
  })
  await setup.click()
  const alert = page.getByRole('alert')
  await expect
    .element(alert)
    .toHaveTextContent(m.first_run_gate_desktop_failed())
  await expect.element(alert).not.toHaveTextContent('raw window diagnostic')
  await setup.click()
  expect(backend.createMainWindow).toHaveBeenCalledTimes(2)
  await expect.element(alert).not.toBeInTheDocument()
})

test('an unknown gate stays closed after failure and can retry without exposing diagnostics', async () => {
  backend.required.mockRejectedValueOnce({
    kind: 'application_error',
    message: 'raw gate diagnostic',
  })
  await open('browser')
  const alert = page.getByRole('alert')
  await expect
    .element(alert)
    .toHaveTextContent(m.first_run_notice_status_failed())
  await expect.element(alert).not.toHaveTextContent('raw gate diagnostic')
  await expect
    .element(page.getByText('Original main UI'))
    .not.toBeInTheDocument()
  await page.getByRole('button', { name: m.first_run_notice_retry() }).click()
  await expect.element(page.getByText(m.first_run_gate_browser())).toBeVisible()
})

test('polling stops after acceptance and focus, reconnect and refresh failure keep the layout mounted', async () => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
  focusManager.setFocused(true)
  const mounted = vi.fn()
  const { client } = await open('browser', mounted)
  await expect.element(page.getByText(m.first_run_gate_browser())).toBeVisible()
  expect(mounted).not.toHaveBeenCalled()
  backend.required.mockResolvedValue(false)
  await vi.advanceTimersByTimeAsync(2000)
  await expect.element(page.getByText('Original main UI')).toBeVisible()
  expect(backend.required).toHaveBeenCalledTimes(2)
  expect(mounted).toHaveBeenCalledOnce()

  backend.required.mockRejectedValue(new Error('refresh failed'))
  focusManager.setFocused(false)
  focusManager.setFocused(true)
  onlineManager.setOnline(false)
  onlineManager.setOnline(true)
  await vi.advanceTimersByTimeAsync(4000)
  expect(backend.required).toHaveBeenCalledTimes(2)

  await expect(
    client.fetchQuery({ ...gateQuery, staleTime: 0 }),
  ).rejects.toThrow('refresh failed')
  await expect
    .poll(() => client.getQueryState(gateQuery.queryKey)?.status)
    .toBe('error')
  await expect.element(page.getByText('Original main UI')).toBeVisible()
  expect(mounted).toHaveBeenCalledOnce()
})

async function openEditorRoute() {
  const router = createRouter({
    routeTree,
    context: {
      runtime: {
        platform: { surface: 'browser', clientOs: 'windows' },
        bridge: 'none',
      },
    },
    history: createMemoryHistory({ initialEntries: ['/editor/css?uid=test'] }),
  })
  return render(<RouterProvider router={router} />)
}

test('the authenticated browser root gates the standalone editor route', async () => {
  await openEditorRoute()
  await expect.element(page.getByText(m.first_run_gate_browser())).toBeVisible()
  expect(backend.describe).toHaveBeenCalledOnce()
  await expect
    .poll(() => document.querySelector('[data-slot="editor-container"]'))
    .toBeNull()
})

test('a standalone server response lets the browser render the same editor route', async () => {
  backend.describe.mockResolvedValue({
    ...DEFAULT_TEST_CAPABILITIES,
    server: { kind: 'headless', version: '0.0.0-test' },
    transport: 'http',
    principal: { kind: 'anonymous' },
    role: 'anonymous',
    permissions: {},
  })
  backend.required.mockResolvedValue(false)
  await openEditorRoute()
  await expect
    .poll(
      () =>
        document
          .querySelector('[data-slot="editor-container"]')
          ?.getBoundingClientRect().height ?? 0,
    )
    .toBeGreaterThan(0)
  await expect
    .element(page.getByText(m.first_run_gate_browser()))
    .not.toBeInTheDocument()
})

test('a new authenticated host session reads its own gate before mounting a route', async () => {
  backend.required.mockResolvedValue(false)
  const first = await openEditorRoute()
  await expect
    .poll(
      () =>
        document
          .querySelector('[data-slot="editor-container"]')
          ?.getBoundingClientRect().height ?? 0,
    )
    .toBeGreaterThan(0)
  await first.unmount()

  backend.describe.mockResolvedValue({
    ...DEFAULT_TEST_CAPABILITIES,
    transport: 'http',
    principal: { kind: 'session', id: 'second-host-session' },
    role: 'viewer',
    permissions: {},
  })
  backend.required.mockResolvedValue(true)
  await openEditorRoute()
  await expect.element(page.getByText(m.first_run_gate_browser())).toBeVisible()
  await expect
    .poll(() => document.querySelector('[data-slot="editor-container"]'))
    .toBeNull()
  expect(backend.required).toHaveBeenCalledTimes(2)
})
