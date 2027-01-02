import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'
import '@/assets/styles/tailwind.css'
import '@nyanpasu/theme/styles/theme.css'
import { page, userEvent } from 'vitest/browser'
import { ScrollArea } from '@nyanpasu/ui/scroll-area'
import { SharedTooltip } from '@nyanpasu/ui/shared-tooltip'
import { SnackbarProvider } from '@nyanpasu/ui/snackbar'
import { TooltipProvider } from '@nyanpasu/ui/tooltip'
import { ImportUrlProvider } from '@/components/profile-import/import-url-provider'
import { BlockTaskProvider } from '@/components/providers/block-task-provider'
import ContextMenuProvider from '@/components/providers/context-menu-provider'
import { GridViewProfile } from '@/pages/(main)/main/profiles/_modules/profile-card'
import ProfilesDndProvider from '@/pages/(main)/main/profiles/_modules/profiles-dnd-provider'
import ProfilesLayoutProvider from '@/pages/(main)/main/profiles/_modules/profiles-layout-provider'
import ProfilesHeader from '@/pages/(main)/main/profiles/$type/_modules/profiles-header'
import ProfilesList from '@/pages/(main)/main/profiles/$type/_modules/profiles-list'
import { m } from '@/paraglide/messages'
import { getLocale, overwriteGetLocale } from '@/paraglide/runtime'
import { ask } from '@/utils/notification'
import { DragDropProvider } from '@dnd-kit/react'
import { ClashWSProvider } from '@nyanpasu/query/provider'
import { RpcFailure } from '@nyanpasu/rpc'
import type { ProfileItem_Serialize } from '@nyanpasu/rpc/types'
import { QueryClient } from '@tanstack/react-query'
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet as RouterOutlet,
  RouterProvider,
} from '@tanstack/react-router'
import { mockIPC } from '@tauri-apps/api/mocks'
import { DEFAULT_TEST_CAPABILITIES, TestQueryProvider } from './query-provider'

vi.hoisted(() => {
  vi.stubGlobal('isTauri', true)
})
vi.mock('@/pages/(main)/main/profiles/$type/index', () => ({
  Route: { useParams: () => ({ type: 'profile' }) },
}))
vi.mock('@/utils/notification', () => ({ message: vi.fn(), ask: vi.fn() }))

const RUNNING_CORE_SUMMARY = {
  host: 'local',
  connectivity: { kind: 'connected' },
  state: { Running: {} },
  healthy: true,
  controller: 'UnixSocket',
  state_changed_at: 1_700_000_000_000,
}

const STOPPED_ERROR_CORE_SUMMARY = {
  host: 'local',
  connectivity: { kind: 'connected' },
  state: { Stopped: { reason_kind: 'error', has_reason: true } },
  healthy: false,
  controller: null,
  state_changed_at: 1_700_000_000_000,
}

const IDLE_SYNC_SUMMARY = {
  scheduled: false,
  next_run_at: null,
  active: [],
  journal_degraded: false,
  has_registration_error: false,
  history_limit: 20,
}

const profile = (uid: string, remote: boolean): ProfileItem_Serialize => ({
  type: 'config',
  uid,
  name: remote
    ? 'Flower_Trojan.yaml'
    : 'Local profile with a very long name to check narrow windows',
  config: {
    type: 'file',
    transforms: [],
    source: remote
      ? {
          type: 'remote',
          file: `${uid}.yaml`,
          url: 'https://example.com/sub',
          updated_at: 1780000000,
          option: {
            with_proxy: false,
            self_proxy: false,
            update_interval_minutes: 0,
          },
          subscription: {
            upload: 4 * 1024 ** 3,
            download: 60 * 1024 ** 3,
            total: 200 * 1024 ** 3,
            expire: 1800000000,
          },
        }
      : { type: 'local', binding: { type: 'managed', file: `${uid}.yaml` } },
  },
})

const findButton = (root: Element, label: string) =>
  Array.from(root.querySelectorAll('button')).find(
    (button) =>
      button.getAttribute('aria-label') === label ||
      button.textContent?.trim() === label,
  )

