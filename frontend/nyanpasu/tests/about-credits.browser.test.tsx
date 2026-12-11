import '@/assets/styles/tailwind.css'
import '@nyanpasu/theme/styles/theme.css'
import { afterEach, expect, test, vi } from 'vitest'
import { render } from 'vitest-browser-react'
import { ScrollArea } from '@nyanpasu/ui/scroll-area'
import { m } from '@/paraglide/messages'
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from '@tanstack/react-router'
import type {
  CreditPackage,
  OpenSourceCredits,
} from '../src/pages/(main)/main/settings/about/credits/_modules/use-open-source-credits'
import { Route as PackageRoute } from '../src/pages/(main)/main/settings/about/credits/$source/$package/index'
import { Route as ListRoute } from '../src/pages/(main)/main/settings/about/credits/index'
import { Route as CreditsRoute } from '../src/pages/(main)/main/settings/about/credits/route'

const state = vi.hoisted(() => ({
  credits: null as OpenSourceCredits | null,
  openThat: vi.fn(),
}))

vi.mock(
  '../src/pages/(main)/main/settings/about/credits/_modules/use-open-source-credits',
  () => ({
    useOpenSourceCredits: () => ({
      data: state.credits,
      error: null,
      isPending: false,
    }),
  }),
)
// The transition needs the query providers' freeze boundaries, which a page's
// own behavior does not depend on.
vi.mock('@/components/router/animated-outlet', () => ({
  AnimatedOutletPreset: () => <Outlet />,
}))
vi.mock('@/utils', () => ({ formatError: String }))
vi.mock('@/utils/notification', () => ({ message: vi.fn() }))
vi.mock('@/services/rpc', () => ({
  commands: { openThat: state.openThat },
}))
vi.mock('@tauri-apps/api/core', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tauri-apps/api/core')>()),
  isTauri: () => true,
}))

const BUNDLED: CreditPackage[] = [
  {
    source: 'bundled',
    name: 'mihomo',
    homepage: 'https://github.com/MetaCubeX/mihomo',
    license: 'GPL-3.0-only',
    textIds: ['gpl'],
    kind: 'sidecar',
  },
  {
    source: 'bundled',
    name: 'uwp-tool',
    homepage: 'https://github.com/Kuingsmile/uwp-tool',
    textIds: [],
    kind: 'resource',
    platforms: ['windows'],
    notes: 'Provides enableLoopback.exe.',
  },
]

function credits(crates = 3): OpenSourceCredits {
  return {
    schemaVersion: 1,
    texts: { gpl: 'GNU GENERAL PUBLIC LICENSE', mit: 'MIT License' },
    packages: [
      ...BUNDLED,
      ...Array.from({ length: crates }, (_, index) => ({
        source: 'cargo' as const,
        name: `crate-${String(index).padStart(4, '0')}`,
        version: '1.0.0',
        license: 'MIT OR Apache-2.0',
        textIds: ['mit'],
      })),
      {
        source: 'npm',
        name: 'react',
        version: '19.0.0',
        license: 'MIT',
        textIds: ['mit'],
      },
      {
        source: 'npm',
        name: '@tanstack/react-query',
        version: '5.0.0',
        license: 'MIT',
        textIds: ['mit'],
      },
    ],
  }
}

// The routes are the page's own, placed in a tree like the generated one.
async function renderCredits(path = '/main/settings/about/credits') {
  const rootRoute = createRootRoute({ component: Outlet })
  const settingsRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/main/settings',
    component: () => null,
  })
  const aboutRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/main/settings/about',
    component: Outlet,
  })
  const creditsRoute = CreditsRoute.update({
    id: '/credits',
    path: '/credits',
    getParentRoute: () => aboutRoute,
  } as never)
  const listRoute = ListRoute.update({
    id: '/',
    path: '/',
    getParentRoute: () => creditsRoute,
  } as never)
  const packageRoute = PackageRoute.update({
    id: '/$source/$package/',
    path: '/$source/$package/',
    getParentRoute: () => creditsRoute,
  } as never)

  const router = createRouter({
    routeTree: rootRoute.addChildren([
      settingsRoute,
      aboutRoute.addChildren([
        creditsRoute.addChildren([listRoute, packageRoute]),
      ]),
    ]),
    history: createMemoryHistory({ initialEntries: [path] }),
  })

  const view = await render(
    <ScrollArea className="h-screen w-full">
      <RouterProvider router={router} />
    </ScrollArea>,
  )

  return { view, router }
}

afterEach(() => {
  state.credits = null
  state.openThat.mockReset()
})

