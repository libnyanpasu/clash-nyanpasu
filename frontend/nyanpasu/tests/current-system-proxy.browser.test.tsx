import '@/assets/styles/index.css'
import '@/assets/styles/tailwind.css'
import '@nyanpasu/theme/styles/theme.css'
import { beforeEach, expect, test, vi } from 'vitest'
import { render } from 'vitest-browser-react'
import { m } from '@/paraglide/messages'
import type { GetSysProxyResponse } from '@nyanpasu/rpc/types'
import CurrentSystemProxy, {
  BYPASS_COLLAPSE_LIMIT,
  formatSystemProxyServer,
  parseSystemProxyBypass,
} from '../src/pages/(main)/main/settings/system/proxy/_modules/current-system-proxy'

const mocks = vi.hoisted(() => ({
  proxy: undefined as GetSysProxyResponse | undefined,
  copy: vi.fn(async () => undefined),
  message: vi.fn(async () => undefined),
}))

vi.mock('@nyanpasu/query', () => ({
  useSystemProxy: () => ({
    data: mocks.proxy,
  }),
}))

vi.mock('@/utils/clipboard', () => ({
  writeClipboardText: mocks.copy,
}))

vi.mock('@/utils/notification', () => ({
  message: mocks.message,
}))

beforeEach(() => {
  mocks.proxy = undefined
  mocks.copy.mockReset()
  mocks.copy.mockResolvedValue(undefined)
  mocks.message.mockReset()
})

test('formatSystemProxyServer and parseSystemProxyBypass handle edge cases', () => {
  expect(
    formatSystemProxyServer({ host: '127.0.0.1', port: 7890, server: '' }),
  ).toBe('127.0.0.1:7890')
  expect(formatSystemProxyServer({ host: '::1', port: 7890, server: '' })).toBe(
    '[::1]:7890',
  )
  expect(
    formatSystemProxyServer({ host: '[::1]', port: 7890, server: '' }),
  ).toBe('[::1]:7890')
  expect(
    formatSystemProxyServer({ host: 'proxy.local', port: 0, server: '' }),
  ).toBe('proxy.local')
  expect(
    formatSystemProxyServer({
      host: '',
      port: 0,
      server: '127.0.0.1:10808',
    }),
  ).toBe('127.0.0.1:10808')
  expect(
    formatSystemProxyServer({ host: '', port: 0, server: ':0' }),
  ).toBeNull()
  expect(formatSystemProxyServer(null)).toBeNull()

  expect(parseSystemProxyBypass('localhost; 127.*, 10.*;;<local>, ')).toEqual([
    'localhost',
    '127.*',
    '10.*',
    '<local>',
  ])
  expect(parseSystemProxyBypass('')).toEqual([])
  expect(parseSystemProxyBypass(undefined)).toEqual([])
})

test('renders a loading skeleton when system proxy data is unavailable', async ({
  onTestFinished,
}) => {
  mocks.proxy = undefined
  const view = await render(<CurrentSystemProxy />)
  onTestFinished(() => view.unmount())

  const container = view.container.querySelector(
    '[data-slot="current-system-proxy-container"]',
  )
  expect(container?.getAttribute('data-state')).toBe('loading')
  expect(container?.getAttribute('aria-busy')).toBe('true')
})

test('renders enabled status, copyable server address, and split bypass chips', async ({
  onTestFinished,
}) => {
  mocks.proxy = {
    enable: true,
    host: '127.0.0.1',
    port: 7890,
    bypass: 'localhost;127.*,192.168.*;<local>',
    server: '127.0.0.1:7890',
  }

  const view = await render(<CurrentSystemProxy />)
  onTestFinished(() => view.unmount())

  const status = view.container.querySelector(
    '[data-slot="current-system-proxy-status"]',
  )
  expect(status?.getAttribute('data-state')).toBe('enabled')
  await expect.element(view.getByText(m.common_enabled())).toBeVisible()
  await expect.element(view.getByText('127.0.0.1:7890')).toBeVisible()

  const items = Array.from(
    view.container.querySelectorAll(
      '[data-slot="current-system-proxy-bypass-item"]',
    ),
  ).map((node) => node.textContent)
  expect(items).toEqual(['localhost', '127.*', '192.168.*', '<local>'])
  expect(
    view.container.querySelector(
      '[data-slot="current-system-proxy-bypass-toggle"]',
    ),
  ).toBeNull()

  await view
    .getByRole('button', {
      name: m.settings_system_proxy_current_system_proxy_server_copy(),
    })
    .click()
  expect(mocks.copy).toHaveBeenCalledWith('127.0.0.1:7890')
})

test('renders disabled status and clean fallbacks for empty server and bypass', async ({
  onTestFinished,
}) => {
  mocks.proxy = {
    enable: false,
    host: '',
    port: 0,
    bypass: '',
    server: ':0',
  }

  const view = await render(<CurrentSystemProxy />)
  onTestFinished(() => view.unmount())

  const status = view.container.querySelector(
    '[data-slot="current-system-proxy-status"]',
  )
  expect(status?.getAttribute('data-state')).toBe('disabled')
  await expect.element(view.getByText(m.common_disabled())).toBeVisible()
  await expect
    .element(
      view.getByText(
        m.settings_system_proxy_current_system_proxy_server_empty(),
      ),
    )
    .toBeVisible()
  await expect
    .element(
      view.getByText(
        m.settings_system_proxy_current_system_proxy_bypass_empty(),
      ),
    )
    .toBeVisible()
  expect(view.getByText(':0').query()).toBeNull()
  expect(
    view.container.querySelector(
      '[data-slot="current-system-proxy-copy-button"]',
    ),
  ).toBeNull()
})

test('collapses long bypass lists and toggles expand/collapse', async ({
  onTestFinished,
}) => {
  const entries = [
    'localhost',
    '127.*',
    '192.168.*',
    '10.*',
    '172.16.*',
    '172.17.*',
    '172.18.*',
    '172.19.*',
    '172.20.*',
    '172.21.*',
    '<local>',
  ]

  mocks.proxy = {
    enable: false,
    host: '127.0.0.1',
    port: 10808,
    bypass: entries.join(';'),
    server: '127.0.0.1:10808',
  }

  const view = await render(<CurrentSystemProxy />)
  onTestFinished(() => view.unmount())

  const countItems = () =>
    view.container.querySelectorAll(
      '[data-slot="current-system-proxy-bypass-item"]',
    ).length

  expect(countItems()).toBe(BYPASS_COLLAPSE_LIMIT)

  const toggle = view.getByRole('button', {
    name: m.settings_system_proxy_current_system_proxy_bypass_show_all(),
  })
  await expect.element(toggle).toHaveAttribute('aria-expanded', 'false')

  await toggle.click()

  expect(countItems()).toBe(entries.length)
  const collapse = view.getByRole('button', {
    name: m.settings_system_proxy_current_system_proxy_bypass_show_less(),
  })
  await expect.element(collapse).toHaveAttribute('aria-expanded', 'true')

  await collapse.click()
  expect(countItems()).toBe(BYPASS_COLLAPSE_LIMIT)
})
