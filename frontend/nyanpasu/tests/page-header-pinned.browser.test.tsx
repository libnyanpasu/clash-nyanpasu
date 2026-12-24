// The unified page header (`PageTitle`) stays pinned to the top of the content
// while a scrolling page scrolls, on the narrow mobile hubs and on the desktop
// settings pages.
import '@nyanpasu/theme/styles/theme.css'
import '@/assets/styles/tailwind.css'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { render } from 'vitest-browser-react'
import { page } from 'vitest/browser'
import { SnackbarProvider } from '@nyanpasu/ui/snackbar'
import { TooltipProvider } from '@nyanpasu/ui/tooltip'
import { ImportUrlProvider } from '@/components/profile-import/import-url-provider'
import { BlockTaskProvider } from '@/components/providers/block-task-provider'
import ContextMenuProvider from '@/components/providers/context-menu-provider'
import { AnimatedOutletPreset } from '@/components/router/animated-outlet'
import type { ProfileItem_Serialize } from '@nyanpasu/rpc/types'
import { QueryClient } from '@tanstack/react-query'
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
  type AnyRoute,
} from '@tanstack/react-router'
import { clearMocks, mockIPC } from '@tauri-apps/api/mocks'
import { Route as MoreRoute } from '../src/pages/(main)/main/more/index'
import { Route as ProfilesIndexRoute } from '../src/pages/(main)/main/profiles/index'
import { Route as ProfilesRoute } from '../src/pages/(main)/main/profiles/route'
import { Route as ProvidersIndexRoute } from '../src/pages/(main)/main/providers/index'
import { Route as ProvidersRoute } from '../src/pages/(main)/main/providers/route'
import { Route as ProxiesIndexRoute } from '../src/pages/(main)/main/proxies/index'
import { Route as ProxiesRoute } from '../src/pages/(main)/main/proxies/route'
import { DEBUG_PAGE_UNLOCKED_STORAGE_KEY } from '../src/pages/(main)/main/settings/_modules/debug-visibility'
import { Route as DeveloperDebugIndexRoute } from '../src/pages/(main)/main/settings/about/developer-debug/index'
import { Route as DeveloperDebugRoute } from '../src/pages/(main)/main/settings/about/developer-debug/route'
import { Route as SettingsIndexRoute } from '../src/pages/(main)/main/settings/index'
import { Route as SettingsRoute } from '../src/pages/(main)/main/settings/route'
import { TestQueryProvider } from './query-provider'

vi.hoisted(() => {
  vi.stubGlobal('isTauri', true)
})

// The outlet freezes the clash streams of a leaving page; none run here.
vi.mock('@nyanpasu/query', async (importOriginal) => {
  const Through = ({ children }: { children: ReactNode }) => children

  return {
    ...(await importOriginal<typeof import('@nyanpasu/query')>()),
    ClashWSFreezeBoundary: Through,
    ClashConnectionDetailsFreezeBoundary: Through,
  }
})

// The debug sections read the Tauri window, the updater and the backend, which
// the header does not need. Each stands in as a block that makes the page tall.
vi.mock(
  '../src/pages/(main)/main/settings/about/developer-debug/_modules/block-task-viewer',
  () => ({ default: () => <div style={{ height: 300 }} /> }),
)
vi.mock(
  '../src/pages/(main)/main/settings/about/developer-debug/_modules/changelog-preview',
  () => ({ default: () => <div style={{ height: 300 }} /> }),
)
vi.mock(
  '../src/pages/(main)/main/settings/about/developer-debug/_modules/configuration-status',
  () => ({ default: () => <div style={{ height: 300 }} /> }),
)
vi.mock(
  '../src/pages/(main)/main/settings/about/developer-debug/_modules/crash-simulation',
  () => ({ default: () => <div style={{ height: 300 }} /> }),
)
vi.mock(
  '../src/pages/(main)/main/settings/about/developer-debug/_modules/error-reporting-debug',
  () => ({ default: () => <div style={{ height: 300 }} /> }),
)
vi.mock(
  '../src/pages/(main)/main/settings/about/developer-debug/_modules/kv-storage',
  () => ({ default: () => <div style={{ height: 300 }} /> }),
)
vi.mock(
  '../src/pages/(main)/main/settings/about/developer-debug/_modules/mock-connections-switch',
  () => ({ default: () => <div style={{ height: 300 }} /> }),
)
vi.mock(
  '../src/pages/(main)/main/settings/about/developer-debug/_modules/mock-traffic-switch',
  () => ({ default: () => <div style={{ height: 300 }} /> }),
)
vi.mock(
  '../src/pages/(main)/main/settings/about/developer-debug/_modules/window-debug',
  () => ({ default: () => <div style={{ height: 300 }} /> }),
)