test('packages are searchable and filterable by source', async () => {
  state.credits = credits()
  const { view } = await renderCredits()

  await expect.element(view.getByText('crate-0002')).toBeVisible()
  await expect
    .element(view.getByRole('button', { name: /Rust crates\s*3/ }))
    .toBeVisible()

  await view
    .getByRole('searchbox', { name: m.settings_about_credits_search() })
    .fill('gpl')
  await expect.element(view.getByText('mihomo')).toBeVisible()
  await expect.element(view.getByText('react')).not.toBeInTheDocument()

  await view
    .getByRole('searchbox', { name: m.settings_about_credits_search() })
    .fill('')
  await view.getByRole('button', { name: /npm packages/ }).click()
  await expect.element(view.getByText('react')).toBeVisible()
  await expect.element(view.getByText('mihomo')).not.toBeInTheDocument()

  await view
    .getByRole('searchbox', { name: m.settings_about_credits_search() })
    .fill('nothing-matches')
  await expect
    .element(view.getByText(m.settings_about_credits_no_match()))
    .toBeVisible()
})

test('each source is listed under a heading with its count', async () => {
  state.credits = credits()
  const { view } = await renderCredits()

  const sections = () =>
    [
      ...view.container.querySelectorAll<HTMLElement>(
        '[data-slot="credits-section"]',
      ),
    ].map((section) => section.textContent)
  await expect.element(view.getByText('react')).toBeVisible()
  expect(sections()).toEqual([
    `${m.settings_about_credits_source_bundled()}2`,
    `${m.settings_about_credits_source_cargo()}3`,
    `${m.settings_about_credits_source_npm()}2`,
  ])

  const slots = [
    ...view.container.querySelectorAll('[data-slot="credits-list"] > *'),
  ].map((item) => item.getAttribute('data-slot'))
  expect(slots.slice(0, 4)).toEqual([
    'credits-section',
    'credits-row',
    'credits-row',
    'credits-section',
  ])

  await view
    .getByRole('searchbox', { name: m.settings_about_credits_search() })
    .fill('crate-0001')
  await expect
    .poll(sections)
    .toEqual([`${m.settings_about_credits_source_cargo()}1`])
})

test('a package opens its own page with its license text and homepage', async () => {
  state.credits = credits()
  const { view, router } = await renderCredits()

  await view.getByText('mihomo').click()
  await expect
    .poll(() => router.state.location.pathname)
    .toBe('/main/settings/about/credits/bundled/mihomo')
  await expect
    .element(view.getByText('GNU GENERAL PUBLIC LICENSE'))
    .toBeVisible()
  await expect.element(view.getByText('GPL-3.0-only')).toBeVisible()

  await view
    .getByRole('button', {
      name: new RegExp(m.settings_about_credits_homepage()),
    })
    .click()
  expect(state.openThat).toHaveBeenCalledWith(
    'https://github.com/MetaCubeX/mihomo',
  )

  // Back returns to the list, which keeps what was searched.
  await view
    .getByRole('link', {
      name: m.navigation_return_to({
        page: m.settings_about_credits_title(),
      }),
    })
    .click()
  await expect
    .poll(() => router.state.location.pathname)
    .toBe('/main/settings/about/credits')
  await expect.element(view.getByText('mihomo')).toBeVisible()
})

test('a package without a license shows its notes and platforms', async () => {
  state.credits = credits()
  const { view } = await renderCredits(
    '/main/settings/about/credits/bundled/uwp-tool',
  )

  await expect
    .element(view.getByText(m.settings_about_credits_no_license_text()))
    .toBeVisible()
  await expect
    .element(view.getByText('Provides enableLoopback.exe.'))
    .toBeVisible()
  await expect
    .element(
      view.getByText(
        m.settings_about_credits_platforms({ platforms: 'Windows' }),
      ),
    )
    .toBeVisible()
})

test('a scoped npm package is addressed by its name and version', async () => {
  state.credits = credits()
  const { view, router } = await renderCredits()

  await view.getByText('@tanstack/react-query').click()
  await expect
    .poll(() => router.state.location.pathname)
    .toBe('/main/settings/about/credits/npm/%40tanstack%2Freact-query%405.0.0')
  await expect
    .element(view.getByText(m.settings_about_credits_license_text()))
    .toBeVisible()
  await expect.element(view.getByText('5.0.0')).toBeVisible()
})

test('a package missing from the list says so', async () => {
  state.credits = credits()
  const { view } = await renderCredits(
    '/main/settings/about/credits/npm/not-a-package',
  )

  await expect
    .element(view.getByText(m.settings_about_credits_not_found()))
    .toBeVisible()
})

test('the virtual list mounts only the rows in view and reaches its end', async () => {
  state.credits = credits(500)
  const { view } = await renderCredits()

  await expect.element(view.getByText('crate-0000')).toBeVisible()
  // Section headings and package rows alike.
  const rows = () =>
    view.container.querySelectorAll<HTMLElement>(
      '[data-slot="credits-list"] > *',
    )
  expect(rows().length).toBeLessThan(100)

  const viewport = view.container.querySelector<HTMLElement>(
    '[data-slot=scroll-area-viewport]',
  )!
  viewport.scrollTop = viewport.scrollHeight
  await expect.element(view.getByText('react')).toBeVisible()
  expect(rows().length).toBeLessThan(100)
})

test('a build without credits says so', async () => {
  const { view } = await renderCredits()

  await expect
    .element(view.getByText(m.settings_about_credits_missing()))
    .toBeVisible()
})
