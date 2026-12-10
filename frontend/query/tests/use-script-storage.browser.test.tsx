import { expect, test } from 'vitest'
import { renderHook } from 'vitest-browser-react'
import type {
  ScriptStorageEntry,
  ScriptStorageList,
  ScriptStorageScope,
  ScriptStorageUsage,
} from '@nyanpasu/rpc/types'
import { QueryClient } from '@tanstack/react-query'
import { useScriptStorage } from '../src/ipc/use-script-storage'
import { createTestRpc, rpcWrapper } from './rpc-test-utils'

function makeUsage(entries: ScriptStorageEntry[]): ScriptStorageUsage {
  const usedBytes = entries.reduce((sum, item) => sum + item.size_bytes, 0)
  return {
    key_count: entries.length,
    max_keys: 256,
    used_bytes: usedBytes,
    max_bytes: 1024 * 1024,
    global_used_bytes: usedBytes,
    max_global_bytes: 16 * 1024 * 1024,
  }
}

test('useScriptStorage respects enabled=false without invoking the backend', async ({
  onTestFinished,
}) => {
  const testRpc = createTestRpc({})
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const wrapper = rpcWrapper(testRpc.rpc, client)

  const hook = await renderHook(
    () =>
      useScriptStorage('transform_1', { kind: 'script' }, { enabled: false }),
    { wrapper },
  )
  onTestFinished(async () => {
    await hook.unmount()
    testRpc.rpc.dispose()
    client.clear()
  })

  expect(hook.result.current.query.fetchStatus).toBe('idle')
  expect(testRpc.invoke).not.toHaveBeenCalled()
})

test('useScriptStorage lists, sets, deletes, and clears scoped entries while invalidating cached queries', async ({
  onTestFinished,
}) => {
  const entries: ScriptStorageEntry[] = [
    {
      scope: { kind: 'script' },
      key: 'counter',
      value: 1,
      size_bytes: 1,
    },
  ]

  const scopeMatches = (
    entryScope: ScriptStorageScope,
    filter: ScriptStorageScope | null,
  ) => {
    if (!filter) return true
    if (filter.kind === 'script') return entryScope.kind === 'script'
    return (
      entryScope.kind === 'profile' &&
      entryScope.target_profile_id === filter.target_profile_id
    )
  }

  const testRpc = createTestRpc({
    list_script_storage_items: (params) => {
      const filter = (params?.scope ?? null) as ScriptStorageScope | null
      const items = entries.filter((item) => scopeMatches(item.scope, filter))
      return {
        items,
        usage: makeUsage(entries),
      } satisfies ScriptStorageList
    },
    set_script_storage_item: (params) => {
      const scope = ((params?.scope as ScriptStorageScope | null) ?? {
        kind: 'script',
      }) satisfies ScriptStorageScope
      const key = String(params?.key)
      const value = params?.value as ScriptStorageEntry['value']
      const size_bytes = new TextEncoder().encode(
        JSON.stringify(value),
      ).byteLength
      const existingIndex = entries.findIndex(
        (item) => item.key === key && scopeMatches(item.scope, scope),
      )
      const nextEntry: ScriptStorageEntry = { scope, key, value, size_bytes }
      if (existingIndex >= 0) {
        entries[existingIndex] = nextEntry
      } else {
        entries.push(nextEntry)
      }
      return makeUsage(entries)
    },
    delete_script_storage_item: (params) => {
      const scope = ((params?.scope as ScriptStorageScope | null) ?? {
        kind: 'script',
      }) satisfies ScriptStorageScope
      const key = String(params?.key)
      const index = entries.findIndex(
        (item) => item.key === key && scopeMatches(item.scope, scope),
      )
      if (index >= 0) {
        entries.splice(index, 1)
      }
      return makeUsage(entries)
    },
    clear_script_storage: (params) => {
      const scope = (params?.scope ?? null) as ScriptStorageScope | null
      for (let i = entries.length - 1; i >= 0; i -= 1) {
        if (scopeMatches(entries[i]!.scope, scope)) {
          entries.splice(i, 1)
        }
      }
      return makeUsage(entries)
    },
  })

  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  const wrapper = rpcWrapper(testRpc.rpc, client)

  const hook = await renderHook(
    () => useScriptStorage('transform_1', { kind: 'script' }),
    { wrapper },
  )
  onTestFinished(async () => {
    await hook.unmount()
    testRpc.rpc.dispose()
    client.clear()
  })

  await expect.poll(() => hook.result.current.query.data?.items.length).toBe(1)
  expect(hook.result.current.query.data?.items[0]?.key).toBe('counter')

  await hook.result.current.setItem.mutateAsync({
    key: 'endpoint',
    value: { host: '127.0.0.1', port: 7890 },
  })
  await expect.poll(() => hook.result.current.query.data?.items.length).toBe(2)

  await hook.result.current.deleteItem.mutateAsync({ key: 'counter' })
  await expect.poll(() => hook.result.current.query.data?.items.length).toBe(1)
  expect(hook.result.current.query.data?.items[0]?.key).toBe('endpoint')

  await hook.result.current.clearStorage.mutateAsync()
  await expect.poll(() => hook.result.current.query.data?.items.length).toBe(0)
  expect(hook.result.current.query.data?.usage.key_count).toBe(0)
})
