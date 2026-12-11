import { readFileSync } from 'node:fs'
import path from 'node:path'
import { compileFunction } from 'node:vm'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import {
  createEmbedHostAdapter,
  LUCI_HOST_MESSAGE_TYPES,
  LUCI_HOST_PROTOCOL_VERSION,
  LUCI_HOST_QUERY,
} from '@nyanpasu/platform'

/**
 * The LuCI host (`openwrt/luci-app-nyanpasu`, plain ES5 LuCI JavaScript) and
 * the app (`@nyanpasu/platform`) share one `postMessage` contract with no
 * common code. These tests run the real host script against the real app
 * adapter over a fake pair of windows, so a change to either side that breaks
 * the contract fails here.
 */

const ORIGIN = 'https://router.lan'
const SESSION_ID = 'luci-session-id'
const LUCI_RESOURCES = path.resolve(
  import.meta.dirname,
  '../../../openwrt/luci-app-nyanpasu/htdocs/luci-static/resources',
)

type Listener = (event: unknown) => void

type FakeElement = {
  tag: string
  style: Record<string, string>
  parentNode: FakeElement | null
  children: FakeElement[]
  src?: string
  contentWindow?: FakeAppWindow
  click: () => void
  addEventListener: (type: string, listener: Listener) => void
  appendChild: (child: FakeElement) => void
  removeChild: (child: FakeElement) => void
}

type FakeHostWindow = {
  location: { origin: string }
  crypto: Crypto
  listeners: Set<Listener>
  addEventListener: (type: string, listener: Listener) => void
  removeEventListener: (type: string, listener: Listener) => void
  postMessage: (data: unknown, targetOrigin: string) => void
}

type FakeAppWindow = {
  location: { origin: string; search: string }
  parent: FakeHostWindow
  listeners: Set<Listener>
  addEventListener: (type: string, listener: Listener) => void
  removeEventListener: (type: string, listener: Listener) => void
  postMessage: (data: unknown, targetOrigin: string) => void
}

type Embed = {
  PROTOCOL_VERSION: number
  MESSAGE_TYPES: Record<string, string>
  APP_PATH: string
  ESCAPE_DELAY_MS: number
  createNonce: () => string
  open: (options: {
    sessionId: string
    closeLabel: string
    onClose: () => void
    onSessionExpired: () => void
  }) => { close: () => void }
}

function parseStyle(style: unknown): Record<string, string> {
  if (typeof style !== 'string') return {}
  return Object.fromEntries(
    style
      .split(';')
      .filter(Boolean)
      .map((declaration) => {
        const colon = declaration.indexOf(':')
        return [declaration.slice(0, colon), declaration.slice(colon + 1)]
      }),
  )
}

/** A host page and the app frame it embeds, wired through `postMessage`. */
function createFrames() {
  const body = {
    style: { overflow: 'auto' } as Record<string, string>,
    children: [] as FakeElement[],
    appendChild(child: FakeElement) {
      child.parentNode = body as unknown as FakeElement
      body.children.push(child)
    },
    removeChild(child: FakeElement) {
      body.children = body.children.filter((item) => item !== child)
      child.parentNode = null
    },
  }

  const host: FakeHostWindow = {
    location: { origin: ORIGIN },
    crypto: globalThis.crypto,
    listeners: new Set(),
    addEventListener: (_type, listener) => host.listeners.add(listener),
    removeEventListener: (_type, listener) => host.listeners.delete(listener),
    // The app posts to its parent: deliver it to the host with the app as source.
    postMessage: (data, targetOrigin) => {
      expect(targetOrigin).toBe(ORIGIN)
      host.listeners.forEach((listener) =>
        listener({ source: app, origin: ORIGIN, data }),
      )
    },
  }
  const app: FakeAppWindow = {
    location: { origin: ORIGIN, search: '' },
    parent: host,
    listeners: new Set(),
    addEventListener: (_type, listener) => app.listeners.add(listener),
    removeEventListener: (_type, listener) => app.listeners.delete(listener),
    // The host posts to the iframe window: deliver it to the app with the host as source.
    postMessage: (data, targetOrigin) => {
      expect(targetOrigin).toBe(ORIGIN)
      app.listeners.forEach((listener) =>
        listener({ source: host, origin: ORIGIN, data }),
      )
    },
  }

  // LuCI's `E()`: builds an element from a tag, attributes and children.
  const E = (
    tag: string,
    attributes: Record<string, unknown> = {},
    children: FakeElement[] | string = [],
  ): FakeElement => {
    const element: FakeElement = {
      tag,
      style: parseStyle(attributes.style),
      parentNode: null,
      children: Array.isArray(children) ? children : [],
      contentWindow: tag === 'iframe' ? app : undefined,
      click: () => (attributes.click as (() => void) | undefined)?.(),
      addEventListener: () => {},
      appendChild: (child) => element.children.push(child),
      removeChild: (child) => {
        element.children = element.children.filter((item) => item !== child)
        child.parentNode = null
      },
    }
    element.children.forEach((child) => (child.parentNode = element))
    return element
  }

  return { host, app, body, E }
}

