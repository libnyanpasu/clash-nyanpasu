import { expect, test, type TestContext } from 'vitest'
import { renderHook } from 'vitest-browser-react'
import { RpcFailure } from '@nyanpasu/rpc'
import { focusManager, QueryClient } from '@tanstack/react-query'
import {
  ClashCores,
  useClashCores,
  useClashCoreVersion,
} from '../src/ipc/use-clash-cores'
import { useCoreAgentSkills } from '../src/ipc/use-core-agent-skills'
import { createTestRpc, rpcWrapper } from './rpc-test-utils'

const versionCalls = () =>
  testRpc.invoke.mock.calls.filter(([method]) => method === 'list_core_slots')
    .length
let testRpc: ReturnType<typeof createTestRpc>

function slotRows(version: string | null) {
  return Object.keys(ClashCores).map((core) => ({
    summary: { core, version, source: version ? 'managed' : 'invalid' },
    installed_tags: [],
    ignored_loose_copy: false,
  }))
}

function setup(onTestFinished: TestContext['onTestFinished']) {
  // The app's client keeps React Query's defaults.
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  testRpc = createTestRpc({
    get_core_version: async () => 'v1.0.0',
    list_core_slots: async () => slotRows('v1.0.0'),
    inspect_core_catalog: async () => [],
  })
  onTestFinished(() => {
    client.clear()
    testRpc.rpc.dispose()
    testRpc.invoke.mockReset()
  })
  const mount = <T,>(useHook: () => T) =>
    renderHook(useHook, {
      wrapper: rpcWrapper(testRpc.rpc, client),
    })
  return { mount }
}

test('core versions are read once, not on every visit or focus', async ({
  onTestFinished,
}) => {
  const { mount } = setup(onTestFinished)

  const first = await mount(() => useClashCores().query)
  await expect.poll(() => first.result.current.isSuccess).toBe(true)
  const calls = versionCalls()
  expect(calls).toBe(1)
  expect(Object.keys(first.result.current.data ?? {})).toEqual(
    Object.keys(ClashCores),
  )
  await first.unmount()

  const second = await mount(() => useClashCores().query)
  onTestFinished(() => second.unmount())
  focusManager.setFocused(false)
  focusManager.setFocused(true)
  await new Promise((resolve) => setTimeout(resolve, 100))

  expect(second.result.current.data?.mihomo.currentVersion).toBe('v1.0.0')
  expect(versionCalls()).toBe(calls)
})

test('one core version is read alone and refetched with the others', async ({
  onTestFinished,
}) => {
  const { mount } = setup(onTestFinished)

  const hook = await mount(() => ({
    version: useClashCoreVersion('mihomo'),
    cores: useClashCores(),
  }))
  onTestFinished(() => hook.unmount())
  await expect.poll(() => hook.result.current.version.data).toBe('v1.0.0')
  expect(testRpc.invoke).toHaveBeenCalledWith('get_core_version', {
    coreType: 'mihomo',
  })

  testRpc.invoke.mockImplementation(async (method) => {
    if (method === 'list_core_slots') return slotRows('v2.0.0')
    if (method === 'inspect_core_catalog') return []
    return 'v2.0.0'
  })
  await hook.result.current.cores.refetchVersions()

  await expect.poll(() => hook.result.current.version.data).toBe('v2.0.0')
  await expect
    .poll(() => hook.result.current.cores.query.data?.mihomo.currentVersion)
    .toBe('v2.0.0')
})

test('a finished update refetches the agent skills its archive ships', async ({
  onTestFinished,
}) => {
  const { mount } = setup(onTestFinished)
  const skill = (installed: boolean) => [
    {
      name: 'meow-cli',
      dir: '/data/cores/meow-alpha/skills/meow-cli',
      installed,
    },
  ]
  testRpc.invoke.mockImplementation(async (method) => {
    if (method === 'list_core_slots') return slotRows('v1.0.0')
    if (method === 'inspect_core_catalog') return []
    return skill(false)
  })

  const hook = await mount(() => ({
    skills: useCoreAgentSkills('meow-alpha'),
    cores: useClashCores(),
  }))
  onTestFinished(() => hook.unmount())
  await expect
    .poll(() => hook.result.current.skills.data?.[0]?.installed)
    .toBe(false)

  testRpc.invoke.mockImplementation(async (command: string) => {
    if (command === 'list_core_slots') return slotRows('v2.0.0')
    if (command === 'inspect_core_catalog') return []
    return skill(true)
  })
  await hook.result.current.cores.refetchVersions()

  await expect
    .poll(() => hook.result.current.skills.data?.[0]?.installed)
    .toBe(true)
})

