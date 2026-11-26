import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import type { EmbedHostAdapter } from '@nyanpasu/platform'
import {
  createLuciRpcTransport,
  getMutationMethods,
  HTTP_COMMANDS,
  RpcFailure,
  type RpcEvent,
} from '../src'

const SID = 'a'.repeat(32)

type Envelope = Record<string, unknown>
/** What the plugin's methods receive: each call carries the fields of its own method. */
type UbusArgs = {
  method: string
  params_json: string
  total_bytes: number
  upload_id: string
  seq: number
  data_b64: string
  response_id: string
  offset: number
  length: number
}
type UbusCall = { sid: string; method: string; args: UbusArgs }
type Handler = (call: UbusCall) => Envelope | Promise<Envelope>
/** The whole reply of one `/ubus` request, for statuses and JSON-RPC errors. */
type RawReply =
  { error: { code: number; message: string } } | { result: unknown[] }

const encoder = new TextEncoder()
const bytesToB64 = (bytes: Uint8Array) =>
  btoa(Array.from(bytes, (byte) => String.fromCharCode(byte)).join(''))
const b64ToBytes = (data: string) =>
  Uint8Array.from(atob(data), (char) => char.charCodeAt(0))

function createEmbedHost(): EmbedHostAdapter & {
  waitForSession: ReturnType<typeof vi.fn>
} {
  return {
    capabilities: {
      close: true,
      minimize: false,
      maximize: false,
      alwaysOnTop: false,
    },
    waitForSession: vi.fn(async () => ({ sid: SID })),
    notifyMounted: vi.fn(),
    close: vi.fn(),
    notifySessionExpired: vi.fn(),
  }
}

/** A `/ubus` endpoint answering from `handler`, recording what reached it. */
function installUbus(handler: Handler) {
  const calls: UbusCall[] = []
  const bodies: string[] = []
  let inFlight = 0
  let peak = 0
  let reply: ((call: UbusCall) => RawReply | undefined) | undefined

  const fetchMock = vi.fn(async (url: string, init: RequestInit) => {
    expect(url).toBe('/ubus')
    expect(init.method).toBe('POST')
    expect(init.headers).toEqual({ 'content-type': 'application/json' })
    const body = String(init.body)
    bodies.push(body)
    const request = JSON.parse(body)
    expect(request).toMatchObject({ jsonrpc: '2.0', method: 'call' })
    const [sid, object, method, args] = request.params
    expect(object).toBe('nyanpasu')
    const call = { sid, method, args }
    calls.push(call)

    inFlight++
    peak = Math.max(peak, inFlight)
    try {
      const raw = reply?.(call)
      const result = raw ?? { result: [0, await handler(call)] }
      return {
        ok: true,
        status: 200,
        json: async () => ({ jsonrpc: '2.0', id: request.id, ...result }),
      } as Response
    } finally {
      inFlight--
    }
  })
  vi.stubGlobal('fetch', fetchMock)

  return {
    calls,
    bodies,
    fetchMock,
    peak: () => peak,
    /** Replaces the whole reply for calls it answers. */
    replyWith: (fn: (call: UbusCall) => RawReply | undefined) => {
      reply = fn
    },
  }
}

const ok = (result: unknown): Envelope => ({
  ok: true,
  result_json: JSON.stringify(result),
})

function installDocument(initial: 'visible' | 'hidden' = 'visible') {
  const listeners = new Set<() => void>()
  const fake = {
    visibilityState: initial,
    addEventListener: (_type: string, listener: () => void) =>
      listeners.add(listener),
    removeEventListener: (_type: string, listener: () => void) =>
      listeners.delete(listener),
  }
  vi.stubGlobal('document', fake)

  return {
    listeners,
    setVisibility: (state: 'visible' | 'hidden') => {
      fake.visibilityState = state
      listeners.forEach((listener) => listener())
    },
  }
}

