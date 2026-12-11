import type { EmbedHostAdapter } from '@nyanpasu/platform'
import type { RpcCommandTransport } from './command-transport'
import type { RpcEventCallback, RpcEventTransport } from './event-transport'
import { HTTP_COMMANDS, type ClashWsSnapshot_Deserialize } from './rpc-bindings'
import { RpcFailure, type RpcError } from './rpc-failure'

/**
 * The commands and events of the app embedded in a LuCI dialog.
 *
 * Every call is a JSON-RPC `call` to the `nyanpasu` ubus object, made with this
 * frame's own `fetch('/ubus')` and the session id the LuCI host handed over, so
 * LuCI keeps authentication, session expiry and the ACL boundary. The rpcd
 * plugin answers an envelope instead of throwing, so large bodies and errors
 * survive ubus:
 *
 * - `rpc_call { method, params_json }` and `rpc_chunk_commit { upload_id }`
 *   answer `{ ok: true, result_json }`, `{ ok: true, response_id, total_bytes }`
 *   for a response read back with `rpc_response_read`, `{ rpc_error_json }` for a
 *   reported failure, `{ transport_error }` or `{ timeout: true }`.
 * - A request above `SINGLE_CALL_PARAMS_BYTES` goes up in
 *   `rpc_chunk_{begin,append,commit}` slices of raw UTF-8 bytes in Base64.
 */

const UBUS_PATH = '/ubus'
const UBUS_OBJECT = 'nyanpasu'
/** Leave one of uhttpd's default `max_requests = 3` slots free for LuCI and asset CGI. */
const MAX_CONCURRENT_CALLS = 2
/** UTF-8 bytes of params sent in one call, under rpcd's 64 KiB stdin limit. */
const SINGLE_CALL_PARAMS_BYTES = 36 * 1024
/** Outer `/ubus` body bytes sent in one call, after JSON escaping. */
const SINGLE_CALL_BODY_BYTES = 52 * 1024
const UPLOAD_CHUNK_BYTES = 32 * 1024
const RESPONSE_READ_BYTES = 384 * 1024
/** Longer than rpcd's 25 s socket deadline and ubus's 30 s call timeout. */
const FETCH_TIMEOUT_MS = 45_000

const UBUS_STATUS_PERMISSION_DENIED = 6
const UBUS_STATUS_TIMEOUT = 7
/** JSON-RPC code `uhttpd-mod-ubus` answers for an expired or unknown session. */
const JSONRPC_ACCESS_DENIED = -32002

const RESYNC_DEBOUNCE_MS = 150
const BACKGROUND_RESYNC_MS = 12_000
const SNAPSHOT_POLL_MS = 2_000
const CLASH_WS_EVENT = 'clash-ws-event'
const CLASH_WS_SNAPSHOT = 'get_clash_ws_snapshot'
/** Idempotent background polls whose concurrent duplicates share one call. */
const COALESCED_METHODS: ReadonlySet<string> = new Set([CLASH_WS_SNAPSHOT])

export interface LuciRpcTransportOptions {
  /** Called when LuCI rejects the session; the app hands the dialog back to LuCI. */
  onUnauthorized?: () => void
}

let mutationMethods: ReadonlySet<string> | undefined

/** Local-only mutations not listed in `HTTP_COMMANDS` that still mutate state over LuCI. */
const LOCAL_ONLY_MUTATIONS: readonly string[] = ['stop_core']

/**
 * Commands that change backend state, derived from the generated bindings.
 * Built on first use: the bindings import the transport module that imports
 * this one, so a module-level read would depend on load order.
 */
export function getMutationMethods(): ReadonlySet<string> {
  mutationMethods ??= new Set([
    ...HTTP_COMMANDS.filter((command) => command.effect === 'mutation').map(
      (command) => command.name,
    ),
    ...LOCAL_ONLY_MUTATIONS,
  ])
  return mutationMethods
}

type Envelope = Record<string, unknown>

const encoder = new TextEncoder()
const decoder = new TextDecoder()

function bytesToBase64(bytes: Uint8Array): string {
  let binary = ''
  for (let offset = 0; offset < bytes.length; offset += 0x2000) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x2000))
  }
  return btoa(binary)
}

function base64ToBytes(data: string): Uint8Array {
  const binary = atob(data)
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index++) {
    bytes[index] = binary.charCodeAt(index)
  }
  return bytes
}