const VIEWPORT_HEIGHT = 500

const profile = (uid: string): ProfileItem_Serialize => ({
  type: 'config',
  uid,
  name: uid,
  config: {
    type: 'file',
    transforms: [],
    source: {
      type: 'local',
      binding: { type: 'managed', file: `${uid}.yaml` },
    },
  },
})

const provider = (name: string) => ({
  name,
  type: 'Rule',
  vehicleType: 'HTTP',
  updatedAt: '2026-09-30T00:00:00Z',
  subscriptionInfo: null,
  proxyCount: 1,
  ruleCount: 10,
  behavior: 'domain',
  format: 'yaml',
})

const providers = (prefix: string) =>
  Object.fromEntries(
    Array.from({ length: 24 }, (_, index) => {
      const name = `${prefix}-${index}`
      return [name, provider(name)]
    }),
  )

const proxyGroups = Array.from({ length: 12 }, (_, index) => ({
  name: `Group-${index}`,
  type: 'Selector',
  all: ['node-1'],
  now: 'node-1',
  fixed: null,
  delayKey: '',
  expectedStatus: null,
  hidden: false,
  iconConfigured: false,
  capabilities: { select: true, clearFixed: true },
}))

beforeEach(() => {
  mockIPC((command, args) => {
    const { method } = args as { method: string }

    if (command !== 'call_rpc') throw new Error(`Unexpected command ${command}`)

    switch (method) {
      case 'get_profiles':
        return {
          current: null,
          valid: [],
          global_transforms: [],
          items: [profile('work')],
        }
      case 'get_profiles_listing':
        return {
          current: 'p',
          global_transforms: [],
          items: [],
          folders: [],
          proxy_group_layouts: {},
        }
      case 'get_proxies':
        return {
          global: null,
          groups: proxyGroups,
          nodes: {
            'node-1': {
              name: 'node-1',
              type: 'Shadowsocks',
              history: [{ time: '2026-10-24T00:00:00Z', delay: 100 }],
              udp: true,
              id: null,
              now: null,
              all: null,
              testUrl: null,
              expectedStatus: null,
              fixed: null,
              hidden: null,
              icon: null,
              emptyFallback: null,
              provider: null,
            },
          },
        }
      case 'get_proxy_group_icons':
        return {}
      case 'clash_api_get_providers_proxies':
        return providers('proxies')
      case 'clash_api_get_providers_rules':
        return providers('rules')
      default:
        return null
    }
  })
  window.localStorage.setItem(DEBUG_PAGE_UNLOCKED_STORAGE_KEY, 'true')
})

afterEach(() => {
  clearMocks()
  window.localStorage.removeItem(DEBUG_PAGE_UNLOCKED_STORAGE_KEY)
})

const rootRoute = createRootRoute({
  component: () => (
    <div className="bg-surface flex h-dvh w-dvw flex-col overflow-hidden">
      {/* The application's own content outlet. */}
      <AnimatedOutletPreset
        className="flex min-h-0 flex-1 flex-col overflow-hidden [&>div]:min-h-0 [&>div]:flex-1"
        data-slot="app-content"
      />
    </div>
  ),
})

const moreRoute = MoreRoute.update({
  id: '/main/more/',
  path: '/main/more',
  getParentRoute: () => rootRoute,
} as never)

const profilesRoute = ProfilesRoute.update({
  id: '/main/profiles',
  path: '/main/profiles',
  getParentRoute: () => rootRoute,
} as never)

const profilesIndexRoute = ProfilesIndexRoute.update({
  id: '/main/profiles/',
  path: '/',
  getParentRoute: () => profilesRoute,
} as never)

const providersRoute = ProvidersRoute.update({
  id: '/main/providers',
  path: '/main/providers',
  getParentRoute: () => rootRoute,
} as never)

const providersIndexRoute = ProvidersIndexRoute.update({
  id: '/main/providers/',
  path: '/',
  getParentRoute: () => providersRoute,
} as never)

