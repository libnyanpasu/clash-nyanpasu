import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { render } from 'vitest-browser-react'
import { CapabilitiesProvider } from '@/components/auth/capabilities'
import { m } from '@/paraglide/messages'
import type { PlatformInfo } from '@nyanpasu/platform'
import { PlatformProvider } from '@nyanpasu/platform/react'
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router'
import {
  DEBUG_PAGE_UNLOCKED_STORAGE_KEY,
  hideDebugPage,
  unlockDebugPage,
} from '../src/pages/(main)/main/settings/_modules/debug-visibility'
import { isAbsentOnOpenwrt } from '../src/pages/(main)/main/settings/_modules/openwrt-settings'
import SettingsNavigate from '../src/pages/(main)/main/settings/_modules/settings-navigate'
import {
  AllPermissions,
  LuciPermissions,
  withPermissions,
} from './all-permissions'
import { DEFAULT_TEST_CAPABILITIES } from './query-provider'

const state = vi.hoisted(() => ({
  isDev: true,
  isNightly: false,
}))

vi.mock('../src/pages/(main)/main/settings/_modules/debug-build-env', () => ({
  getDebugBuildEnv: () => ({
    isDev: state.isDev,
    isNightly: state.isNightly,
  }),
}))

vi.mock('@/assets/image/logo.svg?react', () => ({ default: () => null }))

const desktop: PlatformInfo = { surface: 'desktop', clientOs: 'windows' }
const browser: PlatformInfo = { surface: 'browser', clientOs: 'windows' }

const renderAt = async (
  path: string,
  wrapper: typeof AllPermissions = AllPermissions,
  platform: PlatformInfo = desktop,
) => {
  const rootRoute = createRootRoute({ component: SettingsNavigate })
  const pageRoute = createRoute({
    getParentRoute: () => rootRoute,
    path,
  })
  const router = createRouter({
    routeTree: rootRoute.addChildren([pageRoute]),
    history: createMemoryHistory({ initialEntries: [path] }),
  })

  return render(
    <PlatformProvider platform={platform}>
      <RouterProvider router={router} />
    </PlatformProvider>,
    { wrapper },
  )
}

const item = (
  view: Awaited<ReturnType<typeof renderAt>>,
  label: string | RegExp,
) => view.getByRole('link', { name: label, exact: false })

beforeEach(() => {
  state.isDev = true
  state.isNightly = false
  window.localStorage.removeItem(DEBUG_PAGE_UNLOCKED_STORAGE_KEY)
  hideDebugPage()
})

afterEach(() => {
  window.localStorage.removeItem(DEBUG_PAGE_UNLOCKED_STORAGE_KEY)
  hideDebugPage()
})

test('the settings navigation groups its items under headings', async () => {
  const view = await renderAt('/main/settings/about/developer-debug')

  for (const heading of [
    m.settings_group_system(),
    m.settings_group_clash(),
    m.settings_group_nyanpasu(),
    m.settings_group_about(),
  ]) {
    await expect
      .element(view.getByRole('heading', { name: heading, exact: true }))
      .toBeInTheDocument()
  }

  await expect
    .element(view.getByRole('group', { name: m.settings_group_nyanpasu() }))
    .toBeInTheDocument()
})

test('an item stays selected on its child pages', async () => {
  const view = await renderAt('/main/settings/about/developer-debug/child')

  const debug = item(view, m.settings_label_developer_options_description())
  await expect.element(debug).toHaveAttribute('data-active', 'true')
  await expect.element(debug).toHaveAttribute('aria-current', 'page')
  await expect
    .element(item(view, m.settings_label_proxy_description()))
    .toHaveAttribute('data-active', 'false')
})

test('the licenses page selects only the licenses item', async () => {
  const view = await renderAt('/main/settings/about/credits')

  await expect
    .element(item(view, m.settings_label_licenses_description()))
    .toHaveAttribute('aria-current', 'page')
  // About matches exactly, so the page under its path does not select it.
  await expect
    .element(item(view, /^Clash Nyanpasu/))
    .toHaveAttribute('data-active', 'false')
})

