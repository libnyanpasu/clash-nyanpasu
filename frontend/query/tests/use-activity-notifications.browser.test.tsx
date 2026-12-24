import { expect, test } from 'vitest'
import { renderHook } from 'vitest-browser-react'
import { QueryClient } from '@tanstack/react-query'
import { useActivityNotifications } from '../src/ipc/use-settings'
import { createTestRpc, rpcWrapper } from './rpc-test-utils'

test('desktop reminders keep saved values after errors and read back degraded commits', async ({
  onTestFinished,
}) => {
  let enabled = true
  let reject = true
  const outcome = {
    status: 'committed_degraded',
    value: null,
    commits: [],
    notifications_pending: true,
    degradations: [],
  }
  const testRpc = createTestRpc({
    get_app_settings: () => ({ enable_activity_notifications: enabled }),
    set_activity_notifications: (params) => {
      if (reject) throw new Error('write failed')
      enabled = Boolean(params?.enabled)
      return outcome
    },
  })
  const client = new QueryClient()
  const hook = await renderHook(useActivityNotifications, {
    wrapper: rpcWrapper(testRpc.rpc, client),
  })
  onTestFinished(async () => {
    await hook.unmount()
    client.clear()
    testRpc.rpc.dispose()
  })
  await expect.poll(() => hook.result.current.value).toBe(true)
  const save = () => hook.result.current.update.mutateAsync({ enabled: false })
  await expect(save()).rejects.toThrow()
  await expect.poll(() => hook.result.current.update.isError).toBe(true)
  expect(hook.result.current.value).toBe(true)
  reject = false
  await expect(save()).resolves.toEqual(outcome)
  await expect.poll(() => hook.result.current.value).toBe(false)
  expect(testRpc.invoke).toHaveBeenCalledWith('set_activity_notifications', {
    enabled: false,
  })
})