const settingsRoute = SettingsRoute.update({
  id: '/main/settings',
  path: '/main/settings',
  getParentRoute: () => rootRoute,
} as never)

const settingsIndexRoute = SettingsIndexRoute.update({
  id: '/main/settings/',
  path: '/',
  getParentRoute: () => settingsRoute,
} as never)

const proxiesRoute = ProxiesRoute.update({
  id: '/main/proxies',
  path: '/main/proxies',
  getParentRoute: () => rootRoute,
} as never)

const proxiesIndexRoute = ProxiesIndexRoute.update({
  id: '/main/proxies/',
  path: '/',
  getParentRoute: () => proxiesRoute,
} as never)

const developerDebugRoute = DeveloperDebugRoute.update({
  id: '/main/settings/about/developer-debug',
  path: '/about/developer-debug',
  getParentRoute: () => settingsRoute,
} as never)

const developerDebugIndexRoute = DeveloperDebugIndexRoute.update({
  id: '/main/settings/about/developer-debug/',
  path: '/',
  getParentRoute: () => developerDebugRoute,
} as never)

async function open(width: number, initialEntry: string) {
  await page.viewport(width, VIEWPORT_HEIGHT)

  const router = createRouter({
    routeTree: rootRoute.addChildren([
      moreRoute,
      profilesRoute.addChildren([profilesIndexRoute]),
      providersRoute.addChildren([providersIndexRoute]),
      proxiesRoute.addChildren([proxiesIndexRoute]),
      settingsRoute.addChildren([
        settingsIndexRoute,
        developerDebugRoute.addChildren([developerDebugIndexRoute]),
      ]),
    ] as never) as unknown as AnyRoute,
    history: createMemoryHistory({ initialEntries: [initialEntry] }),
  })
  const queries = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })

  const view = await render(
    <TestQueryProvider client={queries}>
      <BlockTaskProvider>
        <TooltipProvider>
          <ImportUrlProvider>
            <SnackbarProvider>
              <ContextMenuProvider>
                <RouterProvider router={router} />
              </ContextMenuProvider>
            </SnackbarProvider>
          </ImportUrlProvider>
        </TooltipProvider>
      </BlockTaskProvider>
    </TestQueryProvider>,
  )

  return { view, queries }
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 300))

/**
 * Scrolls every scroll area around the page header to its end, then returns
 * the header's distance from the top of the window and whether the header
 * itself, rather than a sibling sticking at the same offset, is what shows at
 * its centre.
 */
async function scrollToEnd(selector: string) {
  const bar = document.querySelector<HTMLElement>(
    `${selector} [data-slot="page-title"]`,
  )
  expect(bar).not.toBeNull()

  const scrollable = document.querySelector<HTMLElement>(selector)!
  const viewports = [
    scrollable.closest<HTMLElement>('[data-slot="scroll-area-viewport"]'),
    ...scrollable.querySelectorAll<HTMLElement>(
      '[data-slot="scroll-area-viewport"]',
    ),
  ].filter((viewport) => viewport !== null)

  // The header must have something to scroll past.
  expect(
    viewports.some((viewport) => viewport.scrollHeight > viewport.clientHeight),
  ).toBe(true)

  for (const viewport of viewports) viewport.scrollTop = viewport.scrollHeight
  await settle()

  const rect = bar!.getBoundingClientRect()
  const centre = document.elementFromPoint(
    rect.left + rect.width / 2,
    rect.top + rect.height / 2,
  )

  const heading = bar!.querySelector<HTMLElement>(
    '[data-slot="page-title-heading"]',
  )
  const backdrop = bar!.querySelector<HTMLElement>('[data-glass-surface]')

  return {
    top: rect.top,
    covered: !bar!.contains(centre),
    collapsed: bar!.getAttribute('data-show-title') === 'true',
    headingTransform: heading ? getComputedStyle(heading).transform : '',
    backdropOpacity: backdrop ? getComputedStyle(backdrop).opacity : '',
  }
}

test('the profiles hub keeps its header pinned while it scrolls', async ({
  onTestFinished,
}) => {
  const { view, queries } = await open(599, '/main/profiles')
  onTestFinished(async () => {
    await view.unmount()
    queries.clear()
  })

  await expect
    .poll(() => document.querySelector('[data-slot="page-title"]'))
    .not.toBeNull()

  const { top, covered, collapsed } = await scrollToEnd(
    '[data-slot="profiles-sidebar-scroll-area"]',
  )

  expect(top).toBe(0)
  expect(covered).toBe(false)
  expect(collapsed).toBe(true)
})

