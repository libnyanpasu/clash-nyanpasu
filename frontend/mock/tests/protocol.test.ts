import { describe, expect, it, vi } from 'vitest'
import {
  createDemoBridgeClient,
  DEMO_BRIDGE_CHANNEL,
  DEMO_BRIDGE_VERSION,
  serveDemoBridge,
} from '../src/protocol'

function createFakePeer() {
  const listeners = new Set<(event: MessageEvent) => void>()
  const host = {
    addEventListener(_type: 'message', fn: (event: MessageEvent) => void) {
      listeners.add(fn)
    },
    removeEventListener(_type: 'message', fn: (event: MessageEvent) => void) {
      listeners.delete(fn)
    },
  }
  const deliverFrom = (
    senderTarget: { postMessage: (msg: unknown, targetOrigin: string) => void },
    senderOrigin: string,
    data: unknown,
  ) => {
    const event = new MessageEvent('message', {
      data,
      origin: senderOrigin,
    })
    Object.defineProperty(event, 'source', { value: senderTarget })
    for (const listener of Array.from(listeners)) listener(event)
  }
  return { host, deliverFrom }
}

describe('demo postMessage bridge protocol', () => {
  it('announces capabilities on ready and round-trips allowed calls', async () => {
    const origin = 'https://nyanpasu.org'
    const studio = createFakePeer()
    const demo = createFakePeer()

    const studioWindow = {
      postMessage(msg: unknown) {
        studio.deliverFrom(demoWindow, origin, msg)
      },
    }
    const demoWindow = {
      postMessage(msg: unknown) {
        demo.deliverFrom(studioWindow, origin, msg)
      },
    }

    const appliedCss: string[] = []
    const api = {
      theme: {
        setCss: async (css: string) => {
          appliedCss.push(css)
          return 'ok'
        },
      },
      router: {
        navigate: vi.fn(),
      },
    }

    const client = createDemoBridgeClient(
      studio.host as unknown as Window,
      () => demoWindow,
      origin,
    )
    const readyCaps: string[][] = []
    client.onReady((caps) => readyCaps.push([...caps]))

    const stopServer = serveDemoBridge(api, {
      host: demo.host as unknown as Window,
      parent: studioWindow,
      allowedOrigins: [origin],
    })

    expect(readyCaps).toEqual([['theme.setCss', 'router.navigate']])
    expect(client.hasCapability('theme.setCss')).toBe(true)
    expect(client.hasCapability('mock.missing')).toBe(false)

    await expect(client.call('theme.setCss', 'body {}')).resolves.toBe('ok')
    expect(appliedCss).toEqual(['body {}'])

    await expect(client.call('mock.missing')).rejects.toThrow(
      /unknown demo operation/,
    )

    stopServer()
    client.dispose()
  })

  it('ignores messages from untrusted origins, null opaque origins, or mismatched window sources', async () => {
    const origin = 'https://nyanpasu.org'
    const studio = createFakePeer()
    const demo = createFakePeer()

    const studioWindow = { postMessage: vi.fn() }
    const demoWindow = { postMessage: vi.fn() }
    const intruderWindow = { postMessage: vi.fn() }

    const setCss = vi.fn()
    const stopServer = serveDemoBridge(
      { theme: { setCss } },
      {
        host: demo.host as unknown as Window,
        parent: studioWindow,
        allowedOrigins: [origin],
      },
    )
    const client = createDemoBridgeClient(
      studio.host as unknown as Window,
      () => demoWindow,
      origin,
    )
    const onReady = vi.fn()
    client.onReady(onReady)

    // Wrong source window (e.g. sibling tab on same origin)
    demo.deliverFrom(intruderWindow, origin, {
      channel: DEMO_BRIDGE_CHANNEL,
      type: 'call',
      id: 1,
      path: 'theme.setCss',
      args: ['p {}'],
    })
    // Wrong origin
    demo.deliverFrom(studioWindow, 'https://evil.example', {
      channel: DEMO_BRIDGE_CHANNEL,
      type: 'call',
      id: 2,
      path: 'theme.setCss',
      args: ['p {}'],
    })
    // Opaque "null" origin
    demo.deliverFrom(studioWindow, 'null', {
      channel: DEMO_BRIDGE_CHANNEL,
      type: 'call',
      id: 3,
      path: 'theme.setCss',
      args: ['p {}'],
    })
    expect(setCss).not.toHaveBeenCalled()

    // Studio ignores ready from a stale unloading iframe
    studio.deliverFrom(intruderWindow, origin, {
      channel: DEMO_BRIDGE_CHANNEL,
      type: 'ready',
      version: DEMO_BRIDGE_VERSION,
      capabilities: [],
    })
    expect(onReady).not.toHaveBeenCalled()

    stopServer()
    client.dispose()
  })

  it('rejects stale in-flight pending calls when the preview iframe reloads', async () => {
    const origin = 'https://nyanpasu.org'
    const studio = createFakePeer()
    const demoWindow = { postMessage: vi.fn() }

    const client = createDemoBridgeClient(
      studio.host as unknown as Window,
      () => demoWindow,
      origin,
    )

    const pendingCall = client.call('theme.setCss', 'a {}')
    studio.deliverFrom(demoWindow, origin, {
      channel: DEMO_BRIDGE_CHANNEL,
      type: 'ready',
      version: DEMO_BRIDGE_VERSION,
      capabilities: ['theme.setCss'],
    })

    await expect(pendingCall).rejects.toThrow(/reloaded/)
    client.dispose()
  })
})