test.for(['en', 'zh-cn'] as const)(
  'profile cards in %s preserve subscription, flat meters, details links, and activation behavior',
  async (locale, { onTestFinished }) => {
    await page.viewport(1200, 900)
    vi.stubGlobal('isTauri', true)
    const previousGetLocale = getLocale
    overwriteGetLocale(() => locale)
    const items = [profile('local', false), profile('remote', true)]
    let current = 'remote'
    const updates: unknown[] = []
    mockIPC(
      (command, args) => {
        const wire = args as {
          method: string
          params: { uid: string; option: unknown }
        }
        const method = command === 'call_rpc' ? wire.method : command
        if (method === 'read_profile_file') {
          expect(wire.params.uid).toBe('local')
          return 'proxies: [{name: Node}]\nproxy-groups: [{name: Group}]\nrules: [MATCH,DIRECT]'
        }
        if (method === 'get_storage_item') return { value: null, revision: 0 }
        if (method === 'get_profiles' || method === 'get_profiles_listing')
          return { current, items, global_transforms: [], valid: [] }
        if (method === 'get_core_status_summary') return RUNNING_CORE_SUMMARY
        if (method === 'get_profile_sync_status_summary')
          return IDLE_SYNC_SUMMARY
        if (method === 'get_verge_config') return {}
        if (method === 'get_service_status') return { status: 'not_installed' }
        if (method === 'get_clash_config') return {}
        if (method === 'clash_api_get_settings') return {}
        if (method === 'activate_profile') {
          current = wire.params.uid
          return { status: 'committed', value: null }
        }
        if (method === 'query_traffic_report') {
          expect(
            (
              wire.params as unknown as {
                request: { query: { filters: unknown[] } }
              }
            ).request.query.filters,
          ).toEqual([{ dimension: 'profile', value: 'local' }])
          return {
            total: {
              bytes: { upload: 1024 ** 3, download: 3 * 1024 ** 3 },
              connections: 12,
            },
            current_rate: null,
            rankings: [],
            topology: null,
          }
        }
        if (method === 'delete_clash_connections')
          return { status: 'committed', value: null }
        if (method === 'update_profile') {
          updates.push([wire.params.uid, wire.params.option])
          return { status: 'committed', value: null }
        }
        throw new Error(`Unexpected RPC ${method}`)
      },
      { shouldMockEvents: true },
    )
    const queries = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    })
    const container = document.createElement('div')
    container.style.width = '960px'
    container.className =
      'bg-surface-container-low dark:bg-surface text-on-surface'
    document.body.append(container)
    const root = createRoot(container)
    const rootRoute = createRootRoute({
      component: () => (
        <TestQueryProvider client={queries}>
          <BlockTaskProvider>
            <TooltipProvider>
              <SharedTooltip>
                <ImportUrlProvider>
                  <SnackbarProvider>
                    <ContextMenuProvider>
                      <div>
                        <ProfilesLayoutProvider>
                          <ProfilesDndProvider>
                            <RouterOutlet />
                          </ProfilesDndProvider>
                        </ProfilesLayoutProvider>
                      </div>
                    </ContextMenuProvider>
                  </SnackbarProvider>
                </ImportUrlProvider>
              </SharedTooltip>
            </TooltipProvider>
          </BlockTaskProvider>
        </TestQueryProvider>
      ),
    })
    const listRoute = createRoute({
      getParentRoute: () => rootRoute,
      path: '/',
      component: () => (
        <ScrollArea>
          <ProfilesHeader />
          <ProfilesList className="p-4 pt-0" />
        </ScrollArea>
      ),
    })
    const detailRoute = createRoute({
      getParentRoute: () => rootRoute,
      path: '/main/profiles/$type/detail/$uid',
      component: () => <p data-testid="detail-view">detail</p>,
    })
    const router = createRouter({
      routeTree: rootRoute.addChildren([listRoute, detailRoute]),
      history: createMemoryHistory({ initialEntries: ['/'] }),
    })
    root.render(<RouterProvider router={router} />)
    onTestFinished(() => {
      root.unmount()
      container.remove()
      queries.clear()
      vi.unstubAllGlobals()
      document.documentElement.classList.remove('dark')
      overwriteGetLocale(previousGetLocale)
    })
    const card = (uid: string) =>
      container.querySelector<HTMLElement>(`[data-profile-uid="${uid}"]`)!
    await expect
      .poll(
        () =>
          card('remote')?.querySelector('[data-slot="profile-card-remaining"]')
            ?.textContent,
      )
      .toBe('136 GiB')
    const meter = card('remote').querySelector('[role="meter"]')!
    expect(meter.getAttribute('aria-valuenow')).toBe('68')
    expect(meter.getAttribute('data-variant')).toBe('flat')
    expect(meter.getAttribute('data-size')).toBe('sm')
    expect(
      meter.querySelector('[data-slot="linear-progress-stop"]'),
    ).not.toBeNull()

    await expect
      .poll(
        () =>
          card('local')?.querySelector('[data-slot="profile-card-remaining"]')
            ?.textContent,
      )
      .toBe('4 GiB')
    await expect
      .poll(
        () =>
          card('local').querySelector(
            '[data-slot="profile-card-content-summary"]',
          )?.textContent,
        { timeout: 5_000 },
      )
      .toContain(m.profile_card_nodes() + '1')
    expect(card('local').textContent).not.toContain(
      m.dashboard_widget_traffic_report_download({ value: '' }),
    )
    expect(card('local').textContent).not.toContain(
      m.dashboard_widget_traffic_report_upload({ value: '' }),
    )

    // No gradient canvas; active card has StatusShape, inactive card does not.
    expect(card('remote').querySelector('canvas')).toBeNull()
    expect(
      card('remote')
        .querySelector('[data-slot="status-shape"]')
        ?.getAttribute('data-state'),
    ).toBe('active')
    expect(card('local').querySelector('[data-slot="status-shape"]')).toBeNull()

    // Status chip is FIRST in the chip row on the active card.
    const chipRow = card('remote').querySelector(
      '[data-slot="profile-card-type"]',
    )!
    expect(chipRow.firstElementChild?.getAttribute('data-slot')).toBe(
      'profile-card-status-badge',
    )
    expect(chipRow.firstElementChild?.textContent).toBe(
      m.profile_is_active_label(),
    )

    // Profile name is a link to the detail page on both active and inactive cards.
    expect(
      card('remote')
        .querySelector<HTMLAnchorElement>(
          '[data-slot="profile-card-name-link"]',
        )
        ?.getAttribute('href'),
    ).toBe('/main/profiles/profile/detail/remote')
    expect(
      card('local')
        .querySelector<HTMLAnchorElement>(
          '[data-slot="profile-card-name-link"]',
        )
        ?.getAttribute('href'),
    ).toBe('/main/profiles/profile/detail/local')

    // Config cards do not have an edit button (edit stays on the detail page).
    expect(
      findButton(card('remote'), m.profile_view_content_title()),
    ).toBeUndefined()
    expect(
      findButton(card('remote'), m.profile_detail_edit_content()),
    ).toBeUndefined()
    expect(
      findButton(card('local'), m.profile_view_content_title()),
    ).toBeUndefined()

    // Details text link sits in the active card footer.
    const detailsLink = Array.from(card('remote').querySelectorAll('a')).find(
      (link) => link.textContent?.trim() === m.common_details(),
    )
    expect(detailsLink?.getAttribute('href')).toBe(
      '/main/profiles/profile/detail/remote',
    )

    // In the smallest window the active card grows to hold its expiry line.
    await page.viewport(390, 600)
    container.style.width = '390px'
    await expect
      .poll(() => {
        const content = card('remote').querySelector(
          '[data-slot="profile-card-subscription"]',
        )!.parentElement!
        return content.scrollHeight - content.clientHeight
      })
      .toBeLessThanOrEqual(0)
    await page.viewport(1200, 900)
    container.style.width = '960px'

    const updateButton = findButton(
      card('remote'),
      m.profile_subscription_update(),
    )!
    updateButton.click()
    await expect.poll(() => updates).toEqual([['remote', null]])
    await expect
      .poll(
        () =>
          card('remote').querySelector(
            '[data-slot="profile-card-status-badge"]',
          )?.textContent,
      )
      .toBe(m.profile_is_active_label())

    // Dragging is disabled, but the active card still has a context menu.
    await userEvent.click(
      card('remote').querySelector('[data-slot="profile-card-title"]')!,
      { button: 'right', force: true },
    )
    await expect
      .element(
        page.getByRole('menuitem', { name: m.profile_deactivate_title() }),
      )
      .toBeVisible()
    await expect
      .element(page.getByRole('menuitem', { name: m.profile_delete_title() }))
      .toBeVisible()
    await userEvent.keyboard('{Escape}')

    const activateButton = findButton(card('local'), m.profile_card_activate())!
    expect(activateButton.textContent).toContain(m.profile_card_activate())
    activateButton.click()
    await expect.poll(() => card('local').dataset.active).toBe('true')
    expect(findButton(card('local'), m.profile_card_activate())).toBeUndefined()
    expect(
      findButton(card('local'), m.profile_is_active_label()),
    ).toBeUndefined()
    expect(card('local').querySelector('[role="meter"]')).toBeNull()
    // Local profile without subscription uses Details as its tonal primary link.
    const localDetailsLink = Array.from(
      card('local').querySelectorAll('a'),
    ).find((link) => link.textContent?.trim() === m.common_details())
    expect(localDetailsLink?.getAttribute('href')).toBe(
      '/main/profiles/profile/detail/local',
    )

    queries.setQueriesData(
      { queryKey: ['traffic-report'] },
      {
        total: { bytes: { upload: 0, download: 0 }, connections: 0 },
        current_rate: null,
        rankings: [],
        topology: null,
      },
    )
    await expect
      .poll(
        () =>
          card('local')?.querySelector('[data-slot="profile-card-remaining"]')
            ?.textContent,
      )
      .toBe('0 B')
    expect(card('local').textContent).not.toContain(
      m.topology_connection_count({ count: 0 }),
    )
    expect(card('local').textContent).not.toContain(
      m.dashboard_widget_traffic_report_upload({ value: '0 B' }),
    )
    expect(card('local').querySelector('[role="meter"]')).toBeNull()

    const unknown = profile('remote', true)
    if (
      unknown.type === 'config' &&
      unknown.config.type === 'file' &&
      unknown.config.source.type === 'remote'
    )
      unknown.config.source.subscription = {
        upload: null,
        download: null,
        total: null,
        expire: null,
      }
    queries.setQueryData(['getProfiles'], {
      current: 'remote',
      items: [unknown],
      global_transforms: [],
      valid: [],
    })
    await expect
      .poll(() => card('remote')?.textContent)
      .toContain(m.profile_card_quota_unknown())
    expect(card('remote').querySelector('[role="meter"]')).toBeNull()
  },
)