test('the providers hub keeps its header pinned while it scrolls', async ({
  onTestFinished,
}) => {
  const { view, queries } = await open(604, '/main/providers')
  onTestFinished(async () => {
    await view.unmount()
    queries.clear()
  })

  await expect
    .poll(() => document.querySelector('[data-slot="providers-group-title"]'))
    .not.toBeNull()

  const { top, covered, collapsed } = await scrollToEnd(
    '[data-slot="providers-content-scroll-area"]',
  )

  expect(top).toBe(0)
  expect(covered).toBe(false)
  expect(collapsed).toBe(true)
})

test('the developer options header stays above the sticky switch', async ({
  onTestFinished,
}) => {
  const { view, queries } = await open(
    1280,
    '/main/settings/about/developer-debug',
  )
  onTestFinished(async () => {
    await view.unmount()
    queries.clear()
  })

  await expect
    .poll(() =>
      document.querySelector('[data-slot="developer-debug-sticky-switch"]'),
    )
    .not.toBeNull()

  const { top, covered, collapsed } = await scrollToEnd(
    '[data-slot="settings-content-scroll-area"]',
  )

  expect(top).toBe(0)
  expect(covered).toBe(false)
  expect(collapsed).toBe(true)
})

test('the more page keeps its unified header pinned while it scrolls', async ({
  onTestFinished,
}) => {
  const { view, queries } = await open(414, '/main/more')
  onTestFinished(async () => {
    await view.unmount()
    queries.clear()
  })

  await expect
    .poll(() =>
      document.querySelector(
        '[data-slot="more-scroll-area"] [data-slot="page-title"]',
      ),
    )
    .not.toBeNull()

  const { top, covered, collapsed } = await scrollToEnd(
    '[data-slot="more-scroll-area"]',
  )

  expect(top).toBe(0)
  expect(covered).toBe(false)
  expect(collapsed).toBe(true)
})

test('the settings hub collapses and pins its header while it scrolls', async ({
  onTestFinished,
}) => {
  const { view, queries } = await open(414, '/main/settings')
  onTestFinished(async () => {
    await view.unmount()
    queries.clear()
  })

  await expect
    .poll(() =>
      document.querySelector(
        '[data-slot="settings-sidebar-scroll-area"] [data-slot="page-title"]',
      ),
    )
    .not.toBeNull()

  const { top, covered, collapsed, headingTransform, backdropOpacity } =
    await scrollToEnd('[data-slot="settings-sidebar-scroll-area"]')

  expect(top).toBe(0)
  expect(covered).toBe(false)
  expect(collapsed).toBe(true)
  expect(headingTransform).toBe('matrix(0.6667, 0, 0, 0.6667, 0, 0)')
  expect(backdropOpacity).toBe('1')
})

test('the proxies hub collapses and pins its header while it scrolls', async ({
  onTestFinished,
}) => {
  const { view, queries } = await open(414, '/main/proxies')
  onTestFinished(async () => {
    await view.unmount()
    queries.clear()
  })

  await expect
    .poll(() =>
      document.querySelector(
        '[data-slot="proxies-sidebar-scroll-area"] [data-slot="page-title"]',
      ),
    )
    .not.toBeNull()

  const { top, covered, collapsed } = await scrollToEnd(
    '[data-slot="proxies-sidebar-scroll-area"]',
  )

  expect(top).toBe(0)
  expect(covered).toBe(false)
  expect(collapsed).toBe(true)
})

test('a page that barely overflows can still finish collapsing its title', async ({
  onTestFinished,
}) => {
  const { view, queries } = await open(414, '/main/more')
  onTestFinished(async () => {
    await view.unmount()
    queries.clear()
  })

  await expect
    .poll(() =>
      document.querySelector(
        '[data-slot="more-scroll-area"] [data-slot="page-title"]',
      ),
    )
    .not.toBeNull()

  const viewport = document
    .querySelector('[data-slot="page-title"]')!
    .closest<HTMLElement>('[data-slot="scroll-area-viewport"]')!
  const content = viewport.firstElementChild as HTMLElement

  // Leave the page 20px taller than the window.
  await page.viewport(414, content.scrollHeight - 20)

  await expect
    .poll(() => viewport.scrollHeight - viewport.clientHeight)
    .toBe(88)
})
