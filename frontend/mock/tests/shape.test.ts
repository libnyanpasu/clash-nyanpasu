import { expect, test } from 'vitest'
import { createRpcClient, type RpcEventTransport } from '@nyanpasu/rpc'
import { toClientMethod } from '../src/method-name'

const NON_COMMANDS = new Set(['events', 'icons', 'listenResync', 'dispose'])

const idleEvents: RpcEventTransport = {
  listen: async () => () => {},
  once: async () => () => {},
  emit: async () => {},
  listenResync: () => () => {},
  dispose: () => {},
}

// The mock relies on two properties of the generated client; this pins both.
test('every client method maps back from its RPC name and positional params', async () => {
  const calls: { method: string; params?: Record<string, unknown> }[] = []
  const client = createRpcClient({
    commands: {
      invoke: async (method, params) => {
        calls.push({ method, params })
        return undefined as never
      },
    },
    events: idleEvents,
    icons: { url: () => '' },
  }) as unknown as Record<string, (...args: unknown[]) => Promise<unknown>>

  const names = Object.keys(client).filter((key) => !NON_COMMANDS.has(key))
  expect(names.length).toBeGreaterThan(200)

  for (const name of names) {
    calls.length = 0
    const method = client[name]
    // `length` counts the trailing `options` parameter too.
    const args = Array.from(
      { length: Math.max(method.length - 1, 0) },
      (_, index) => `arg${index}`,
    )
    await method(...args)

    expect(calls, name).toHaveLength(1)
    expect(toClientMethod(calls[0].method), name).toBe(name)
    expect(Object.values(calls[0].params ?? {}), name).toEqual(args)
  }
})
