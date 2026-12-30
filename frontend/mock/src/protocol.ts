/**
 * Hardened `postMessage` RPC bridge between Theme Studio (the embedding frame)
 * and the web demo running inside its preview `<iframe>`.
 */

export const DEMO_BRIDGE_CHANNEL = 'nyanpasu-demo'
export const DEMO_BRIDGE_VERSION = 1

/** Operations an embedding Studio frame may invoke on the previewed demo. */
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
      capabilities: readonly DemoBridgePath[]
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

interface PlatformOrigin {
  readonly opaque: boolean
  isSameOrigin(other: PlatformOrigin): boolean
}

interface PlatformOriginConstructor {
  from(value: unknown): PlatformOrigin
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null

const isBridgePath = (value: unknown): value is DemoBridgePath =>
  DEMO_BRIDGE_PATHS.includes(value as DemoBridgePath)

/**
 * Validates exact tuple same-origin identity (`Origin.from` + `isSameOrigin`
 * where supported, falling back to normalized `new URL` origin comparison while
 * rejecting opaque `"null"` origins).
 */
export function isTrustedSameOrigin(
  event: MessageEvent,
  trustedOriginUrl: string,
): boolean {
  try {
    const OriginApi = (
      globalThis as unknown as { Origin?: PlatformOriginConstructor }
    ).Origin
    if (OriginApi) {
      let candidate: PlatformOrigin
      try {
        candidate = OriginApi.from(event)
      } catch {
        candidate = OriginApi.from(event.origin)
      }
      const trusted = OriginApi.from(trustedOriginUrl)
      return !candidate.opaque && candidate.isSameOrigin(trusted)
    }
    const candidateUrl = new URL(event.origin)
    const trustedUrl = new URL(trustedOriginUrl)
    return (
      candidateUrl.origin !== 'null' &&
      trustedUrl.origin !== 'null' &&
      candidateUrl.origin === trustedUrl.origin
    )
  } catch {
    return false
  }
}

/** Resolves a dotted operation path such as `theme.setCss` on `api`. */
function resolvePath(api: object, path: DemoBridgePath) {
  const [group, name] = path.split('.')
  const target = (api as Record<string, unknown>)[group]
  const method = isRecord(target) ? target[name] : undefined
  return typeof method === 'function'
    ? (method as (...args: unknown[]) => unknown).bind(target)
    : undefined
}

export interface DemoBridgeServerOptions {
  /** The demo's own `window`, where incoming `message` events arrive. */
  host: BridgeHost
  /** The expected embedding parent window (`window.parent`). */
  parent: BridgeTarget
  /** Allowed parent origins; messages from any other origin or window are ignored. */
  allowedOrigins: readonly string[]
}

/**
 * Answers `postMessage` calls from the verified `parent` window against `api`.
 * Returns a cleanup function that removes the listener.
 */
export function serveDemoBridge(
  api: object,
  { host, parent, allowedOrigins }: DemoBridgeServerOptions,
): () => void {
  const supported = DEMO_BRIDGE_PATHS.filter((path) =>
    Boolean(resolvePath(api, path)),
  )

  const onMessage = (event: MessageEvent) => {
    if ((event.source as unknown) !== (parent as unknown)) return
    if (
      !allowedOrigins.some((allowed) => isTrustedSameOrigin(event, allowed))
    ) {
      return
    }
    const request: unknown = event.data
    if (
      !isRecord(request) ||
      request.channel !== DEMO_BRIDGE_CHANNEL ||
      request.type !== 'call' ||
      typeof request.id !== 'number'
    ) {
      return
    }
    const id = request.id
    const targetOrigin = new URL(event.origin).origin
    const reply = (message: DemoBridgeMessage) =>
      parent.postMessage(message, targetOrigin)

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
    try {
      const normalized = new URL(origin).origin
      if (normalized !== 'null') {
        parent.postMessage(
          {
            channel: DEMO_BRIDGE_CHANNEL,
            type: 'ready',
            version: DEMO_BRIDGE_VERSION,
            capabilities: supported,
          } satisfies DemoBridgeMessage,
          normalized,
        )
      }
    } catch {
      // Ignore malformed origin entries.
    }
  }
  return () => host.removeEventListener('message', onMessage)
}

export interface DemoBridgeClient {
  call: (path: DemoBridgePath, ...args: unknown[]) => Promise<unknown>
  /** Capabilities reported by the most recent `ready` handshake. */
  capabilities: () => readonly DemoBridgePath[]
  hasCapability: (path: DemoBridgePath) => boolean
  /** Rejects all in-flight pending calls (e.g. when switching `iframe.src`). */
  resetPending: (reason?: string) => void
  /** Invoked whenever the framed demo completes a `ready` handshake. */
  onReady: (
    callback: (capabilities: readonly DemoBridgePath[]) => void,
  ) => () => void
  dispose: () => void
}

/** Calls the framed web demo from Theme Studio, verifying `origin` and `source`. */
export function createDemoBridgeClient(
  host: BridgeHost,
  frame: () => BridgeTarget | null,
  demoOrigin: string,
): DemoBridgeClient {
  let sequence = 0
  let remoteCapabilities: readonly DemoBridgePath[] = DEMO_BRIDGE_PATHS
  const pending = new Map<
    number,
    { resolve: (value: unknown) => void; reject: (error: Error) => void }
  >()
  const readyCallbacks = new Set<
    (capabilities: readonly DemoBridgePath[]) => void
  >()

  const rejectAllPending = (reason: string) => {
    for (const call of pending.values()) {
      call.reject(new Error(reason))
    }
    pending.clear()
  }

  const onMessage = (event: MessageEvent) => {
    const activeFrame = frame()
    if (
      !activeFrame ||
      (event.source as unknown) !== (activeFrame as unknown)
    ) {
      return
    }
    if (!isTrustedSameOrigin(event, demoOrigin)) return
    const message: unknown = event.data
    if (!isRecord(message) || message.channel !== DEMO_BRIDGE_CHANNEL) return

    if (message.type === 'ready') {
      // Any in-flight call belonged to the previous iframe document lifecycle.
      rejectAllPending('The demo reloaded before answering')
      remoteCapabilities = Array.isArray(message.capabilities)
        ? message.capabilities.filter(isBridgePath)
        : DEMO_BRIDGE_PATHS
      for (const callback of Array.from(readyCallbacks)) {
        callback(remoteCapabilities)
      }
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
  const targetOrigin = new URL(demoOrigin).origin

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
          targetOrigin,
        )
      })
    },
    capabilities: () => remoteCapabilities,
    hasCapability: (path) => remoteCapabilities.includes(path),
    resetPending: (reason = 'The demo frame changed') =>
      rejectAllPending(reason),
    onReady: (callback) => {
      readyCallbacks.add(callback)
      return () => readyCallbacks.delete(callback)
    },
    dispose: () => {
      host.removeEventListener('message', onMessage)
      readyCallbacks.clear()
      rejectAllPending('The demo bridge was closed')
    },
  }
}
