import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { render } from 'vitest-browser-react'
import { SnackbarProvider } from '@nyanpasu/ui/snackbar'
import { BlockTaskProvider } from '@/components/providers/block-task-provider'
import { m } from '@/paraglide/messages'
import { QueryClient } from '@tanstack/react-query'
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from '@tanstack/react-router'
import {
  DEBUG_PAGE_UNLOCKED_STORAGE_KEY,
  DEBUG_UNLOCK_TAP_WINDOW_MS,
  hideDebugPage,
} from '../src/pages/(main)/main/settings/_modules/debug-visibility'
import SettingsNavigate from '../src/pages/(main)/main/settings/_modules/settings-navigate'
import NyanpasuVersion from '../src/pages/(main)/main/settings/about/_modules/nyanpasu-version'
import { Route as DebugIndexRoute } from '../src/pages/(main)/main/settings/debug/index'
import { Route as DebugLayoutRoute } from '../src/pages/(main)/main/settings/debug/route'
import { AllPermissions } from './all-permissions'
import { TestQueryProvider } from './query-provider'

const buildEnv = vi.hoisted(() => ({
  isDev: false,
  isNightly: false,
}))

vi.mock('../src/pages/(main)/main/settings/_modules/debug-build-env', () => ({
  getDebugBuildEnv: () => ({ ...buildEnv }),
}))

vi.mock('@/assets/image/logo.svg?react', () => ({
  default: () => <svg width="64" height="64" />,
}))
vi.mock('@/components/page-title', () => ({
  PageTitle: () => <h1>{m.settings_label_debug()}</h1>,
}))
vi.mock('@/components/providers/nyanpasu-update-provider', () => ({
  useNyanpasuUpdate: () => ({ currentVersion: '2.0.1' }),
}))
vi.mock('@nyanpasu/query', async (original) => ({
  ...(await original<typeof import('@nyanpasu/query')>()),
  useSetting: () => ({ value: 'mihomo' }),
  useCoreAgentSkillsSummary: () => ({ data: [] }),
}))
vi.mock(
  '../src/pages/(main)/main/settings/debug/_modules/configuration-status',
  () => ({
    default: () => <div data-testid="configuration-status" />,
  }),
)

const DebugLayoutComponent = DebugLayoutRoute.options.component ?? (() => null)
const DebugIndexComponent = DebugIndexRoute.options.component ?? (() => null)

const mountSettingsShell = async (initialPath: string) => {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false, refetchOnWindowFocus: false },
      mutations: { retry: false },
    },
  })

  const rootRoute = createRootRoute({
    component: () => (
      <TestQueryProvider client={queryClient}>
        <BlockTaskProvider>
          <SnackbarProvider>
            <SettingsNavigate />
            <Outlet />
          </SnackbarProvider>
        </BlockTaskProvider>
      </TestQueryProvider>
    ),
  })
  const settingsRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/main/settings',
    component: () => <div data-testid="settings-home">Settings Home</div>,
  })
  const aboutRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/main/settings/about',
    component: NyanpasuVersion,
  })
  const debugLayoutRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/main/settings/debug',
    beforeLoad: () => {
      DebugLayoutRoute.options.beforeLoad?.({} as never)
    },
    component: DebugLayoutComponent,
  })
  const debugIndexRoute = createRoute({
    getParentRoute: () => debugLayoutRoute,
    path: '/',
    component: DebugIndexComponent,
  })

  const router = createRouter({
    routeTree: rootRoute.addChildren([
      settingsRoute,
      aboutRoute,
      debugLayoutRoute.addChildren([debugIndexRoute]),
    ]),
    history: createMemoryHistory({ initialEntries: [initialPath] }),
  })

  const view = await render(<RouterProvider router={router} />, {
    wrapper: AllPermissions,
  })

  return { view, router }
}

beforeEach(() => {
  buildEnv.isDev = false
  buildEnv.isNightly = false
  window.localStorage.removeItem(DEBUG_PAGE_UNLOCKED_STORAGE_KEY)
  hideDebugPage()
})

afterEach(() => {
  vi.restoreAllMocks()
  window.localStorage.removeItem(DEBUG_PAGE_UNLOCKED_STORAGE_KEY)
  hideDebugPage()
})

test('direct navigation to debug while hidden redirects to settings', async () => {
  const { view, router } = await mountSettingsShell('/main/settings/debug')

  await expect.poll(() => router.state.location.pathname).toBe('/main/settings')
  await expect.element(view.getByTestId('settings-home')).toBeInTheDocument()
  expect(
    view
      .getByRole('link', {
        name: m.settings_label_debug_description(),
        exact: false,
      })
      .query(),
  ).toBeNull()
})