/** The failure a call rejects with; a resolved call fails the test. */
async function failureOf(call: Promise<unknown>): Promise<RpcFailure> {
  try {
    await call
  } catch (error) {
    return error as RpcFailure
  }
  throw new Error('expected the call to fail')
}

const mutation = HTTP_COMMANDS.find((command) => command.effect === 'mutation')!
const query = HTTP_COMMANDS.find(
  (command) =>
    command.effect === 'query' && command.name !== 'get_clash_ws_snapshot',
)!

beforeEach(() => {
  installDocument()
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('LuciCommandTransport', () => {
  test('sends a small call as one rpc_call and parses result_json', async () => {
    const ubus = installUbus(() => ok({ answer: '猫' }))
    const host = createEmbedHost()
    const { commands } = createLuciRpcTransport(host)

    await expect(
      commands.invoke(query.name, { key: 'value' }),
    ).resolves.toEqual({ answer: '猫' })
    await commands.invoke(query.name)

    expect(ubus.calls[0]).toEqual({
      sid: SID,
      method: 'rpc_call',
      args: { method: query.name, params_json: '{"key":"value"}' },
    })
    expect(ubus.calls[1].args.params_json).toBe('{}')
    // The handshake is shared by every call.
    expect(host.waitForSession).toHaveBeenCalledOnce()
  })

  test('uploads a multi-byte request above 36 KiB in raw UTF-8 slices', async () => {
    const received: Uint8Array[] = []
    const ubus = installUbus(({ method, args }) => {
      if (method === 'rpc_chunk_begin') return { ok: true, upload_id: 'up-1' }
      if (method === 'rpc_chunk_append') {
        received[args.seq] = b64ToBytes(args.data_b64)
        return { ok: true }
      }
      return ok('uploaded')
    })
    const { commands } = createLuciRpcTransport(createEmbedHost())
    const content = '代理节点配置，'.repeat(12_000)
    const paramsJson = JSON.stringify({ uid: 'p1', content })
    const utf8 = encoder.encode(paramsJson)
    expect(utf8.byteLength).toBeGreaterThan(150 * 1024)

    await expect(
      commands.invoke('save_profile_file', { uid: 'p1', content }),
    ).resolves.toBe('uploaded')

    const [begin, ...rest] = ubus.calls
    expect(begin).toEqual({
      sid: SID,
      method: 'rpc_chunk_begin',
      args: { method: 'save_profile_file', total_bytes: utf8.byteLength },
    })
    const commit = rest.pop()!
    expect(commit.method).toBe('rpc_chunk_commit')
    expect(commit.args).toEqual({ upload_id: 'up-1' })
    expect(rest.map((call) => call.args.seq)).toEqual(
      rest.map((_, index) => index),
    )
    expect(rest.every((call) => call.args.upload_id === 'up-1')).toBe(true)
    for (const slice of received) {
      expect(slice.byteLength).toBeLessThanOrEqual(32 * 1024)
    }
    // Slices cut bytes, not characters, and reassemble to the exact JSON.
    const joined = new Uint8Array(utf8.byteLength)
    let offset = 0
    for (const slice of received) {
      joined.set(slice, offset)
      offset += slice.byteLength
    }
    expect(offset).toBe(utf8.byteLength)
    expect(new TextDecoder().decode(joined)).toBe(paramsJson)
    // Every body, 36 KiB or not, stays under rpcd's stdin limit.
    expect(Math.max(...ubus.bodies.map((body) => body.length))).toBeLessThan(
      64 * 1024,
    )
  })

  test('chunks params whose escaped outer body would pass 52 KiB', async () => {
    const ubus = installUbus(({ method }) =>
      method === 'rpc_chunk_begin' ? { ok: true, upload_id: 'u' } : ok(null),
    )
    const { commands } = createLuciRpcTransport(createEmbedHost())
    // 17,000 backslashes are 34,000 params bytes (under 36 KiB) but 68,000
    // bytes once the `/ubus` body escapes them again.
    const params = { text: '\\'.repeat(16_990) }
    expect(encoder.encode(JSON.stringify(params)).byteLength).toBeLessThan(
      36 * 1024,
    )

    await commands.invoke('save_profile_file', params)

    expect(ubus.calls[0].method).toBe('rpc_chunk_begin')
  })

  test('sends exactly the limit in one call', async () => {
    const ubus = installUbus(() => ok(null))
    const { commands } = createLuciRpcTransport(createEmbedHost())
    const filler = 'a'.repeat(36 * 1024 - '{"t":""}'.length)

    await commands.invoke('save_profile_file', { t: filler })

    expect(ubus.calls.map((call) => call.method)).toEqual(['rpc_call'])
  })

  test('reads a response above 512 KiB back in 384 KiB slices', async () => {
    const value = { proxies: '节点'.repeat(160_000) }
    const bytes = encoder.encode(JSON.stringify(value))
    expect(bytes.byteLength).toBeGreaterThan(900 * 1024)
    const ubus = installUbus(({ method, args }) => {
      if (method === 'rpc_call') {
        return { ok: true, response_id: 'r1', total_bytes: bytes.byteLength }
      }
      const slice = bytes.subarray(args.offset, args.offset + args.length)
      return {
        ok: true,
        data_b64: bytesToB64(slice),
        eof: args.offset + args.length >= bytes.byteLength,
      }
    })
    const { commands } = createLuciRpcTransport(createEmbedHost())

    await expect(commands.invoke('clash_api_get_rules')).resolves.toEqual(value)

    const reads = ubus.calls.filter(
      (call) => call.method === 'rpc_response_read',
    )
    expect(reads.map((call) => call.args)).toEqual(
      [0, 1, 2].map((index) => ({
        response_id: 'r1',
        offset: index * 384 * 1024,
        length: Math.min(384 * 1024, bytes.byteLength - index * 384 * 1024),
      })),
    )
  })

  test.each([
    ['more bytes than the response holds', 'short', 4],
    ['no bytes before the end', '', 4],
  ])('rejects a response slice with %s', async (_name, data, total) => {
    installUbus(({ method }) =>
      method === 'rpc_call'
        ? { ok: true, response_id: 'r1', total_bytes: total }
        : { ok: true, data_b64: bytesToB64(encoder.encode(data)) },
    )
    const { commands } = createLuciRpcTransport(createEmbedHost())

    await expect(commands.invoke('clash_api_get_rules')).rejects.toThrow(
      /wrong size/,
    )
  })

  test('runs at most three ubus calls at once, in arrival order', async () => {
    const releases: (() => void)[] = []
    const started: string[] = []
    const ubus = installUbus(
      ({ args }) =>
        new Promise<Envelope>((resolve) => {
          started.push(args.method)
          releases.push(() => resolve(ok(args.method)))
        }),
    )
    const { commands } = createLuciRpcTransport(createEmbedHost())

    const results = Array.from({ length: 7 }, (_, index) =>
      commands.invoke(`command_${index}`),
    )
    await vi.waitFor(() => expect(started).toHaveLength(3))
    expect(ubus.peak()).toBe(3)

    for (let index = 0; index < 7; index++) {
      await vi.waitFor(() => expect(releases.length).toBeGreaterThan(index))
      releases[index]()
    }
    await expect(Promise.all(results)).resolves.toEqual(
      Array.from({ length: 7 }, (_, index) => `command_${index}`),
    )
    expect(ubus.peak()).toBe(3)
    expect(started).toEqual(
      Array.from({ length: 7 }, (_, index) => `command_${index}`),
    )
  })

  test('shares one in-flight get_clash_ws_snapshot between callers', async () => {
    let release: () => void = () => {}
    const ubus = installUbus(
      () =>
        new Promise<Envelope>((resolve) => {
          release = () => resolve(ok({ sequence: 1 }))
        }),
    )
    const { commands } = createLuciRpcTransport(createEmbedHost())

    const first = commands.invoke('get_clash_ws_snapshot')
    const second = commands.invoke('get_clash_ws_snapshot')
    await vi.waitFor(() => expect(ubus.fetchMock).toHaveBeenCalled())
    release()

    await expect(first).resolves.toEqual({ sequence: 1 })
    await expect(second).resolves.toEqual({ sequence: 1 })
    expect(ubus.fetchMock).toHaveBeenCalledOnce()

    // Once settled, the next poll is a new call.
    const third = commands.invoke('get_clash_ws_snapshot')
    await vi.waitFor(() => expect(ubus.fetchMock).toHaveBeenCalledTimes(2))
    release()
    await third
  })

  test.each([
    [
      'a JSON-RPC access denied error',
      { error: { code: -32002, message: 'x' } },
    ],
    ['ubus status 6', { result: [6] }],
  ])('maps %s to an unauthorized failure', async (_name, raw) => {
    const ubus = installUbus(() => ok(null))
    ubus.replyWith(() => raw as RawReply)
    const onUnauthorized = vi.fn()
    const { commands } = createLuciRpcTransport(createEmbedHost(), {
      onUnauthorized,
    })

    const failure = await failureOf(commands.invoke(query.name))

    expect(failure).toBeInstanceOf(RpcFailure)
    expect(failure.method).toBe(query.name)
    expect(failure.envelope).toEqual({
      kind: 'unauthorized',
      message: 'LuCI session expired',
    })
    expect(onUnauthorized).toHaveBeenCalledOnce()
  })

  test.each([
    ['ubus status 7', () => ({ result: [7] }) as RawReply],
    ['a timeout envelope', () => undefined],
  ])(
    'maps %s to an unknown-outcome timeout without retrying',
    async (_name, reply) => {
      vi.useFakeTimers()
      const ubus = installUbus(() => ({ ok: false, timeout: true }))
      ubus.replyWith(reply)
      const host = createEmbedHost()
      const { commands, events } = createLuciRpcTransport(host)
      const resync = vi.fn()
      events.listenResync(resync)

      const failure = await failureOf(commands.invoke(mutation.name, { id: 1 }))

      expect(failure).toBeInstanceOf(RpcFailure)
      expect(failure.envelope.kind).toBe('timeout')
      expect(failure.message).toContain('backend state may have changed')
      expect(ubus.fetchMock).toHaveBeenCalledOnce()
      await vi.advanceTimersByTimeAsync(150)
      expect(resync).toHaveBeenCalledOnce()
      expect(ubus.fetchMock).toHaveBeenCalledOnce()
      events.dispose()
    },
  )

  test('aborts a call that never answers and reports the unknown outcome', async () => {
    vi.useFakeTimers()
    vi.stubGlobal(
      'fetch',
      vi.fn(
        (_url: string, init: RequestInit) =>
          new Promise((_resolve, reject) => {
            init.signal?.addEventListener('abort', () =>
              reject(new DOMException('aborted', 'AbortError')),
            )
          }),
      ),
    )
    const { commands } = createLuciRpcTransport(createEmbedHost())

    const failure = failureOf(commands.invoke(mutation.name))
    await vi.advanceTimersByTimeAsync(45_000)

    expect((await failure).envelope.kind).toBe('timeout')
  })

  test('restores the reported RpcFailure from rpc_error_json', async () => {
    const envelope = {
      kind: 'application_error',
      message: 'profile is read only',
      code: 'read_only',
      retryable: false,
      operation_id: 'op-1',
      domain_error: { kind: 'profiles', error: 'read_only' },
    }
    installUbus(() => ({ ok: false, rpc_error_json: JSON.stringify(envelope) }))
    const { commands } = createLuciRpcTransport(createEmbedHost())

    const failure = await failureOf(commands.invoke(query.name))

    expect(failure).toBeInstanceOf(RpcFailure)
    expect(failure.envelope).toEqual(envelope)
    expect(failure.cause).toEqual(envelope.domain_error)
  })

  test('reports an unsupported command as an unsupported RpcFailure', async () => {
    installUbus(() => ({
      ok: false,
      rpc_error_json: JSON.stringify({
        kind: 'unsupported',
        message: 'not offered over LuCI',
      }),
    }))
    const { commands } = createLuciRpcTransport(createEmbedHost())

    const failure = await failureOf(commands.invoke('open_log_session'))

    expect(failure.envelope.kind).toBe('unsupported')
  })

  test('throws a transport_error as a plain Error', async () => {
    installUbus(() => ({ ok: false, transport_error: 'socket closed' }))
    const { commands } = createLuciRpcTransport(createEmbedHost())

    const failure = await failureOf(commands.invoke(query.name))

    expect(failure).not.toBeInstanceOf(RpcFailure)
    expect(failure.message).toBe('socket closed')
  })

  test('derives mutation methods from the generated bindings and local-only mutations', () => {
    const mutations = getMutationMethods()

    expect(mutations.has(mutation.name)).toBe(true)
    expect(mutations.has('stop_core')).toBe(true)
    expect(mutations.has(query.name)).toBe(false)
    expect(mutations.size).toBe(
      HTTP_COMMANDS.filter((command) => command.effect === 'mutation').length +
        1,
    )
  })

  test('resyncs once, 150 ms after the last successful mutation', async () => {
    vi.useFakeTimers()
    installUbus(() => ok(null))
    const { commands, events } = createLuciRpcTransport(createEmbedHost())
    const resync = vi.fn()
    events.listenResync(resync)

    await commands.invoke(query.name)
    await commands.invoke(mutation.name)
    await vi.advanceTimersByTimeAsync(100)
    await commands.invoke(mutation.name)
    await vi.advanceTimersByTimeAsync(149)
    expect(resync).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(resync).toHaveBeenCalledOnce()
    events.dispose()
  })

  test('does not resync after a failed mutation or a query', async () => {
    vi.useFakeTimers()
    const ubus = installUbus(() => ok(null))
    const { commands, events } = createLuciRpcTransport(createEmbedHost())
    const resync = vi.fn()
    events.listenResync(resync)

    await commands.invoke(query.name)
    ubus.replyWith(() => ({ result: [0, { ok: false, transport_error: 'x' }] }))
    await commands.invoke(mutation.name).catch(() => {})
    await vi.advanceTimersByTimeAsync(1000)

    expect(resync).not.toHaveBeenCalled()
    events.dispose()
  })

  test('shares a failed handshake with no caller and retries it later', async () => {
    installUbus(() => ok('fine'))
    const host = createEmbedHost()
    host.waitForSession
      .mockRejectedValueOnce(new Error('no host'))
      .mockResolvedValue({ sid: SID })
    const { commands } = createLuciRpcTransport(host)

    await expect(commands.invoke(query.name)).rejects.toThrow('no host')
    await expect(commands.invoke(query.name)).resolves.toBe('fine')
  })
})

describe('LuciEventTransport', () => {
  const snapshot = (sequence: number) => ({ sequence, state: 'connected' })

  test('polls the snapshot every 2 s while visible and dispatches resets by sequence', async () => {
    vi.useFakeTimers()
    let sequence = 1
    const ubus = installUbus(({ args }) =>
      args.method === 'get_clash_ws_snapshot'
        ? ok(snapshot(sequence))
        : ok(null),
    )
    const { events } = createLuciRpcTransport(createEmbedHost())
    const received: RpcEvent<unknown>[] = []
    const stop = await events.listen('clash-ws-event', (event) =>
      received.push(event),
    )

    await vi.advanceTimersByTimeAsync(1999)
    expect(ubus.fetchMock).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(received).toEqual([
      {
        event: 'clash-ws-event',
        id: 0,
        payload: {
          sequence: 1,
          update: { kind: 'reset', data: snapshot(1) },
        },
      },
    ])

    // The same sequence is not dispatched again.
    await vi.advanceTimersByTimeAsync(2000)
    expect(ubus.fetchMock).toHaveBeenCalledTimes(2)
    expect(received).toHaveLength(1)

    sequence = 2
    await vi.advanceTimersByTimeAsync(2000)
    expect(received).toHaveLength(2)
    expect((received[1].payload as { sequence: number }).sequence).toBe(2)

    stop()
    await vi.advanceTimersByTimeAsync(10_000)
    expect(ubus.fetchMock).toHaveBeenCalledTimes(3)
    events.dispose()
  })

  test('does not poll for listeners of other events', async () => {
    vi.useFakeTimers()
    const ubus = installUbus(() => ok(null))
    const { events } = createLuciRpcTransport(createEmbedHost())
    await events.listen('configuration-status-changed', () => {})

    await vi.advanceTimersByTimeAsync(10_000)

    expect(ubus.fetchMock).not.toHaveBeenCalled()
    events.dispose()
  })

  test('pauses every timer while hidden and resyncs when visible again', async () => {
    vi.useFakeTimers()
    const document = installDocument()
    const ubus = installUbus(() => ok(snapshot(1)))
    const { events } = createLuciRpcTransport(createEmbedHost())
    const resync = vi.fn()
    events.listenResync(resync)
    await events.listen('clash-ws-event', () => {})

    document.setVisibility('hidden')
    await vi.advanceTimersByTimeAsync(60_000)
    expect(resync).not.toHaveBeenCalled()
    expect(ubus.fetchMock).not.toHaveBeenCalled()

    document.setVisibility('visible')
    expect(resync).toHaveBeenCalledOnce()
    await vi.advanceTimersByTimeAsync(2000)
    expect(ubus.fetchMock).toHaveBeenCalledOnce()
    events.dispose()
  })

  test('resyncs every 12 s only while visible and someone listens', async () => {
    vi.useFakeTimers()
    installUbus(() => ok(null))
    const { events } = createLuciRpcTransport(createEmbedHost())
    await vi.advanceTimersByTimeAsync(60_000)
    const resync = vi.fn()

    const stop = events.listenResync(resync)
    await vi.advanceTimersByTimeAsync(11_999)
    expect(resync).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(resync).toHaveBeenCalledOnce()
    await vi.advanceTimersByTimeAsync(12_000)
    expect(resync).toHaveBeenCalledTimes(2)

    stop()
    await vi.advanceTimersByTimeAsync(60_000)
    expect(resync).toHaveBeenCalledTimes(2)
    events.dispose()
  })

  test('dispose clears timers and the visibility listener', async () => {
    vi.useFakeTimers()
    const document = installDocument()
    const ubus = installUbus(() => ok(snapshot(1)))
    const { events } = createLuciRpcTransport(createEmbedHost())
    const resync = vi.fn()
    events.listenResync(resync)
    await events.listen('clash-ws-event', () => {})
    expect(document.listeners.size).toBe(1)

    events.dispose()

    expect(document.listeners.size).toBe(0)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(resync).not.toHaveBeenCalled()
    expect(ubus.fetchMock).not.toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(0)
    await expect(events.listen('x', () => {})).resolves.toBeTypeOf('function')
  })

  test('once delivers one event; emit is unavailable', async () => {
    vi.useFakeTimers()
    installUbus(() => ok(snapshot(1)))
    const { events } = createLuciRpcTransport(createEmbedHost())
    const callback = vi.fn()
    await events.once('clash-ws-event', callback)

    await vi.advanceTimersByTimeAsync(2000)

    expect(callback).toHaveBeenCalledOnce()
    await expect(events.emit('anything', null)).rejects.toThrow(/not available/)
    events.dispose()
  })
})
