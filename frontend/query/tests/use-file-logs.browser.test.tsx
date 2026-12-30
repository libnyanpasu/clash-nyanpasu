import { expect, test, vi, type TestContext } from 'vitest'
import { renderHook } from 'vitest-browser-react'
import { RpcFailure } from '@nyanpasu/rpc'
import type { Filter, LogPage, LogRow } from '@nyanpasu/rpc/types'
import { QueryClient } from '@tanstack/react-query'
import { useFileLogs } from '../src/ipc/use-file-logs'
import { createTestRpc, rpcWrapper } from './rpc-test-utils'

const row = (offset: number): LogRow => ({
  id: `generation:${offset}`,
  timestamp: null,
  level: 'info',
  target: '',
  message: `message ${offset}`,
  raw: `message ${offset}`,
  unparsed: false,
  truncated: false,
})
const cursor = (offset: number) => ({
  generation: 'generation',
  offset: String(offset),
})
const page = (rows: LogRow[], offset: number): LogPage => ({
  rows,
  cursor: cursor(offset),
  head: cursor(offset),
  start: '0',
  file: 'app.log',
  building: false,
  more: false,
  partial: false,
  malformed: '0',
  truncated: '0',
  indexed_bytes: '100',
  file_bytes: '100',
})
const filter: Filter = {
  levels: [],
  target: null,
  text: null,
  from_ms: null,
  to_ms: null,
}

async function mountLogsHook(
  handlers: Record<string, (params?: Record<string, unknown>) => unknown>,
  onTestFinished: TestContext['onTestFinished'],
  useHook = () => useFileLogs('app', null, filter),
) {
  const testRpc = createTestRpc(handlers)
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity } },
  })
  const hook = await renderHook(useHook, {
    wrapper: rpcWrapper(testRpc.rpc, client),
  })
  onTestFinished(async () => {
    await hook.unmount()
    testRpc.rpc.dispose()
    client.clear()
  })
  return { hook, testRpc }
}

test('a tail poll that finds no new rows does not re-render the viewer', async ({
  onTestFinished,
}) => {
  let renders = 0
  const queryLogs = vi.fn(async (params?: Record<string, unknown>) => {
    const { request } = params as { request: { direction: string } }
    return request.direction === 'latest'
      ? page([row(1), row(2)], 2)
      : // Every tail poll returns a fresh, empty page object.
        page([], 2)
  })
  const { hook } = await mountLogsHook(
    {
      list_log_files: async () => [
        { id: 'app.log', name: 'app.log', bytes: '100' },
      ],
      open_log_session: async () => ({ id: 'session', lease_ms: 60_000 }),
      close_log_session: async () => null,
      query_logs: queryLogs,
    },
    onTestFinished,
    () => {
      renders += 1
      return useFileLogs('app', null, filter)
    },
  )

  await expect.poll(() => hook.result.current.rows.length).toBe(2)
  const rows = hook.result.current.rows
  const polled = (count: number) =>
    expect
      .poll(() => queryLogs.mock.calls.length, { timeout: 5_000 })
      .toBeGreaterThanOrEqual(count)
  // React may run the component once more for the first identical state
  // before its eager bail-out applies; count from the first idle poll. A poll
  // is only scheduled once the previous one is applied, so the start of the
  // next call is what marks a poll as applied.
  const latest = queryLogs.mock.calls.length
  await polled(latest + 2)
  const settled = renders
  await polled(latest + 3)

  expect(hook.result.current.rows).toBe(rows)
  expect(renders).toBe(settled)
})

test('a tail poll appends new rows after the cached ones', async ({
  onTestFinished,
}) => {
  let tailPolls = 0
  const queryLogs = vi.fn(async (params?: Record<string, unknown>) => {
    const { request } = params as { request: { direction: string } }
    if (request.direction === 'latest') return page([row(1), row(2)], 2)
    tailPolls += 1
    return tailPolls === 1 ? page([row(3)], 3) : page([], 3)
  })
  const { hook } = await mountLogsHook(
    {
      list_log_files: async () => [
        { id: 'app.log', name: 'app.log', bytes: '100' },
      ],
      open_log_session: async () => ({ id: 'session', lease_ms: 60_000 }),
      close_log_session: async () => null,
      query_logs: queryLogs,
    },
    onTestFinished,
  )

  await expect
    .poll(() => hook.result.current.rows.map((r) => r.id), { timeout: 5_000 })
    .toEqual(['generation:1', 'generation:2', 'generation:3'])
})