function loadEmbed(frames: ReturnType<typeof createFrames>): Embed {
  const source = readFileSync(
    path.join(LUCI_RESOURCES, 'nyanpasu/embed.js'),
    'utf8',
  )
  // LuCI wraps a view module's body in a function receiving `baseclass`.
  const baseclass = { extend: (prototype: object) => prototype }
  const load = compileFunction(source, ['baseclass', 'window', 'document', 'E'])
  return load(baseclass, frames.host, { body: frames.body }, frames.E) as Embed
}

/** Opens the dialog, points the app window at the document URL, returns both ends. */
function openDialog() {
  const frames = createFrames()
  const embed = loadEmbed(frames)
  const onClose = vi.fn()
  const onSessionExpired = vi.fn()
  const dialog = embed.open({
    sessionId: SESSION_ID,
    closeLabel: 'Close',
    onClose,
    onSessionExpired,
  })

  const overlay = frames.body.children[0]
  const [iframe, escapeButton] = overlay.children
  frames.app.location.search = `?${iframe.src!.split('?')[1]}`
  vi.stubGlobal('window', frames.app)
  const adapter = createEmbedHostAdapter('luci')!

  return {
    ...frames,
    embed,
    dialog,
    overlay,
    iframe,
    escapeButton,
    adapter,
    onClose,
    onSessionExpired,
  }
}

beforeEach(() => vi.useFakeTimers())
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('the host and app agree on the contract', () => {
  test('message types and protocol version are the app’s', () => {
    const embed = loadEmbed(createFrames())
    expect(embed.MESSAGE_TYPES).toEqual(LUCI_HOST_MESSAGE_TYPES)
    expect(embed.PROTOCOL_VERSION).toBe(LUCI_HOST_PROTOCOL_VERSION)
  })

  test('the dialog URL carries the host flag and a 128-bit hex nonce', () => {
    const { iframe, embed } = openDialog()
    const url = new URL(iframe.src!, ORIGIN)
    expect(url.pathname).toBe(embed.APP_PATH)
    expect(embed.APP_PATH).toBe('/cgi-bin/luci/admin/services/nyanpasu/app')
    expect(url.searchParams.get(LUCI_HOST_QUERY.host)).toBe(
      LUCI_HOST_QUERY.hostValue,
    )
    expect(url.searchParams.get(LUCI_HOST_QUERY.nonce)).toMatch(
      /^[0-9a-f]{32}$/,
    )
  })

  test('every dialog gets a fresh nonce', () => {
    const embed = loadEmbed(createFrames())
    expect(embed.createNonce()).not.toBe(embed.createNonce())
  })

  test('the handshake hands the app the LuCI session id', async () => {
    const { adapter } = openDialog()
    await expect(adapter.waitForSession()).resolves.toEqual({
      sid: SESSION_ID,
    })
  })
})

describe('the escape button', () => {
  test('stays hidden once the app reports it mounted', async () => {
    const { adapter, escapeButton, onClose, body, overlay } = openDialog()
    expect(escapeButton.style.display).toBe('none')
    await adapter.waitForSession()
    adapter.notifyMounted()
    vi.advanceTimersByTime(60_000)
    expect(escapeButton.style.display).toBe('none')
    expect(body.children).toContain(overlay)
    expect(onClose).not.toHaveBeenCalled()
  })

  test('appears after 8 seconds without the app mounting, and never closes the dialog', () => {
    const { embed, escapeButton, onClose, onSessionExpired, body, overlay } =
      openDialog()
    expect(embed.ESCAPE_DELAY_MS).toBe(8000)
    vi.advanceTimersByTime(7999)
    expect(escapeButton.style.display).toBe('none')
    vi.advanceTimersByTime(1)
    expect(escapeButton.style.display).toBe('block')
    vi.advanceTimersByTime(10 * 60_000)
    expect(body.children).toContain(overlay)
    expect(body.style.overflow).toBe('hidden')
    expect(onClose).not.toHaveBeenCalled()
    expect(onSessionExpired).not.toHaveBeenCalled()
  })

  test('closes the dialog when pressed', () => {
    const { escapeButton, onClose, body, overlay } = openDialog()
    vi.advanceTimersByTime(8000)
    escapeButton.click()
    expect(body.children).not.toContain(overlay)
    expect(onClose).toHaveBeenCalledTimes(1)
  })
})

