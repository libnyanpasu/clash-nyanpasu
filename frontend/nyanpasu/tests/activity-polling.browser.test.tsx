import { expect, test, vi } from 'vitest'
import { renderHook } from 'vitest-browser-react'
import { useActivityFeed } from '@nyanpasu/query'
import { QueryClient } from '@tanstack/react-query'
import { createTestRpc, rpcWrapper } from '../../query/tests/rpc-test-utils'
import { desktop, download } from './activity-fixtures'

vi.mock('@nyanpasu/platform/react', async (original) => ({
  ...(await original<typeof import('@nyanpasu/platform/react')>()),
  useRuntime: () => ({
    bridge: 'luci',
    platform: { surface: 'browser', clientOs: 'linux' },
  }),
}))

const user = { kind: 'session', id: 'one' } as const

test('LuCI reads a running download every second and stops after it', async ({
  onTestFinished,
}) => {
  vi.useFakeTimers({
    toFake: ['setTimeout', 'clearTimeout'],
    shouldAdvanceTime: true,
  })
  let revision = 0
  const testRpc = createTestRpc({
    get_activity: () => {
      revision += 1
      return {
        ...desktop(),
        revision: String(revision),
        tasks: revision < 3 ? [download()] : [],
      }
    },
  })
  const client = new QueryClient()
  const hook = await renderHook(() => useActivityFeed(user, 'desktop'), {
    wrapper: rpcWrapper(testRpc.rpc, client),
  })
  onTestFinished(async () => {
    vi.useRealTimers()
    await hook.unmount()
    client.clear()
    testRpc.rpc.dispose()
  })
  const seen = () => hook.result.current.report?.snapshot?.revision
  await expect.poll(seen).toBe('1')
  await vi.advanceTimersByTimeAsync(1000)
  await expect.poll(seen).toBe('2')
  await vi.advanceTimersByTimeAsync(1000)
  await expect.poll(seen).toBe('3')
  await vi.advanceTimersByTimeAsync(5000)
  expect(testRpc.invoke).toHaveBeenCalledTimes(3)
})
