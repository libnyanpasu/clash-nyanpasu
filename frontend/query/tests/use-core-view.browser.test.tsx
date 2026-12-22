import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { renderHook } from 'vitest-browser-react'
import { QueryClient } from '@tanstack/react-query'
import { useCoreView } from '../src/hooks/use-core-view'
import { MutationProvider } from '../src/provider/mutation-provider'
import { createTestRpc, rpcWrapper } from './rpc-test-utils'

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  vi.useRealTimers()
})

async function setup(core: {
  tunOn: boolean
  listening: boolean | null
  running?: boolean
}) {
  const testRpc = createTestRpc({
    get_core_status_summary: () => ({
      controller: 'NamedPipe',
      host: 'local',
      connectivity: { kind: 'connected' },
      generation: 1,
      state:
        core.running === false
          ? { Stopped: { has_reason: false, reason_kind: null } }
          : { Running: { epoch: 1 } },
      state_changed_at: 1,
      revision: null,
      healthy: true,
    }),
    get_service_status_summary: () => null,
    get_app_settings: () => ({
      enable_service_mode: false,
      enable_system_proxy: false,
    }),
    get_clash_settings: () => ({ enable_tun_mode: core.tunOn }),
    clash_api_get_settings: () => ({ 'tun-enabled': core.listening }),
  })
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const Wrapper = rpcWrapper(testRpc.rpc, client)
  const seen: (boolean | null)[] = []
  const hook = await renderHook(
    () => {
      const { view } = useCoreView()
      seen.push(view.tunInactive)
      return view
    },
    {
      wrapper: ({ children }) => (
        <Wrapper>
          <MutationProvider>{children}</MutationProvider>
        </Wrapper>
      ),
    },
  )
  const advance = (ms: number) =>
    hook.act(async () => {
      await vi.advanceTimersByTimeAsync(ms)
    })
  const reads = () =>
    testRpc.invoke.mock.calls.filter(
      ([method]) => method === 'clash_api_get_settings',
    ).length
  await advance(100)

  return {
    hook,
    seen,
    advance,
    reads,
    emitClashConfig: () =>
      hook.act(() => testRpc.emitStateChanged({ kind: 'clash_config' })),
    dispose: async () => {
      await hook.unmount()
      client.clear()
      testRpc.rpc.dispose()
    },
  }
}

test('turning TUN on does not report a listener that starts late', async ({
  onTestFinished,
}) => {
  const core = { tunOn: false, listening: false }
  const { hook, seen, advance, emitClashConfig, dispose } = await setup(core)
  onTestFinished(dispose)
  await advance(60_000)

  core.tunOn = true
  await emitClashConfig()
  await advance(1_000)
  expect(hook.result.current.tunInactive).toBeNull()

  core.listening = true
  await advance(10_000)
  expect(hook.result.current.tunInactive).toBe(false)
  expect(seen).not.toContain(true)
})

test('reports a listener that stays off, until it runs', async ({
  onTestFinished,
}) => {
  const core = { tunOn: true, listening: false }
  const { hook, advance, dispose } = await setup(core)
  onTestFinished(dispose)

  await advance(10_000)
  expect(hook.result.current.tunInactive).toBe(true)

  core.listening = true
  await advance(5_000)
  expect(hook.result.current.tunInactive).toBe(false)
})

test.for([
  { name: 'a core that does not report TUN', listening: null, running: true },
  { name: 'a stopped core', listening: false, running: false },
  { name: 'a running listener', listening: true, running: true },
])('does not keep polling $name', async (core, { onTestFinished }) => {
  const { advance, reads, dispose } = await setup({ tunOn: true, ...core })
  onTestFinished(dispose)
  // The first read may finish before the settings and be repeated once.
  await advance(10_000)
  const settled = reads()

  await advance(60_000)
  expect(reads()).toBe(settled)
})
