import '@/assets/styles/index.css'
import '@/assets/styles/tailwind.css'
import '@nyanpasu/theme/styles/theme.css'
import { useState } from 'react'
import { expect, test, vi } from 'vitest'
import { render } from 'vitest-browser-react'
import { TransparentProxyButton as WidgetTransparentProxyButton } from '@/components/settings/system-proxy'
import { m } from '@/paraglide/messages'
import CaptureTileGrid from '../src/pages/(main)/main/settings/system/proxy/_modules/capture-tile-grid'
import SystemProxyTile from '../src/pages/(main)/main/settings/system/proxy/_modules/system-proxy-tile'
import TransparentProxyTile from '../src/pages/(main)/main/settings/system/proxy/_modules/transparent-proxy-tile'
import TunModeTile from '../src/pages/(main)/main/settings/system/proxy/_modules/tun-mode-tile'
import { AllPermissions, withPermissions } from './all-permissions'

const backend = vi.hoisted(() => ({
  mobile: false,
  values: {} as Record<string, unknown>,
  supported: true,
  actualActive: false,
  actualMode: null as string | null,
  systemProxy: undefined as
    { enable: boolean; host: string; port: number; server: string } | undefined,
  upsert: vi.fn(),
  invalidate: vi.fn(),
}))

vi.mock('@nyanpasu/platform/react', () => ({
  useMatchesPlatform: (condition: unknown) =>
    condition === 'mobile'
      ? backend.mobile
      : condition !== 'browser' && !backend.mobile,
}))
vi.mock('@nyanpasu/query', () => ({
  useSetting: (key: string) => ({ value: backend.values[key] }),
  useSystemSetting: (key: string) => ({ value: backend.values[key] }),
  useClashSetting: (key: string) => ({ value: backend.values[key] }),
  useClashSystemSetting: (key: string) => ({ value: backend.values[key] }),
  useClashSettings: () => ({ query: { data: undefined } }),
  useSystemProxy: () => ({ data: backend.systemProxy }),
  useConfigFeatures: () => ({
    data: { tun: { stack: { kind: 'values' } } },
  }),
  useClashSystemSettings: () => {
    const [value, setValue] = useState(backend.values)
    return {
      query: { data: value },
      upsert: {
        mutateAsync: async (patch: Record<string, unknown>) => {
          await backend.upsert(patch)
          setValue((previous) => ({
            ...previous,
            ...patch,
            transparent_proxy: {
              ...(previous.transparent_proxy as object),
              ...(patch.transparent_proxy as object),
            },
          }))
        },
      },
    }
  },
  useQueryApi: () => ({
    queries: {
      getTransparentProxyStatusSummary: () => ({
        queryKey: ['getTransparentProxyStatusSummary'],
        queryFn: () => Promise.resolve({ supported: backend.supported }),
      }),
    },
  }),
}))
vi.mock('@tanstack/react-query', () => ({
  useQuery: () => ({
    data: {
      supported: backend.supported,
      active: backend.actualActive,
      mode: backend.actualMode,
      has_error: false,
    },
    isError: false,
    isPending: false,
  }),
  useQueryClient: () => ({ invalidateQueries: backend.invalidate }),
}))
vi.mock('@tanstack/react-router', () => ({
  Link: ({
    children,
    to,
    ...props
  }: {
    children: React.ReactNode
    to: string
  }) => (
    <a href={to} {...props}>
      {children}
    </a>
  ),
}))
vi.mock('@/components/providers/block-task-provider', () => ({
  useBlockTask: (_key: string, execute: () => Promise<void>) => ({
    execute,
    isPending: false,
  }),
}))
vi.mock('@/utils/clipboard', () => ({ writeClipboardText: vi.fn() }))
vi.mock('@/utils/notification', () => ({ message: vi.fn() }))

async function setup(
  onTestFinished: (fn: () => Promise<void>) => void,
  overrides: Record<string, unknown> = {},
) {
  backend.values = {
    core: 'mihomo',
    enable_service_mode: true,
    enable_tun_mode: false,
    tproxy_port: null,
    transparent_proxy: {
      mode: 'disabled',
      local: false,
      interfaces: ['eth0'],
      ipv6: true,
    },
    ...overrides,
  }
  backend.supported = true
  backend.actualActive = false
  backend.actualMode = null
  backend.upsert.mockResolvedValue(undefined)
  backend.invalidate.mockResolvedValue(undefined)
  const view = await render(<TransparentProxyTile />, {
    wrapper: AllPermissions,
  })
  onTestFinished(async () => {
    await view.unmount()
    vi.clearAllMocks()
  })
  return view
}

