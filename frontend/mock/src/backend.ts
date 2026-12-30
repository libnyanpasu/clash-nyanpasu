import {
  createRpcClient,
  RpcFailure,
  type ConnectionDetailsTransport,
  type RpcClient,
  type RpcTransport,
} from '@nyanpasu/rpc'
import type { ClashConnectionDetails_Serialize } from '@nyanpasu/rpc/types'
import { createMockEventBus, type DemandStream } from './events'
import { createMockIconTransport } from './icons'
import { toClientMethod } from './method-name'
import { createRandom, type MockRandom } from './random'

type Commands = Omit<RpcClient, 'events' | 'icons' | 'listenResync' | 'dispose'>

type DropOptions<A extends unknown[]> = A extends [...infer P, unknown?]
  ? A extends [...P, { signal?: AbortSignal } | undefined]
    ? P
    : A
  : A

/** A generated client method, such as `getProxies`. */
export type MockCommand = keyof Commands

export interface MockContext<W> {
  world: W
  /** Typed backend events, delivered to the page's listeners. */
  events: RpcClient['events']
  random: MockRandom
  now: () => number
}

type MaybePromise<T> = T | Promise<T>

/** Answers one command with the same positional arguments its client method takes. */
export type MockHandler<W, K extends MockCommand> = (
  context: MockContext<W>,
  ...args: DropOptions<Parameters<Commands[K]>>
) => MaybePromise<Awaited<ReturnType<Commands[K]>>>

export type MockHandlers<W> = { [K in MockCommand]?: MockHandler<W, K> }

/** A handler installed at run time, from DevTools or a test. */
export type MockOverride<W> = (
  context: MockContext<W>,
  ...args: unknown[]
) => unknown

export interface MockBackendOptions<W> {
  createWorld: (random: MockRandom, now: number) => W
  handlers: MockHandlers<W>
  /** Registers demand-driven streams, such as traffic ticks. */
  streams?: (
    context: MockContext<W>,
    onDemand: (event: string, stream: DemandStream) => void,
  ) => void
  /** Optional connection-details stream for pages that subscribe to live rows. */
  connectionDetails?: (
    context: MockContext<W>,
  ) => ConnectionDetailsTransport<ClashConnectionDetails_Serialize>
  seed?: number
  now?: () => number
}

export interface MockBackend<W> {
  transport: RpcTransport
  /** Optional dedicated connection-details stream, injected into query providers. */
  connectionDetails?: ConnectionDetailsTransport<ClashConnectionDetails_Serialize>
  context: MockContext<W>
  /** Invokes a command through the same path as the page. */
  call: (method: string, params?: Record<string, unknown>) => Promise<unknown>
  /** Replaces one command; the result restores the previous handler. */
  override: (method: string, handler: MockOverride<W>) => () => void
  /** Asks every subscriber to refetch, as after a reconnect. */
  resync: () => void
  /** Delivers an event by name, as the backend would. */
  publish: (event: string, payload: unknown) => void
  /** Commands that were invoked but have no handler. */
  missing: () => string[]
  /** Replaces the world and asks every subscriber to refetch. */
  reset: (
    createWorld?: (random: MockRandom, now: number) => W,
    seed?: number,
  ) => void
  /** Logs each command and event while enabled. */
  log: (enabled: boolean) => void
  dispose: () => void
}

/** Marks the bundle; the production build check fails if it appears there. */
export const MOCK_BUILD_MARKER = '__nyanpasu_mock__'

const DEFAULT_SEED = 233

/** An in-page backend: one owner of its world, handlers and event bus. */
export function createMockBackend<W>(
  options: MockBackendOptions<W>,
): MockBackend<W> {
  const now = options.now ?? Date.now
  const bus = createMockEventBus()
  const overrides = new Map<string, MockOverride<W>>()
  const missing = new Set<string>()
  let createWorld = options.createWorld
  let logging = false

  const invoke = async <T>(
    method: string,
    params: Record<string, unknown> = {},
  ): Promise<T> => {
    const name = toClientMethod(method)
    const handler =
      overrides.get(name) ??
      (options.handlers[name as MockCommand] as MockOverride<W> | undefined)
    if (!handler) {
      if (!missing.has(method)) {
        missing.add(method)
        console.warn(`[${MOCK_BUILD_MARKER}] no handler for ${method}`)
      }
      throw new RpcFailure(method, {
        kind: 'unsupported',
        message: `${method} is not available in the web demo`,
      })
    }

    // Generated clients pass `{ a, b }` in positional order; see the shape test.
    const result = await handler(context, ...Object.values(params))
    if (logging) {
      console.debug(`[${MOCK_BUILD_MARKER}] ${method}`, params, result)
    }
    return structuredClone(result) as T
  }

  const transport: RpcTransport = {
    commands: { invoke },
    events: bus.transport,
    icons: createMockIconTransport(),
  }

  const random = createRandom(options.seed ?? DEFAULT_SEED)
  const context: MockContext<W> = {
    world: createWorld(random, now()),
    events: createRpcClient({
      ...transport,
      events: {
        ...bus.transport,
        emit: async (name, payload) => {
          if (logging) {
            console.debug(`[${MOCK_BUILD_MARKER}] event ${name}`, payload)
          }
          bus.publish(name, structuredClone(payload))
        },
      },
    }).events,
    random,
    now,
  }

  options.streams?.(context, bus.onDemand)
  const connectionDetails = options.connectionDetails?.(context)

  return {
    transport,
    connectionDetails,
    context,
    call: (method, params) => invoke(method, params),
    override: (method, handler) => {
      const name = toClientMethod(method)
      const previous = overrides.get(name)
      overrides.set(name, handler)
      return () => {
        if (previous) overrides.set(name, previous)
        else overrides.delete(name)
      }
    },
    resync: bus.resync,
    publish: (event, payload) => bus.publish(event, structuredClone(payload)),
    missing: () => [...missing].sort(),
    reset: (nextWorld, seed) => {
      if (nextWorld) createWorld = nextWorld
      context.random = createRandom(seed ?? options.seed ?? DEFAULT_SEED)
      context.world = createWorld(context.random, now())
      bus.resync()
    },
    log: (enabled) => {
      logging = enabled
    },
    dispose: bus.dispose,
  }
}