test('active remote card shows inline error and Retry on update failure, keeps Details enabled while busy, and recovers on retry', async ({
  onTestFinished,
}) => {
  await page.viewport(1200, 900)
  vi.stubGlobal('isTauri', true)

  const items = [profile('remote', true)]
  let failOnce = true
  const pendingUpdate: { resolve?: () => void } = {}
  const updateCalls: string[] = []

  mockIPC(
    (command, args) => {
      const wire = args as { method: string; params: { uid: string } }
      const method = command === 'call_rpc' ? wire.method : command
      if (method === 'get_storage_item') return { value: null, revision: 0 }
      if (method === 'get_profiles' || method === 'get_profiles_listing')
        return {
          current: 'remote',
          items: [...items],
          global_transforms: [],
          valid: [],
        }
      if (method === 'get_core_status_summary') return RUNNING_CORE_SUMMARY
      if (method === 'get_profile_sync_status_summary') return IDLE_SYNC_SUMMARY
      if (method === 'get_verge_config') return {}
      if (method === 'get_service_status') return { status: 'not_installed' }
      if (method === 'get_clash_config') return {}
      if (method === 'clash_api_get_settings') return {}
      if (method === 'update_profile') {
        updateCalls.push(wire.params.uid)
        if (failOnce) {
          failOnce = false
          return Promise.reject(
            new RpcFailure('update_profile', {
              kind: 'application_error',
              message: 'Connection timed out',
              code: 'fetch_subscription_failed',
              retryable: true,
              operation_id: 'op-1',
            }),
          )
        }
        return new Promise((resolve) => {
          pendingUpdate.resolve = () =>
            resolve({ status: 'committed', value: null })
        })
      }
      throw new Error(`Unexpected RPC ${method}`)
    },
    { shouldMockEvents: true },
  )

  const queries = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  const container = document.createElement('div')
  container.style.width = '960px'
  document.body.append(container)
  const root = createRoot(container)
  const rootRoute = createRootRoute({
    component: () => (
      <TestQueryProvider client={queries}>
        <BlockTaskProvider>
          <TooltipProvider>
            <SharedTooltip>
              <ImportUrlProvider>
                <SnackbarProvider>
                  <ContextMenuProvider>
                    <div>
                      <ProfilesLayoutProvider>
                        <ProfilesDndProvider>
                          <ScrollArea>
                            <ProfilesList className="p-4 pt-0" />
                          </ScrollArea>
                        </ProfilesDndProvider>
                      </ProfilesLayoutProvider>
                    </div>
                  </ContextMenuProvider>
                </SnackbarProvider>
              </ImportUrlProvider>
            </SharedTooltip>
          </TooltipProvider>
        </BlockTaskProvider>
      </TestQueryProvider>
    ),
  })
  const router = createRouter({
    routeTree: rootRoute,
    history: createMemoryHistory({ initialEntries: ['/'] }),
  })
  root.render(<RouterProvider router={router} />)
  onTestFinished(() => {
    root.unmount()
    container.remove()
    queries.clear()
    vi.unstubAllGlobals()
  })

  const card = () =>
    container.querySelector<HTMLElement>('[data-profile-uid="remote"]')!

  await expect.poll(() => card()?.dataset.active).toBe('true')
  findButton(card(), m.profile_subscription_update())!.click()

  await expect
    .poll(() =>
      card()
        .querySelector('[data-slot="status-shape"]')
        ?.getAttribute('data-state'),
    )
    .toBe('error')
  await expect
    .poll(
      () =>
        card().querySelector('[data-slot="profile-card-status-badge"]')
          ?.textContent,
    )
    .toBe(m.profile_card_status_update_failed())
  await expect
    .poll(
      () =>
        card().querySelector('[data-slot="profile-card-inline-error"]')
          ?.textContent,
    )
    .toContain('Connection timed out')

  await expect.poll(() => findButton(card(), m.common_retry())).toBeDefined()
  findButton(card(), m.common_retry())!.click()

  // While updating is in flight: shape is running, no blurred mask, Details link stays enabled.
  await expect
    .poll(() =>
      card()
        .querySelector('[data-slot="status-shape"]')
        ?.getAttribute('data-state'),
    )
    .toBe('running')
  expect(card().querySelector('[data-slot="profile-card-mask"]')).toBeNull()
  const detailsLink = Array.from(card().querySelectorAll('a')).find(
    (link) => link.textContent?.trim() === m.common_details(),
  )!
  expect(detailsLink.hasAttribute('disabled')).toBe(false)
  expect(detailsLink.getAttribute('aria-disabled')).toBeNull()

  pendingUpdate.resolve?.()
  await expect.poll(() => updateCalls).toEqual(['remote', 'remote'])
  await expect
    .poll(() =>
      card()
        .querySelector('[data-slot="status-shape"]')
        ?.getAttribute('data-state'),
    )
    .toBe('active')

  // A scheduled update that succeeds later clears a failed manual update.
  failOnce = true
  await expect
    .poll(() => findButton(card(), m.profile_subscription_update()))
    .toBeDefined()
  findButton(card(), m.profile_subscription_update())!.click()
  await expect.poll(() => findButton(card(), m.common_retry())).toBeDefined()

  const updated = structuredClone(items[0])
  if (
    updated.type !== 'config' ||
    updated.config.type !== 'file' ||
    updated.config.source.type !== 'remote'
  )
    throw new Error('Expected a remote config')
  updated.config.source.updated_at = Math.ceil(Date.now() / 1000) + 1
  items[0] = updated
  await queries.invalidateQueries()
  await expect
    .poll(() =>
      card()
        .querySelector('[data-slot="status-shape"]')
        ?.getAttribute('data-state'),
    )
    .toBe('active')
})

