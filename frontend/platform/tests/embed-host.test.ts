import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import {
  createEmbedHostAdapter,
  createWindowAdapter,
  detectRuntime,
  isStandaloneLuciDirectOpen,
  LUCI_HOST_MESSAGE_TYPES,
  LUCI_HOST_PROTOCOL_VERSION,
  SHELL_SURFACE_GLOBAL,
} from '../src/index.ts'

const mocks = vi.hoisted(() => ({ isTauri: vi.fn(() => false) }))
vi.mock('@tauri-apps/api/core', () => ({ isTauri: mocks.isTauri }))
vi.mock('@tauri-apps/api/webviewWindow', () => ({
  getCurrentWebviewWindow: vi.fn(),
}))

const ORIGIN = 'https://router.lan'
const NONCE = '0123456789abcdef0123456789abcdef'

type Listener = (event: Partial<MessageEvent>) => void

function installWindow(options: { search: string; framed: boolean }) {
  const listeners = new Set<Listener>()
  const parent = { postMessage: vi.fn() }
  const fake: Record<string, unknown> = {
    location: { origin: ORIGIN, search: options.search },
    navigator: { userAgent: 'X11; Linux x86_64' },
    addEventListener: (_type: string, listener: Listener) =>
      listeners.add(listener),
    removeEventListener: (_type: string, listener: Listener) =>
      listeners.delete(listener),
  }
  fake.parent = options.framed ? parent : fake
  vi.stubGlobal('window', fake)

  return {
    parent,
    listeners,
    /** Delivers a message as the browser would. */
    deliver: (event: Partial<MessageEvent>) =>
      listeners.forEach((listener) => listener(event)),
    init: (overrides: Record<string, unknown> = {}) => ({
      origin: ORIGIN,
      source: parent as unknown as MessageEventSource,
      data: {
        type: LUCI_HOST_MESSAGE_TYPES.init,
        version: LUCI_HOST_PROTOCOL_VERSION,
        nonce: NONCE,
        sid: 'session-1',
        ...overrides,
      },
    }),
  }
}

beforeEach(() => mocks.isTauri.mockReturnValue(false))
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('LuCI runtime detection', () => {
  test('detects the luci bridge only for a framed document with host=luci', () => {
    installWindow({ search: `?host=luci&nonce=${NONCE}`, framed: true })

    expect(detectRuntime()).toEqual({
      platform: { surface: 'browser', clientOs: 'linux' },
      bridge: 'luci',
    })
    expect(isStandaloneLuciDirectOpen()).toBe(false)
  })

  test('keeps the none bridge for an ordinary browser tab', () => {
    installWindow({ search: '', framed: false })

    expect(detectRuntime().bridge).toBe('none')
    expect(isStandaloneLuciDirectOpen()).toBe(false)
  })

  test('treats a framed document without host=luci as an ordinary browser', () => {
    installWindow({ search: '?host=other', framed: true })

    expect(detectRuntime().bridge).toBe('none')
  })

  test('reports a top-level document with host=luci as a direct open', () => {
    installWindow({ search: `?host=luci&nonce=${NONCE}`, framed: false })

    expect(detectRuntime().bridge).toBe('none')
    expect(isStandaloneLuciDirectOpen()).toBe(true)
  })

  test('never throws when the parent cannot be read', () => {
    installWindow({ search: '?host=luci', framed: true })
    const window = globalThis.window as unknown as Record<string, unknown>
    Object.defineProperty(window, 'parent', {
      get: () => {
        throw new DOMException('blocked', 'SecurityError')
      },
    })

    expect(detectRuntime().bridge).toBe('none')
    expect(isStandaloneLuciDirectOpen()).toBe(false)
  })

  test('does not take the luci bridge when running in Tauri', () => {
    mocks.isTauri.mockReturnValue(true)
    installWindow({ search: '?host=luci', framed: true })

    expect(detectRuntime().bridge).toBe('tauri')
  })

  test('takes the mobile surface only when the Tauri shell declares it', () => {
    mocks.isTauri.mockReturnValue(true)
    installWindow({ search: '', framed: false })
    expect(detectRuntime().platform.surface).toBe('desktop')

    vi.stubGlobal('window', { ...window, [SHELL_SURFACE_GLOBAL]: 'mobile' })
    expect(detectRuntime().platform.surface).toBe('mobile')
  })

  test('leaves the window adapter unavailable in the luci bridge', () => {
    installWindow({ search: `?host=luci&nonce=${NONCE}`, framed: true })

    expect(createWindowAdapter('luci')).toBeNull()
  })
})