test('slow taps beyond the 1.5s gap reset the unlock sequence', async () => {
  let now = 10_000
  vi.spyOn(Date, 'now').mockImplementation(() => now)

  const { view } = await mountSettingsShell('/main/settings/about')
  const logo = view.getByRole('button', { name: 'Animate logo' })

  for (let i = 0; i < 3; i++) {
    await logo.click({ force: true })
    now += 300
  }

  // Exceed the 1.5s gap so the counter resets before the next 4 clicks.
  now += DEBUG_UNLOCK_TAP_WINDOW_MS + 100

  for (let i = 0; i < 4; i++) {
    await logo.click({ force: true })
    now += 300
  }

  expect(
    window.localStorage.getItem(DEBUG_PAGE_UNLOCKED_STORAGE_KEY),
  ).toBeNull()
  expect(
    view
      .getByRole('link', {
        name: m.settings_label_debug_description(),
        exact: false,
      })
      .query(),
  ).toBeNull()
  expect(view.getByText(m.settings_debug_unlocked_toast()).query()).toBeNull()
})

test('5 rapid taps on the About logo unlock debug, persist across remount, and allow re-hiding', async () => {
  let now = 20_000
  vi.spyOn(Date, 'now').mockImplementation(() => now)

  const { view } = await mountSettingsShell('/main/settings/about')
  const logo = view.getByRole('button', { name: 'Animate logo' })

  expect(
    view
      .getByRole('link', {
        name: m.settings_label_debug_description(),
        exact: false,
      })
      .query(),
  ).toBeNull()

  for (let i = 0; i < 5; i++) {
    await logo.click({ force: true })
    now += 250
  }

  await expect
    .element(view.getByText(m.settings_debug_unlocked_toast()))
    .toBeInTheDocument()
  await expect
    .element(
      view.getByRole('link', {
        name: m.settings_label_debug_description(),
        exact: false,
      }),
    )
    .toBeInTheDocument()
  expect(window.localStorage.getItem(DEBUG_PAGE_UNLOCKED_STORAGE_KEY)).toBe(
    'true',
  )

  await view.unmount()

  // Simulate app restart with persisted localStorage preference.
  const remounted = await mountSettingsShell('/main/settings/debug')
  await expect
    .poll(() => remounted.router.state.location.pathname)
    .toBe('/main/settings/debug')

  // Directory and backup buttons moved to Storage and are absent from Debug.
  expect(
    remounted.view
      .getByRole('button', {
        name: m.settings_debug_utils_open_config_directory(),
      })
      .query(),
  ).toBeNull()
  expect(
    remounted.view
      .getByRole('button', { name: m.settings_debug_utils_create_backup() })
      .query(),
  ).toBeNull()

  const visibilitySwitch = remounted.view.getByRole('switch', {
    name: m.settings_debug_visibility_show_title(),
  })
  await expect.element(visibilitySwitch).toHaveAttribute('aria-checked', 'true')

  // Turning off the toggle hides Debug and redirects back to Settings.
  await visibilitySwitch.click()

  await expect
    .poll(() => remounted.router.state.location.pathname)
    .toBe('/main/settings')
  expect(
    window.localStorage.getItem(DEBUG_PAGE_UNLOCKED_STORAGE_KEY),
  ).toBeNull()
  expect(
    remounted.view
      .getByRole('link', {
        name: m.settings_label_debug_description(),
        exact: false,
      })
      .query(),
  ).toBeNull()
})

test('nightly builds show Debug by default without the re-hide switch or unlock toast', async () => {
  buildEnv.isNightly = true

  const { view } = await mountSettingsShell('/main/settings/about')
  await expect
    .element(
      view.getByRole('link', {
        name: m.settings_label_debug_description(),
        exact: false,
      }),
    )
    .toBeInTheDocument()

  const logo = view.getByRole('button', { name: 'Animate logo' })
  for (let i = 0; i < 5; i++) {
    await logo.click({ force: true })
  }

  expect(view.getByText(m.settings_debug_unlocked_toast()).query()).toBeNull()
  await view.unmount()

  const debugView = await mountSettingsShell('/main/settings/debug')
  await expect
    .poll(() => debugView.router.state.location.pathname)
    .toBe('/main/settings/debug')
  expect(
    debugView.view
      .getByRole('switch', {
        name: m.settings_debug_visibility_show_title(),
      })
      .query(),
  ).toBeNull()
})
