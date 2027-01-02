import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'
import { page } from 'vitest/browser'
import '@/assets/styles/tailwind.css'
import '@nyanpasu/theme/styles/theme.css'
import { SharedTooltip } from '@nyanpasu/ui/shared-tooltip'
import { SnackbarProvider } from '@nyanpasu/ui/snackbar'
import { TooltipProvider } from '@nyanpasu/ui/tooltip'
import { BlockTaskProvider } from '@/components/providers/block-task-provider'
import ProfilesLayoutProvider from '@/pages/(main)/main/profiles/_modules/profiles-layout-provider'
import ProfileOverviewCard from '@/pages/(main)/main/profiles/$type/detail/_modules/profile-overview-card'
import { m } from '@/paraglide/messages'
import type {
  ProfileFolder,
  ProfileItem_Serialize,
  ProfileLayout,
  ProfileSubscriptionInfo,
} from '@nyanpasu/rpc/types'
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

const RUNNING_CORE_SUMMARY = {
  host: 'local',
  connectivity: { kind: 'connected' },
  state: { Running: {} },
  healthy: true,
  controller: 'UnixSocket',
  state_changed_at: 1_700_000_000_000,
}

const remoteProfile = (
  subscription?: ProfileSubscriptionInfo,
): ProfileItem_Serialize => ({
  uid: 'subscription',
  name: 'Subscription',
  type: 'config',
  config: {
    type: 'file',
    transforms: [],
    source: {
      type: 'remote',
      file: 'subscription.yaml',
      url: 'https://example.test/sub',
      option: {
        with_proxy: false,
        self_proxy: false,
        update_interval_minutes: 0,
      },
      subscription,
    },
  },
})

const mount = async (
  profile: ProfileItem_Serialize,
  current: string | null,
  onTestFinished: (fn: () => void) => void,
  folders: ProfileFolder[] = [],
  layouts: ProfileLayout[] = [],
  activations: Array<string | null> = [],
  options: {
    updateFailOnce?: boolean
    updates?: string[]
  } = {},
) => {
  vi.stubGlobal('isTauri', true)
  let currentUid = current
  let failNextUpdate = Boolean(options.updateFailOnce)
  mockIPC((command, args) => {
    const wire = args as {
      method: string
      params: { layout: ProfileLayout; uid: string | null }
    }
    const method = command === 'call_rpc' ? wire.method : command
    if (method === 'get_profiles' || method === 'get_profiles_listing')
      return {
        current: currentUid,
        items: [profile],
        global_transforms: [],
        valid: [],
        folders,
      }
    if (method === 'get_core_status_summary') return RUNNING_CORE_SUMMARY
    if (method === 'get_verge_config') return {}
    if (method === 'get_service_status') return { status: 'not_installed' }
    if (method === 'get_clash_config') return {}
    if (method === 'clash_api_get_settings') return {}
    if (method === 'get_profile_sync_status_summary')
      return {
        scheduled: false,
        next_run_at: null,
        active: [],
        journal_degraded: false,
        has_registration_error: false,
        history_limit: 20,
      }
    if (method === 'list_sync_devices')
      return [{ name: 'Studio', machine_id: 'm_0123456789abcdef' }]
    if (method === 'read_profile_file') return 'proxies: [{name: Node}]'
    if (method === 'activate_profile') {
      currentUid = wire.params.uid
      activations.push(wire.params.uid)
      return { status: 'committed', value: null, commits: [] }
    }
    if (method === 'update_profile') {
      options.updates?.push(String(wire.params.uid))
      if (failNextUpdate) {
        failNextUpdate = false
        throw new Error('Request timed out')
      }
      return { status: 'committed', value: null }
    }
    if (method === 'delete_clash_connections')
      return { status: 'committed', value: null }
    if (method === 'set_profile_layout') {
      layouts.push(wire.params.layout)
      return { status: 'committed', value: null, commits: [] }
    }
    throw new Error(`Unexpected RPC ${method}`)
  })
  const queries = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  const container = document.createElement('div')
  container.style.width = '640px'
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
              <SnackbarProvider>
                <ProfilesLayoutProvider>
                  <ProfileOverviewCard
                    profile={profile}
                    profiles={[profile]}
                    isGlobal={false}
                  />
                </ProfilesLayoutProvider>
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
  return container
}

