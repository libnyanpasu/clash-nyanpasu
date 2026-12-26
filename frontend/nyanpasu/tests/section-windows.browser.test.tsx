import '@csstools/normalize.css/normalize.css'
import '@csstools/normalize.css/opinionated.css'
import '@/assets/styles/tailwind.css'
import '@nyanpasu/theme/styles/theme.css'
import { useSyncExternalStore } from 'react'
import { beforeEach, expect, test, vi } from 'vitest'
import { render } from 'vitest-browser-react'
import { page, userEvent } from 'vitest/browser'
import ContextMenuProvider from '@/components/providers/context-menu-provider'
import { SectionWindowsProvider } from '@/components/providers/section-windows-provider'
import {
  UnsavedDraftProvider,
  useUnsavedDraft,
} from '@/components/providers/unsaved-draft-provider'
import { m } from '@/paraglide/messages'
import {
  DEFAULT_SECTION_OPEN_SETTINGS,
  NAVIGATION_SECTIONS,
} from '@/utils/sections'
import type { WindowAdapter } from '@nyanpasu/platform'
import { PlatformProvider } from '@nyanpasu/platform/react'
import type {
  NavigationSection,
  SectionOpenSettings,
} from '@nyanpasu/rpc/types'
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from '@tanstack/react-router'
import { DefaultNavbar } from '../src/pages/(main)/_modules/navbar'
import { SectionHeader } from '../src/pages/(main)/_modules/section-header'

type WindowMessage = {
  payload: { to: string; event: string; payload: unknown }
}

const backend = vi.hoisted(() => {
  const listeners = new Set<() => void>()
  const store = {
    detached: [] as string[],
    settings: {} as object,
  }
  return {
    store,
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    update(change: Partial<typeof store>) {
      Object.assign(store, change)
      listeners.forEach((listener) => listener())
    },
    openSectionWindow:
      vi.fn<(section: string, path: string | null) => Promise<void>>(),
    openSectionInMainWindow: vi.fn<(path: string) => Promise<void>>(),
    upsert: vi.fn(async () => {}),
    ask: vi.fn<() => Promise<boolean>>(),
    message: vi.fn(async () => {}),
    onMessage: null as ((message: WindowMessage) => void) | null,
  }
})

vi.mock('@/services/rpc', () => ({
  commands: {
    openSectionWindow: backend.openSectionWindow,
    openSectionInMainWindow: backend.openSectionInMainWindow,
  },
  events: {
    windowMessageEvent: {
      listen: async (listener: (message: WindowMessage) => void) => {
        backend.onMessage = listener
        return () => {}
      },
    },
  },
}))
vi.mock('@/utils/notification', () => ({
  ask: backend.ask,
  message: backend.message,
}))
vi.mock('@/utils/clipboard', () => ({
  readClipboardText: vi.fn(async () => ''),
  writeClipboardText: vi.fn(async () => {}),
}))
vi.mock('@/components/activity/activity-entry', () => ({
  ActivityEntry: () => null,
}))
vi.mock('@/hooks/use-window-maximized', () => ({
  default: () => ({ isMaximized: false, toggleMaximize: vi.fn() }),
}))
vi.mock('@/components/logo/animated-logo', () => ({ default: () => null }))
vi.mock('@nyanpasu/query', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@nyanpasu/query')>()),
  useClashProxies: () => ({ proxies: { data: undefined } }),
  useDetachedSections: () => ({
    data: useSyncExternalStore(backend.subscribe, () => backend.store.detached),
  }),
  useSetting: (key: string) => ({
    value: useSyncExternalStore(backend.subscribe, () =>
      key === 'section_open' ? backend.store.settings : false,
    ),
    upsert: backend.upsert,
  }),
}))

const close = vi.fn(async () => {})
const windowNamed = (label: string) =>
  ({
    label: () => label,
    close,
  }) as unknown as WindowAdapter

const configure = (settings: Partial<SectionOpenSettings>) =>
  backend.update({
    settings: { ...DEFAULT_SECTION_OPEN_SETTINGS, ...settings },
  })

function Draft() {
  useUnsavedDraft(true)
  return null
}