test('active card switches to Restart Core on core error and respects capability gating', async ({
  onTestFinished,
}) => {
  await page.viewport(1200, 900)
  vi.stubGlobal('isTauri', true)

  const items = [profile('remote', true)]
  const restarts: string[] = []
  mockIPC(
    (command, args) => {
      if (command.startsWith('plugin:event|')) return 1
      const wire = args as { method: string }
      const method = command === 'call_rpc' ? wire.method : command
      if (method === 'get_storage_item') return { value: null, revision: 0 }
      if (method === 'get_profiles' || method === 'get_profiles_listing')
        return { current: 'remote', items, global_transforms: [], valid: [] }
      if (method === 'get_core_status_summary')
        return STOPPED_ERROR_CORE_SUMMARY
      if (method === 'get_profile_sync_status_summary') return IDLE_SYNC_SUMMARY
      if (method === 'get_verge_config') return {}
      if (method === 'get_service_status') return { status: 'not_installed' }
      if (method === 'get_clash_config') return {}
      if (method === 'clash_api_get_settings') return {}
      if (method === 'restart_sidecar') {
        restarts.push('restart_sidecar')
        return { status: 'committed', value: null }
      }
      throw new Error(`Unexpected RPC ${method}`)
    },
    { shouldMockEvents: true },
  )

  const queries = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  const container = document.createElement('div')
  container.style.width = '960px'
  document.body.append(container)
  const root = createRoot(container)
  const route = createRootRoute({
    component: () => (
      <TestQueryProvider client={queries}>
        <BlockTaskProvider>
          <TooltipProvider>
            <SharedTooltip>
              <ImportUrlProvider>
                <SnackbarProvider>
                  <ContextMenuProvider>
                    <div>
                      <ProfilesLayoutProvider>
                        <ProfilesDndProvider>
                          <ScrollArea>
                            <ProfilesList className="p-4 pt-0" />
                          </ScrollArea>
                        </ProfilesDndProvider>
                      </ProfilesLayoutProvider>
                    </div>
                  </ContextMenuProvider>
                </SnackbarProvider>
              </ImportUrlProvider>
            </SharedTooltip>
          </TooltipProvider>
        </BlockTaskProvider>
      </TestQueryProvider>
    ),
  })
  const router = createRouter({
    routeTree: route,
    history: createMemoryHistory({ initialEntries: ['/'] }),
  })
  root.render(<RouterProvider router={router} />)
  onTestFinished(() => {
    root.unmount()
    container.remove()
    queries.clear()
    vi.unstubAllGlobals()
  })

  const card = () =>
    container.querySelector<HTMLElement>('[data-profile-uid="remote"]')!

  await expect
    .poll(() =>
      card()
        .querySelector('[data-slot="status-shape"]')
        ?.getAttribute('data-state'),
    )
    .toBe('error')
  await expect
    .poll(
      () =>
        card().querySelector('[data-slot="profile-card-status-badge"]')
          ?.textContent,
    )
    .toBe(m.profile_card_status_core_stopped())
  await expect
    .poll(
      () =>
        card().querySelector('[data-slot="profile-card-inline-error"]')
          ?.textContent,
    )
    .toBe(m.dashboard_widget_core_issue_crashed())

  const restartButton = findButton(
    card(),
    m.settings_clash_core_manager_card_restart_sidecar(),
  )!
  expect(restartButton).toBeDefined()
  restartButton.click()
  await expect.poll(() => restarts).toEqual(['restart_sidecar'])

  // A viewer with system:read (no system:write) sees the disabled Restart Core button.
  const readOnlyCore = {
    ...DEFAULT_TEST_CAPABILITIES,
    permissions: {
      ...DEFAULT_TEST_CAPABILITIES.permissions,
      system: 'read' as const,
    },
  }
  const readOnlyRouter = createRouter({
    routeTree: createRootRoute({
      component: () => (
        <TestQueryProvider client={queries} capabilities={readOnlyCore}>
          <BlockTaskProvider>
            <TooltipProvider>
              <SharedTooltip>
                <ImportUrlProvider>
                  <SnackbarProvider>
                    <ContextMenuProvider>
                      <div>
                        <ProfilesLayoutProvider>
                          <ProfilesDndProvider>
                            <ScrollArea>
                              <ProfilesList className="p-4 pt-0" />
                            </ScrollArea>
                          </ProfilesDndProvider>
                        </ProfilesLayoutProvider>
                      </div>
                    </ContextMenuProvider>
                  </SnackbarProvider>
                </ImportUrlProvider>
              </SharedTooltip>
            </TooltipProvider>
          </BlockTaskProvider>
        </TestQueryProvider>
      ),
    }),
    history: createMemoryHistory({ initialEntries: ['/'] }),
  })
  root.render(<RouterProvider key="readonly" router={readOnlyRouter} />)
  await expect
    .poll(() => {
      const el = container.querySelector<HTMLElement>(
        '[data-profile-uid="remote"]',
      )
      return el
        ? findButton(el, m.settings_clash_core_manager_card_restart_sidecar())
            ?.disabled
        : undefined
    })
    .toBe(true)
})