test.for<{
  name: string
  subscription?: ProfileSubscriptionInfo
  percent?: number
  remaining?: string
  total?: string
}>([
  {
    name: 'partly used',
    subscription: { upload: 10, download: 10, total: 100 },
    percent: 80,
    remaining: '80 B',
    total: '100 B',
  },
  {
    name: 'unused',
    subscription: { upload: 0, download: 0, total: 100 },
    percent: 100,
    remaining: '100 B',
    total: '100 B',
  },
  {
    name: 'exceeded',
    subscription: { upload: 100, download: 20, total: 100 },
    percent: 0,
    remaining: '0 B',
    total: '100 B',
  },
  { name: 'missing' },
  { name: 'incomplete', subscription: { upload: 10, total: 100 } },
  { name: 'zero total', subscription: { upload: 0, download: 0, total: 0 } },
])(
  'the overview card shows remaining quota for $name subscriptions',
  async ({ subscription, percent, remaining, total }, { onTestFinished }) => {
    const container = await mount(
      remoteProfile(subscription),
      'other',
      onTestFinished,
    )
    const card = () =>
      container.querySelector<HTMLElement>(
        '[data-slot="profile-detail-overview"]',
      )

    if (percent === undefined) {
      await expect
        .poll(() => card()?.textContent)
        .toContain(m.profile_card_quota_unknown())
      expect(card()?.querySelector('[role="meter"]')).toBeNull()
    } else {
      await expect
        .poll(
          () =>
            card()?.querySelector('[data-slot="profile-card-remaining"]')
              ?.textContent,
        )
        .toBe(remaining)
      expect(card()?.textContent).toContain(
        m.profile_card_total({ total: total! }),
      )
      const meter = card()?.querySelector('[role="meter"]')
      expect(meter?.getAttribute('aria-valuenow')).toBe(String(percent))
      expect(meter?.getAttribute('data-variant')).toBe('flat')
      expect(meter?.getAttribute('data-size')).toBe('sm')
    }
  },
)

test('the overview card has no name row, uses StatusShape instead of gradient, keeps edit, and omits Details', async ({
  onTestFinished,
}) => {
  const profile = remoteProfile({ upload: 0, download: 0, total: 100 })
  const container = await mount(profile, profile.uid, onTestFinished)
  const card = () =>
    container.querySelector<HTMLElement>(
      '[data-slot="profile-detail-overview"]',
    )

  await expect.poll(() => card()?.getAttribute('data-active')).toBe('true')
  expect(card()?.textContent).toContain(m.profile_is_active_label())
  expect(card()?.textContent).not.toContain(profile.name)
  expect(card()?.querySelector('h1, h2, h3')).toBeNull()
  expect(card()?.querySelector('canvas')).toBeNull()
  expect(
    card()
      ?.querySelector('[data-slot="status-shape"]')
      ?.getAttribute('data-state'),
  ).toBe('active')
  await expect
    .element(
      page.getByRole('button', { name: m.profile_subscription_update() }),
    )
    .toBeVisible()
  await expect
    .element(
      page.getByRole('button', { name: m.profile_detail_edit_content() }),
    )
    .toBeVisible()
  await expect
    .element(page.getByRole('button', { name: m.profile_card_deactivate() }))
    .toBeVisible()
  await expect
    .element(page.getByRole('link', { name: m.common_details() }))
    .not.toBeInTheDocument()
})

test('the overview card names the folder and moves the profile from its menu', async ({
  onTestFinished,
}) => {
  const profile = remoteProfile()
  const layouts: ProfileLayout[] = []
  const container = await mount(
    profile,
    'other',
    onTestFinished,
    [
      { id: 'f1', name: 'Work', members: [profile.uid] },
      { id: 'f2', name: 'Home', members: [] },
    ],
    layouts,
  )
  const chip = () =>
    container.querySelector<HTMLElement>('[data-slot="profile-folder-chip"]')

  await expect.poll(() => chip()?.textContent).toBe('Work')

  await page
    .getByRole('button', { name: m.profile_detail_more_actions() })
    .click()
  await page.getByRole('menuitem', { name: m.profile_move_to_folder() }).click()

  // The current folder is not a destination.
  await expect
    .element(page.getByRole('menuitem', { name: 'Work' }))
    .toHaveAttribute('data-disabled')
  await page.getByRole('menuitem', { name: 'Home' }).click()

  await expect.poll(() => layouts).toHaveLength(1)
  expect(layouts[0].folders.map((folder) => folder.members)).toEqual([
    [],
    [profile.uid],
  ])
})