test('enables TPROXY and disables capture while preserving its scope', async ({
  onTestFinished,
}) => {
  const view = await setup(onTestFinished)
  const button = view.getByRole('button', {
    name: m.settings_clash_transparent_proxy_label(),
    exact: false,
  })
  await button.click()
  await expect.poll(() => backend.upsert.mock.calls.length).toBe(1)
  expect(backend.upsert.mock.calls[0][0]).toEqual({
    tproxy_port: { kind: 'fixed', start_port: 7894 },
    transparent_proxy: { mode: 'tproxy' },
  })
  await expect.element(button).toHaveAttribute('data-active', 'true')
  await button.click()
  await expect.poll(() => backend.upsert.mock.calls.length).toBe(2)
  expect(backend.upsert.mock.calls[1][0]).toEqual({
    transparent_proxy: { mode: 'disabled' },
  })
})

test('opens a dialog with a link to service settings when service mode is off', async ({
  onTestFinished,
}) => {
  const view = await setup(onTestFinished, { enable_service_mode: false })
  const button = view.getByRole('button', {
    name: m.settings_clash_transparent_proxy_label(),
    exact: false,
  })
  await expect.element(view.getByRole('dialog')).not.toBeInTheDocument()
  await button.click()
  await expect
    .element(
      view
        .getByRole('dialog')
        .getByText(m.settings_clash_transparent_proxy_service_mode_required()),
    )
    .toBeInTheDocument()
  await expect
    .element(view.getByRole('link', { name: m.settings_label_service() }))
    .toHaveAttribute('href', '/main/settings/system/service')
  const link = view
    .getByRole('link', { name: m.settings_label_service() })
    .element()
  const text = link.querySelector('[data-slot="button-content"]')!
  const range = document.createRange()
  range.selectNodeContents(text)
  const label = range.getBoundingClientRect()
  const bounds = link.getBoundingClientRect()
  expect(
    Math.abs((label.top + label.bottom - bounds.top - bounds.bottom) / 2),
  ).toBeLessThan(1)
  expect(backend.upsert).not.toHaveBeenCalled()
})

test('shows the unsupported-service reason on click', async ({
  onTestFinished,
}) => {
  const view = await setup(onTestFinished)
  backend.supported = false
  await view.rerender(<TransparentProxyTile />)
  await view
    .getByRole('button', {
      name: m.settings_clash_transparent_proxy_label(),
      exact: false,
    })
    .click()
  await expect
    .element(
      view
        .getByRole('dialog')
        .getByText(m.settings_clash_transparent_proxy_status_unsupported()),
    )
    .toBeInTheDocument()
  await expect
    .element(view.getByRole('link', { name: m.settings_label_network() }))
    .toHaveAttribute('href', '/main/settings/clash/network')
  expect(backend.upsert).not.toHaveBeenCalled()
})

test('shows the TUN conflict on click', async ({ onTestFinished }) => {
  const view = await setup(onTestFinished, { enable_tun_mode: true })
  await view
    .getByRole('button', {
      name: m.settings_clash_transparent_proxy_label(),
      exact: false,
    })
    .click()
  await expect
    .element(
      view
        .getByRole('dialog')
        .getByText(m.error_transparent_proxy_tun_conflict()),
    )
    .toBeInTheDocument()
  expect(backend.upsert).not.toHaveBeenCalled()
})

test('allows disabling existing REDIRECT capture when service mode is off', async ({
  onTestFinished,
}) => {
  const view = await setup(onTestFinished, {
    enable_service_mode: false,
    transparent_proxy: {
      mode: 'redir',
      local: true,
      interfaces: [],
      ipv6: false,
    },
  })
  const button = view.getByRole('button', {
    name: m.settings_clash_transparent_proxy_label(),
    exact: false,
  })
  await expect.element(button).toBeEnabled()
  await button.click()
  await expect
    .poll(() => backend.upsert.mock.calls)
    .toEqual([[{ transparent_proxy: { mode: 'disabled' } }]])
})