async function renderWindow(
  path: string,
  {
    label = 'main',
    draft = false,
    section,
  }: { label?: string; draft?: boolean; section?: NavigationSection } = {},
) {
  const root = createRootRoute({
    component: () => (
      <UnsavedDraftProvider>
        <SectionWindowsProvider>
          <ContextMenuProvider>
            <div>
              {section ? (
                <SectionHeader section={section} />
              ) : (
                <DefaultNavbar />
              )}
              {draft && <Draft />}
              <Outlet />
            </div>
          </ContextMenuProvider>
        </SectionWindowsProvider>
      </UnsavedDraftProvider>
    ),
  })
  const router = createRouter({
    routeTree: root.addChildren([
      createRoute({ getParentRoute: () => root, path: '/main/$' }),
    ]),
    history: createMemoryHistory({ initialEntries: [path] }),
  })
  const view = await render(
    <PlatformProvider
      platform={{ surface: 'desktop', clientOs: 'linux' }}
      bridge="tauri"
      window={windowNamed(label)}
    >
      <RouterProvider router={router} />
    </PlatformProvider>,
  )

  return { router, view }
}

const item = (name: string) => page.getByRole('tab', { name, exact: true })
const settingsItem = () => item(m.navbar_label_settings())
const menuItem = (name: string) =>
  page.getByRole('menuitem', { name, exact: true })

beforeEach(() => {
  vi.clearAllMocks()
  backend.openSectionWindow.mockResolvedValue(undefined)
  backend.openSectionInMainWindow.mockResolvedValue(undefined)
  configure({})
  backend.update({ detached: [] })
})

test('the menu opens a page in a new window, and the item leaves the bar once it is there', async () => {
  const { router } = await renderWindow('/main/dashboard')

  await settingsItem().click({ button: 'right' })
  await expect
    .element(menuItem(m.section_window_open_in_main()))
    .not.toBeInTheDocument()
  await menuItem(m.section_window_open()).click()

  expect(backend.openSectionWindow).toHaveBeenCalledExactlyOnceWith(
    'settings',
    null,
  )
  await expect.element(settingsItem()).toBeInTheDocument()

  backend.update({ detached: ['settings'] })
  await expect.element(settingsItem()).not.toBeInTheDocument()
  expect(router.state.location.pathname).toBe('/main/dashboard')

  backend.update({ detached: [] })
  await expect.element(settingsItem()).toBeInTheDocument()
})

test('moving the page that is open takes its path along and leaves the main window on the previous page', async () => {
  const { router } = await renderWindow('/main/logs')
  await router.navigate({ href: '/main/settings/nyanpasu/tray' })

  await settingsItem().click({ button: 'right' })
  await menuItem(m.section_window_open()).click()
  expect(backend.openSectionWindow).toHaveBeenCalledExactlyOnceWith(
    'settings',
    '/main/settings/nyanpasu/tray',
  )

  backend.update({ detached: ['settings'] })
  await expect.poll(() => router.state.location.pathname).toBe('/main/logs')

  // The page before that is gone too, so the first one left is shown.
  backend.update({ detached: ['settings', 'logs', 'dashboard'] })
  await expect.poll(() => router.state.location.pathname).toBe('/main/proxies')
})

test('a page that defaults to a window has a badge and opens there when clicked', async () => {
  configure({ settings: 'window' })
  const { router, view } = await renderWindow('/main/dashboard')

  expect(
    view.container.querySelectorAll('[data-slot="navbar-icon-window-badge"]'),
  ).toHaveLength(1)
  await settingsItem().click()

  await expect
    .poll(() => backend.openSectionWindow.mock.calls)
    .toEqual([['settings', '/main/settings/system/proxy']])
  expect(router.state.location.pathname).toBe('/main/dashboard')
})

test('such a page can still be opened in the main window and stays there', async () => {
  configure({ settings: 'window' })
  const { router } = await renderWindow('/main/dashboard')

  await settingsItem().click({ button: 'right' })
  await menuItem(m.section_window_open_in_main()).click()
  await expect.poll(() => router.state.location.pathname).toBe('/main/settings')

  await router.navigate({ href: '/main/settings/about' })
  await expect
    .poll(() => router.state.location.pathname)
    .toBe('/main/settings/about')
  expect(backend.openSectionWindow).not.toHaveBeenCalled()
})

test('a link to a detached page goes to its window', async () => {
  backend.update({ detached: ['connections'] })
  const { router } = await renderWindow('/main/dashboard')

  router.history.push('/main/connections/list?search=a')

  await expect
    .poll(() => backend.openSectionWindow.mock.calls)
    .toEqual([['connections', '/main/connections/list?search=a']])
  expect(router.state.location.pathname).toBe('/main/dashboard')
})