test('a schedule registration error does not mark the active card as a failed update', async ({
  onTestFinished,
}) => {
  await page.viewport(1200, 900)
  vi.stubGlobal('isTauri', true)

  const items = [profile('remote', true)]
  let summaryReads = 0
  mockIPC(
    (command, args) => {
      if (command.startsWith('plugin:event|')) return 1
      const wire = args as { method: string }
      const method = command === 'call_rpc' ? wire.method : command
      if (method === 'get_storage_item') return { value: null, revision: 0 }
      if (method === 'get_profiles' || method === 'get_profiles_listing')
        return { current: 'remote', items, global_transforms: [], valid: [] }
      if (method === 'get_core_status_summary') return RUNNING_CORE_SUMMARY
      if (method === 'get_profile_sync_status_summary') {
        summaryReads += 1
        return { ...IDLE_SYNC_SUMMARY, has_registration_error: true }
      }
      if (method === 'get_verge_config') return {}
      if (method === 'get_service_status') return { status: 'not_installed' }
      if (method === 'get_clash_config') return {}
      if (method === 'clash_api_get_settings') return {}
      throw new Error(`Unexpected RPC ${method}`)
    },
    { shouldMockEvents: true },
  )

  const queries = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  const container = document.createElement('div')
  container.style.width = '960px'
  document.body.append(container)
  const root = createRoot(container)
  const route = createRootRoute({
    component: () => (
      <TestQueryProvider client={queries}>
        <BlockTaskProvider>
          <TooltipProvider>
            <SharedTooltip>
              <ImportUrlProvider>
                <SnackbarProvider>
                  <ContextMenuProvider>
                    <div>
                      <ProfilesLayoutProvider>
                        <ProfilesDndProvider>
                          <ScrollArea>
                            <ProfilesList className="p-4 pt-0" />
                          </ScrollArea>
                        </ProfilesDndProvider>
                      </ProfilesLayoutProvider>
                    </div>
                  </ContextMenuProvider>
                </SnackbarProvider>
              </ImportUrlProvider>
            </SharedTooltip>
          </TooltipProvider>
        </BlockTaskProvider>
      </TestQueryProvider>
    ),
  })
  const router = createRouter({
    routeTree: route,
    history: createMemoryHistory({ initialEntries: ['/'] }),
  })
  root.render(<RouterProvider router={router} />)
  onTestFinished(() => {
    root.unmount()
    container.remove()
    queries.clear()
    vi.unstubAllGlobals()
  })

  const card = () =>
    container.querySelector<HTMLElement>('[data-profile-uid="remote"]')!

  await expect.poll(() => summaryReads).toBeGreaterThan(0)
  await expect
    .poll(() =>
      card()
        .querySelector('[data-slot="status-shape"]')
        ?.getAttribute('data-state'),
    )
    .toBe('active')
  expect(
    card().querySelector('[data-slot="profile-card-inline-error"]'),
  ).toBeNull()
  expect(findButton(card(), m.profile_subscription_update())).toBeDefined()
})