describe('EmbedHostAdapter', () => {
  test('exists only for the luci bridge', () => {
    installWindow({ search: `?host=luci&nonce=${NONCE}`, framed: true })

    expect(createEmbedHostAdapter('none')).toBeNull()
    expect(createEmbedHostAdapter('tauri')).toBeNull()
    expect(createEmbedHostAdapter('luci')?.capabilities).toEqual({
      close: true,
      minimize: false,
      maximize: false,
      alwaysOnTop: false,
    })
  })

  test('completes the hello and init handshake and shares it between callers', async () => {
    const host = installWindow({
      search: `?host=luci&nonce=${NONCE}`,
      framed: true,
    })
    const adapter = createEmbedHostAdapter('luci')!

    const first = adapter.waitForSession()
    const second = adapter.waitForSession()

    expect(host.parent.postMessage).toHaveBeenCalledOnce()
    expect(host.parent.postMessage).toHaveBeenCalledWith(
      {
        type: 'nyanpasu:hello',
        version: LUCI_HOST_PROTOCOL_VERSION,
        nonce: NONCE,
      },
      ORIGIN,
    )

    host.deliver(host.init())

    await expect(first).resolves.toEqual({ sid: 'session-1' })
    await expect(second).resolves.toEqual({ sid: 'session-1' })
    // The cached session answers later callers without another handshake.
    await expect(adapter.waitForSession()).resolves.toEqual({
      sid: 'session-1',
    })
    expect(host.parent.postMessage).toHaveBeenCalledOnce()
    expect(host.listeners.size).toBe(0)
  })

  test.each([
    { name: 'another origin', event: { origin: 'https://evil.example' } },
    { name: 'another source', event: { source: {} as MessageEventSource } },
    { name: 'another nonce', data: { nonce: 'ffff' } },
    { name: 'another version', data: { version: 2 } },
    { name: 'another message type', data: { type: 'nyanpasu:hello' } },
    { name: 'an empty session', data: { sid: '' } },
    { name: 'a non-string session', data: { sid: 7 } },
  ])('ignores an init from $name', async ({ event, data }) => {
    const host = installWindow({
      search: `?host=luci&nonce=${NONCE}`,
      framed: true,
    })
    const adapter = createEmbedHostAdapter('luci')!
    const session = adapter.waitForSession()
    const settled = vi.fn()
    session.then(settled)

    host.deliver({ ...host.init(data), ...event })
    await Promise.resolve()
    expect(settled).not.toHaveBeenCalled()

    host.deliver(host.init())
    await expect(session).resolves.toEqual({ sid: 'session-1' })
  })

  test('ignores a non-object message', async () => {
    const host = installWindow({
      search: `?host=luci&nonce=${NONCE}`,
      framed: true,
    })
    const adapter = createEmbedHostAdapter('luci')!
    const session = adapter.waitForSession()

    host.deliver({ origin: ORIGIN, source: host.parent as never, data: null })
    host.deliver({ origin: ORIGIN, source: host.parent as never, data: 'x' })
    host.deliver(host.init())

    await expect(session).resolves.toEqual({ sid: 'session-1' })
  })

  test('fails the handshake on timeout and lets a later caller retry', async () => {
    vi.useFakeTimers()
    const host = installWindow({
      search: `?host=luci&nonce=${NONCE}`,
      framed: true,
    })
    const adapter = createEmbedHostAdapter('luci')!

    const failed = adapter.waitForSession()
    const assertion = expect(failed).rejects.toThrow('did not answer')
    await vi.advanceTimersByTimeAsync(10_000)
    await assertion
    expect(host.listeners.size).toBe(0)

    const retry = adapter.waitForSession()
    expect(host.parent.postMessage).toHaveBeenCalledTimes(2)
    host.deliver(host.init())
    await expect(retry).resolves.toEqual({ sid: 'session-1' })
  })

  test('rejects the handshake when the document has no nonce', async () => {
    const host = installWindow({ search: '?host=luci', framed: true })
    const adapter = createEmbedHostAdapter('luci')!

    await expect(adapter.waitForSession()).rejects.toThrow('nonce')
    expect(host.parent.postMessage).not.toHaveBeenCalled()
  })

  test('posts mounted, close and sessionExpired with the nonce to the parent origin', () => {
    const host = installWindow({
      search: `?host=luci&nonce=${NONCE}`,
      framed: true,
    })
    const adapter = createEmbedHostAdapter('luci')!

    adapter.notifyMounted()
    adapter.close()
    adapter.notifySessionExpired()

    expect(host.parent.postMessage.mock.calls).toEqual(
      ['mounted', 'close', 'sessionExpired'].map((type) => [
        {
          type: `nyanpasu:${type}`,
          version: LUCI_HOST_PROTOCOL_VERSION,
          nonce: NONCE,
        },
        ORIGIN,
      ]),
    )
  })
})
