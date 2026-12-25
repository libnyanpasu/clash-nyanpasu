import '@/assets/styles/index.css'
import '@/assets/styles/tailwind.css'
import '@nyanpasu/theme/styles/theme.css'
import { afterEach, expect, test, vi } from 'vitest'
import { render } from 'vitest-browser-react'
import { page } from 'vitest/browser'
import { ToastProvider } from '@nyanpasu/ui/toast'
import { ActivityProvider } from '@/components/activity/activity-provider'
import { BlockTaskProvider } from '@/components/providers/block-task-provider'
import { overwriteGetLocale } from '@/paraglide/runtime'
import { PlatformProvider } from '@nyanpasu/platform/react'
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router'
import { Route as MainRoute } from '../src/pages/(main)/route'

// The navbar is measured here, so its icons need their real size.
vi.mock('./icon-stub', () => ({
  default: (props: React.SVGProps<SVGSVGElement>) => (
    <svg width="24" height="24" viewBox="0 0 24 24" {...props}>
      <rect x="4" y="4" width="16" height="16" fill="currentColor" />
    </svg>
  ),
}))

vi.mock('@/components/auth/capabilities', () => ({
  useCapabilities: () => ({ hasPermissions: () => false }),
}))

vi.mock('@/components/activity/activity-hydrator', () => ({
  ActivityHydrator: ({ children }: { children: React.ReactNode }) => (
    <>{children}</>
  ),
}))

vi.mock('@/components/providers/nyanpasu-update-provider', () => ({
  default: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  useNyanpasuUpdate: () => ({ hasNewVersion: false, isReady: false }),
}))

vi.mock('@/components/router/animated-outlet', () => ({
  AnimatedOutletPreset: ({
    order: _order,
    ...props
  }: Omit<React.ComponentProps<'div'>, 'order'> & { order?: unknown }) => (
    <div {...props} />
  ),
}))

vi.mock('@/components/router/route-crumbs', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('@/components/router/route-crumbs')
  >()),
  useCrumbParent: () => undefined,
}))

vi.mock('@nyanpasu/query', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@nyanpasu/query')>()),
  useClashProxies: () => ({ proxies: { data: undefined } }),
  useLogoEasterEgg: () => ({ query: { data: undefined } }),
}))

vi.mock('../src/pages/(main)/main/profiles/$type/index', () => ({
  Action: { ImportLocalProfile: 'import-local-profile' },
}))

const MainRouteComponent = MainRoute.options.component!

const INSETS = { top: 32, right: 0, bottom: 24, left: 35 }

afterEach(() => {
  document.documentElement.removeAttribute('style')
  document.documentElement.removeAttribute('data-system-bars')
  overwriteGetLocale(() => 'en')
})

const renderLandscape = async (width: number) => {
  await page.viewport(width, 400)
  // Russian has the longest labels.
  overwriteGetLocale(() => 'ru')
  const root = document.documentElement
  root.dataset.systemBars = ''
  for (const [edge, size] of Object.entries(INSETS)) {
    root.style.setProperty(`--safe-area-${edge}`, `${size}px`)
  }

  const router = createRouter({
    routeTree: createRootRoute({
      component: () => (
        <PlatformProvider
          platform={{ surface: 'mobile', clientOs: 'unknown' }}
          bridge="none"
        >
          <BlockTaskProvider>
            <ToastProvider>
              <ActivityProvider>
                <MainRouteComponent />
              </ActivityProvider>
            </ToastProvider>
          </BlockTaskProvider>
        </PlatformProvider>
      ),
    }),
    history: createMemoryHistory(),
  })
  const view = await render(<RouterProvider router={router} />)
  const find = (slot: string) =>
    view.container.querySelector<HTMLElement>(`[data-slot="${slot}"]`)
  await expect.poll(() => find('app-content-container')).not.toBeNull()

  return find
}

const expectInside = (elements: Iterable<Element>, width: number) => {
  for (const element of elements) {
    const rect = element.getBoundingClientRect()
    expect(rect.left).toBeGreaterThanOrEqual(INSETS.left)
    expect(rect.right).toBeLessThanOrEqual(width - INSETS.right)
  }
}

test('a narrower landscape window keeps the whole dock on screen', async () => {
  const find = await renderLandscape(850)

  await expect.poll(() => find('app-navbar-mobile')).not.toBeNull()
  expect(find('app-navbar')).toBeNull()
  expectInside(find('app-navbar-mobile')!.querySelectorAll('a'), 850)
})

test.for([900, 915])(
  'at %ipx every destination and action of the top navbar is reachable',
  async (width) => {
    const find = await renderLandscape(width)
    await expect.poll(() => find('app-navbar')).not.toBeNull()
    const navbar = find('app-navbar')!

    const targets = navbar.querySelectorAll('a, button')
    expect(targets.length).toBeGreaterThanOrEqual(11)
    expectInside(targets, width)
    for (const link of navbar.querySelectorAll('a')) {
      expect(link.getBoundingClientRect().width).toBeGreaterThan(40)
      // Hidden labels still name their links.
      expect(link.textContent?.trim()).toBeTruthy()
    }

    // The colour runs under the cutout, and content ends above the gesture bar.
    expect(navbar.getBoundingClientRect().left).toBe(0)
    expect(navbar.getBoundingClientRect().right).toBe(width)
    expect(getComputedStyle(find('app-content')!).paddingBottom).toBe(
      `${INSETS.bottom}px`,
    )
  },
)

test('a leaving page keeps its insets, and none it holds decides them', async () => {
  const find = await renderLandscape(850)
  const content = find('app-content')!
  const paddingTop = () => getComputedStyle(content).paddingTop
  expect(paddingTop()).toBe(`${INSETS.top}px`)

  // A header that covers the status bar, in a page of a nested outlet.
  const nested = document.createElement('div')
  nested.innerHTML = '<header data-safe-area="top"></header>'
  content.append(nested)
  expect(paddingTop()).toBe('0px')

  content.dataset.outletLeaving = ''
  expect(paddingTop()).toBe('0px')
  delete content.dataset.outletLeaving

  nested.dataset.outletLeaving = ''
  expect(paddingTop()).toBe(`${INSETS.top}px`)
})
