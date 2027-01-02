import '@/assets/styles/tailwind.css'
import '@nyanpasu/theme/styles/theme.css'
import type { ReactNode } from 'react'
import { expect, test, vi } from 'vitest'
import { render } from 'vitest-browser-react'
import { page } from 'vitest/browser'
import { ScrollArea } from '@nyanpasu/ui/scroll-area'
import { m } from '@/paraglide/messages'
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  Outlet,
  RouterProvider,
  type AnyRoute,
} from '@tanstack/react-router'
import { Route as LogsIndexRoute } from '../src/pages/(main)/main/logs'
import {
  LOG_LEVELS,
  LogLevel,
  logLevelLabel,
} from '../src/pages/(main)/main/logs/_modules/consts'
import { type LogsSource } from '../src/pages/(main)/main/logs/_modules/log-sources'
import { Route as LogsListRoute } from '../src/pages/(main)/main/logs/list'
import { LogsChromeProvider } from '../src/pages/(main)/main/logs/list/_modules/logs-chrome'
import {
  LogsLayout,
  LogsPageTitle,
} from '../src/pages/(main)/main/logs/list/_modules/logs-layout'
import { Route as LogsRoute } from '../src/pages/(main)/main/logs/route'

// The outlet freezes the clash streams of a leaving page; none run here.
vi.mock('@nyanpasu/query', async (importOriginal) => {
  const Through = ({ children }: { children: ReactNode }) => children

  return {
    ...(await importOriginal<typeof import('@nyanpasu/query')>()),
    ClashWSFreezeBoundary: Through,
    ClashConnectionDetailsFreezeBoundary: Through,
  }
})

function createTree(initialEntry: string) {
  const root = createRootRoute({
    component: () => (
      <div className="flex h-dvh w-dvw flex-col">
        <Outlet />
      </div>
    ),
  })
  const logs = LogsRoute.update({
    id: '/main/logs',
    path: '/main/logs',
    getParentRoute: () => root,
  } as never)
  const list = LogsListRoute.update({
    id: '/main/logs/list/',
    path: 'list/',
    getParentRoute: () => logs,
    component: () => <p>viewer</p>,
  } as never)
  const index = LogsIndexRoute.update({
    id: '/main/logs/',
    path: '/',
    getParentRoute: () => logs,
  } as never)
  const router = createRouter({
    routeTree: root.addChildren([
      logs.addChildren([list, index]),
    ]) as unknown as AnyRoute,
    history: createMemoryHistory({ initialEntries: [initialEntry] }),
  })

  return router
}

async function open(initialEntry: string) {
  const router = createTree(initialEntry)
  const view = await render(<RouterProvider router={router} />)

  return { router, view }
}

const logsNavigation = (view: Awaited<ReturnType<typeof open>>['view']) =>
  view.getByRole('navigation', { name: m.navbar_label_logs() })

const hub = (source: LogsSource) => `/main/logs/list?source=${source}`

test('the mobile hub lists every level and preserves the source', async ({
  onTestFinished,
}) => {
  await page.viewport(414, 896)
  onTestFinished(() => page.viewport(414, 896))

  const { router, view } = await open('/main/logs')
  onTestFinished(() => view.unmount())

  await router.navigate({
    to: '/main/logs',
    search: { source: 'app' },
  })

  const navigation = logsNavigation(view)
  await expect.element(navigation).toBeVisible()
  await expect
    .element(navigation.getByRole('heading', { name: m.logs_level_sidebar() }))
    .toBeVisible()

  const allLevels = navigation.getByRole('link', {
    name: new RegExp(`^${m.logs_all_levels()}`),
  })
  await expect.element(allLevels).toHaveAttribute('href', hub('app'))

  for (const level of LOG_LEVELS) {
    await expect
      .element(
        navigation.getByRole('link', {
          name: new RegExp(`^${logLevelLabel(level)}`),
        }),
      )
      .toHaveAttribute('href', `/main/logs/list?source=app&level=${level}`)
  }
})

test('the mobile hub shows only the all-levels entry for the logbook source', async ({
  onTestFinished,
}) => {
  await page.viewport(414, 896)
  onTestFinished(() => page.viewport(414, 896))

  const { router, view } = await open('/main/logs')
  onTestFinished(() => view.unmount())

  await router.navigate({
    to: '/main/logs',
    search: { source: 'logbook' },
  })

  const navigation = logsNavigation(view)
  await expect
    .element(navigation.getByRole('heading', { name: m.logs_level_sidebar() }))
    .not.toBeInTheDocument()
  await expect
    .element(
      navigation.getByRole('link', {
        name: new RegExp(`^${m.logs_all_levels()}`),
      }),
    )
    .toHaveAttribute('href', hub('logbook'))
  for (const level of LOG_LEVELS) {
    expect(
      navigation
        .getByRole('link', {
          name: new RegExp(`^${logLevelLabel(level)}`),
        })
        .query(),
    ).toBeNull()
  }
  expect(router.state.location.search).toEqual({ source: 'logbook' })
})