test('live traffic rate renders only on the active card and hides for viewers without traffic:read', async ({
  onTestFinished,
}) => {
  await page.viewport(1200, 900)
  vi.stubGlobal('isTauri', true)

  const items = [profile('remote', true), profile('local', false)]
  mockIPC(
    (command, args) => {
      if (command.startsWith('plugin:event|')) return 1
      const wire = args as { method: string }
      const method = command === 'call_rpc' ? wire.method : command
      if (method === 'get_storage_item') return { value: null, revision: 0 }
      if (method === 'get_profiles' || method === 'get_profiles_listing')
        return { current: 'remote', items, global_transforms: [], valid: [] }
      if (method === 'get_core_status_summary') return RUNNING_CORE_SUMMARY
      if (method === 'get_profile_sync_status_summary') return IDLE_SYNC_SUMMARY
      if (method === 'get_verge_config') return {}
      if (method === 'get_service_status') return { status: 'not_installed' }
      if (method === 'get_clash_config') return {}
      if (method === 'clash_api_get_settings') return {}
      if (method === 'read_profile_file') return 'proxies: []'
      if (method === 'query_traffic_report')
        return {
          total: { bytes: { upload: 0, download: 0 }, connections: 0 },
          current_rate: null,
          rankings: [],
          topology: null,
        }
      if (method === 'get_clash_ws_snapshot')
        return {
          sequence: 1,
          state: 'connected',
          connections: [],
          traffic: [{ down: 14 * 1024 * 1024, up: 2 * 1024 * 1024 }],
          memory: [],
        }
      throw new Error(`Unexpected RPC ${method}`)
    },
    { shouldMockEvents: true },
  )

  const queries = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  const container = document.createElement('div')
  container.style.width = '960px'
  document.body.append(container)
  const root = createRoot(container)
  const makeRouter = (capabilities = DEFAULT_TEST_CAPABILITIES) =>
    createRouter({
      routeTree: createRootRoute({
        component: () => (
          <TestQueryProvider client={queries} capabilities={capabilities}>
            <ClashWSProvider>
              <BlockTaskProvider>
                <TooltipProvider>
                  <SharedTooltip>
                    <ImportUrlProvider>
                      <SnackbarProvider>
                        <ContextMenuProvider>
                          <div>
                            <ProfilesLayoutProvider>
                              <ProfilesDndProvider>
                                <ScrollArea>
                                  <ProfilesList className="p-4 pt-0" />
                                </ScrollArea>
                              </ProfilesDndProvider>
                            </ProfilesLayoutProvider>
                          </div>
                        </ContextMenuProvider>
                      </SnackbarProvider>
                    </ImportUrlProvider>
                  </SharedTooltip>
                </TooltipProvider>
              </BlockTaskProvider>
            </ClashWSProvider>
          </TestQueryProvider>
        ),
      }),
      history: createMemoryHistory({ initialEntries: ['/'] }),
    })

  root.render(<RouterProvider router={makeRouter()} />)
  onTestFinished(() => {
    root.unmount()
    container.remove()
    queries.clear()
    vi.unstubAllGlobals()
  })

  const card = (uid: string) =>
    container.querySelector<HTMLElement>(`[data-profile-uid="${uid}"]`)!

  await expect
    .poll(
      () =>
        card('remote')?.querySelector('[data-slot="profile-card-live-rate"]')
          ?.textContent,
    )
    .toContain('14 MiB/s')
  expect(
    card('remote').querySelector('[data-slot="profile-card-live-rate"]')
      ?.textContent,
  ).toContain('2 MiB/s')
  expect(
    card('local').querySelector('[data-slot="profile-card-live-rate"]'),
  ).toBeNull()

  // Viewer without traffic:read sees no live rate and still renders cleanly.
  const restricted = {
    ...DEFAULT_TEST_CAPABILITIES,
    permissions: { profile: 'read' as const },
  }
  root.render(
    <RouterProvider key="restricted" router={makeRouter(restricted)} />,
  )
  await expect
    .poll(() =>
      container.querySelector<HTMLElement>('[data-profile-uid="remote"]'),
    )
    .not.toBeNull()
  await expect
    .poll(() =>
      card('remote')?.querySelector('[data-slot="profile-card-live-rate"]'),
    )
    .toBeNull()
})