function isEnvelope(value: unknown): value is Envelope {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isRpcError(value: unknown): value is RpcError {
  return (
    isEnvelope(value) &&
    typeof value.kind === 'string' &&
    typeof value.message === 'string'
  )
}

/** Admits at most `limit` tasks at once, in arrival order. */
function createLimiter(limit: number) {
  let active = 0
  const waiting: (() => void)[] = []

  return async function run<T>(task: () => Promise<T>): Promise<T> {
    if (active >= limit) {
      // The releasing task hands its slot to the next waiter directly.
      await new Promise<void>((resolve) => waiting.push(resolve))
    } else {
      active++
    }
    try {
      return await task()
    } finally {
      const next = waiting.shift()
      if (next) next()
      else active--
    }
  }
}

/** Shares one debounced resync between the commands that cause it and the events that deliver it. */
interface ResyncHub {
  readonly listeners: Set<() => void>
  /** Fires the listeners once, 150 ms after the last request. */
  schedule: () => void
  fire: () => void
  dispose: () => void
}

function createResyncHub(): ResyncHub {
  const listeners = new Set<() => void>()
  let timer: ReturnType<typeof setTimeout> | undefined

  const fire = () => {
    for (const listener of Array.from(listeners)) listener()
  }

  return {
    listeners,
    schedule: () => {
      clearTimeout(timer)
      timer = setTimeout(() => {
        timer = undefined
        fire()
      }, RESYNC_DEBOUNCE_MS)
    },
    fire,
    dispose: () => {
      clearTimeout(timer)
      timer = undefined
      listeners.clear()
    },
  }
}

function ubusBody(
  id: number,
  sid: string,
  ubusMethod: string,
  args: Record<string, unknown>,
): string {
  return JSON.stringify({
    jsonrpc: '2.0',
    id,
    method: 'call',
    params: [sid, UBUS_OBJECT, ubusMethod, args],
  })
}

export function createLuciCommandTransport(
  embedHost: EmbedHostAdapter,
  options: LuciRpcTransportOptions = {},
  scheduleResync: () => void = () => {},
): RpcCommandTransport {
  const limit = createLimiter(MAX_CONCURRENT_CALLS)
  const inFlight = new Map<string, Promise<unknown>>()
  let nextId = 1
  let session: Promise<{ sid: string }> | undefined

  // One handshake serves every call; a failed one may be asked for again.
  const waitForSid = async () => {
    session ??= embedHost.waitForSession().catch((error: unknown) => {
      session = undefined
      throw error
    })
    return (await session).sid
  }

  const unauthorized = (method: string) => {
    options.onUnauthorized?.()
    return new RpcFailure(method, {
      kind: 'unauthorized',
      message: 'LuCI session expired',
    })
  }

  // The outcome of a timed-out call is unknown, so refresh state; never retry.
  const timedOut = (method: string) => {
    scheduleResync()
    return new RpcFailure(method, {
      kind: 'timeout',
      message: 'Operation timed out in rpcd; backend state may have changed',
    })
  }

  const fetchUbus = async (body: string, method: string): Promise<Response> => {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS)
    try {
      return await fetch(UBUS_PATH, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body,
        signal: controller.signal,
      })
    } catch (error) {
      if (controller.signal.aborted) throw timedOut(method)
      throw error
    } finally {
      clearTimeout(timer)
    }
  }

  /** One ubus call, returning the rpcd envelope or throwing the mapped failure. */
  const callUbus = (
    sid: string,
    ubusMethod: string,
    args: Record<string, unknown>,
    method: string,
  ): Promise<Envelope> =>
    limit(async () => {
      const response = await fetchUbus(
        ubusBody(nextId++, sid, ubusMethod, args),
        method,
      )
      if (!response.ok) {
        throw new Error(`ubus returned HTTP ${response.status}`)
      }

      let reply: unknown
      try {
        reply = await response.json()
      } catch {
        throw new Error('ubus returned a non-JSON response')
      }
      if (!isEnvelope(reply)) throw new Error('ubus returned a malformed reply')

      if (isEnvelope(reply.error)) {
        if (reply.error.code === JSONRPC_ACCESS_DENIED) {
          throw unauthorized(method)
        }
        throw new Error(
          `ubus error ${String(reply.error.code)}: ${String(reply.error.message)}`,
        )
      }

      const result = reply.result
      if (!Array.isArray(result)) throw new Error('ubus returned no result')
      const [status, data] = result as [unknown, unknown]
      if (status === UBUS_STATUS_PERMISSION_DENIED) throw unauthorized(method)
      if (status === UBUS_STATUS_TIMEOUT) throw timedOut(method)
      if (status !== 0)
        throw new Error(`ubus call failed with status ${status}`)
      if (!isEnvelope(data)) throw new Error('rpcd returned no envelope')
      return data
    })

  const send = (
    sid: string,
    method: string,
    paramsJson: string,
  ): Promise<Envelope> => {
    const utf8 = encoder.encode(paramsJson)
    const single = { method, params_json: paramsJson }
    if (
      utf8.byteLength <= SINGLE_CALL_PARAMS_BYTES &&
      encoder.encode(ubusBody(0, sid, 'rpc_call', single)).byteLength <
        SINGLE_CALL_BODY_BYTES
    ) {
      return callUbus(sid, 'rpc_call', single, method)
    }
    return sendChunked(sid, method, utf8)
  }

  const sendChunked = async (
    sid: string,
    method: string,
    utf8: Uint8Array,
  ): Promise<Envelope> => {
    const begun = await callUbus(
      sid,
      'rpc_chunk_begin',
      { method, total_bytes: utf8.byteLength },
      method,
    )
    const uploadId = begun.upload_id
    if (typeof uploadId !== 'string') {
      throw new Error(
        failureText(begun) ?? 'rpcd did not start the chunked upload',
      )
    }

    let seq = 0
    for (
      let offset = 0;
      offset < utf8.byteLength;
      offset += UPLOAD_CHUNK_BYTES
    ) {
      const slice = utf8.subarray(offset, offset + UPLOAD_CHUNK_BYTES)
      const appended = await callUbus(
        sid,
        'rpc_chunk_append',
        { upload_id: uploadId, seq: seq++, data_b64: bytesToBase64(slice) },
        method,
      )
      assertNoFailure(method, appended)
    }

    return callUbus(sid, 'rpc_chunk_commit', { upload_id: uploadId }, method)
  }

  const failureText = (envelope: Envelope): string | undefined =>
    typeof envelope.transport_error === 'string'
      ? envelope.transport_error
      : undefined

  /** Throws what an envelope reports as a failure; returns for a success. */
  const assertNoFailure = (method: string, envelope: Envelope) => {
    if (envelope.timeout === true) throw timedOut(method)
    if (typeof envelope.rpc_error_json === 'string') {
      let parsed: unknown
      try {
        parsed = JSON.parse(envelope.rpc_error_json)
      } catch {
        throw new Error('rpcd returned an unreadable RPC error')
      }
      if (!isRpcError(parsed))
        throw new Error('rpcd returned a malformed error')
      throw new RpcFailure(method, parsed)
    }
    const transportError = failureText(envelope)
    if (transportError !== undefined) throw new Error(transportError)
    if (envelope.ok === false) throw new Error('rpcd rejected the call')
  }

  const readResponse = async (
    sid: string,
    method: string,
    responseId: string,
    totalBytes: number,
  ): Promise<string> => {
    const body = new Uint8Array(totalBytes)
    let offset = 0
    while (offset < totalBytes) {
      const part = await callUbus(
        sid,
        'rpc_response_read',
        {
          response_id: responseId,
          offset,
          length: Math.min(RESPONSE_READ_BYTES, totalBytes - offset),
        },
        method,
      )
      assertNoFailure(method, part)
      if (typeof part.data_b64 !== 'string') {
        throw new Error('rpcd returned no response data')
      }
      const bytes = base64ToBytes(part.data_b64)
      if (bytes.byteLength === 0 || offset + bytes.byteLength > totalBytes) {
        throw new Error('rpcd returned a response of the wrong size')
      }
      body.set(bytes, offset)
      offset += bytes.byteLength
    }
    return decoder.decode(body)
  }

  const call = async <T>(
    method: string,
    params: Record<string, unknown>,
  ): Promise<T> => {
    const sid = await waitForSid()
    const envelope = await send(sid, method, JSON.stringify(params))
    assertNoFailure(method, envelope)

    let resultJson: string
    if (typeof envelope.response_id === 'string') {
      if (typeof envelope.total_bytes !== 'number') {
        throw new Error('rpcd returned a response without a size')
      }
      resultJson = await readResponse(
        sid,
        method,
        envelope.response_id,
        envelope.total_bytes,
      )
    } else if (typeof envelope.result_json === 'string') {
      resultJson = envelope.result_json
    } else {
      throw new Error('rpcd returned no result')
    }

    if (getMutationMethods().has(method)) scheduleResync()
    return JSON.parse(resultJson) as T
  }

  return {
    invoke<T>(method: string, params: Record<string, unknown> = {}) {
      if (!COALESCED_METHODS.has(method)) return call<T>(method, params)

      const key = `${method}\0${JSON.stringify(params)}`
      let pending = inFlight.get(key) as Promise<T> | undefined
      if (!pending) {
        pending = call<T>(method, params).finally(() => inFlight.delete(key))
        inFlight.set(key, pending)
      }
      return pending
    },
  }
}

