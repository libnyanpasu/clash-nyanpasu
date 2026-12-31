import { createElement, type ComponentProps, type ReactNode } from 'react'
import { expect, test, vi, type TestContext } from 'vitest'
import { render } from 'vitest-browser-react'
import { page } from 'vitest/browser'
import { SnackbarProvider } from '@nyanpasu/ui/snackbar'
import { TooltipProvider } from '@nyanpasu/ui/tooltip'
import { m } from '@/paraglide/messages'
import type { PlatformInfo } from '@nyanpasu/platform'
import { PlatformProvider } from '@nyanpasu/platform/react'
import type {
  SyncConflict,
  SyncSettingsView,
  SyncStatus,
} from '@nyanpasu/rpc/types'
import { QueryClient } from '@tanstack/react-query'
import { RouterProvider } from '@tanstack/react-router'
import {
  createTestRpc,
  rpcWrapper,
  type RpcHandler,
} from '../../query/tests/rpc-test-utils'
import { Route as ConflictsRoute } from '../src/pages/(main)/main/settings/sync/conflicts/index'
import { Route as SyncRoute } from '../src/pages/(main)/main/settings/sync/index'
import { AllPermissions } from './all-permissions'
import { createPageRouter } from './page-router'

const dialogs = vi.hoisted(() => ({ message: vi.fn(async () => undefined) }))
vi.mock('@/utils/notification', () => ({ message: dialogs.message }))
vi.mock('@/components/page-title', () => ({ PageTitle: () => null }))
vi.mock('@tanstack/react-router', async (importOriginal) => {
  const original =
    await importOriginal<typeof import('@tanstack/react-router')>()
  return {
    ...original,
    Link: ({
      children,
      to,
      ...props
    }: ComponentProps<'a'> & { to?: string; children?: ReactNode }) =>
      createElement('a', { href: to, ...props }, children),
  }
})

const SyncPage = SyncRoute.options.component ?? (() => null)
const ConflictsPage = ConflictsRoute.options.component ?? (() => null)

const desktop: PlatformInfo = { surface: 'desktop', clientOs: 'windows' }

const SETTINGS: SyncSettingsView = {
  settings: {
    enabled: true,
    provider: { kind: 'fs', root: '/mnt/vault' },
    device_name: 'desk',
    conflict_policy: 'manual',
    interval_minutes: 30,
    sync_on_change: true,
    join_strategy: 'prefer_remote',
    network: 'direct',
  },
  credentials_present: false,
  replica_credentials: [],
  provider_kinds: ['fs'],
}

const STATUS: SyncStatus = {
  revision: 1,
  availability: 'enabled',
  phase: 'idle',
  last_result: 'synced',
  open_conflicts: 2,
  blocked_items: [],
}

const CONFLICTS: SyncConflict[] = [
  {
    id: 'c_theme',
    item: 'app/application',
    unit: 'theme_mode',
    kind: 'modify_modify',
    local: '"light"',
    remote: '"dark"',
  },
  {
    id: 'c_language',
    item: 'app/application',
    unit: 'language',
    kind: 'modify_modify',
    local: '"en"',
    remote: '"ja"',
  },
]

async function mount(
  onTestFinished: TestContext['onTestFinished'],
  page: Parameters<typeof createPageRouter>[1],
  handlers: Record<string, RpcHandler> = {},
) {
  const testRpc = createTestRpc({
    get_sync_status: () => STATUS,
    get_sync_settings: () => SETTINGS,
    list_sync_conflicts: () => CONFLICTS,
    list_sync_snapshots: () => [],
    list_sync_devices: () => [],
    resolve_sync_conflicts: () => ({
      outcome: 'synced',
      pushed: 0,
      pulled: 0,
      merged: 2,
      blocked: [],
      conflicts: 0,
    }),
    ...handlers,
  })
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  const Wrapper = rpcWrapper(testRpc.rpc, client)
  const router = createPageRouter('/page', page)
  const view = await render(
    <PlatformProvider platform={desktop}>
      <AllPermissions>
        <Wrapper>
          <TooltipProvider>
            <SnackbarProvider>
              <RouterProvider router={router as never} />
            </SnackbarProvider>
          </TooltipProvider>
        </Wrapper>
      </AllPermissions>
    </PlatformProvider>,
  )
  onTestFinished(async () => {
    await view.unmount()
    client.clear()
    testRpc.rpc.dispose()
    vi.clearAllMocks()
  })

  return { view, testRpc, router }
}