test('reuses a configured TPROXY port', async ({ onTestFinished }) => {
  const port = { kind: 'fixed', start_port: 9000 }
  const view = await setup(onTestFinished, { tproxy_port: port })
  await view
    .getByRole('button', {
      name: m.settings_clash_transparent_proxy_label(),
      exact: false,
    })
    .click()
  await expect.poll(() => backend.upsert.mock.calls.length).toBe(1)
  expect(backend.upsert.mock.calls[0][0]).toEqual({
    transparent_proxy: { mode: 'tproxy' },
  })
})

test('does not enable capture when port configuration fails', async ({
  onTestFinished,
}) => {
  const view = await setup(onTestFinished)
  backend.upsert.mockRejectedValueOnce(new Error('port unavailable'))
  await view
    .getByRole('button', {
      name: m.settings_clash_transparent_proxy_label(),
      exact: false,
    })
    .click()
  await expect.poll(() => backend.upsert.mock.calls.length).toBe(1)
  expect(backend.upsert.mock.calls[0][0]).toEqual({
    transparent_proxy: { mode: 'tproxy' },
    tproxy_port: { kind: 'fixed', start_port: 7894 },
  })
})

test('keeps the same tile shape and surface when activation is unavailable', async ({
  onTestFinished,
}) => {
  backend.values = {
    core: 'mihomo',
    enable_service_mode: false,
    enable_system_proxy: false,
    enable_tun_mode: false,
    tproxy_port: null,
    transparent_proxy: { mode: 'disabled' },
  }
  const view = await render(
    <CaptureTileGrid>
      <SystemProxyTile />
      <TransparentProxyTile />
    </CaptureTileGrid>,

    { wrapper: AllPermissions },
  )
  onTestFinished(async () => {
    await view.unmount()
    vi.clearAllMocks()
  })
  const system = view
    .getByRole('button', { name: m.settings_system_proxy_system_proxy_label() })
    .element()
  const transparent = view
    .getByRole('button', {
      name: m.settings_clash_transparent_proxy_label(),
      exact: false,
    })
    .element()
  const first = getComputedStyle(system)
  const second = getComputedStyle(transparent)
  expect(second.borderRadius).toBe(first.borderRadius)
  expect(second.backgroundColor).toBe(first.backgroundColor)
  expect(second.height).toBe(first.height)
  expect(second.boxShadow).toBe(first.boxShadow)
})

test('TUN cannot be enabled while transparent capture is configured', async ({
  onTestFinished,
}) => {
  backend.values = {
    enable_tun_mode: false,
    transparent_proxy: { mode: 'tproxy' },
  }
  const view = await render(<TunModeTile />, { wrapper: AllPermissions })
  onTestFinished(async () => {
    await view.unmount()
    vi.clearAllMocks()
  })
  await expect
    .element(
      view.getByRole('button', {
        name: m.settings_system_proxy_tun_mode_label(),
      }),
    )
    .toBeDisabled()
})

const shapeIn = (element: Element) =>
  element.querySelector('[data-slot="capture-tile-shape"]')

test('shows the shape only on an active tile', async ({ onTestFinished }) => {
  const view = await setup(onTestFinished)
  const button = view.getByRole('button', {
    name: m.settings_clash_transparent_proxy_label(),
  })
  await expect.element(button).toHaveAttribute('aria-pressed', 'false')
  expect(shapeIn(button.element())).toBeNull()

  await button.click()
  await expect.element(button).toHaveAttribute('aria-pressed', 'true')
  await expect.poll(() => shapeIn(button.element())).not.toBeNull()

  await button.click()
  await expect.element(button).toHaveAttribute('aria-pressed', 'false')
  await expect.poll(() => shapeIn(button.element())).toBeNull()
})

test('shows the server address only to a caller that may read it', async ({
  onTestFinished,
}) => {
  backend.values = { enable_system_proxy: true }
  backend.systemProxy = {
    enable: true,
    host: '127.0.0.1',
    port: 7890,
    server: '',
  }
  const tile = <SystemProxyTile />
  const view = await render(tile, { wrapper: AllPermissions })
  const denied = await render(tile, { wrapper: withPermissions({}) })
  onTestFinished(async () => {
    await view.unmount()
    await denied.unmount()
    backend.systemProxy = undefined
    vi.clearAllMocks()
  })
  const [allowedTile, deniedTile] = Array.from(
    document.querySelectorAll('[data-slot="capture-tile-description"]'),
  )
  expect(allowedTile.textContent).toBe('127.0.0.1:7890')
  expect(deniedTile.textContent).toBe(
    m.settings_system_proxy_capture_system_proxy_description(),
  )
})