function isDocumentVisible(): boolean {
  return (
    typeof document === 'undefined' || document.visibilityState !== 'hidden'
  )
}

export function createLuciEventTransport(
  commands: RpcCommandTransport,
  hub: ResyncHub,
): RpcEventTransport {
  const listeners = new Map<string, Set<RpcEventCallback<unknown>>>()
  let backgroundTimer: ReturnType<typeof setInterval> | undefined
  let snapshotTimer: ReturnType<typeof setInterval> | undefined
  let watchingVisibility = false
  let lastSnapshotSequence: number | undefined
  let eventId = 0
  let disposed = false

  const emitLocal = (name: string, payload: unknown) => {
    const id = eventId++
    for (const callback of Array.from(listeners.get(name) ?? [])) {
      callback({ event: name, id, payload })
    }
  }

  const pollSnapshot = async () => {
    try {
      const snapshot =
        await commands.invoke<ClashWsSnapshot_Deserialize>(CLASH_WS_SNAPSHOT)
      if (disposed || snapshot.sequence === lastSnapshotSequence) return
      lastSnapshotSequence = snapshot.sequence
      emitLocal(CLASH_WS_EVENT, {
        sequence: snapshot.sequence,
        update: { kind: 'reset', data: snapshot },
      })
    } catch {
      // The next tick asks again; a revoked session is reported by the command.
    }
  }

  /** Runs the timers exactly while the page is visible and someone listens. */
  const refresh = () => {
    const visible = !disposed && isDocumentVisible()
    const wantsBackground =
      visible && (listeners.size > 0 || hub.listeners.size > 0)
    const wantsSnapshot = visible && !!listeners.get(CLASH_WS_EVENT)?.size

    if (wantsBackground && backgroundTimer === undefined) {
      backgroundTimer = setInterval(hub.fire, BACKGROUND_RESYNC_MS)
    } else if (!wantsBackground && backgroundTimer !== undefined) {
      clearInterval(backgroundTimer)
      backgroundTimer = undefined
    }

    if (wantsSnapshot && snapshotTimer === undefined) {
      snapshotTimer = setInterval(pollSnapshot, SNAPSHOT_POLL_MS)
    } else if (!wantsSnapshot && snapshotTimer !== undefined) {
      clearInterval(snapshotTimer)
      snapshotTimer = undefined
    }

    if (typeof document === 'undefined') return

    const idle = listeners.size === 0 && hub.listeners.size === 0
    if (!disposed && !idle && !watchingVisibility) {
      document.addEventListener('visibilitychange', onVisibilityChange)
      watchingVisibility = true
    } else if ((disposed || idle) && watchingVisibility) {
      document.removeEventListener('visibilitychange', onVisibilityChange)
      watchingVisibility = false
    }
  }

  function onVisibilityChange() {
    refresh()
    if (isDocumentVisible()) hub.fire()
  }

  const listen = <T>(
    name: string,
    callback: RpcEventCallback<T>,
  ): Promise<() => void> => {
    if (disposed) return Promise.resolve(() => {})
    let callbacks = listeners.get(name)
    if (!callbacks) {
      callbacks = new Set()
      listeners.set(name, callbacks)
    }
    const listener = callback as RpcEventCallback<unknown>
    callbacks.add(listener)
    refresh()

    let active = true
    return Promise.resolve(() => {
      if (!active) return
      active = false
      callbacks.delete(listener)
      if (!callbacks.size) listeners.delete(name)
      refresh()
    })
  }

  return {
    listen,
    once: <T>(name: string, callback: RpcEventCallback<T>) => {
      let stop: (() => void) | undefined
      return listen<T>(name, (event) => {
        stop?.()
        callback(event)
      }).then((unlisten) => {
        stop = unlisten
        return unlisten
      })
    },
    emit: (name: string) =>
      Promise.reject(new Error(`Emitting ${name} is not available over LuCI`)),
    listenResync: (callback) => {
      if (disposed) return () => {}
      hub.listeners.add(callback)
      refresh()
      return () => {
        hub.listeners.delete(callback)
        refresh()
      }
    },
    dispose: () => {
      if (disposed) return
      disposed = true
      listeners.clear()
      hub.dispose()
      refresh()
    },
  }
}

/** Commands and events of one LuCI dialog, sharing the resync a mutation causes. */
export function createLuciRpcTransport(
  embedHost: EmbedHostAdapter,
  options: LuciRpcTransportOptions = {},
): { commands: RpcCommandTransport; events: RpcEventTransport } {
  const hub = createResyncHub()
  const commands = createLuciCommandTransport(embedHost, options, hub.schedule)

  return { commands, events: createLuciEventTransport(commands, hub) }
}