describe('closing', () => {
  test('the app closing the dialog tears everything down once', async () => {
    const { adapter, body, overlay, iframe, host, onClose } = openDialog()
    expect(body.style.overflow).toBe('hidden')
    await adapter.waitForSession()
    adapter.close()
    expect(body.children).not.toContain(overlay)
    expect(iframe.src).toBe('about:blank')
    expect(body.style.overflow).toBe('auto')
    expect(host.listeners.size).toBe(0)
    expect(onClose).toHaveBeenCalledTimes(1)
    adapter.close()
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  test('an expired session closes the dialog and reports the expiry', async () => {
    const { adapter, body, overlay, onClose, onSessionExpired } = openDialog()
    await adapter.waitForSession()
    adapter.notifySessionExpired()
    expect(body.children).not.toContain(overlay)
    expect(body.style.overflow).toBe('auto')
    expect(onSessionExpired).toHaveBeenCalledTimes(1)
    expect(onClose).not.toHaveBeenCalled()
  })

  test('the host can close the dialog itself', () => {
    const { dialog, body, overlay, onClose } = openDialog()
    dialog.close()
    expect(body.children).not.toContain(overlay)
    expect(onClose).toHaveBeenCalledTimes(1)
  })
})

describe('the host ignores messages that do not match the dialog', () => {
  type Overrides = Partial<{
    source: unknown
    origin: string
    data: unknown
  }>

  function setup() {
    const dialog = openDialog()
    const replies = vi.spyOn(dialog.app, 'postMessage')
    const nonce = new URL(dialog.iframe.src!, ORIGIN).searchParams.get('nonce')
    const send = (type: string, overrides: Overrides = {}) => {
      const message = {
        type,
        version: LUCI_HOST_PROTOCOL_VERSION,
        nonce,
      }
      const event = {
        source: dialog.app,
        origin: ORIGIN,
        data: message,
        ...overrides,
      }
      dialog.host.listeners.forEach((listener) => listener(event))
    }
    return { ...dialog, replies, send }
  }

  const mismatches: [string, Overrides][] = [
    ['another window', { source: {} }],
    ['another origin', { origin: 'https://evil.example' }],
    ['no data', { data: null }],
    ['a string', { data: 'nyanpasu:close' }],
    [
      'another protocol version',
      {
        data: {
          type: LUCI_HOST_MESSAGE_TYPES.close,
          version: LUCI_HOST_PROTOCOL_VERSION + 1,
          nonce: 'x',
        },
      },
    ],
    [
      'another nonce',
      {
        data: {
          type: LUCI_HOST_MESSAGE_TYPES.close,
          version: LUCI_HOST_PROTOCOL_VERSION,
          nonce: '0'.repeat(32),
        },
      },
    ],
    [
      'no nonce',
      {
        data: {
          type: LUCI_HOST_MESSAGE_TYPES.close,
          version: LUCI_HOST_PROTOCOL_VERSION,
        },
      },
    ],
  ]

  test.each(mismatches)('%s', (_name, overrides) => {
    const { send, replies, body, overlay, onClose, onSessionExpired } = setup()
    send(LUCI_HOST_MESSAGE_TYPES.hello, overrides)
    send(LUCI_HOST_MESSAGE_TYPES.close, overrides)
    send(LUCI_HOST_MESSAGE_TYPES.sessionExpired, overrides)
    expect(replies).not.toHaveBeenCalled()
    expect(body.children).toContain(overlay)
    expect(onClose).not.toHaveBeenCalled()
    expect(onSessionExpired).not.toHaveBeenCalled()
  })

  test('an unknown type from the right frame changes nothing', () => {
    const { send, replies, body, overlay } = setup()
    send('nyanpasu:other')
    expect(replies).not.toHaveBeenCalled()
    expect(body.children).toContain(overlay)
  })

  test('a matching hello is answered with init, the nonce and the sid', () => {
    const { send, replies, iframe } = setup()
    send(LUCI_HOST_MESSAGE_TYPES.hello)
    expect(replies).toHaveBeenCalledExactlyOnceWith(
      {
        type: LUCI_HOST_MESSAGE_TYPES.init,
        version: LUCI_HOST_PROTOCOL_VERSION,
        nonce: new URL(iframe.src!, ORIGIN).searchParams.get('nonce'),
        sid: SESSION_ID,
      },
      ORIGIN,
    )
  })
})

describe('the Overview page wires the dialog to the contract', () => {
  const overview = readFileSync(
    path.join(LUCI_RESOURCES, 'view/nyanpasu/overview.js'),
    'utf8',
  )

  test('hands the dialog the LuCI session and does not speak the protocol itself', () => {
    expect(overview).toContain("'require nyanpasu.embed as embed'")
    expect(overview).toContain('sessionId: L.env.sessionid')
    expect(overview).not.toMatch(/nyanpasu:|postMessage/)
  })

  test('offers the app only to sessions with write access, over HTTPS or by opt-in', () => {
    const readOnlyReturn = overview.indexOf('if (!canWrite) {')
    const openButton = overview.indexOf("_('Open Clash Nyanpasu')")
    expect(readOnlyReturn).toBeGreaterThan(0)
    expect(openButton).toBeGreaterThan(readOnlyReturn)
    for (const condition of [
      '!svc.running',
      'svc.webui_present === false',
      '!isHttpsLuci && !allowInsecureHttpEmbed',
    ]) {
      expect(overview).toContain(condition)
    }
    expect(overview).toContain(
      "uci.get('nyanpasu', 'main', 'allow_insecure_http_embed') === '1'",
    )
  })

  test('keeps the enable switch, emergency cleanup and the collapsed legacy card', () => {
    expect(overview).toContain("uci.set('nyanpasu', 'main', 'enabled'")
    expect(overview).toContain('nrpc.netCleanup()')
    expect(overview).toContain("E(\n        'details'")
    expect(overview).toContain("open: remote && remote.enabled ? 'open' : null")
  })
})
