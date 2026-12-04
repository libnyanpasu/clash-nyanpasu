import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { render } from 'vitest-browser-react'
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
import SettingsNavigate from '../src/pages/(main)/main/settings/_modules/settings-navigate'
import { AllPermissions, withPermissions } from './all-permissions'

const state = vi.hoisted(() => ({
  core: 'mihomo',
  isDev: true,
  isNightly: false,
}))

vi.mock('../src/pages/(main)/main/settings/_modules/debug-build-env', () => ({
  getDebugBuildEnv: () => ({
    isDev: state.isDev,
    isNightly: state.isNightly,
  }),
}))

// The skills each core ships, as the backend lists them.
const agentSkills: Record<string, { name: string }[]> = {
  mihomo: [],
  meow: [{ name: 'meow-cli' }],
  'meow-alpha': [{ name: 'meow-cli' }],
}

vi.mock('@/assets/image/logo.svg?react', () => ({ default: () => null }))
vi.mock('@nyanpasu/query', async (original) => ({
  ...(await original<typeof import('@nyanpasu/query')>()),
  useSetting: () => ({ value: state.core }),
  useCoreAgentSkills: (core: string) => ({ data: agentSkills[core] }),
  useCoreAgentSkillsSummary: (core: string) => ({ data: agentSkills[core] }),
}))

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
  state.core = 'mihomo'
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

test('the AI item is listed only while the core ships agent skills', async () => {
  for (const [core, listed] of [
    ['mihomo', false],
    ['meow', true],
    ['meow-alpha', true],
  ] as const) {
    state.core = core
    const view = await renderAt('/main/settings/about/developer-debug')

    await expect
      .element(view.getByRole('heading', { name: m.settings_group_clash() }))
      .toBeInTheDocument()
    const ai = item(view, m.settings_label_ai_description()).query()
    expect(ai !== null, core).toBe(listed)

    await view.unmount()
  }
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

test('Remote Access is offered to the desktop app alone', async () => {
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
  const view = await renderAt('/main/settings/about', AllPermissions, browser)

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
