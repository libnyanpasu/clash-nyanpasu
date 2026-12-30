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
import type { ProfileItem_Serialize } from '@nyanpasu/rpc/types'
import { QueryClient } from '@tanstack/react-query'
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router'
import { mockIPC } from '@tauri-apps/api/mocks'
import { TestQueryProvider } from './query-provider'

vi.hoisted(() => {
  vi.stubGlobal('isTauri', true)
})
vi.mock('@/pages/(main)/main/profiles/$type/index', () => ({
  Route: { useParams: () => ({ type: 'profile' }) },
}))
vi.mock('@/utils/notification', () => ({ message: vi.fn(), ask: vi.fn() }))

vi.mock('@/components/providers/theme-provider', async () => {
  const { themeOf } = await import('./theme-backend')
  const themePalette = themeOf('#1867C0')
  return {
    useExperimentalThemeContext: () => ({
      themePalette,
    }),
  }
})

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

test.for(['en', 'zh-cn'] as const)(
  'profile cards in %s preserve subscription and activation behavior',
  async (locale, { onTestFinished }) => {
    await page.viewport(1200, 900)
    vi.stubGlobal('isTauri', true)
    const previousGetLocale = getLocale
    overwriteGetLocale(() => locale)
    const items = [profile('local', false), profile('remote', true)]
    let current = 'remote'
    const updates: unknown[] = []
    const edits: string[] = []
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
        if (method === 'create_editor_window') {
          edits.push(wire.params.uid)
          return null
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
                              <ProfilesHeader />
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
    expect(
      card('remote')
        .querySelector('[role="meter"]')
        ?.getAttribute('aria-valuenow'),
    ).toBe('68')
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
    expect(card('remote').querySelector('canvas')).not.toBeNull()
    // In the smallest window the active card grows to hold its expiry line.
    await page.viewport(400, 600)
    container.style.width = '400px'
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
    const updateButton = Array.from(
      card('remote').querySelectorAll('button'),
    ).find(
      (button) =>
        button.getAttribute('aria-label') === m.profile_subscription_update(),
    )!
    updateButton.click()
    await expect.poll(() => updates).toEqual([['remote', null]])
    const editButton = card('remote').querySelector<HTMLButtonElement>(
      `button[aria-label="${m.profile_view_content_title()}"]`,
    )!
    editButton.click()
    await expect.poll(() => edits).toEqual(['remote'])
    // Dragging is disabled, but the active card still has a context menu.
    await userEvent.click(card('remote'), { button: 'right', force: true })
    await expect
      .element(
        page.getByRole('menuitem', { name: m.profile_deactivate_title() }),
      )
      .toBeVisible()
    await expect
      .element(page.getByRole('menuitem', { name: m.profile_delete_title() }))
      .toBeVisible()
    await userEvent.keyboard('{Escape}')
    const activateButton = Array.from(
      card('local').querySelectorAll('button'),
    ).find(
      (button) =>
        button.getAttribute('aria-label') === m.profile_active_title(),
    )!
    expect(activateButton.textContent).toContain(m.profile_active_title())
    activateButton.click()
    await expect.poll(() => card('local').dataset.active).toBe('true')
    expect(
      card('local').querySelector(
        `button[aria-label="${m.profile_active_title()}"]`,
      ),
    ).toBeNull()
    expect(
      card('local').querySelector(
        `button[aria-label="${m.profile_is_active_label()}"]`,
      ),
    ).toBeNull()
    expect(card('local').querySelector('[role="meter"]')).toBeNull()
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
  'right-clicking a %s transform card opens its context menu and script storage dialog',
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

    mockIPC(
      (command, args) => {
        const wire = args as { method: string }
        const method = command === 'call_rpc' ? wire.method : command
        if (method === 'get_storage_item') return { value: null, revision: 0 }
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

test('deactivates and deletes the last active profile from the card', async ({
  onTestFinished,
}) => {
  await page.viewport(1200, 900)
  vi.stubGlobal('isTauri', true)
  const remote = profile('remote', true)
  let items: ProfileItem_Serialize[] = [remote]
  let current: string | null = 'remote'
  const activations: Array<string | null> = []
  const deletions: string[] = []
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
      if (method === 'activate_profile') {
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

  const deactivateButton = card()!.querySelector<HTMLButtonElement>(
    `button[aria-label="${m.profile_deactivate_title()}"]`,
  )!
  deactivateButton.click()
  await expect.poll(() => activations).toEqual([null])
  await expect.poll(() => card()?.dataset.active).toBeUndefined()

  const activateButton = card()!.querySelector<HTMLButtonElement>(
    `button[aria-label="${m.profile_active_title()}"]`,
  )!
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
