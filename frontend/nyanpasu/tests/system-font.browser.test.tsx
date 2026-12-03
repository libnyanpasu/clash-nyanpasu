import '@nyanpasu/theme/styles/theme.css'
import '@/assets/styles/tailwind.css'
import '@/assets/styles/index.css'
import { afterEach, expect, test } from 'vitest'
import { render } from 'vitest-browser-react'
import { userEvent } from 'vitest/browser'
import SystemFontSync from '@/components/providers/system-font-sync'
import SystemFontSwitch from '@/pages/(main)/main/settings/nyanpasu/interface/_modules/system-font-switch'
import {
  applyDocumentFont,
  getCachedSystemFont,
  SYSTEM_FONT_KV_KEY,
} from '@/utils/system-font'
import {
  createIconTransport,
  createRpcClient,
  type RpcEventTransport,
} from '@nyanpasu/rpc'
import { QueryClient } from '@tanstack/react-query'
import { TestQueryProvider } from './query-provider'

const events: RpcEventTransport = {
  listen: async () => () => {},
  once: async () => () => {},
  emit: async () => {},
  listenResync: () => () => {},
  dispose: () => {},
}

const initialLang = document.documentElement.lang

afterEach(() => {
  document.documentElement.lang = initialLang
  applyDocumentFont(false)
  localStorage.clear()
})

async function mountSwitch() {
  const storage = new Map<string, string>()
  let revision = 0
  const rpc = createRpcClient({
    icons: createIconTransport(false),
    commands: {
      invoke: async <T,>(method: string, params?: Record<string, unknown>) => {
        switch (method) {
          case 'get_storage_item':
            return {
              value: storage.get(String(params?.key)) ?? null,
              revision,
            } as T
          case 'set_storage_item':
            storage.set(String(params?.key), String(params?.value))
            revision += 1
            return revision as T
          default:
            throw new Error(`Unexpected command: ${method}`)
        }
      },
    },
    events,
  })
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })

  const view = await render(
    <TestQueryProvider client={client} rpc={rpc}>
      <SystemFontSync />
      <SystemFontSwitch />
    </TestQueryProvider>,
  )

  return { view, storage }
}

const rootStyle = () => getComputedStyle(document.documentElement)

test.each(['zh-cn', 'en'])(
  'the switch moves the %s UI to the system font and back',
  async (lang) => {
    document.documentElement.lang = lang
    const { view, storage } = await mountSwitch()

    const defaultSans = rootStyle().getPropertyValue('--font-sans')
    const mono = rootStyle().getPropertyValue('--font-mono')
    const toggle = view.getByRole('switch')

    expect(defaultSans).toMatch(/^\s*'Inter Variable'/)
    expect(getComputedStyle(document.body).fontFamily).toMatch(
      /^"Inter Variable"/,
    )

    await userEvent.click(toggle)

    await expect.element(toggle).toBeChecked()
    await expect
      .poll(() => document.documentElement.dataset.font)
      .toBe('system')
    expect(rootStyle().getPropertyValue('--font-sans')).toMatch(
      /^\s*system-ui,/,
    )
    expect(getComputedStyle(document.body).fontFamily).toMatch(/^system-ui,/)
    expect(getComputedStyle(document.body).fontFamily).toContain('Color Emoji')
    expect(rootStyle().getPropertyValue('--font-mono')).toBe(mono)
    // The next launch reads this before its first paint.
    expect(getCachedSystemFont()).toBe(true)
    expect(storage.get(SYSTEM_FONT_KV_KEY)).toBe('true')

    await userEvent.click(toggle)

    await expect.element(toggle).not.toBeChecked()
    await expect
      .poll(() => document.documentElement.dataset.font)
      .toBeUndefined()
    expect(rootStyle().getPropertyValue('--font-sans')).toBe(defaultSans)
    expect(getCachedSystemFont()).toBe(false)
  },
)
