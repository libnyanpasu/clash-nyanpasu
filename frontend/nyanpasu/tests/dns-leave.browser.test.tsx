import type { PropsWithChildren } from 'react'
import { expect, test, vi, type TestContext } from 'vitest'
import { render } from 'vitest-browser-react'
import { page } from 'vitest/browser'
import { m } from '@/paraglide/messages'
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router'
import { useDnsDraft } from '../src/pages/(main)/main/settings/clash/dns/_modules/dns-draft'
import { Route as DnsRoute } from '../src/pages/(main)/main/settings/clash/dns/route'
import { AllPermissions } from './all-permissions'

const backend = vi.hoisted(() => ({
  config: { dns: { ipv6: false, 'nameserver-policy': {} }, hosts: {} },
  save: vi.fn<(patch: unknown) => Promise<void>>(),
}))
vi.mock('@nyanpasu/query', () => ({
  // The animated outlet freezes live data on the page that slides out.
  ClashWSFreezeBoundary: ({ children }: PropsWithChildren) => children,
  ClashConnectionDetailsFreezeBoundary: ({ children }: PropsWithChildren) =>
    children,
  useClashSystemSettings: () => ({
    query: { data: backend.config },
    upsert: { mutateAsync: backend.save, isPending: false },
  }),
  useConfigFeatures: () => ({
    data: { dns: { keys: { kind: 'values', value: ['ipv6'] } } },
  }),
}))
vi.mock('@/utils/notification', () => ({ message: vi.fn() }))

// Stands for any DNS subpage: shows the draft and edits it.
function Subpage() {
  const { draft, updateDns } = useDnsDraft()

  return (
    <button type="button" onClick={() => updateDns({ ipv6: true })}>
      ipv6 {String(draft.dns.ipv6)}
    </button>
  )
}

async function renderDns(onTestFinished: TestContext['onTestFinished']) {
  backend.save.mockReset()
  backend.save.mockResolvedValue(undefined)

  const root = createRootRoute()
  const dns = createRoute({
    getParentRoute: () => root,
    path: '/main/settings/clash/dns',
    component: DnsRoute.options.component,
  })
  const subpage = (path: string) =>
    createRoute({ getParentRoute: () => dns, path, component: Subpage })
  const router = createRouter({
    routeTree: root.addChildren([
      dns.addChildren([subpage('basic'), subpage('tools')]),
      createRoute({
        getParentRoute: () => root,
        path: '/elsewhere',
        component: () => <p>elsewhere</p>,
      }),
    ]),
    history: createMemoryHistory({
      initialEntries: ['/main/settings/clash/dns/basic'],
    }),
  })

  const view = await render(<RouterProvider router={router as never} />, {
    wrapper: AllPermissions,
  })
  onTestFinished(() => view.unmount())

  const go = (to: string) => {
    router.navigate({ to })
  }
  const path = () => router.state.location.pathname

  return { view, go, path }
}

const dialogTitle = () => page.getByText(m.settings_clash_dns_leave_title())
const button = (name: string) => page.getByRole('button', { name })

test('moves between the DNS pages without asking', async ({
  onTestFinished,
}) => {
  const { go, path } = await renderDns(onTestFinished)

  await button('ipv6 false').click()
  go('/main/settings/clash/dns/tools')

  await expect.poll(path).toBe('/main/settings/clash/dns/tools')
  await expect.element(button('ipv6 true')).toBeVisible()
  expect(dialogTitle().elements()).toHaveLength(0)
})

test('asks before leaving an unsaved draft, and can stay or discard', async ({
  onTestFinished,
}) => {
  const { go, path } = await renderDns(onTestFinished)

  await button('ipv6 false').click()
  go('/elsewhere')

  await expect.element(dialogTitle()).toBeVisible()
  await button(m.unsaved_leave_keep_editing()).click()
  await expect.element(dialogTitle()).not.toBeInTheDocument()
  expect(path()).toBe('/main/settings/clash/dns/basic')

  go('/elsewhere')
  await button(m.unsaved_leave_discard()).click()

  await expect.poll(path).toBe('/elsewhere')
  expect(backend.save).not.toHaveBeenCalled()
})

test('saves and then leaves, and stays when saving fails', async ({
  onTestFinished,
}) => {
  const { go, path } = await renderDns(onTestFinished)
  const save = () =>
    page
      .getByRole('alertdialog')
      .getByRole('button', { name: m.settings_clash_dns_save() })

  await button('ipv6 false').click()
  backend.save.mockRejectedValueOnce(new Error('refused'))
  go('/elsewhere')
  await save().click()

  await expect.element(dialogTitle()).not.toBeInTheDocument()
  expect(path()).toBe('/main/settings/clash/dns/basic')

  go('/elsewhere')
  await save().click()

  await expect.poll(path).toBe('/elsewhere')
  expect(backend.save).toHaveBeenLastCalledWith({
    dns: { ...backend.config.dns, ipv6: true },
    hosts: {},
  })
})