const resolutions = (testRpc: Awaited<ReturnType<typeof mount>>['testRpc']) =>
  testRpc.invoke.mock.calls
    .filter(([name]) => name === 'resolve_sync_conflicts')
    .map(([, params]) => params?.resolutions)

test('open conflicts lead to the conflicts page', async ({
  onTestFinished,
}) => {
  const { view } = await mount(onTestFinished, SyncPage)

  await expect
    .element(
      view.getByRole('link', {
        name: m.settings_sync_conflicts_entry(),
        exact: false,
      }),
    )
    .toHaveAttribute('href', '/main/settings/sync/conflicts')
  await expect
    .element(
      view.getByText(m.settings_sync_conflicts_entry_description({ count: 2 })),
    )
    .toBeVisible()
})

test('choosing a side for every conflict applies them in one request', async ({
  onTestFinished,
}) => {
  const { view, testRpc } = await mount(onTestFinished, ConflictsPage)

  await view
    .getByRole('button', {
      name: m.settings_sync_conflicts_all_local(),
      exact: false,
    })
    .click()
  await view
    .getByRole('button', {
      name: m.settings_sync_conflicts_apply({ chosen: 2, total: 2 }),
    })
    .click()

  await expect.poll(() => resolutions(testRpc)).toHaveLength(1)
  expect(resolutions(testRpc)[0]).toEqual([
    { conflict_id: 'c_theme', choice: 'local' },
    { conflict_id: 'c_language', choice: 'local' },
  ])
})

test('only the chosen conflicts are applied', async ({ onTestFinished }) => {
  const { view, testRpc } = await mount(onTestFinished, ConflictsPage)

  const language = view.getByRole('radiogroup', {
    name: 'app/application · language',
  })
  await language
    .getByRole('radio', {
      name: m.settings_sync_conflict_remote(),
      exact: false,
    })
    .click()
  await expect
    .element(
      language.getByRole('radio', {
        name: m.settings_sync_conflict_remote(),
        exact: false,
      }),
    )
    .toHaveAttribute('aria-checked', 'true')
  await view
    .getByRole('button', {
      name: m.settings_sync_conflicts_apply({ chosen: 1, total: 2 }),
    })
    .click()

  await expect.poll(() => resolutions(testRpc)).toHaveLength(1)
  expect(resolutions(testRpc)[0]).toEqual([
    { conflict_id: 'c_language', choice: 'remote' },
  ])
})

test('without open conflicts the page says so', async ({ onTestFinished }) => {
  const { view } = await mount(onTestFinished, ConflictsPage, {
    list_sync_conflicts: () => [],
  })

  await expect
    .element(view.getByText(m.settings_sync_no_conflicts()))
    .toBeVisible()
})

test('asks before leaving with choices that were not applied', async ({
  onTestFinished,
}) => {
  const { view, testRpc, router } = await mount(onTestFinished, ConflictsPage)
  const path = () => router.state.location.pathname

  await view
    .getByRole('button', {
      name: m.settings_sync_conflicts_all_local(),
      exact: false,
    })
    .click()
  router.history.push('/elsewhere')

  await expect
    .element(page.getByText(m.settings_sync_conflicts_leave_title()))
    .toBeVisible()
  await page
    .getByRole('button', { name: m.unsaved_leave_discard(), exact: true })
    .click()

  await expect.poll(path).toBe('/elsewhere')
  expect(resolutions(testRpc)).toHaveLength(0)
})