test('the updates page lives under about and selects only the updates item', async () => {
  const view = await renderAt('/main/settings/about/updates')

  const aboutGroup = view.getByRole('group', { name: m.settings_group_about() })
  const aboutLinks = Array.from(aboutGroup.element().querySelectorAll('a'))
  expect(aboutLinks.map((link) => link.getAttribute('href'))).toEqual([
    '/main/settings/about',
    '/main/settings/about/updates',
    '/main/settings/about/developer-debug',
    '/main/settings/about/credits',
  ])

  await expect
    .element(item(view, m.settings_label_updates_description()))
    .toHaveAttribute('aria-current', 'page')
  await expect
    .element(item(view, /^Clash Nyanpasu/))
    .toHaveAttribute('data-active', 'false')
})

test('the core skills live on the Integrations page, not under Clash', async () => {
  const view = await renderAt('/main/settings/about/developer-debug')

  await expect
    .element(view.getByRole('heading', { name: m.settings_group_clash() }))
    .toBeInTheDocument()
  expect(
    view.container.querySelector('a[href^="/main/settings/clash/ai"]'),
  ).toBeNull()

  await view.unmount()
})

test('a caller that may not read the documents a page edits is not offered it', async () => {
  const view = await renderAt(
    '/main/settings/about/developer-debug',
    withPermissions({ proxy: 'write', logs: 'read', traffic: 'read' }),
  )

  await expect
    .element(item(view, m.settings_label_proxy_description()))
    .toBeInTheDocument()
  for (const label of [
    m.settings_label_service_description(),
    m.settings_label_core_manager_description(),
    m.settings_label_network_description(),
    m.settings_label_control_description(),
    m.settings_label_runtime_description(),
  ]) {
    expect(item(view, label).query()).toBeNull()
  }
})

test('a router offers no page about features it does not have', async () => {
  const view = await renderAt('/main/settings/about', LuciPermissions, {
    ...browser,
    backendHost: 'openwrt',
  })

  await expect
    .element(item(view, m.settings_label_remote_access_description()))
    .toBeInTheDocument()
  for (const label of [
    m.settings_label_storage_description(),
    m.settings_label_core_manager_description(),
  ]) {
    await expect.element(item(view, label)).toBeInTheDocument()
  }

  const links = Array.from(view.container.querySelectorAll('a')).map(
    (link) => link.getAttribute('href') ?? '',
  )
  expect(links.filter(isAbsentOnOpenwrt)).toEqual([])
})

test('only the pages a router lacks, and those below them, are refused', () => {
  expect(isAbsentOnOpenwrt('/main/settings/nyanpasu/tray')).toBe(true)
  expect(isAbsentOnOpenwrt('/main/settings/sync/conflicts')).toBe(true)
  expect(isAbsentOnOpenwrt('/main/settings/system/proxy')).toBe(false)
  expect(isAbsentOnOpenwrt('/main/settings/system/service-x')).toBe(false)
})

test('Remote Access is not offered over HTTP', async () => {
  const desktop = await renderAt('/main/settings/about/developer-debug')
  await expect
    .element(item(desktop, m.settings_label_remote_access_description()))
    .toBeInTheDocument()
  await desktop.unmount()

  // A browser token holding every permission still has no remote administration.
  const browser = await renderAt(
    '/main/settings/about/developer-debug',
    withPermissions({
      proxy: 'write',
      profile: 'write',
      settings: 'write',
      system: 'write',
      logs: 'write',
      traffic: 'write',
      remote: 'write',
    }),
  )
  await expect
    .element(item(browser, m.settings_label_proxy_description()))
    .toBeInTheDocument()
  expect(
    item(browser, m.settings_label_remote_access_description()).query(),
  ).toBeNull()
})