test('a profile in no folder has no chip and cannot be removed from one', async ({
  onTestFinished,
}) => {
  const profile = remoteProfile()
  const container = await mount(profile, 'other', onTestFinished, [
    { id: 'f1', name: 'Work', members: [] },
  ])

  await expect
    .poll(() =>
      container.querySelector('[data-slot="profile-detail-overview"]'),
    )
    .not.toBeNull()
  expect(
    container.querySelector('[data-slot="profile-folder-chip"]'),
  ).toBeNull()

  await page
    .getByRole('button', { name: m.profile_detail_more_actions() })
    .click()
  await page.getByRole('menuitem', { name: m.profile_move_to_folder() }).click()

  await expect
    .element(page.getByRole('menuitem', { name: 'Work' }))
    .toBeVisible()
  await expect
    .element(
      page.getByRole('menuitem', { name: m.profile_move_remove_from_folder() }),
    )
    .not.toBeInTheDocument()
})

test('the overview card deactivates the active profile', async ({
  onTestFinished,
}) => {
  const profile = remoteProfile({ upload: 0, download: 0, total: 100 })
  const activations: Array<string | null> = []
  const container = await mount(
    profile,
    profile.uid,
    onTestFinished,
    [],
    [],
    activations,
  )
  const card = () =>
    container.querySelector<HTMLElement>(
      '[data-slot="profile-detail-overview"]',
    )

  await expect.poll(() => card()?.getAttribute('data-active')).toBe('true')
  await page.getByRole('button', { name: m.profile_card_deactivate() }).click()

  await expect.poll(() => activations).toEqual([null])
  await expect.poll(() => card()?.getAttribute('data-active')).toBeNull()
  await expect
    .element(page.getByRole('button', { name: m.profile_card_activate() }))
    .toBeVisible()
})

test('the overview card offers Retry and error StatusShape after a failed update', async ({
  onTestFinished,
}) => {
  const profile = remoteProfile({ upload: 10, download: 10, total: 100 })
  const updates: string[] = []
  const container = await mount(
    profile,
    profile.uid,
    onTestFinished,
    [],
    [],
    [],
    {
      updateFailOnce: true,
      updates,
    },
  )
  const card = () =>
    container.querySelector<HTMLElement>(
      '[data-slot="profile-detail-overview"]',
    )

  await expect.poll(() => card()?.getAttribute('data-active')).toBe('true')
  await page
    .getByRole('button', { name: m.profile_subscription_update() })
    .click()

  await expect
    .poll(() =>
      card()
        ?.querySelector('[data-slot="status-shape"]')
        ?.getAttribute('data-state'),
    )
    .toBe('error')
  await expect
    .element(page.getByRole('button', { name: m.common_retry() }))
    .toBeVisible()

  await page.getByRole('button', { name: m.common_retry() }).click()
  await expect.poll(() => updates).toEqual([profile.uid, profile.uid])
  await expect
    .poll(() =>
      card()
        ?.querySelector('[data-slot="status-shape"]')
        ?.getAttribute('data-state'),
    )
    .toBe('active')
})

test('a foreign link shows its owner without offering activation or file access', async ({
  onTestFinished,
}) => {
  const owner = 'm_0123456789abcdef'
  const profile: ProfileItem_Serialize = {
    uid: 'linked',
    name: 'Work',
    type: 'config',
    config: {
      type: 'file',
      transforms: [],
      source: {
        type: 'local',
        binding: {
          type: 'external',
          file: 'linked.yaml',
          mode: 'mirror',
          machine_id: owner,
        },
      },
    },
  }
  await mount(profile, null, onTestFinished)
  await expect
    .element(page.getByText(m.profile_external_inactive({ owner: 'Studio' })))
    .toBeVisible()
  await expect
    .element(page.getByRole('button', { name: m.profile_card_activate() }))
    .toBeDisabled()
  await expect
    .element(
      page.getByRole('button', { name: m.profile_detail_edit_content() }),
    )
    .not.toBeInTheDocument()
})