test('shows why a mode is unavailable inside its tile', async ({
  onTestFinished,
}) => {
  const view = await setup(onTestFinished, { enable_tun_mode: true })
  const button = view.getByRole('button', {
    name: m.settings_clash_transparent_proxy_label(),
  })
  await expect
    .element(button)
    .toHaveAccessibleDescription(m.error_transparent_proxy_tun_conflict())
  expect(button.element().textContent).toContain(
    m.settings_system_proxy_capture_state_unavailable(),
  )
})

test('two tiles fill the row when the transparent one is hidden', async ({
  onTestFinished,
}) => {
  backend.values = { core: 'clash-rs', transparent_proxy: { mode: 'disabled' } }
  const view = await render(
    <div style={{ width: 800 }}>
      <CaptureTileGrid>
        <SystemProxyTile />
        <TunModeTile />
        <TransparentProxyTile />
      </CaptureTileGrid>
    </div>,
    { wrapper: AllPermissions },
  )
  onTestFinished(async () => {
    await view.unmount()
    vi.clearAllMocks()
  })
  const tiles = view.container.querySelectorAll('[data-slot="capture-tile"]')
  expect(tiles).toHaveLength(2)
  const grid = view.container
    .querySelector('[data-slot="capture-tile-grid"]')!
    .getBoundingClientRect()
  const [first, second] = Array.from(tiles, (tile) =>
    tile.getBoundingClientRect(),
  )
  expect(first.left).toBeCloseTo(grid.left)
  expect(second.right).toBeCloseTo(grid.right)
  expect(second.top).toBe(first.top)
  expect(second.width).toBeCloseTo(first.width)
  expect(second.height).toBe(first.height)
})

test('the dashboard shortcut uses the same capture action', async ({
  onTestFinished,
}) => {
  backend.values = {
    core: 'mihomo',
    enable_service_mode: true,
    enable_tun_mode: false,
    tproxy_port: null,
    transparent_proxy: {
      mode: 'disabled',
      local: true,
      interfaces: [],
      ipv6: false,
    },
  }
  backend.supported = true
  backend.upsert.mockResolvedValue(undefined)
  backend.invalidate.mockResolvedValue(undefined)
  const view = await render(<WidgetTransparentProxyButton />, {
    wrapper: AllPermissions,
  })
  onTestFinished(async () => {
    await view.unmount()
    vi.clearAllMocks()
  })
  const button = view.getByRole('switch', {
    name: m.settings_clash_transparent_proxy_label(),
  })
  await expect.element(button).toHaveAttribute('aria-checked', 'false')
  await button.click()
  await expect
    .poll(() => backend.upsert.mock.calls[0]?.[0])
    .toEqual({
      transparent_proxy: { mode: 'tproxy' },
      tproxy_port: { kind: 'fixed', start_port: 7894 },
    })
  await expect.element(button).toHaveAttribute('aria-checked', 'true')
})

test('a phone cannot turn TUN on, only a saved one off', async ({
  onTestFinished,
}) => {
  backend.mobile = true
  backend.values = {
    enable_tun_mode: false,
    transparent_proxy: { mode: 'disabled' },
  }
  const view = await render(<TunModeTile />, { wrapper: AllPermissions })
  onTestFinished(async () => {
    await view.unmount()
    backend.mobile = false
    vi.clearAllMocks()
  })
  const button = view.getByRole('button', {
    name: m.settings_system_proxy_tun_mode_label(),
  })
  await expect.element(button).toBeDisabled()
  await expect
    .element(button)
    .toHaveAccessibleDescription(m.settings_system_proxy_tun_mode_unsupported())

  backend.values = { ...backend.values, enable_tun_mode: true }
  await view.rerender(<TunModeTile />)
  await expect.element(button).toBeEnabled()
})

test('a phone offers no system proxy control', async ({ onTestFinished }) => {
  backend.mobile = true
  backend.values = { enable_system_proxy: false }
  const view = await render(
    <CaptureTileGrid>
      <SystemProxyTile />
    </CaptureTileGrid>,
    { wrapper: AllPermissions },
  )
  onTestFinished(async () => {
    await view.unmount()
    backend.mobile = false
    vi.clearAllMocks()
  })
  expect(view.container.querySelector('[data-slot="capture-tile"]')).toBeNull()
})