test.for(['cursor_reset', 'session_expired'])(
  'file logs recover from an RPC %s and release the live session',
  async (kind, { onTestFinished }) => {
    const open = vi.fn(async () => ({ id: 'session', lease_ms: 60_000 }))
    const close = vi.fn(async () => null)
    const query = vi
      .fn()
      .mockRejectedValueOnce(
        new RpcFailure('query_logs', {
          kind: 'application_error',
          message: kind,
          domain_error: kind,
        }),
      )
      .mockResolvedValue(page([row(3)], 3))
    const { hook } = await mountLogsHook(
      {
        list_log_files: async () => [
          { id: 'app.log', name: 'app.log', bytes: '100' },
        ],
        open_log_session: open,
        close_log_session: close,
        query_logs: query,
      },
      onTestFinished,
    )

    await expect
      .poll(() => hook.result.current.rows.map((row) => row.id))
      .toEqual(['generation:3'])
    expect(hook.result.current.error).toBeNull()
    expect(open).toHaveBeenCalledTimes(kind === 'session_expired' ? 2 : 1)
    await hook.unmount()
    await expect.poll(() => close).toHaveBeenCalledOnce()
    expect(close).toHaveBeenCalledWith({ source: 'app', session: 'session' })
  },
)

test('a transport-level unsupported failure stops polling and ignores refocus', async ({
  onTestFinished,
}) => {
  const open = vi.fn(async () => {
    throw new RpcFailure('open_log_session', {
      kind: 'unsupported',
      message: 'open_log_session is not offered by this host',
    })
  })
  const { hook, testRpc } = await mountLogsHook(
    {
      list_log_files: async () => [
        { id: 'app.log', name: 'app.log', bytes: '100' },
      ],
      open_log_session: open,
      close_log_session: async () => null,
      query_logs: async () => page([], 0),
    },
    onTestFinished,
  )

  await expect.poll(() => hook.result.current.error).toBe('unsupported')
  expect(hook.result.current.loading).toBe(false)
  const calls = testRpc.invoke.mock.calls.length

  window.dispatchEvent(new Event('focus'))
  document.dispatchEvent(new Event('visibilitychange'))
  await new Promise((resolve) => setTimeout(resolve, 1_500))

  expect(open).toHaveBeenCalledOnce()
  expect(testRpc.invoke.mock.calls).toHaveLength(calls)
})

test('process history keeps gaps, filters stdout and reloads only on request', async ({
  onTestFinished,
}) => {
  const file = 'core-000003.jsonl'
  const records = [
    '{"t":"log","stream":"stdout"}',
    '{"t":"gap","dropped":3}',
    '{"t":"log","stream":"stderr"}',
  ].map((raw, i) => ({ ...row(i), raw }))
  const query = vi.fn().mockResolvedValue(page(records, 3))
  const close = vi.fn().mockResolvedValue(null)
  const { hook } = await mountLogsHook(
    {
      get_core_process_log_info: () => ({
        service: false,
        directory: null,
        supported: true,
        files: [{ id: file, name: file, bytes: '100', modified_ms: null }],
      }),
      open_log_session: () => ({ id: 'history', lease_ms: 45000 }),
      query_logs: query,
      close_log_session: close,
    },
    onTestFinished,
    () => useFileLogs('core_process', file, filter, 'stderr'),
  )
  await expect.poll(() => hook.result.current.rows).toEqual(records.slice(1))
  window.dispatchEvent(new Event('focus'))
  expect(query).toHaveBeenCalledTimes(1)
  hook.result.current.retry()
  await expect.poll(() => query.mock.calls.length).toBe(2)
  expect(close).toHaveBeenCalledTimes(1)
})
