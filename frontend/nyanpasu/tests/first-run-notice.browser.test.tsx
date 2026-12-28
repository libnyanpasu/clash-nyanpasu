import '@nyanpasu/theme/styles/theme.css'
import '@/assets/styles/tailwind.css'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { render } from 'vitest-browser-react'
import { page } from 'vitest/browser'
import { LanguageProvider } from '@/components/providers/language-provider'
import { Route as WindowPage } from '@/pages/(first-run)/first-run/index'
import { Route as WindowLayout } from '@/pages/(first-run)/first-run/route'
import { m } from '@/paraglide/messages'
import {
  getLocale,
  locales,
  overwriteSetLocale,
  setLocale,
  type Locale,
} from '@/paraglide/runtime'
import {
  CACHED_LANGUAGE_STORAGE_KEY,
  getCachedLanguage,
} from '@/utils/language'
import { PlatformProvider } from '@nyanpasu/platform/react'
import { RpcFailure } from '@nyanpasu/rpc'
import { onlineManager, QueryClient } from '@tanstack/react-query'
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from '@tanstack/react-router'
import { clearMocks, mockIPC } from '@tauri-apps/api/mocks'
import { TestQueryProvider } from './query-provider'

vi.hoisted(() => vi.stubGlobal('isTauri', true))
beforeEach(() => vi.stubGlobal('isTauri', true))
afterEach(() => vi.unstubAllGlobals())
afterEach(() => onlineManager.setOnline(true))
vi.mock('@/hooks/use-window-maximized', () => ({
  default: () => ({ isMaximized: false, toggleMaximize: vi.fn() }),
}))

type Mode =
  | 'ready'
  | 'failed'
  | 'stale'
  | 'main-failed'
  | 'main-failed-blocked'
  | 'status-failed'
  | 'quit-failed'
  | 'language-failed'

const committed = {
  status: 'committed',
  value: null,
  commits: [],
  notifications_pending: false,
}

