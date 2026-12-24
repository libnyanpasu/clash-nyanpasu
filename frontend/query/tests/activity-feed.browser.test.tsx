import { expect, test } from 'vitest'
import { renderHook } from 'vitest-browser-react'
import { QueryClient } from '@tanstack/react-query'
import { useActivityFeed } from '../src/provider/activity-provider'
import { createTestRpc, rpcWrapper } from './rpc-test-utils'

test('browser observes only the summary and immediately drops the previous session', async ({
  onTestFinished,
}) => {
  const testRpc = createTestRpc({
    get_activity_summary: () => ({
      epoch: 'public',
      revision: '1',
      notices: [],
      history: [],
    }),
  })
  const client = new QueryClient()
  const user = { kind: 'session', id: 'one' } as const
  const hook = await renderHook(
    (projection: 'summary' | 'none' = 'none') =>
      useActivityFeed(user, projection),
    {
      initialProps: 'summary' as 'summary' | 'none',
      wrapper: rpcWrapper(testRpc.rpc, client),
    },
  )
  onTestFinished(async () => {
    await hook.unmount()
    client.clear()
    testRpc.rpc.dispose()
  })
  await expect
    .poll(() => hook.result.current.report?.snapshot?.epoch)
    .toBe('public')
  expect(hook.result.current.commands).toBeUndefined()
  expect(testRpc.listenerCount('activity-changed')).toBe(0)
  expect(testRpc.listenerCount('activity-summary-changed')).toBe(1)
  testRpc.emitResync()
  await expect.poll(() => testRpc.invoke.mock.calls.length).toBe(2)
  await hook.rerender('none')
  expect(hook.result.current.report).toBeUndefined()
  expect(testRpc.listenerCount('activity-summary-changed')).toBe(0)
  expect(
    testRpc.invoke.mock.calls.every(
      ([method]) => method === 'get_activity_summary',
    ),
  ).toBe(true)
})