test('the desktop parent route redirects to the list route', async ({
  onTestFinished,
}) => {
  await page.viewport(1280, 800)
  onTestFinished(() => page.viewport(414, 896))

  const { router, view } = await open('/main/logs')
  onTestFinished(() => view.unmount())

  await expect
    .poll(() => router.state.location.pathname)
    .toBe('/main/logs/list')
  expect(router.state.location.search).toEqual({})
})

test('an old logs URL redirects to the list route with its search', async ({
  onTestFinished,
}) => {
  await page.viewport(414, 896)
  onTestFinished(() => page.viewport(414, 896))

  const { router, view } = await open('/main/logs?level=warning&source=app')
  onTestFinished(() => view.unmount())

  await expect
    .poll(() => router.state.location.pathname)
    .toBe('/main/logs/list')
  expect(router.state.location.search).toEqual({
    level: 'warning',
    source: 'app',
  })
  await expect.element(view.getByText('viewer')).toBeInTheDocument()
})

test('the viewer back link returns to the hub with its source', async ({
  onTestFinished,
}) => {
  await page.viewport(414, 896)
  onTestFinished(() => page.viewport(414, 896))

  const root = createRootRoute({
    component: () => (
      <div className="flex h-dvh w-dvw flex-col">
        <Outlet />
      </div>
    ),
  })
  const logs = LogsRoute.update({
    id: '/main/logs',
    path: '/main/logs',
    getParentRoute: () => root,
  } as never)
  const Viewer = () => (
    <LogsChromeProvider tab="core">
      <LogsLayout source="core">
        {/* A narrow window has the way back in the page title, which each
          source places at the top of its scroll area. */}
        <ScrollArea>
          <LogsPageTitle />
          <p>viewer</p>
        </ScrollArea>
      </LogsLayout>
    </LogsChromeProvider>
  )
  const list = LogsListRoute.update({
    id: '/main/logs/list/',
    path: 'list/',
    getParentRoute: () => logs,
    component: Viewer,
  } as never)
  const index = LogsIndexRoute.update({
    id: '/main/logs/',
    path: '/',
    getParentRoute: () => logs,
  } as never)
  const router = createRouter({
    routeTree: root.addChildren([
      logs.addChildren([list, index]),
    ]) as unknown as AnyRoute,
    history: createMemoryHistory({
      initialEntries: ['/main/logs?source=app&level=warning'],
    }),
  })
  const view = await render(<RouterProvider router={router} />)
  onTestFinished(() => view.unmount())

  await expect
    .poll(() => router.state.location.pathname)
    .toBe('/main/logs/list')
  await view
    .getByRole('link', {
      name: m.navigation_return_to({ page: m.navbar_label_logs() }),
    })
    .click()

  await expect.poll(() => router.state.location.pathname).toBe('/main/logs')
  expect(router.state.location.search).toEqual({ source: 'app' })

  await expect.element(logsNavigation(view)).toBeVisible()
})

test('the selected level is the list route title', async ({
  onTestFinished,
}) => {
  const { router } = await open('/main/logs/list?level=fatal')
  onTestFinished(() => router.history.destroy())

  await expect
    .poll(() =>
      router.state.matches.at(-1)?.staticData.crumb?.title({
        params: {},
        search: { level: LogLevel.Fatal },
      }),
    )
    .toBe(logLevelLabel(LogLevel.Fatal))
})

test('the app and service tabs are offered only where log files can be opened', async ({
  onTestFinished,
}) => {
  // The tabs are in the dock of a wide window.
  await page.viewport(1280, 800)
  onTestFinished(() => page.viewport(414, 896))

  const tabLabels = async (showFiles: boolean) => {
    const root = createRootRoute({ component: Outlet })
    const logs = LogsRoute.update({
      id: '/main/logs',
      path: '/main/logs',
      getParentRoute: () => root,
    } as never)
    const list = LogsListRoute.update({
      id: '/main/logs/list/',
      path: 'list/',
      getParentRoute: () => logs,
      component: () => (
        <LogsChromeProvider tab="core">
          <LogsLayout source="core" showFiles={showFiles}>
            <div />
          </LogsLayout>
        </LogsChromeProvider>
      ),
    } as never)
    const router = createRouter({
      routeTree: root.addChildren([
        logs.addChildren([list]),
      ]) as unknown as AnyRoute,
      history: createMemoryHistory({ initialEntries: ['/main/logs/list'] }),
    })
    const view = await render(<RouterProvider router={router} />)
    onTestFinished(() => view.unmount())

    const labels = () =>
      Array.from(
        view.container.querySelectorAll('[role="radio"]'),
        (radio) => radio.textContent,
      )
    await expect.poll(() => labels().length).toBeGreaterThan(0)
    return labels()
  }

  expect(await tabLabels(true)).toEqual([
    m.logs_source_core(),
    m.logs_process(),
    m.logs_source_app(),
    m.logs_source_service(),
  ])
  expect(await tabLabels(false)).toEqual([m.logs_source_core()])
})