test('the last page of the main window cannot be moved out', async () => {
  backend.update({
    detached: NAVIGATION_SECTIONS.filter((name) => name !== 'settings'),
  })
  await renderWindow('/main/settings')

  await settingsItem().click({ button: 'right' })

  await expect
    .element(menuItem(m.section_window_open()))
    .toHaveAttribute('data-disabled')
})

test('an unsaved draft is only given up when the user agrees', async () => {
  await renderWindow('/main/settings', { draft: true })
  const open = async () => {
    await settingsItem().click({ button: 'right' })
    await menuItem(m.section_window_open()).click()
  }

  backend.ask.mockResolvedValueOnce(false)
  await open()
  await expect.poll(() => backend.ask.mock.calls.length).toBe(1)
  expect(backend.openSectionWindow).not.toHaveBeenCalled()

  backend.ask.mockResolvedValueOnce(true)
  await open()
  await expect.poll(() => backend.openSectionWindow.mock.calls.length).toBe(1)

  // Another page takes nothing away from the one with the draft.
  await item(m.navbar_label_logs()).click({ button: 'right' })
  await menuItem(m.section_window_open()).click()
  await expect.poll(() => backend.openSectionWindow.mock.calls.length).toBe(2)
  expect(backend.ask).toHaveBeenCalledTimes(2)
})

test('the menu sets how one page opens', async () => {
  await renderWindow('/main/dashboard')

  await settingsItem().click({ button: 'right' })
  await menuItem(m.section_window_default()).click()
  await page
    .getByRole('menuitemradio', { name: m.section_open_window(), exact: true })
    .click()

  expect(backend.upsert).toHaveBeenCalledExactlyOnceWith({ settings: 'window' })
})

test('a page window sends links to other pages to the main window', async () => {
  backend.update({ detached: ['settings'] })
  const { router } = await renderWindow('/main/settings', {
    label: 'section-settings',
    section: 'settings',
  })

  router.history.push('/main/logs')
  await expect
    .poll(() => backend.openSectionInMainWindow.mock.calls)
    .toEqual([['/main/logs']])
  expect(router.state.location.pathname).toBe('/main/settings')

  router.history.push('/main/settings/about')
  await expect
    .poll(() => router.state.location.pathname)
    .toBe('/main/settings/about')
})

test('a window goes to the path it is sent, and ignores messages for others', async () => {
  configure({ settings: 'window' })
  const { router } = await renderWindow('/main/dashboard')
  await expect.poll(() => backend.onMessage).not.toBeNull()
  const send = (to: string, path: string) =>
    backend.onMessage?.({ payload: { to, event: 'navigate', payload: path } })

  send('section-logs', '/main/logs')
  send('main', '/main/settings/about')

  await expect
    .poll(() => router.state.location.pathname)
    .toBe('/main/settings/about')
  expect(backend.openSectionWindow).not.toHaveBeenCalled()
})

test('closing a page window with a draft asks first', async () => {
  await renderWindow('/main/settings', {
    label: 'section-settings',
    section: 'settings',
    draft: true,
  })
  const heading = page.getByRole('heading', { name: m.navbar_label_settings() })
  await expect.element(heading).toBeVisible()
  // Matches main.tsx header title size despite unlayered normalize.css `:where(h1)`.
  const headingStyle = getComputedStyle(heading.element())
  expect(headingStyle.fontSize).toBe('16px')
  expect(headingStyle.marginTop).toBe('0px')
  expect(headingStyle.marginBottom).toBe('0px')
  const closeButton = () =>
    document.querySelector<HTMLButtonElement>(
      '[data-slot="window-control-close-button"]',
    )!

  backend.ask.mockResolvedValueOnce(false)
  await userEvent.click(closeButton())
  await expect.poll(() => backend.ask.mock.calls.length).toBe(1)
  expect(close).not.toHaveBeenCalled()

  backend.ask.mockResolvedValueOnce(true)
  await userEvent.click(closeButton())
  await expect.poll(() => close.mock.calls.length).toBe(1)
})

test('a window that cannot be opened is reported and changes nothing', async () => {
  backend.openSectionWindow.mockRejectedValue(new Error('no window'))
  await renderWindow('/main/dashboard')

  await settingsItem().click({ button: 'right' })
  await menuItem(m.section_window_open()).click()

  await expect.poll(() => backend.message.mock.calls.length).toBe(1)
  await expect.element(settingsItem()).toBeInTheDocument()
})
