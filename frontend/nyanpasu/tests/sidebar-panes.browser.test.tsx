import '@/assets/styles/tailwind.css'
import '@nyanpasu/theme/styles/theme.css'
import type { PropsWithChildren } from 'react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { render } from 'vitest-browser-react'
import { page, userEvent } from 'vitest/browser'
import { SnackbarProvider } from '@nyanpasu/ui/snackbar'
import { TooltipProvider } from '@nyanpasu/ui/tooltip'
import { BlockTaskProvider } from '@/components/providers/block-task-provider'
import ContextMenuProvider from '@/components/providers/context-menu-provider'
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
import { clearMocks, mockIPC } from '@tauri-apps/api/mocks'
import { MobileNavbarDock } from '../src/pages/(main)/_modules/navbar'
import { Route as ProfilesRoute } from '../src/pages/(main)/main/profiles/route'
import { Route as ProxiesRoute } from '../src/pages/(main)/main/proxies/route'
import { AllPermissions } from './all-permissions'
import { TestQueryProvider } from './query-provider'

vi.hoisted(() => {
  vi.stubGlobal('isTauri', true)
})

vi.mock('@tauri-apps/api/webviewWindow', () => ({
  getCurrentWebviewWindow: () => ({ isMinimized: async () => false }),
}))

vi.mock('@nyanpasu/query', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@nyanpasu/query')>()),
  ClashConnectionDetailsFreezeBoundary: ({ children }: PropsWithChildren) =>
    children,
  useClashProxies: () => ({
    proxies: {
      data: {
        groups: [{ name: 'Proxy', type: 'Selector', all: [], hidden: false }],
        nodes: {},
      },
    },
  }),
  useProxyMode: () => ({
    value: { rule: true, global: false, direct: false },
  }),
}))

beforeEach(() =>
  mockIPC((command, args) => {
    const method =
      command === 'call_rpc' ? (args as { method: string }).method : command

    if (method === 'get_profiles') {
      return { current: null, items: [], global_transforms: [], valid: [] }
    }

    return method === 'get_storage_item' ? { value: null, revision: 0 } : null
  }),
)

afterEach(() => {
  clearMocks()
  localStorage.clear()
})

const renderAt = async (width: number, path: string) => {
  await page.viewport(width, 800)

  const queries = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const root = createRootRoute({
    component: () => (
      <div className="relative flex h-dvh flex-col">
        <Outlet />
        <MobileNavbarDock />
      </div>
    ),
  })
  const profiles = createRoute({
    getParentRoute: () => root,
    path: '/main/profiles',
    component: ProfilesRoute.options.component,
    staticData: ProfilesRoute.options.staticData,
  })
  const profileType = createRoute({
    getParentRoute: () => profiles,
    path: '$type',
  })
  const proxies = createRoute({
    getParentRoute: () => root,
    path: '/main/proxies',
    component: ProxiesRoute.options.component,
    validateSearch: ProxiesRoute.options.validateSearch,
    staticData: ProxiesRoute.options.staticData,
  })
  const group = createRoute({
    getParentRoute: () => proxies,
    path: 'group/$name',
  })
  const more = createRoute({ getParentRoute: () => root, path: '/main/more' })
  const router = createRouter({
    routeTree: root.addChildren([
      profiles.addChildren([profileType]),
      proxies.addChildren([group]),
      more,
    ]),
    history: createMemoryHistory({ initialEntries: [path] }),
  })

  const view = await render(<RouterProvider router={router} />, {
    wrapper: ({ children }) => (
      <AllPermissions>
        <TestQueryProvider client={queries}>
          <BlockTaskProvider>
            <TooltipProvider>
              <SnackbarProvider>
                <ContextMenuProvider>
                  <>{children}</>
                </ContextMenuProvider>
              </SnackbarProvider>
            </TooltipProvider>
          </BlockTaskProvider>
        </TestQueryProvider>
      </AllPermissions>
    ),
  })

  return {
    view,
    router,
    find: (selector: string) => document.querySelector<HTMLElement>(selector),
  }
}

test.each([600, 899, 900])(
  'at %ipx the sidebars start with their lists',
  async (width) => {
    for (const [path, sidebar] of [
      ['/main/profiles/profile', 'profiles-sidebar-scroll-area'],
      ['/main/proxies/group/Proxy', 'proxies-sidebar-scroll-area'],
    ]) {
      const { view, find } = await renderAt(width, path!)

      await expect.poll(() => find(`[data-slot="${sidebar}"] a`)).not.toBeNull()
      expect(
        find(`[data-slot="${sidebar}"] [data-slot="page-title"]`),
      ).toBeNull()

      await view.unmount()
    }
  },
)

test.each([599, 600, 899])(
  'at %ipx the navbar leads from the profiles back to more',
  async (width) => {
    // A single pane shows the navbar on the hub only.
    const { view, router, find } = await renderAt(
      width,
      width < 600 ? '/main/profiles' : '/main/profiles/profile',
    )

    await expect
      .poll(() =>
        find('[data-slot="app-navbar-mobile"]')?.hasAttribute('data-hidden'),
      )
      .toBe(false)
    await userEvent.click(
      find(
        `[data-slot="app-navbar-mobile"] [aria-label="${m.navbar_label_more()}"]`,
      )!,
    )

    await expect.poll(() => router.state.location.pathname).toBe('/main/more')

    await view.unmount()
  },
)
