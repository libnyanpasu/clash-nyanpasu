import { afterEach, expect, test, vi } from 'vitest'
import { createRpcClient } from '@nyanpasu/rpc'
import { createDemoBackend } from '../src'

afterEach(() => {
  vi.useRealTimers()
})

function setup(scenario?: 'default' | 'empty' | 'error') {
  const backend = createDemoBackend({ scenario })
  return { backend, rpc: createRpcClient(backend.transport) }
}

test('selecting a node is read back and announces a proxies change', async () => {
  const { backend, rpc } = setup()
  const changes: unknown[] = []
  await rpc.events.stateChangedEvent.listen(({ payload }) =>
    changes.push(payload),
  )

  const before = await rpc.getProxies()
  expect(before.groups.find(({ name }) => name === 'Proxy')?.now).toBe('Auto')

  await rpc.selectProxy('Proxy', 'Tokyo 02')

  const after = await rpc.getProxies()
  expect(after.groups.find(({ name }) => name === 'Proxy')?.now).toBe(
    'Tokyo 02',
  )
  expect(after.nodes['Proxy'].now).toBe('Tokyo 02')
  expect(changes).toEqual([{ kind: 'proxies' }])
  backend.dispose()
})

test('switching the profile changes the proxies and the listing', async () => {
  const { backend, rpc } = setup()
  const changes: string[] = []
  await rpc.events.stateChangedEvent.listen(({ payload }) =>
    changes.push(payload.kind),
  )

  await rpc.activateProfile('demo-home')

  expect((await rpc.getProfilesListing()).current).toBe('demo-home')
  expect(Object.keys((await rpc.getProxies()).nodes)).toContain('Home Gateway')
  expect(changes).toEqual(['profiles', 'clash_config', 'proxies'])
  backend.dispose()
})

test('the empty scenario has no profiles and a stopped core', async () => {
  const { backend, rpc } = setup('empty')
  expect((await rpc.getProfilesListing()).items).toEqual([])
  expect((await rpc.getProxies()).groups).toEqual([])
  expect((await rpc.getCoreStatusSummary()).state).toHaveProperty('Stopped')
  backend.dispose()
})

test('traffic ticks only while the page listens', async () => {
  vi.useFakeTimers()
  const { backend, rpc } = setup()
  const sequences: number[] = []

  vi.advanceTimersByTime(5000)
  expect((await rpc.getClashWsSnapshot()).sequence).toBe(0)

  const stop = await rpc.events.clashWsEvent.listen(({ payload }) =>
    sequences.push(payload.sequence),
  )
  vi.advanceTimersByTime(2000)
  expect(sequences).toEqual([1, 2, 3, 4, 5, 6])

  stop()
  vi.advanceTimersByTime(5000)
  expect(sequences).toHaveLength(6)
  backend.dispose()
})

test('a snapshot and the events after it continue one sequence', async () => {
  vi.useFakeTimers()
  const { backend, rpc } = setup()
  const first: number[] = []
  const stop = await rpc.events.clashWsEvent.listen(({ payload }) =>
    first.push(payload.sequence),
  )
  vi.advanceTimersByTime(1000)
  const snapshot = await rpc.getClashWsSnapshot()
  expect(snapshot.sequence).toBe(first.at(-1))
  expect(snapshot.traffic.length).toBeGreaterThan(0)
  stop()
  backend.dispose()
})

test('the error scenario reports a core that failed to start', async () => {
  const { backend, rpc } = setup('error')
  const status = await rpc.getCoreStatusSummary()
  expect(status.state).toEqual({
    Stopped: { has_reason: true, reason_kind: 'error' },
  })
  expect((await rpc.getProxies()).groups).toEqual([])
  backend.dispose()
})

test('connection details stream ticks on demand and stops on unsubscribe', () => {
  vi.useFakeTimers()
  const { backend } = setup()
  const details = backend.transport.connectionDetails
  expect(details).toBeDefined()

  const frames: unknown[] = []
  const onOpen = vi.fn()
  const stop = details!.listen({
    onOpen,
    onMessage: (frame) => frames.push(frame),
    onError: () => {},
  })

  expect(onOpen).toHaveBeenCalledOnce()
  expect(frames).toHaveLength(1)
  expect(
    (frames[0] as { connections: unknown[] }).connections.length,
  ).toBeGreaterThan(0)

  vi.advanceTimersByTime(2000)
  expect(frames).toHaveLength(3)

  stop()
  vi.advanceTimersByTime(5000)
  expect(frames).toHaveLength(3)
  backend.dispose()
})
