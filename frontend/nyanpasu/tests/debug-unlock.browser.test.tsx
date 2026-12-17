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
import { Route as DeveloperDebugIndexRoute } from '../src/pages/(main)/main/settings/about/developer-debug/index'
import { Route as DeveloperDebugLayoutRoute } from '../src/pages/(main)/main/settings/about/developer-debug/route'
import { AllPermissions } from './all-permissions'
import { TestQueryProvider } from './query-provider'

const buildEnv = vi.hoisted(() => ({
  isDev: false,
  isNightly: false,
}))

const notification = vi.hoisted(() => ({
  message: vi.fn().mockResolvedValue(undefined),
}))

vi.mock('../src/pages/(main)/main/settings/_modules/debug-build-env', () => ({
  getDebugBuildEnv: () => ({ ...buildEnv }),
}))

vi.mock('@/utils/notification', () => ({
  message: notification.message,
}))

vi.mock('@/assets/image/logo.svg?react', () => ({
  default: () => <svg width="64" height="64" />,
}))
vi.mock('@/components/page-title', () => ({
  PageTitle: () => <h1>{m.settings_label_developer_options()}</h1>,
}))
vi.mock('@/components/providers/nyanpasu-update-provider', () => ({
  useNyanpasuUpdate: () => ({ currentVersion: '2.0.1' }),
}))
vi.mock('@nyanpasu/query', async (original) => ({
  ...(await original<typeof import('@nyanpasu/query')>()),
  useSetting: () => ({ value: 'mihomo' }),
}))
vi.mock(
  '../src/pages/(main)/main/settings/about/developer-debug/_modules/configuration-status',
  () => ({
    default: () => <div data-testid="configuration-status" />,
  }),
)

const DeveloperDebugLayoutComponent =
  DeveloperDebugLayoutRoute.options.component ?? (() => null)
const DeveloperDebugIndexComponent =
  DeveloperDebugIndexRoute.options.component ?? (() => null)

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
          <SettingsNavigate />
          <SnackbarProvider>
            <Outlet />
          </SnackbarProvider>
        </BlockTaskProvider>
      </TestQueryProvider>
    ),
  })
  const aboutRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/main/settings/about',
    component: NyanpasuVersion,
  })
  const developerDebugLayoutRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/main/settings/about/developer-debug',
    beforeLoad: () => {
      DeveloperDebugLayoutRoute.options.beforeLoad?.({} as never)
    },
    component: DeveloperDebugLayoutComponent,
  })
  const developerDebugIndexRoute = createRoute({
    getParentRoute: () => developerDebugLayoutRoute,
    path: '/',
    component: DeveloperDebugIndexComponent,
  })

  const router = createRouter({
    routeTree: rootRoute.addChildren([
      aboutRoute,
      developerDebugLayoutRoute.addChildren([developerDebugIndexRoute]),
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
  notification.message.mockClear()
  window.localStorage.removeItem(DEBUG_PAGE_UNLOCKED_STORAGE_KEY)
  hideDebugPage()
})

afterEach(() => {
  vi.restoreAllMocks()
  window.localStorage.removeItem(DEBUG_PAGE_UNLOCKED_STORAGE_KEY)
  hideDebugPage()
})

test('direct navigation to developer-debug while hidden redirects to about', async () => {
  const { view, router } = await mountSettingsShell(
    '/main/settings/about/developer-debug',
  )

  await expect
    .poll(() => router.state.location.pathname)
    .toBe('/main/settings/about')
  await expect
    .element(view.getByRole('button', { name: 'Animate logo' }))
    .toBeInTheDocument()
  expect(
    view
      .getByRole('link', {
        name: m.settings_label_developer_options_description(),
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
        name: m.settings_label_developer_options_description(),
        exact: false,
      })
      .query(),
  ).toBeNull()
  expect(notification.message).not.toHaveBeenCalled()
})

test('5 rapid taps unlock developer options with a system dialog, persist across remount, and disabling turns the page inert while hiding the entry', async () => {
  let now = 20_000
  vi.spyOn(Date, 'now').mockImplementation(() => now)

  const { view } = await mountSettingsShell('/main/settings/about')
  const logo = view.getByRole('button', { name: 'Animate logo' })

  expect(
    view
      .getByRole('link', {
        name: m.settings_label_developer_options_description(),
        exact: false,
      })
      .query(),
  ).toBeNull()

  for (let i = 0; i < 5; i++) {
    await logo.click({ force: true })
    now += 250
  }

  expect(notification.message).toHaveBeenCalledWith(
    m.settings_developer_mode_enabled_message(),
    {
      title: m.settings_developer_mode_enabled_title(),
      kind: 'info',
    },
  )
  await expect
    .element(
      view.getByRole('link', {
        name: m.settings_label_developer_options_description(),
        exact: false,
      }),
    )
    .toBeInTheDocument()
  expect(window.localStorage.getItem(DEBUG_PAGE_UNLOCKED_STORAGE_KEY)).toBe(
    'true',
  )

  await view.unmount()

  // Simulate app restart with persisted localStorage preference.
  const remounted = await mountSettingsShell(
    '/main/settings/about/developer-debug',
  )
  await expect
    .poll(() => remounted.router.state.location.pathname)
    .toBe('/main/settings/about/developer-debug')

  // Advance Tools switch is removed; all tools render directly.
  expect(
    remounted.view.getByRole('switch', { name: 'Advance Tools' }).query(),
  ).toBeNull()
  await expect
    .element(remounted.view.getByTestId('configuration-status'))
    .toBeInTheDocument()

  const enableSwitch = remounted.view.getByRole('switch', {
    name: m.settings_developer_options_enable_title(),
  })
  await expect.element(enableSwitch).toHaveAttribute('aria-checked', 'true')

  // Turning off the sticky switch stays on the page, disables its content, and hides the sidebar entry.
  await enableSwitch.click()

  await expect.element(enableSwitch).toHaveAttribute('aria-checked', 'false')
  await expect
    .poll(() => remounted.router.state.location.pathname)
    .toBe('/main/settings/about/developer-debug')
  expect(
    remounted.view.container.querySelector(
      '[data-slot="developer-debug-disabled-scope"]',
    ),
  ).toHaveAttribute('disabled', '')
  expect(
    window.localStorage.getItem(DEBUG_PAGE_UNLOCKED_STORAGE_KEY),
  ).toBeNull()
  expect(
    remounted.view
      .getByRole('link', {
        name: m.settings_label_developer_options_description(),
        exact: false,
      })
      .query(),
  ).toBeNull()
})

test('nightly builds show Developer Options by default without the unlock dialog', async () => {
  buildEnv.isNightly = true

  const { view } = await mountSettingsShell('/main/settings/about')
  await expect
    .element(
      view.getByRole('link', {
        name: m.settings_label_developer_options_description(),
        exact: false,
      }),
    )
    .toBeInTheDocument()

  const logo = view.getByRole('button', { name: 'Animate logo' })
  for (let i = 0; i < 5; i++) {
    await logo.click({ force: true })
  }

  expect(notification.message).not.toHaveBeenCalled()
  await view.unmount()

  const debugView = await mountSettingsShell(
    '/main/settings/about/developer-debug',
  )
  await expect
    .poll(() => debugView.router.state.location.pathname)
    .toBe('/main/settings/about/developer-debug')
  await expect
    .element(
      debugView.view.getByRole('switch', {
        name: m.settings_developer_options_enable_title(),
      }),
    )
    .toHaveAttribute('aria-checked', 'true')
})