async function open(
  mode: Mode,
  onTestFinished: (cleanup: () => Promise<void> | void) => void,
  width = 640,
  height = 620,
  locale: Locale = 'en',
  coldStart = false,
) {
  const previousCache = localStorage.getItem(CACHED_LANGUAGE_STORAGE_KEY)
  const previousLocale = getLocale()
  const previousSetLocale = setLocale
  // Keep Paraglide's real locale resolution and persistence. Replace only the
  // document navigation with a harness remount so the browser test stays alive.
  overwriteSetLocale((next) => previousSetLocale(next, { reload: false }))
  if (coldStart) localStorage.removeItem(CACHED_LANGUAGE_STORAGE_KEY)
  else await setLocale(locale)
  let persistedLanguage = locale
  let revision = 1
  let accepted = false
  const calls: { method: string; params: Record<string, unknown> }[] = []
  mockIPC(
    (command, args) => {
      expect(command).toBe('call_rpc')
      const call = args as (typeof calls)[number]
      calls.push(call)
      if (
        call.method === 'get_app_settings' ||
        call.method === 'get_app_config'
      ) {
        return { language: persistedLanguage }
      }
      if (call.method === 'patch_app_config') {
        if (
          mode === 'language-failed' &&
          calls.filter((item) => item.method === call.method).length === 1
        ) {
          return Promise.reject(new Error('raw language diagnostic'))
        }
        persistedLanguage = (call.params.patch as { language: Locale }).language
        return committed
      }
      if (call.method === 'get_first_run_status') {
        if (
          mode === 'status-failed' &&
          calls.filter((item) => item.method === call.method).length === 1
        ) {
          return Promise.reject(
            new RpcFailure('get_first_run_status', {
              kind: 'application_error',
              message: 'raw status diagnostic',
            }),
          )
        }
        return accepted
          ? {
              notice: {
                kind: 'accepted',
                revision,
                accepted_at: '2026-12-08T08:00:00Z',
              },
            }
          : { notice: { kind: 'required', revision, previous: null } }
      }
      if (call.method === 'accept_usage_notice') {
        if (mode === 'failed') {
          const failure = {
            kind: 'application_error',
            message: 'disk unavailable',
          }
          return Promise.reject(failure)
        }
        if (mode === 'stale' && revision === 1) {
          revision = 2
          const failure = {
            kind: 'application_error',
            message: 'changed',
            domain_error: {
              kind: {
                domain: 'first_run',
                error: { kind: 'stale_revision', shown: 1, current: 2 },
              },
              message: 'changed',
            },
          }
          return Promise.reject(failure)
        }
        accepted = true
        return committed
      }
      if (call.method === 'list_core_slots_summary') {
        expect(accepted).toBe(true)
        return [
          {
            core: 'mihomo',
            selected: true,
            source: mode === 'main-failed-blocked' ? 'invalid' : 'bundled',
            version: 'v1.19.35',
            blocked: mode === 'main-failed-blocked' ? 'invalid_record' : null,
            unanchored: false,
          },
        ]
      }
      if (call.method === 'create_main_window') {
        expect(accepted).toBe(true)
        if (
          (mode === 'main-failed' || mode === 'main-failed-blocked') &&
          calls.filter((item) => item.method === 'create_main_window')
            .length === 1
        ) {
          const failure = {
            kind: 'application_error',
            message: 'main unavailable',
          }
          return Promise.reject(failure)
        }
        return null
      }
      if (call.method === 'quit_application') {
        if (
          mode === 'quit-failed' &&
          calls.filter((item) => item.method === call.method).length === 1
        ) {
          return Promise.reject(new Error('raw quit diagnostic'))
        }
        return null
      }
      throw new Error(`Unexpected RPC ${call.method}`)
    },
    { shouldMockEvents: true },
  )
  await page.viewport(width, height)
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  const root = createRootRoute({
    component: () => (
      <PlatformProvider
        platform={{ surface: 'desktop', clientOs: 'windows' }}
        bridge="tauri"
        window={null}
      >
        <TestQueryProvider client={client}>
          <LanguageProvider>
            <Outlet />
          </LanguageProvider>
        </TestQueryProvider>
      </PlatformProvider>
    ),
  })
  const layout = WindowLayout.update({
    id: '/first-run',
    path: '/first-run',
    getParentRoute: () => root,
  } as never)
  const index = WindowPage.update({
    id: '/',
    path: '/',
    getParentRoute: () => layout,
  } as never)
  const router = createRouter({
    routeTree: root.addChildren([layout.addChildren([index])]),
    history: createMemoryHistory({ initialEntries: ['/first-run'] }),
  })
  const mount = () => render(<RouterProvider router={router as never} />)
  let view = await mount()
  onTestFinished(async () => {
    await view.unmount()
    client.clear()
    clearMocks()
    overwriteSetLocale(previousSetLocale)
    await setLocale(previousLocale, { reload: false })
    if (previousCache === null)
      localStorage.removeItem(CACHED_LANGUAGE_STORAGE_KEY)
    else localStorage.setItem(CACHED_LANGUAGE_STORAGE_KEY, previousCache)
    await page.viewport(1280, 800)
  })
  const consent = () => ({
    checkbox: page.getByRole('checkbox', { name: m.first_run_notice_agree() }),
    agree: page.getByRole('button', { name: m.first_run_notice_accept() }),
  })
  if (mode !== 'status-failed')
    await expect.element(consent().checkbox).toBeEnabled()
  return {
    calls,
    ...consent(),
    async remountAfterLanguageChange() {
      await view.unmount()
      view = await mount()
      return consent()
    },
  }
}

test('the current notice requires a checked consent before accepting exactly once', async ({
  onTestFinished,
}) => {
  const ui = await open('ready', onTestFinished)
  await expect
    .element(
      page.getByText('Before using Clash Nyanpasu, please acknowledge that:'),
    )
    .toBeVisible()
  await expect
    .element(
      page.getByRole('checkbox', {
        name: 'I have read and agree to these terms',
      }),
    )
    .toBeVisible()
  await expect.element(ui.agree).toBeDisabled()
  await ui.checkbox.click()
  await expect.element(ui.agree).toBeEnabled()
  await ui.agree.click()
  await expect
    .poll(() =>
      ui.calls.filter((call) => call.method === 'accept_usage_notice'),
    )
    .toEqual([
      {
        method: 'accept_usage_notice',
        params: { revision: 1, language: 'en' },
      },
    ])
  await expect
    .poll(() =>
      ui.calls
        .filter(
          (call) =>
            call.method === 'accept_usage_notice' ||
            call.method === 'create_main_window',
        )
        .map((call) => call.method),
    )
    .toEqual(['accept_usage_notice', 'create_main_window'])
})