test('Storage appears in the Nyanpasu group and highlights when active', async () => {
  const view = await renderAt('/main/settings/nyanpasu/storage')

  const nyanpasuGroup = view.getByRole('group', {
    name: m.settings_group_nyanpasu(),
  })
  const storageLink = nyanpasuGroup.getByRole('link', {
    name: m.settings_label_storage_description(),
    exact: false,
  })
  await expect
    .element(storageLink)
    .toHaveAttribute('href', '/main/settings/nyanpasu/storage')
  await expect.element(storageLink).toHaveAttribute('aria-current', 'page')
})

test('Integrations follows Remote Access and is offered to the WebUI too', async () => {
  const view = await renderAt('/main/settings/nyanpasu/integrations')

  const nyanpasuGroup = view.getByRole('group', {
    name: m.settings_group_nyanpasu(),
  })
  const links = Array.from(nyanpasuGroup.element().querySelectorAll('a')).map(
    (link) => link.getAttribute('href'),
  )
  expect(links.slice(-2)).toEqual([
    '/main/settings/nyanpasu/remote-access',
    '/main/settings/nyanpasu/integrations',
  ])
  await expect
    .element(item(view, m.settings_label_integrations_description()))
    .toHaveAttribute('aria-current', 'page')
  await view.unmount()

  const browserView = await renderAt(
    '/main/settings/about',
    withPermissions({ system: 'read' }),
    browser,
  )
  await expect
    .element(item(browserView, m.settings_label_integrations_description()))
    .toBeInTheDocument()
})

test('the WebUI does not offer Storage', async () => {
  const view = await renderAt(
    '/main/settings/about',
    withPermissions({ settings: 'write', logs: 'read' }),
    browser,
  )

  await expect
    .element(item(view, m.settings_label_logs_description()))
    .toBeInTheDocument()
  expect(item(view, m.settings_label_storage_description()).query()).toBeNull()
})

test('Developer Options nav item follows build channel defaults and persisted unlock state', async () => {
  // Release builds (alpha, beta, stable) hide Developer Options by default.
  state.isDev = false
  state.isNightly = false

  const releaseView = await renderAt('/main/settings/about')
  await expect
    .element(item(releaseView, m.settings_label_storage_description()))
    .toBeInTheDocument()
  expect(
    item(releaseView, m.settings_label_developer_options_description()).query(),
  ).toBeNull()

  unlockDebugPage()
  await expect
    .element(
      item(releaseView, m.settings_label_developer_options_description()),
    )
    .toBeInTheDocument()

  hideDebugPage()
  await expect
    .poll(() =>
      item(
        releaseView,
        m.settings_label_developer_options_description(),
      ).query(),
    )
    .toBeNull()
  await releaseView.unmount()

  // Nightly builds show Developer Options by default.
  state.isNightly = true
  const nightlyView = await renderAt('/main/settings/about')
  await expect
    .element(
      item(nightlyView, m.settings_label_developer_options_description()),
    )
    .toBeInTheDocument()
})

test('the core manager is offered for switching alone, without remote versions', async () => {
  const without = (...unavailable: string[]) => {
    const snapshot = {
      ...DEFAULT_TEST_CAPABILITIES,
      commands: DEFAULT_TEST_CAPABILITIES.commands.map((command) => ({
        ...command,
        allowed: command.allowed && !unavailable.includes(command.name),
      })),
    }
    return function Capabilities({ children }: { children?: React.ReactNode }) {
      return (
        <CapabilitiesProvider snapshot={snapshot}>
          {children}
        </CapabilitiesProvider>
      )
    }
  }

  const switching = await renderAt(
    '/main/settings/about',
    without('fetch_latest_core_versions'),
  )
  await expect
    .element(item(switching, m.settings_label_core_manager_description()))
    .toBeInTheDocument()
  await switching.unmount()

  const neither = await renderAt(
    '/main/settings/about',
    without('fetch_latest_core_versions', 'change_clash_core'),
  )
  await expect
    .element(item(neither, m.settings_label_proxy_description()))
    .toBeInTheDocument()
  expect(
    item(neither, m.settings_label_core_manager_description()).query(),
  ).toBeNull()
})
