import '@/assets/styles/tailwind.css'
import '@nyanpasu/theme/styles/theme.css'
import { expect, test, vi, type TestContext } from 'vitest'
import { render } from 'vitest-browser-react'
import { m } from '@/paraglide/messages'
import { QueryClient } from '@tanstack/react-query'
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router'
import { createTestRpc, rpcWrapper } from '../../query/tests/rpc-test-utils'
import AllowLanSwitch from '../src/pages/(main)/main/settings/clash/network/_modules/allow-lan-switch'
import { AllPermissions } from './all-permissions'

async function mount(onTestFinished: TestContext['onTestFinished']) {
  const patch = vi.fn(() => null)
  const testRpc = createTestRpc({
    clash_api_get_settings: () => ({ 'allow-lan': false }),
    patch_runtime_access: patch,
  })
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  const rootRoute = createRootRoute()
  const router = createRouter({
    routeTree: rootRoute.addChildren([
      createRoute({
        getParentRoute: () => rootRoute,
        path: '/',
        component: AllowLanSwitch,
      }),
      createRoute({
        getParentRoute: () => rootRoute,
        path: '/main/settings/clash/network/lan-addresses',
      }),
    ]),
    history: createMemoryHistory(),
  })

  const Wrapper = rpcWrapper(testRpc.rpc, client)
  const view = await render(
    <Wrapper>
      <RouterProvider router={router} />
    </Wrapper>,
    { wrapper: AllPermissions },
  )
  onTestFinished(async () => {
    await view.unmount()
    client.clear()
    testRpc.rpc.dispose()
  })

  return { view, router, patch }
}

test('toggles allow-lan in place and opens the addresses from the same row', async ({
  onTestFinished,
}) => {
  const { view, router, patch } = await mount(onTestFinished)

  await view.getByRole('switch').click()
  await expect.poll(() => patch).toHaveBeenCalled()
  expect(router.state.location.pathname).toBe('/')

  await view
    .getByRole('link', {
      name: new RegExp(m.settings_clash_settings_allow_lan_label()),
    })
    .click()
  await expect
    .poll(() => router.state.location.pathname)
    .toBe('/main/settings/clash/network/lan-addresses')
})