test('a failed core version read stays unavailable without looking up to date', async ({
  onTestFinished,
}) => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  testRpc = createTestRpc({
    list_core_slots: async () => slotRows(null),
    inspect_core_catalog: async () => [],
  })
  onTestFinished(() => {
    client.clear()
    testRpc.rpc.dispose()
    testRpc.invoke.mockReset()
  })
  const hook = await renderHook(() => useClashCores().query, {
    wrapper: rpcWrapper(testRpc.rpc, client),
  })
  onTestFinished(() => hook.unmount())

  await expect.poll(() => hook.result.current.isSuccess).toBe(true)
  expect(hook.result.current.data?.mihomo).toMatchObject({
    currentVersion: 'N/A',
    versionReadError: true,
  })
})

test('a host without version reads is not a failed read', async ({
  onTestFinished,
}) => {
  const { mount } = setup(onTestFinished)
  testRpc.invoke.mockImplementation(async (method: string) => {
    throw new RpcFailure(method, {
      kind: 'unsupported',
      message: `${method} is not offered by this host`,
    })
  })

  const hook = await mount(() => useClashCores().query)
  onTestFinished(() => hook.unmount())

  await expect.poll(() => hook.result.current.isSuccess).toBe(true)
  const cores = Object.values(hook.result.current.data ?? {})
  expect(cores).toHaveLength(Object.keys(ClashCores).length)
  for (const core of cores) {
    expect(core.currentVersion).toBe('N/A')
    expect(core.versionReadError).toBeUndefined()
  }
  // Once refused, the remaining cores are not asked.
  expect(versionCalls()).toBe(1)
})

test('a signed catalog refresh keeps the slot key and exact variant tags', async ({
  onTestFinished,
}) => {
  const { mount } = setup(onTestFinished)
  let refreshed = false
  testRpc.invoke.mockImplementation(async (method) => {
    if (method === 'list_core_slots') return slotRows('v1.0.0')
    if (method === 'inspect_core_catalog')
      return refreshed
        ? [
            {
              summary: {
                core: 'clash-rs-alpha',
                version: 'v2.0.0',
                blocked: 'unknown_build',
              },
              selected_tags: ['channel:alpha'],
              variants: [],
            },
          ]
        : []
    if (method === 'refresh_core_catalog') refreshed = true
  })
  const hook = await mount(() => useClashCores())
  onTestFinished(() => hook.unmount())
  await expect.poll(() => hook.result.current.query.isSuccess).toBe(true)
  expect(refreshed).toBe(false)
  await hook.result.current.fetchRemote.mutateAsync()
  await expect
    .poll(
      () => hook.result.current.query.data?.['clash-rs-alpha'].offer?.blocked,
    )
    .toBe('unknown_build')
  const input = {
    coreType: 'clash-rs-alpha' as const,
    tags: ['channel:alpha', 'cpu:x86-64-v3'],
  }
  await hook.result.current.setVariant.mutateAsync(input)
  expect(testRpc.invoke).toHaveBeenCalledWith('set_core_variant', input)
})

test('a summary-only host reads the safe projections without refreshing', async ({
  onTestFinished,
}) => {
  const { mount } = setup(onTestFinished)
  testRpc.invoke.mockImplementation(async (method) => {
    if (method === 'list_core_slots_summary')
      return slotRows('v1.0.0').map((row) => row.summary)
    if (method === 'inspect_core_catalog_summary')
      return [{ core: 'mihomo', version: 'v1.2.0' }]
    throw Error(method)
  })
  const hook = await mount(() => useClashCores({ details: false }).query)
  onTestFinished(() => hook.unmount())
  await expect
    .poll(() => hook.result.current.data?.mihomo.latestVersion)
    .toBe('v1.2.0')
  expect(testRpc.invoke.mock.calls.map(([method]) => method)).toEqual([
    'list_core_slots_summary',
    'inspect_core_catalog_summary',
  ])
})
