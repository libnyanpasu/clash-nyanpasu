import { expect, test, vi } from 'vitest'
import { createRpcClient, RpcFailure } from '@nyanpasu/rpc'
import { createMockBackend } from '../src'

type World = { mode: string }

function setup() {
  const backend = createMockBackend<World>({
    createWorld: () => ({ mode: 'rule' }),
    handlers: {
      isPortable: () => false,
      writeClipboardText: ({ world }, text) => {
        world.mode = text
        return null
      },
    },
    streams: (context, onDemand) =>
      onDemand('clash-ws-event', () => {
        const timer = setInterval(() => {
          context.events.windowMessageEvent.emit({
            message: 'tick',
          } as never)
        }, 1000)
        return () => clearInterval(timer)
      }),
  })
  return { backend, rpc: createRpcClient(backend.transport) }
}

test('answers a command through the generated client', async () => {
  const { backend, rpc } = setup()
  await expect(rpc.isPortable()).resolves.toBe(false)
  await rpc.writeClipboardText('global')
  expect(backend.context.world.mode).toBe('global')
})

test('rejects an unhandled command as unsupported and remembers it', async () => {
  const { backend, rpc } = setup()
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  const error = await rpc.isAppimage().catch((error: unknown) => error)
  expect(error).toBeInstanceOf(RpcFailure)
  expect((error as RpcFailure).envelope.kind).toBe('unsupported')
  expect(backend.missing()).toEqual(['is_appimage'])
})

test('an override replaces a handler until it is restored', async () => {
  const { backend, rpc } = setup()
  const restore = backend.override('is_portable', () => true)
  await expect(rpc.isPortable()).resolves.toBe(true)
  restore()
  await expect(rpc.isPortable()).resolves.toBe(false)
})

test('results are copies, so callers cannot mutate the world', async () => {
  const backend = createMockBackend<World>({
    createWorld: () => ({ mode: 'rule' }),
    handlers: { getAllStorageItems: ({ world }) => world as never },
  })
  const result = (await backend.call('get_all_storage_items')) as World
  result.mode = 'changed'
  expect(backend.context.world.mode).toBe('rule')
})

test('a demand stream runs only while its event has listeners', async () => {
  vi.useFakeTimers()
  try {
    const { rpc } = setup()
    const received = vi.fn()
    const wsListener = vi.fn()
    const unlistenWindow = await rpc.events.windowMessageEvent.listen(received)
    await vi.advanceTimersByTimeAsync(3000)
    expect(received).not.toHaveBeenCalled()

    const unlistenWs = await rpc.events.clashWsEvent.listen(wsListener)
    await vi.advanceTimersByTimeAsync(3000)
    expect(received).toHaveBeenCalledTimes(3)

    unlistenWs()
    await vi.advanceTimersByTimeAsync(3000)
    expect(received).toHaveBeenCalledTimes(3)
    unlistenWindow()
  } finally {
    vi.useRealTimers()
  }
})

test('reset replaces the world and asks subscribers to refetch', () => {
  const { backend, rpc } = setup()
  const resync = vi.fn()
  rpc.listenResync(resync)
  backend.context.world.mode = 'direct'
  backend.reset()
  expect(backend.context.world.mode).toBe('rule')
  expect(resync).toHaveBeenCalledOnce()
})
