/**
 * The message protocol between an embedding page (the theme studio) and the
 * web demo in its frame. It has no dependencies, so another site can copy it.
 */

export const DEMO_BRIDGE_CHANNEL = 'nyanpasu-demo'
export const DEMO_BRIDGE_VERSION = 1

/** The demo operations an embedding page may call. */
export const DEMO_BRIDGE_PATHS = [
  'theme.setCss',
  'theme.setPresets',
  'theme.setPalette',
  'theme.setMode',
  'router.navigate',
  'scenario.load',
  'mock.missing',
] as const

export type DemoBridgePath = (typeof DEMO_BRIDGE_PATHS)[number]

export type DemoBridgeRequest = {
  channel: typeof DEMO_BRIDGE_CHANNEL
  type: 'call'
  id: number
  path: DemoBridgePath
  args: unknown[]
}

export type DemoBridgeMessage =
  | {
      channel: typeof DEMO_BRIDGE_CHANNEL
      type: 'ready'
      version: typeof DEMO_BRIDGE_VERSION
    }
  | {
      channel: typeof DEMO_BRIDGE_CHANNEL
      type: 'result'
      id: number
      ok: true
      value: unknown
    }
  | {
      channel: typeof DEMO_BRIDGE_CHANNEL
      type: 'result'
      id: number
      ok: false
      error: string
    }

type BridgeTarget = {
  postMessage: (message: unknown, targetOrigin: string) => void
}
type BridgeHost = Pick<Window, 'addEventListener' | 'removeEventListener'>

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null

const isBridgePath = (value: unknown): value is DemoBridgePath =>
  DEMO_BRIDGE_PATHS.includes(value as DemoBridgePath)

/** Resolves a path such as `theme.setCss` on `api`, or nothing. */
function resolvePath(api: object, path: DemoBridgePath) {
  const [group, name] = path.split('.')
  const target = (api as Record<string, unknown>)[group]
  const method = isRecord(target) ? target[name] : undefined
  return typeof method === 'function'
    ? (method as (...args: unknown[]) => unknown).bind(target)
    : undefined
}

export interface DemoBridgeServerOptions {
  /** Where requests arrive; the demo's own window. */
  host: BridgeHost
  /** The embedding window, told when the demo is ready. */
  parent: BridgeTarget
  /** Origins allowed to call; requests from any other origin are ignored. */
  allowedOrigins: readonly string[]
}

/**
 * Answers allowed requests by calling the matching `api` method. Only paths in
 * `DEMO_BRIDGE_PATHS` resolve. Returns a function that stops serving.
 */
export function serveDemoBridge(
  api: object,
  { host, parent, allowedOrigins }: DemoBridgeServerOptions,
): () => void {
  const onMessage = (event: MessageEvent) => {
    if (!allowedOrigins.includes(event.origin)) return
    const request: unknown = event.data
    if (
      !isRecord(request) ||
      request.channel !== DEMO_BRIDGE_CHANNEL ||
      request.type !== 'call' ||
      typeof request.id !== 'number'
    )
      return
    const id = request.id
    const reply = (message: DemoBridgeMessage) =>
      (event.source as BridgeTarget | null)?.postMessage(message, event.origin)
    const method = isBridgePath(request.path)
      ? resolvePath(api, request.path)
      : undefined
    if (!method || !Array.isArray(request.args)) {
      reply({
        channel: DEMO_BRIDGE_CHANNEL,
        type: 'result',
        id,
        ok: false,
        error: `unknown demo operation ${String(request.path)}`,
      })
      return
    }
    Promise.resolve()
      .then(() => method(...(request.args as unknown[])))
      .then(
        (value) =>
          reply({
            channel: DEMO_BRIDGE_CHANNEL,
            type: 'result',
            id,
            ok: true,
            value,
          }),
        (error: unknown) =>
          reply({
            channel: DEMO_BRIDGE_CHANNEL,
            type: 'result',
            id,
            ok: false,
            error: error instanceof Error ? error.message : String(error),
          }),
      )
  }

  host.addEventListener('message', onMessage)
  for (const origin of allowedOrigins) {
    parent.postMessage(
      {
        channel: DEMO_BRIDGE_CHANNEL,
        type: 'ready',
        version: DEMO_BRIDGE_VERSION,
      } satisfies DemoBridgeMessage,
      origin,
    )
  }
  return () => host.removeEventListener('message', onMessage)
}

export interface DemoBridgeClient {
  call: (path: DemoBridgePath, ...args: unknown[]) => Promise<unknown>
  /** Called each time the demo (re)loads and is ready for calls. */
  onReady: (callback: () => void) => () => void
  dispose: () => void
}

/** Calls the demo in `frame` from the embedding page. */
export function createDemoBridgeClient(
  host: BridgeHost,
  frame: () => BridgeTarget | null,
  demoOrigin: string,
): DemoBridgeClient {
  let sequence = 0
  const pending = new Map<
    number,
    { resolve: (value: unknown) => void; reject: (error: Error) => void }
  >()
  const readyCallbacks = new Set<() => void>()

  const onMessage = (event: MessageEvent) => {
    if (event.origin !== demoOrigin) return
    const message: unknown = event.data
    if (!isRecord(message) || message.channel !== DEMO_BRIDGE_CHANNEL) return
    if (message.type === 'ready') {
      for (const callback of Array.from(readyCallbacks)) callback()
      return
    }
    if (message.type !== 'result' || typeof message.id !== 'number') return
    const call = pending.get(message.id)
    if (!call) return
    pending.delete(message.id)
    if (message.ok === true) call.resolve(message.value)
    else call.reject(new Error(String(message.error)))
  }
  host.addEventListener('message', onMessage)

  return {
    call: (path, ...args) => {
      const target = frame()
      if (!target) return Promise.reject(new Error('The demo is not loaded'))
      const id = sequence++
      return new Promise((resolve, reject) => {
        pending.set(id, { resolve, reject })
        target.postMessage(
          {
            channel: DEMO_BRIDGE_CHANNEL,
            type: 'call',
            id,
            path,
            args,
          } satisfies DemoBridgeRequest,
          demoOrigin,
        )
      })
    },
    onReady: (callback) => {
      readyCallbacks.add(callback)
      return () => readyCallbacks.delete(callback)
    },
    dispose: () => {
      host.removeEventListener('message', onMessage)
      readyCallbacks.clear()
      for (const call of pending.values())
        call.reject(new Error('The demo bridge was closed'))
      pending.clear()
    },
  }
}
