import { useState, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { page } from 'vitest/browser'
import { Modal, ModalTrigger } from '@nyanpasu/ui/modal'
import { ScrollArea } from '@nyanpasu/ui/scroll-area'
import ContextMenuProvider from '@/components/providers/context-menu-provider'
import { m } from '@/paraglide/messages'
import type {
  ClosedConnection,
  ClosedCursor,
  TrafficFilter,
  TrafficRange,
} from '@nyanpasu/rpc/types'
import { QueryClient } from '@tanstack/react-query'
import { clearMocks, mockIPC } from '@tauri-apps/api/mocks'
import ClosedViewer from '../src/pages/(main)/main/connections/list/_modules/closed-viewer'
import { drag } from './pointer-drag'
import { TestQueryProvider as QueryClientProvider } from './query-provider'

// Generated commands take the desktop IPC path that `mockIPC` serves.
beforeEach(() => vi.stubGlobal('isTauri', true))
// Tables show from the md breakpoint up; narrower windows list cards.
beforeEach(() => page.viewport(1280, 800))
afterEach(() => vi.unstubAllGlobals())

vi.mock('@tauri-apps/api/webviewWindow', () => ({
  getCurrentWebviewWindow: () => ({ isMinimized: async () => false }),
}))

const UNFILTERED = { filters: [] }

const closed = (
  id: string,
  target: string,
  closedAt: number,
): ClosedConnection => ({
  id,
  started_at: closedAt - 1_000,
  first_seen_at: closedAt - 1_000,
  closed_at: closedAt,
  bytes: { upload: 1024, download: 2048 },
  dimensions: {
    process: '/usr/bin/curl',
    source: '192.168.1.2',
    target,
    protocol: 'tcp',
    rule: { kind: 'Match', payload: '' },
    chains: ['Node-A', 'Proxy'],
  },
})

function render(
  node: ReactNode,
  onTestFinished: (fn: () => void) => void,
): HTMLElement {
  const queries = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  onTestFinished(async () => {
    root.unmount()
    container.remove()
    queries.clear()
    // The storage provider releases its event listeners once their
    // registrations settle, and releasing one needs the IPC mocks.
    await new Promise((resolve) => setTimeout(resolve))
    clearMocks()
    localStorage.clear()
  })
  root.render(
    <Modal>
      <ModalTrigger>columns</ModalTrigger>
      <QueryClientProvider client={queries}>
        <ContextMenuProvider>
          <ScrollArea className="h-96">{node}</ScrollArea>
        </ContextMenuProvider>
      </QueryClientProvider>
    </Modal>,
  )
  return container
}

const headers = (container: HTMLElement) =>
  [...container.querySelectorAll('th')].map((th) => th.textContent)

function mockClosedRpc(
  handler: (args: {
    method: string
    params: Record<string, unknown>
  }) => unknown,
) {
  const storage = new Map<string, string>()
  let revision = 0

  mockIPC(
    (command, args) => {
      if (command !== 'call_rpc') {
        return null
      }

      const call = args as { method: string; params: Record<string, unknown> }

      if (call.method === 'get_storage_item') {
        return {
          value: storage.get(String(call.params.key)) ?? null,
          revision,
        }
      }

      if (call.method === 'set_storage_item') {
        storage.set(String(call.params.key), String(call.params.value))
        revision += 1
        return revision
      }

      return handler(call)
    },
    { shouldMockEvents: true },
  )

  return storage
}

test('lists closed connections and loads older pages at the end', async ({
  onTestFinished,
}) => {
  const newest = closed('b', 'example.com', 2_000)
  const requested: Array<ClosedCursor | null> = []
  mockClosedRpc((call) => {
    expect(call.method).toBe('query_traffic_closed_connections')
    const { range, filters, before, limit } = call.params as {
      range: TrafficRange
      filters: TrafficFilter[]
      before: ClosedCursor | null
      limit: number
    }
    expect({ range, filters, limit }).toEqual({
      range: 'all',
      filters: [],
      limit: 200,
    })
    requested.push(before)
    return before === null
      ? {
          connections: [newest],
          next: { closed_at: newest.closed_at, incarnation: 1, seq: 2 },
        }
      : { connections: [closed('a', 'older.example', 1_000)], next: null }
  })

  const container = render(
    <ClosedViewer search="" selection={UNFILTERED} />,
    onTestFinished,
  )

  await expect.poll(() => container.textContent).toContain('older.example')
  expect(container.textContent).toContain('example.com')
  // The table shows the process name; the path stays in the title.
  expect(container.textContent).toContain('curl')
  expect(container.textContent).not.toContain('/usr/bin/curl')
  expect(requested.slice(0, 2)).toEqual([
    null,
    { closed_at: newest.closed_at, incarnation: 1, seq: 2 },
  ])
  expect(headers(container)).toContain(m.connections_column_closed_time())
})

test('a search keeps loading older pages until it finds a match', async ({
  onTestFinished,
}) => {
  const newest = closed('b', 'example.com', 2_000)
  mockClosedRpc((call) => {
    const { before } = call.params as { before: ClosedCursor | null }
    return before === null
      ? {
          connections: [newest],
          next: { closed_at: newest.closed_at, incarnation: 1, seq: 2 },
        }
      : { connections: [closed('a', 'older.example', 1_000)], next: null }
  })

  const container = render(
    <ClosedViewer search="older" selection={UNFILTERED} />,
    onTestFinished,
  )

  await expect.poll(() => container.textContent).toContain('older.example')
  expect(
    container.querySelectorAll('tbody tr:not([aria-hidden])'),
  ).toHaveLength(1)
})

test('column settings hide a column and remember it', async ({
  onTestFinished,
}) => {
  const storage = mockClosedRpc(() => ({
    connections: [closed('a', 'example.com', 1_000)],
    next: null,
  }))

  const container = render(
    <ClosedViewer search="" selection={UNFILTERED} />,
    onTestFinished,
  )

  await expect
    .poll(() => headers(container))
    .toContain(m.connections_column_process())

  container
    .querySelector<HTMLButtonElement>('[data-slot="modal-trigger"]')!
    .click()
  await expect
    .poll(
      () =>
        document.querySelectorAll(
          '[data-slot="connections-column-settings-item"]',
        ).length,
    )
    .toBeGreaterThan(0)

  const item = [
    ...document.querySelectorAll(
      '[data-slot="connections-column-settings-item"]',
    ),
  ].find((node) => node.textContent === m.connections_column_process())
  item!.querySelector<HTMLButtonElement>('[role="switch"]')!.click()

  await expect
    .poll(() => headers(container))
    .not.toContain(m.connections_column_process())
  await expect
    .poll(() =>
      storage.has('connections-columns-closed')
        ? JSON.parse(storage.get('connections-columns-closed')!).visibility
        : null,
    )
    .toEqual({ Process: false })
})

test('column settings reorder a column by dragging its whole row', async ({
  onTestFinished,
}) => {
  const storage = mockClosedRpc(() => ({
    connections: [closed('a', 'example.com', 1_000)],
    next: null,
  }))

  const container = render(
    <ClosedViewer search="" selection={UNFILTERED} />,
    onTestFinished,
  )

  await expect.poll(() => headers(container).length).toBeGreaterThan(2)

  container
    .querySelector<HTMLButtonElement>('[data-slot="modal-trigger"]')!
    .click()
  await expect
    .poll(
      () =>
        document.querySelectorAll(
          '[data-slot="connections-column-settings-item"]',
        ).length,
    )
    .toBeGreaterThan(0)

  const items = () => [
    ...document.querySelectorAll(
      '[data-slot="connections-column-settings-item"]',
    ),
  ]
  await expect
    .poll(
      () =>
        getComputedStyle(document.querySelector('[data-slot="modal-content"]')!)
          .transform,
    )
    .toBe('none')
  const before = items().map((node) => node.textContent)
  expect(items()[0]!.querySelector('button:not([role="switch"])')).toBeNull()

  await drag(items()[0]!, items()[2]!)

  await expect
    .poll(() => items().map((node) => node.textContent))
    .toEqual([before[1], before[2], before[0], ...before.slice(3)])
  await expect
    .poll(() =>
      storage.has('connections-columns-closed')
        ? JSON.parse(storage.get('connections-columns-closed')!).order.length
        : 0,
    )
    .toBe(before.length)
})

test('column sorting persists across remounts', async ({ onTestFinished }) => {
  const storage = mockClosedRpc(() => ({
    connections: [
      closed('b', 'beta.example', 2_000),
      closed('a', 'alpha.example', 1_000),
    ],
    next: null,
  }))

  const hostCells = (container: HTMLElement) =>
    [...container.querySelectorAll('tbody tr:not([aria-hidden])')].map(
      (row) => row.querySelector('td')?.textContent,
    )

  function Viewer() {
    const [mount, setMount] = useState(0)
    return (
      <>
        <button
          type="button"
          data-mount={mount}
          onClick={() => setMount((n) => n + 1)}
        />
        <ClosedViewer key={mount} search="" selection={UNFILTERED} />
      </>
    )
  }

  const container = render(<Viewer />, onTestFinished)

  await expect
    .poll(() => hostCells(container))
    .toEqual(['beta.example', 'alpha.example'])

  const hostHeader = [...container.querySelectorAll('th')].find(
    (th) => th.textContent === m.connections_column_host(),
  )
  hostHeader!.querySelector<HTMLDivElement>('div')!.click()

  await expect
    .poll(() => hostCells(container))
    .toEqual(['alpha.example', 'beta.example'])
  await expect
    .poll(() =>
      storage.has('connections-columns-closed')
        ? JSON.parse(storage.get('connections-columns-closed')!).sorting
        : null,
    )
    .toEqual([{ id: 'Host', desc: false }])

  // Remounting the viewer (as switching tabs does) restores the saved sort.
  container.querySelector<HTMLButtonElement>('[data-mount="0"]')!.click()

  await expect
    .poll(() => container.querySelector('[data-mount="1"]'))
    .not.toBeNull()
  await expect
    .poll(() => hostCells(container))
    .toEqual(['alpha.example', 'beta.example'])
})

test('an unavailable traffic history explains the empty table', async ({
  onTestFinished,
}) => {
  mockClosedRpc(() => {
    throw new Error('traffic recording is unavailable')
  })

  const container = render(
    <ClosedViewer search="" selection={UNFILTERED} />,
    onTestFinished,
  )

  await expect
    .poll(() => container.textContent)
    .toContain(m.connections_closed_unavailable())
})

test('the mock connections setting replaces the traffic history', async ({
  onTestFinished,
}) => {
  localStorage.setItem('debug-mock-connections', 'true')
  mockClosedRpc(() => ({ connections: [], next: null }))

  const container = render(
    <ClosedViewer search="" selection={UNFILTERED} />,
    onTestFinished,
  )

  await expect
    .poll(
      () => container.querySelectorAll('tbody tr:not([aria-hidden])').length,
    )
    .toBeGreaterThan(0)
})