test('a failed save displays the error and allows another try', async ({
  onTestFinished,
}) => {
  const ui = await open('failed', onTestFinished)
  await ui.checkbox.click()
  await ui.agree.click()
  await expect
    .element(page.getByRole('alert'))
    .toHaveTextContent(m.first_run_notice_accept_failed())
  expect(page.getByRole('alert').element().textContent).not.toContain(
    'disk unavailable',
  )
  await expect.element(ui.agree).toBeEnabled()
  expect(
    page.getByRole('alert').element().getBoundingClientRect().bottom,
  ).toBeLessThanOrEqual(620)
  expect(ui.calls.some((call) => call.method === 'create_main_window')).toBe(
    false,
  )
})

test('stale revision refreshes the notice and requires new consent', async ({
  onTestFinished,
}) => {
  const ui = await open('stale', onTestFinished)
  await ui.checkbox.click()
  await ui.agree.click()
  await expect.element(ui.checkbox).not.toBeChecked()
  await expect.element(ui.agree).toBeDisabled()
  await expect
    .element(page.getByRole('alert'))
    .toHaveTextContent(m.error_first_run_stale_revision())
  await expect
    .poll(
      () =>
        ui.calls.filter((call) => call.method === 'get_first_run_status')
          .length,
    )
    .toBeGreaterThan(1)
  await ui.checkbox.click()
  await ui.agree.click()
  await expect
    .poll(
      () =>
        ui.calls.filter((call) => call.method === 'accept_usage_notice').at(-1)
          ?.params.revision,
    )
    .toBe(2)
})

test('declining only asks the shell to quit', async ({ onTestFinished }) => {
  const ui = await open('ready', onTestFinished)
  await page.getByRole('button', { name: m.first_run_notice_decline() }).click()
  await expect
    .poll(
      () =>
        ui.calls.filter((call) => call.method === 'quit_application').length,
    )
    .toBe(1)
  expect(ui.calls.some((call) => call.method === 'accept_usage_notice')).toBe(
    false,
  )
})

test('a committed acceptance with a failed main open offers a retry, not another acceptance', async ({
  onTestFinished,
}) => {
  const ui = await open('main-failed', onTestFinished)
  expect(
    ui.calls.some((call) => call.method === 'list_core_slots_summary'),
  ).toBe(false)
  await ui.checkbox.click()
  await ui.agree.click()
  await expect
    .element(page.getByText(m.first_run_notice_open_failed()))
    .toBeVisible()
  await expect
    .element(page.getByText('Mihomo · v1.19.35', { exact: false }))
    .toBeVisible()
  await expect
    .element(page.getByText(m.first_run_notice_close_accepted_hint()))
    .toBeVisible()
  await page
    .getByRole('button', { name: m.first_run_notice_continue() })
    .click()
  await expect
    .poll(
      () =>
        ui.calls.filter((call) => call.method === 'create_main_window').length,
    )
    .toBe(2)
  expect(
    ui.calls.filter((call) => call.method === 'accept_usage_notice'),
  ).toHaveLength(1)
})

test('a blocked core during accepted handoff renders a warning alert instead of muted text', async ({
  onTestFinished,
}) => {
  const ui = await open('main-failed-blocked', onTestFinished)
  await ui.checkbox.click()
  await ui.agree.click()
  await expect
    .element(page.getByText(m.error_runtime_core_invalid_record()))
    .toBeVisible()
  const coreAlert = document.querySelector<HTMLElement>(
    '[data-slot="first-run-core"]',
  )
  expect(coreAlert).not.toBeNull()
  expect(coreAlert?.getAttribute('data-tone')).toBe('warning')
  expect(coreAlert?.textContent).toContain(
    m.error_runtime_core_invalid_record(),
  )
})

test('status failure gives a localized retry and hides the diagnostic', async ({
  onTestFinished,
}) => {
  const ui = await open('status-failed', onTestFinished)
  const alert = page.getByRole('alert')
  await expect
    .element(alert)
    .toHaveTextContent(m.first_run_notice_status_failed())
  await expect.element(alert).not.toHaveTextContent('raw status diagnostic')
  await page.getByRole('button', { name: m.first_run_notice_retry() }).click()
  await expect.element(ui.checkbox).toBeEnabled()
})

test('quit failure keeps setup open for a retry and hides the diagnostic', async ({
  onTestFinished,
}) => {
  const ui = await open('quit-failed', onTestFinished)
  const quit = page.getByRole('button', { name: m.first_run_notice_decline() })
  await quit.click()
  const alert = page.getByRole('alert')
  await expect
    .element(alert)
    .toHaveTextContent(m.first_run_notice_quit_failed())
  await expect.element(alert).not.toHaveTextContent('raw quit diagnostic')
  await quit.click()
  await expect
    .poll(() => ui.calls.filter((call) => call.method === 'quit_application'))
    .toHaveLength(2)
  await expect.element(alert).not.toBeInTheDocument()
})

