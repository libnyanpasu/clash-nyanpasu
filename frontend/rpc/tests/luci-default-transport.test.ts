import { afterEach, expect, it, vi } from 'vitest'
import type { EmbedHostAdapter, RuntimeInfo } from '@nyanpasu/platform'
import { createDefaultRpcTransport } from '../src'

const host = vi.hoisted(() => ({
  adapter: null as EmbedHostAdapter | null,
}))
vi.mock('@nyanpasu/platform', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@nyanpasu/platform')>()),
  createEmbedHostAdapter: () => host.adapter,
}))

const luci = {
  bridge: 'luci',
  platform: { surface: 'browser', clientOs: 'linux' },
} as RuntimeInfo

afterEach(() => {
  host.adapter = null
  vi.unstubAllGlobals()
})

it('wires the LuCI bridge to ubus commands and no icon route', async () => {
  host.adapter = {
    capabilities: {
      close: true,
      minimize: false,
      maximize: false,
      alwaysOnTop: false,
    },
    waitForSession: vi.fn(async () => ({ sid: 'sid-1' })),
    notifyMounted: vi.fn(),
    close: vi.fn(),
    notifySessionExpired: vi.fn(),
  }
  const fetchMock = vi.fn(async () => ({
    ok: true,
    status: 200,
    json: async () => ({
      result: [0, { ok: true, result_json: '{"protocol":1}' }],
    }),
  }))
  vi.stubGlobal('fetch', fetchMock)

  const transport = createDefaultRpcTransport(luci)

  await expect(transport.commands.invoke('rpc_describe')).resolves.toEqual({
    protocol: 1,
  })
  expect(fetchMock).toHaveBeenCalledWith('/ubus', expect.any(Object))
  expect(
    transport.icons.url({ kind: 'cached', url: 'https://icons.example/a' }),
  ).toBeUndefined()
  transport.events.dispose()
})

it('reports the missing embed host instead of falling back to HTTP', () => {
  expect(() => createDefaultRpcTransport(luci)).toThrow(/embed host/)
})
