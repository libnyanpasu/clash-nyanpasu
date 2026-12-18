import { expect, test } from 'vitest'
import { render } from 'vitest-browser-react'
import {
  getInAppNavigator,
  registerInAppNavigator,
  routerNavigator,
} from '@/utils/in-app-navigation'
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router'

function memoryRouter(initial: string) {
  const root = createRootRoute()
  const paths = ['/main/dashboard', '/main/profiles', '/editor/profile']
  const router = createRouter({
    routeTree: root.addChildren(
      paths.map((path) => createRoute({ getParentRoute: () => root, path })),
    ),
    history: createMemoryHistory({ initialEntries: [initial] }),
  })
  return router
}

test('the dialog router opens an editor and steps back to the page that opened it', async ({
  onTestFinished,
}) => {
  const router = memoryRouter('/main/profiles')
  const view = await render(<RouterProvider router={router} />)
  onTestFinished(() => view.unmount())
  const navigator = routerNavigator(router)

  navigator.push('/editor/profile?uid=p1')
  await expect.poll(() => navigator.currentPath()).toBe('/editor/profile')

  navigator.back('/main/profiles')
  await expect.poll(() => navigator.currentPath()).toBe('/main/profiles')
})

test('an editor with no earlier page falls back instead of leaving the dialog', async ({
  onTestFinished,
}) => {
  const router = memoryRouter('/editor/profile')
  const view = await render(<RouterProvider router={router} />)
  onTestFinished(() => view.unmount())
  const navigator = routerNavigator(router)

  navigator.back('/main/profiles')

  await expect.poll(() => navigator.currentPath()).toBe('/main/profiles')
})

test('only the navigator that is still registered can be removed', () => {
  const first = { push() {}, back() {}, currentPath: () => '/a' }
  const second = { push() {}, back() {}, currentPath: () => '/b' }

  const removeFirst = registerInAppNavigator(first)
  const removeSecond = registerInAppNavigator(second)
  removeFirst()

  expect(getInAppNavigator()).toBe(second)
  removeSecond()
  expect(getInAppNavigator()).toBeNull()
})