test('reorders profiles by dragging the whole card', async ({
  onTestFinished,
}) => {
  await page.viewport(1200, 900)
  vi.stubGlobal('isTauri', true)
  const items = ['first', 'second', 'third'].map((uid) => ({
    ...profile(uid, false),
    name: uid,
  }))
  const layouts: unknown[] = []
  mockIPC(
    (command, args) => {
      const wire = args as { method: string; params: { layout: unknown } }
      const method = command === 'call_rpc' ? wire.method : command
      if (method === 'get_storage_item') return { value: null, revision: 0 }
      if (method === 'get_profiles' || method === 'get_profiles_listing')
        return {
          current: 'second',
          items,
          global_transforms: [],
          valid: [],
          folders: [],
        }
      if (method === 'get_core_status_summary') return RUNNING_CORE_SUMMARY
      if (method === 'get_verge_config') return {}
      if (method === 'get_service_status') return { status: 'not_installed' }
      if (method === 'get_clash_config') return {}
      if (method === 'clash_api_get_settings') return {}
      if (method === 'read_profile_file') return 'proxies: []'
      if (method === 'query_traffic_report')
        return {
          total: { bytes: { upload: 0, download: 0 }, connections: 0 },
          current_rate: null,
          rankings: [],
          topology: null,
        }
      if (method === 'set_profile_layout') {
        layouts.push(wire.params.layout)
        return { status: 'committed', value: null, commits: [] }
      }
      throw new Error(`Unexpected RPC ${method}`)
    },
    { shouldMockEvents: true },
  )
  const queries = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  const container = document.createElement('div')
  container.style.width = '960px'
  document.body.append(container)
  const root = createRoot(container)
  const route = createRootRoute({
    component: () => (
      <TestQueryProvider client={queries}>
        <BlockTaskProvider>
          <TooltipProvider>
            <SharedTooltip>
              <SnackbarProvider>
                <ContextMenuProvider>
                  <div>
                    <ProfilesLayoutProvider>
                      <ProfilesDndProvider>
                        <ScrollArea>
                          <ProfilesList className="p-4 pt-0" />
                        </ScrollArea>
                      </ProfilesDndProvider>
                    </ProfilesLayoutProvider>
                  </div>
                </ContextMenuProvider>
              </SnackbarProvider>
            </SharedTooltip>
          </TooltipProvider>
        </BlockTaskProvider>
      </TestQueryProvider>
    ),
  })
  const router = createRouter({
    routeTree: route,
    history: createMemoryHistory({ initialEntries: ['/'] }),
  })
  root.render(<RouterProvider router={router} />)
  onTestFinished(() => {
    root.unmount()
    container.remove()
    queries.clear()
    vi.unstubAllGlobals()
  })

  const card = (uid: string) =>
    container.querySelector<HTMLElement>(`[data-profile-uid="${uid}"]`)
  await expect.poll(() => card('third')).not.toBeNull()

  const activeBody = card('second')!.querySelector<HTMLElement>(
    '[data-slot="profile-card-title"]',
  )!
  await userEvent.dragAndDrop(activeBody, card('first')!)
  expect(layouts).toEqual([])

  // Grab the card body rather than any dedicated handle.
  const body = card('third')!.querySelector<HTMLElement>(
    '[data-slot="profile-card-title"]',
  )!
  await userEvent.dragAndDrop(body, card('first')!)

  await expect
    .poll(() => layouts)
    .toEqual([{ folders: [], ungrouped: ['third', 'first', 'second'] }])
})

test.for(['javascript', 'lua'] as const)(
  '%s transform card keeps its edit button, context menu, and script storage dialog',
  async (runtime, { onTestFinished }) => {
    await page.viewport(1200, 900)
    vi.stubGlobal('isTauri', true)

    const ext = runtime === 'javascript' ? 'js' : 'lua'
    const scriptProfile: ProfileItem_Serialize = {
      uid: `script_${runtime}`,
      name: `Empty ${runtime} script`,
      type: 'transform',
      transform: {
        type: 'script',
        runtime,
        source: {
          type: 'local',
          binding: { type: 'managed', file: `script_${runtime}.${ext}` },
        },
      },
    }
    const edits: string[] = []

    mockIPC(
      (command, args) => {
        const wire = args as { method: string; params: { uid: string } }
        const method = command === 'call_rpc' ? wire.method : command
        if (method === 'get_storage_item') return { value: null, revision: 0 }
        if (method === 'create_editor_window') {
          edits.push(wire.params.uid)
          return null
        }
        if (method === 'list_script_storage_items') {
          return {
            items: [],
            usage: {
              key_count: 0,
              max_keys: 256,
              used_bytes: 0,
              max_bytes: 1024 * 1024,
              global_used_bytes: 0,
              max_global_bytes: 16 * 1024 * 1024,
            },
          }
        }
        throw new Error(`Unexpected RPC ${method}`)
      },
      { shouldMockEvents: true },
    )

    const queries = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    })
    const container = document.createElement('div')
    container.style.width = '480px'
    document.body.append(container)
    const root = createRoot(container)
    const route = createRootRoute({
      component: () => (
        <TestQueryProvider client={queries}>
          <BlockTaskProvider>
            <TooltipProvider>
              <SharedTooltip>
                <SnackbarProvider>
                  <ContextMenuProvider>
                    <div>
                      <ProfilesLayoutProvider>
                        <DragDropProvider>
                          <GridViewProfile
                            profile={scriptProfile}
                            profiles={[scriptProfile]}
                            index={0}
                            isGlobal={false}
                          />
                        </DragDropProvider>
                      </ProfilesLayoutProvider>
                    </div>
                  </ContextMenuProvider>
                </SnackbarProvider>
              </SharedTooltip>
            </TooltipProvider>
          </BlockTaskProvider>
        </TestQueryProvider>
      ),
    })
    const router = createRouter({
      routeTree: route,
      history: createMemoryHistory({ initialEntries: ['/'] }),
    })
    root.render(<RouterProvider router={router} />)
    onTestFinished(() => {
      root.unmount()
      container.remove()
      queries.clear()
      vi.unstubAllGlobals()
    })

    await expect
      .poll(() =>
        container.querySelector(`[data-profile-uid="${scriptProfile.uid}"]`),
      )
      .not.toBeNull()

    const cardEl = container.querySelector<HTMLElement>(
      `[data-profile-uid="${scriptProfile.uid}"]`,
    )!

    // Script cards keep their inline edit button.
    const editButton = findButton(cardEl, m.profile_view_content_title())!
    expect(editButton).toBeDefined()
    editButton.click()
    await expect.poll(() => edits).toEqual([scriptProfile.uid])

    await userEvent.click(cardEl, { button: 'right', force: true })

    const storageMenuItem = page.getByRole('menuitem', {
      name: m.profile_script_storage_title(),
    })
    await expect.element(storageMenuItem).toBeVisible()

    if (runtime === 'javascript') {
      await expect
        .element(
          page.getByRole('menuitem', {
            name: m.profile_script_options_title(),
          }),
        )
        .toBeVisible()
    }

    await storageMenuItem.click()
    await expect.element(page.getByRole('dialog')).toBeVisible()
    await expect
      .element(page.getByText(m.profile_script_storage_empty()))
      .toBeVisible()
  },
)