test('a desktop notice can be read and accepted while the query client is offline', async ({
  onTestFinished,
}) => {
  onlineManager.setOnline(false)
  const ui = await open('ready', onTestFinished)
  await ui.checkbox.click()
  await ui.agree.click()
  await expect
    .poll(() =>
      ui.calls
        .filter((call) =>
          ['accept_usage_notice', 'create_main_window'].includes(call.method),
        )
        .map(({ method }) => method),
    )
    .toEqual(['accept_usage_notice', 'create_main_window'])
})

async function selectJapanese() {
  await page
    .getByRole('button', {
      name: m.settings_user_interface_language_label(),
    })
    .click()
  await page
    .getByRole('menuitemradio', {
      name: m.language('', { locale: 'ja' }),
    })
    .click()
}

test('an offline desktop saves Japanese and accepts the displayed Japanese notice', async ({
  onTestFinished,
}) => {
  const ui = await open('ready', onTestFinished)
  window.dispatchEvent(new Event('offline'))
  expect(onlineManager.isOnline()).toBe(false)

  await selectJapanese()
  await expect.poll(getCachedLanguage).toBe('ja')
  expect(ui.calls.filter((call) => call.method === 'patch_app_config')).toEqual(
    [{ method: 'patch_app_config', params: { patch: { language: 'ja' } } }],
  )

  const { checkbox, agree } = await ui.remountAfterLanguageChange()
  await expect
    .element(
      page.getByRole('heading', {
        name: m.first_run_notice_title({}, { locale: 'ja' }),
      }),
    )
    .toBeVisible()
  await expect
    .element(
      page.getByText(
        m.first_run_notice_point_open_source({}, { locale: 'ja' }),
      ),
    )
    .toBeVisible()
  await checkbox.click()
  await agree.click()
  await expect
    .poll(
      () =>
        ui.calls.find((call) => call.method === 'accept_usage_notice')?.params
          .language,
    )
    .toBe('ja')
})

test('a failed offline language save preserves the displayed language and can be retried', async ({
  onTestFinished,
}) => {
  const ui = await open('language-failed', onTestFinished)
  window.dispatchEvent(new Event('offline'))

  await selectJapanese()
  const alert = page.getByRole('alert')
  await expect
    .element(alert)
    .toHaveTextContent(m.first_run_language_save_failed())
  await expect.element(alert).not.toHaveTextContent('raw language diagnostic')
  await expect
    .element(page.getByRole('heading', { name: 'Usage notice' }))
    .toBeVisible()
  expect(getCachedLanguage()).toBe('en')

  await selectJapanese()
  await expect.poll(getCachedLanguage).toBe('ja')
  expect(
    ui.calls.filter((call) => call.method === 'patch_app_config'),
  ).toHaveLength(2)
  await expect.element(alert).not.toBeInTheDocument()
})

test('the first-run window loads the persisted language without a cache or connectivity', async ({
  onTestFinished,
}) => {
  onlineManager.setOnline(false)
  const ui = await open('ready', onTestFinished, 640, 620, 'ja', true)
  expect(ui.calls.some((call) => call.method === 'get_app_settings')).toBe(true)
  expect(getCachedLanguage()).toBe('ja')
  await expect
    .element(
      page.getByRole('heading', {
        name: m.first_run_notice_title({}, { locale: 'ja' }),
      }),
    )
    .toBeVisible()
})

test.for(locales)(
  'the setup remains usable at 400 px in %s',
  async (locale, { onTestFinished }) => {
    const ui = await open('ready', onTestFinished, 400, 560, locale)
    await expect.element(ui.agree).toBeVisible()
    const consent = ui.checkbox.element().getBoundingClientRect()
    expect(consent.top).toBeGreaterThanOrEqual(0)
    expect(consent.bottom).toBeLessThanOrEqual(560)
    await expect
      .element(page.getByRole('button', { name: m.first_run_notice_decline() }))
      .toBeVisible()
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(400)
    const rect = ui.agree.element().getBoundingClientRect()
    expect(rect.left).toBeGreaterThanOrEqual(0)
    expect(rect.right).toBeLessThanOrEqual(400)
    expect(rect.bottom).toBeLessThanOrEqual(560)
  },
)