test('deactivates without blurred mask and deletes the last active profile from the card', async ({
  onTestFinished,
}) => {
  await page.viewport(1200, 900)
  vi.stubGlobal('isTauri', true)
  const remote = profile('remote', true)
  let items: ProfileItem_Serialize[] = [remote]
  let current: string | null = 'remote'
  const activations: Array<string | null> = []
  const deletions: string[] = []
  const pendingDeactivate: { resolve?: () => void } = {}
  vi.mocked(ask).mockReset()
  vi.mocked(ask).mockResolvedValueOnce(true)

  mockIPC(
    (command, args) => {
      const wire = args as {
        method: string
        params: { uid: string | null }
      }
      const method = command === 'call_rpc' ? wire.method : command
      if (method === 'get_storage_item') return { value: null, revision: 0 }
      if (method === 'get_profiles' || method === 'get_profiles_listing')
        return { current, items, global_transforms: [], valid: [] }
      if (method === 'get_core_status_summary') return RUNNING_CORE_SUMMARY
      if (method === 'get_profile_sync_status_summary') return IDLE_SYNC_SUMMARY
      if (method === 'get_verge_config') return {}
      if (method === 'get_service_status') return { status: 'not_installed' }
      if (method === 'get_clash_config') return {}
      if (method === 'clash_api_get_settings') return {}
      if (method === 'activate_profile') {
        if (wire.params.uid === null) {
          return new Promise((resolve) => {
            pendingDeactivate.resolve = () => {
              current = null
              activations.push(null)
              resolve({ status: 'committed', value: null })
            }
          })
        }
        current = wire.params.uid
        activations.push(wire.params.uid)
        return { status: 'committed', value: null }
      }
      if (method === 'delete_profile') {
        const uid = wire.params.uid!
        deletions.push(uid)
        items = items.filter((item) => item.uid !== uid)
        if (current === uid) current = null
        return { status: 'committed', value: null }
      }
      if (method === 'delete_clash_connections')
        return { status: 'committed', value: null }
      throw new Error(`Unexpected RPC ${method}`)
    },
    { shouldMockEvents: true },
  )

  const queries = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  const container = document.createElement('div')
  container.style.width = '960px'
  document.body.append(container)
  const root = createRoot(container)
  const route = createRootRoute({
    component: () => (
      <TestQueryProvider client={queries}>
        <BlockTaskProvider>
          <TooltipProvider>
            <SharedTooltip>
              <ImportUrlProvider>
                <SnackbarProvider>
                  <ContextMenuProvider>
                    <div>
                      <ProfilesLayoutProvider>
                        <ProfilesDndProvider>
                          <ScrollArea>
                            <ProfilesList className="p-4 pt-0" />
                          </ScrollArea>
                        </ProfilesDndProvider>
                      </ProfilesLayoutProvider>
                    </div>
                  </ContextMenuProvider>
                </SnackbarProvider>
              </ImportUrlProvider>
            </SharedTooltip>
          </TooltipProvider>
        </BlockTaskProvider>
      </TestQueryProvider>
    ),
  })
  const router = createRouter({
    routeTree: route,
    history: createMemoryHistory({ initialEntries: ['/'] }),
  })
  root.render(<RouterProvider router={router} />)
  onTestFinished(() => {
    root.unmount()
    container.remove()
    queries.clear()
    vi.unstubAllGlobals()
  })

  const card = () =>
    container.querySelector<HTMLElement>('[data-profile-uid="remote"]')

  await expect.poll(() => card()?.dataset.active).toBe('true')

  const deactivateButton = findButton(card()!, m.profile_card_deactivate())!
  deactivateButton.click()

  // While deactivating: shape switches to running, no blurred mask.
  await expect
    .poll(() =>
      card()
        ?.querySelector('[data-slot="status-shape"]')
        ?.getAttribute('data-state'),
    )
    .toBe('running')
  expect(card()?.querySelector('[data-slot="profile-card-mask"]')).toBeNull()

  pendingDeactivate.resolve?.()
  await expect.poll(() => activations).toEqual([null])
  await expect.poll(() => card()?.dataset.active).toBeUndefined()

  const activateButton = findButton(card()!, m.profile_card_activate())!
  activateButton.click()
  await expect.poll(() => card()?.dataset.active).toBe('true')

  await userEvent.click(card()!, { button: 'right', force: true })
  await page.getByRole('menuitem', { name: m.profile_delete_title() }).click()
  await expect.poll(() => deletions).toEqual(['remote'])
  expect(vi.mocked(ask)).toHaveBeenCalledWith(
    m.profile_detail_delete_confirm_active({ name: remote.name }),
    expect.objectContaining({ title: m.profile_delete_title() }),
  )
  await expect
    .poll(() => container.textContent)
    .toContain(m.profile_empty_list_message())
})
