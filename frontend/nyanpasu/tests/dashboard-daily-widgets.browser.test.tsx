import '@/assets/styles/tailwind.css'
import '@nyanpasu/theme/styles/theme.css'
import { filesize } from 'filesize'
import {
  createElement,
  useState,
  type ComponentProps,
  type ReactNode,
} from 'react'
import { createRoot } from 'react-dom/client'
import { beforeEach, expect, test, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { DndGridProvider } from '@nyanpasu/ui/dnd-grid'
import { TooltipProvider } from '@nyanpasu/ui/tooltip'
import type { WidgetComponentProps } from '@/components/widgets/consts'
import {
  ProxyModeWidget,
  SubscriptionQuotaWidget,
  SubscriptionScheduleWidget,
} from '@/components/widgets/legacy-widgets'
import { DashboardProvider } from '@/components/widgets/provider'
import {
  DEFAULT_WIDGET_CONFIGS,
  WidgetId,
} from '@/components/widgets/widget-config'
import { m } from '@/paraglide/messages'
import { rpc } from '@/services/rpc'
import { formatDate } from '@/utils/date'
import { DndContext } from '@dnd-kit/core'
import { MutationUnconfirmedError } from '@nyanpasu/query'
import { KvStorageProvider, RpcProvider } from '@nyanpasu/query/provider'
import type {
  ProfileListingItem_Serialize,
  SyncRunSummary,
} from '@nyanpasu/rpc/types'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { AllPermissions } from './all-permissions'

const hooks = vi.hoisted(() => ({
  useProfileListing: vi.fn(),
  useProfileMutations: vi.fn(),
  useProfileSyncStatusSummary: vi.fn(),
  useProfileSyncRunsSummary: vi.fn(),
  useProxyMode: vi.fn(),
  useCoreStatus: vi.fn(),
}))

const backend = vi.hoisted(() => ({
  value: new Map<string, string>(),
  revision: 0,
}))
const cacheWidgetConfig = (config: unknown) => {
  const serialized = JSON.stringify({
    version: 1,
    byInstance: { widget: config },
  })
  backend.value.set('dashboard-widget-configs', serialized)
  localStorage.setItem(
    `nyanpasu-kv-:${btoa('dashboard-widget-configs')}`,
    serialized,
  )
}

vi.mock('@nyanpasu/query', async (importOriginal) => {
  const original = await importOriginal<typeof import('@nyanpasu/query')>()
  return {
    ...original,
    useProfileListing: hooks.useProfileListing,
    useProfileMutations: hooks.useProfileMutations,
    useProfileSyncStatusSummary: hooks.useProfileSyncStatusSummary,
    useProfileSyncRunsSummary: hooks.useProfileSyncRunsSummary,
    useProxyMode: hooks.useProxyMode,
    useCoreStatus: hooks.useCoreStatus,
  }
})

vi.mock('@/services/rpc', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/services/rpc')>()
  return {
    ...original,
    rpc: {
      ...original.rpc,
      getStorageItem: async (key: string) => ({
        value: backend.value.get(key) ?? null,
        revision: backend.revision,
      }),
      setStorageItem: async (key: string, value: string) => {
        backend.value.set(key, value)
        backend.revision += 1
        return backend.revision
      },
      listenResync: () => () => {},
      events: {
        ...original.rpc.events,
        storageValueChangedEvent: { listen: async () => () => {} },
        storageResyncEvent: { listen: async () => () => {} },
      },
    },
  }
})

vi.mock('@tanstack/react-router', async (importOriginal) => {
  const original =
    await importOriginal<typeof import('@tanstack/react-router')>()
  return {
    ...original,
    Link: ({
      children,
      ...props
    }: ComponentProps<'a'> & { children: ReactNode }) =>
      createElement('a', props, children),
  }
})

const profile = (
  uid: string,
  name: string,
  definition: Record<string, unknown> = {
    type: 'file',
    source: { type: 'local', binding: { type: 'managed' } },
  },
): ProfileListingItem_Serialize =>
  ({
    uid,
    name,
    custom_name: true,
    has_desc: false,
    type: 'config',
    config: definition,
  }) as ProfileListingItem_Serialize

const remoteProfile = profile('remote', 'Remote plan', {
  type: 'file',
  source: {
    type: 'remote',
    option: {
      has_user_agent: false,
      with_proxy: false,
      self_proxy: false,
      update_interval_minutes: 60,
    },
    updated_at: 1_800_000_000,
    subscription: {
      upload: 1_000_000,
      download: 2_000_000,
      total: 10_000_000,
      expire: 1_900_000_000,
    },
  },
  transforms: [],
})

const finishedRun: SyncRunSummary = {
  id: 'run-1',
  admission_sequence: '1',
  trigger: 'manual',
  scheduled_at: null,
  admitted_at: '2026-01-01T00:00:00Z',
  finished_at: '2026-01-01T00:01:00Z',
  state: {
    kind: 'finished',
    outcome: 'succeeded',
    journal_degraded: false,
  },
}

const profileQuery = {
  data: { current: 'remote', items: [remoteProfile] },
  isPending: false,
  isError: false,
  error: null,
  refetch: vi.fn(async () => ({
    data: { current: 'remote', items: [remoteProfile] },
  })),
}

const subscriptionListing = (
  subscription: Record<string, number>,
  name = 'Remote plan',
) => ({
  ...profileQuery,
  data: {
    current: 'remote',
    items: [
      profile('remote', name, {
        type: 'file',
        source: { type: 'remote', subscription },
      }),
    ],
  },
})

const quotaSlot = (name: string) =>
  document.querySelector<HTMLElement>(
    `[data-slot="subscription-quota-${name}"]`,
  )

const expiryText = (timestamp: number) =>
  m.dashboard_widget_subscription_quota_expires({
    date: formatDate(timestamp, 'yyyy-MM-dd'),
  })

const remainingText = (remaining: number, total: number) =>
  m.dashboard_widget_subscription_quota_remaining({
    remaining: filesize(remaining, { standard: 'iec' }),
    total: filesize(total, { standard: 'iec' }),
  })

function setupHooks() {
  hooks.useProfileListing.mockReturnValue(profileQuery)
  hooks.useProfileMutations.mockReturnValue({
    update: {
      isPending: false,
      mutateAsync: vi.fn(async () => ({ status: 'committed' })),
    },
    activate: {
      isPending: false,
      mutateAsync: vi.fn(async () => ({ status: 'committed' })),
    },
  })
  hooks.useProfileSyncStatusSummary.mockReturnValue({
    data: {
      scheduled: true,
      next_run_at: '2026-01-01T02:00:00Z',
      active: [],
      journal_degraded: false,
      has_registration_error: false,
      history_limit: 100,
    },
    isPending: false,
    isError: false,
    refetch: vi.fn(async () => ({})),
  })
  hooks.useProfileSyncRunsSummary.mockReturnValue({
    data: { pages: [{ items: [finishedRun], next: null }] },
    isPending: false,
    isError: false,
    refetch: vi.fn(async () => ({})),
  })
  hooks.useProxyMode.mockReturnValue({
    query: {
      data: { mode: 'global' },
      isPending: false,
      isError: false,
      refetch: vi.fn(async () => ({ data: { mode: 'global' } })),
    },
    isPending: false,
    upsert: vi.fn(async () => ({ status: 'committed' })),
  })
  hooks.useCoreStatus.mockReturnValue({
    data: { status: 'Running' },
    isPending: false,
    isError: false,
  })
}

beforeEach(() => {
  localStorage.clear()
  backend.value.clear()
  backend.revision = 0
  Object.values(hooks).forEach((hook) => hook.mockReset())
  setupHooks()
})

function mount(
  onTestFinished: (fn: () => void) => void,
  Widget: (props: WidgetComponentProps) => ReactNode,
  options: {
    id?: string
    width?: number
    height?: number
    pixelWidth?: number
    pixelHeight?: number
    sourceOnly?: boolean
    gridDisabled?: boolean
  } = {},
) {
  const id = options.id ?? 'widget'
  const item = {
    id,
    x: 0,
    y: 0,
    w: options.width ?? 4,
    h: options.height ?? 3,
  }
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  root.render(
    <AllPermissions>
      <RpcProvider rpc={rpc}>
        <QueryClientProvider client={client}>
          <KvStorageProvider>
            <DashboardProvider>
              <TooltipProvider>
                <DndContext>
                  <DndGridProvider
                    value={{
                      displayItems: [item],
                      getItemRect: () => ({
                        left: 0,
                        top: 0,
                        width: options.pixelWidth ?? 320,
                        height: options.pixelHeight ?? 220,
                      }),
                      dropInfoMap: {},
                      activeItemId: null,
                      resizingItemId: null,
                      disabled: options.gridDisabled ?? true,
                      sourceOnly: options.sourceOnly ?? false,
                      dragIdPrefix: options.sourceOnly ? 'sheet:' : '',
                      isOverlay: false,
                      constraintsMapRef: { current: {} },
                      onResizeStart: () => {},
                      onResizeMove: () => {},
                      onResizeEnd: () => {},
                    }}
                  >
                    <Widget id={id} onCloseClick={() => {}} />
                  </DndGridProvider>
                </DndContext>
              </TooltipProvider>
            </DashboardProvider>
          </KvStorageProvider>
        </QueryClientProvider>
      </RpcProvider>
    </AllPermissions>,
  )
  const cleanup = () => {
    root.unmount()
    client.clear()
    container.remove()
  }
  onTestFinished(cleanup)
  return cleanup
}

test('picker previews never mount profile, sync, or mode business hooks', async ({
  onTestFinished,
}) => {
  const cases = [
    [SubscriptionQuotaWidget, m.dashboard_widget_subscription_quota_title()],
    [
      SubscriptionScheduleWidget,
      m.dashboard_widget_subscription_schedule_title(),
    ],
    [ProxyModeWidget, m.dashboard_widget_proxy_mode_title()],
  ] as const

  for (const [Widget, title] of cases) {
    const cleanup = mount(onTestFinished, Widget, { sourceOnly: true })
    await expect.element(page.getByText(title).last()).toBeVisible()
    expect(hooks.useProfileListing).not.toHaveBeenCalled()
    expect(hooks.useProfileMutations).not.toHaveBeenCalled()
    expect(hooks.useProfileSyncStatusSummary).not.toHaveBeenCalled()
    expect(hooks.useProfileSyncRunsSummary).not.toHaveBeenCalled()
    expect(hooks.useProxyMode).not.toHaveBeenCalled()
    expect(hooks.useCoreStatus).not.toHaveBeenCalled()
    cleanup()
  }
})

test('quota display keeps the remaining amount when progress is hidden', async ({
  onTestFinished,
}) => {
  cacheWidgetConfig({
    type: WidgetId.SubscriptionQuota,
    target: { kind: 'current' },
    showExpiry: true,
    showProgress: false,
    expiryWarningDays: 7,
    quotaWarningPercent: 20,
  })
  mount(onTestFinished, SubscriptionQuotaWidget, {
    height: 2,
    gridDisabled: false,
  })
  await expect
    .element(page.getByText(m.dashboard_widget_subscription_quota_unknown()))
    .not.toBeInTheDocument()
  await expect
    .element(
      page.getByText(remainingText(7_000_000, 10_000_000), { exact: true }),
    )
    .toBeVisible()
  expect(document.querySelector('a[aria-disabled="true"]')).not.toBeNull()
  expect(
    document.querySelector('[data-slot="subscription-quota-progress"]'),
  ).toBeNull()
  expect(quotaSlot('wave')).toBeNull()
})

test('quota uses the profile title, remaining water level, and a full-card details link', async ({
  onTestFinished,
}) => {
  mount(onTestFinished, SubscriptionQuotaWidget)
  await expect
    .element(page.getByText('Remote plan', { exact: true }))
    .toBeVisible()
  await expect.element(page.getByText('70%')).toBeVisible()
  expect(
    document
      .querySelector('[data-slot="subscription-quota-wave"]')
      ?.getAttribute('data-percent'),
  ).toBe('70')
  const card = document.querySelector('[data-slot="subscription-quota-card"]')!
  const link = document.querySelector(
    '[data-slot="subscription-quota-details"]',
  )!
  expect(link.getBoundingClientRect().width).toBe(
    card.getBoundingClientRect().width,
  )
  expect(link.getBoundingClientRect().height).toBe(
    card.getBoundingClientRect().height,
  )
  const bounds = card.getBoundingClientRect()
  expect(
    document.elementFromPoint(bounds.left + 24, bounds.top + bounds.height / 2),
  ).toBe(link)
  expect(link.getAttribute('to')).toBe('/main/profiles/$type/detail/$uid')
})

for (const waveStyle of ['filled', 'outline'] as const) {
  test(`quota keeps the ${waveStyle} wave moving below the header when full`, async ({
    onTestFinished,
  }) => {
    hooks.useProfileListing.mockReturnValue(
      subscriptionListing({ upload: 0, download: 0, total: 10_000_000 }),
    )
    cacheWidgetConfig({
      ...DEFAULT_WIDGET_CONFIGS[WidgetId.SubscriptionQuota],
      waveStyle,
    })
    mount(onTestFinished, SubscriptionQuotaWidget)
    await expect.element(page.getByText('100%')).toBeVisible()

    const wave = quotaSlot('wave')!
    const header = document.querySelector('[data-slot="widget-header"]')!
    const waterline = wave.getBoundingClientRect().top
    expect(waterline).toBeGreaterThan(header.getBoundingClientRect().bottom)

    await expect
      .poll(() => wave.getAnimations({ subtree: true }).length)
      .toBe(2)
    // The crests rise above the line without reaching the header.
    await expect
      .poll(() =>
        Math.min(
          ...Array.from(
            wave.querySelectorAll('path'),
            (path) => path.getBoundingClientRect().top,
          ),
        ),
      )
      .toBeLessThan(waterline - 2)
    for (const path of wave.querySelectorAll('path')) {
      expect(path.getBoundingClientRect().top).toBeGreaterThan(
        header.getBoundingClientRect().bottom,
      )
    }
  })
}

test('quota draws no water and runs no animation when exhausted', async ({
  onTestFinished,
}) => {
  hooks.useProfileListing.mockReturnValue(
    subscriptionListing({ upload: 10_000_000, download: 0, total: 10_000_000 }),
  )
  mount(onTestFinished, SubscriptionQuotaWidget)
  await expect.element(page.getByText('0%')).toBeVisible()
  const wave = quotaSlot('wave')!
  expect(wave.getAttribute('data-percent')).toBe('0')
  expect(wave.querySelectorAll('path')).toHaveLength(0)
  expect(wave.getAnimations({ subtree: true })).toHaveLength(0)
  expect(quotaSlot('chip')?.textContent).toBe(
    m.dashboard_widget_subscription_quota_low_chip(),
  )
})

test('quota shows the remaining amount and the expiry date together', async ({
  onTestFinished,
}) => {
  mount(onTestFinished, SubscriptionQuotaWidget)
  await expect
    .element(page.getByText(remainingText(7_000_000, 10_000_000)))
    .toBeVisible()
  await expect
    .element(page.getByText(expiryText(1_900_000_000 * 1000)))
    .toBeVisible()
  expect(
    quotaSlot('summary')!.querySelector('[data-slot="text-marquee"]'),
  ).toBeNull()
  expect(quotaSlot('chip')).toBeNull()
  expect(quotaSlot('notice')).toBeNull()
})

test('quota flags a low quota with a chip and tints the water', async ({
  onTestFinished,
}) => {
  cacheWidgetConfig({
    ...DEFAULT_WIDGET_CONFIGS[WidgetId.SubscriptionQuota],
    quotaWarningPercent: 80,
    // The expiry also falls inside the window, and the quota chip wins.
    expiryWarningDays: 365,
  })
  hooks.useProfileListing.mockReturnValue(
    subscriptionListing({
      upload: 1_000_000,
      download: 2_000_000,
      total: 10_000_000,
      expire: Math.floor(Date.now() / 1000) + 86_400,
    }),
  )
  mount(onTestFinished, SubscriptionQuotaWidget)
  await expect
    .element(page.getByRole('alert'))
    .toHaveTextContent(m.dashboard_widget_subscription_quota_low_chip())
  expect(
    document.querySelectorAll('[data-slot="subscription-quota-chip"]'),
  ).toHaveLength(1)
  expect(
    quotaSlot('wave')!.querySelector('path')!.getAttribute('class'),
  ).toContain('error-container')
  await expect
    .element(page.getByText(remainingText(7_000_000, 10_000_000)))
    .toBeVisible()
})

test('quota flags a near expiry without recoloring the water', async ({
  onTestFinished,
}) => {
  const expire = Math.floor(Date.now() / 1000) + 86_400
  hooks.useProfileListing.mockReturnValue(
    subscriptionListing({
      upload: 0,
      download: 0,
      total: 10_000_000,
      expire,
    }),
  )
  mount(onTestFinished, SubscriptionQuotaWidget)
  await expect
    .element(page.getByRole('alert'))
    .toHaveTextContent(m.dashboard_widget_subscription_quota_expiring_chip())
  expect(
    quotaSlot('wave')!.querySelector('path')!.getAttribute('class'),
  ).toContain('primary-container')
  await expect.element(page.getByText(expiryText(expire * 1000))).toBeVisible()
})

test('quota reports the overage amount in its chip', async ({
  onTestFinished,
}) => {
  hooks.useProfileListing.mockReturnValue(
    subscriptionListing({ upload: 12_000_000, download: 0, total: 10_000_000 }),
  )
  mount(onTestFinished, SubscriptionQuotaWidget)
  await expect.element(page.getByRole('alert')).toHaveTextContent(
    m.dashboard_widget_subscription_quota_overage({
      value: filesize(2_000_000, { standard: 'iec' }),
    }),
  )
})

test('quota shows an operational notice in place of the footer row', async ({
  onTestFinished,
}) => {
  hooks.useProfileListing.mockReturnValue({ ...profileQuery, isError: true })
  mount(onTestFinished, SubscriptionQuotaWidget)
  const notice = m.dashboard_widget_subscription_quota_stale_error()
  await expect.element(page.getByRole('alert', { name: notice })).toBeVisible()
  expect(quotaSlot('remaining')).toBeNull()
  expect(quotaSlot('expiry')).toBeNull()
  await expect.element(page.getByText('70%')).toBeVisible()
})

test('quota fits its content at the minimum widget size', async ({
  onTestFinished,
}) => {
  cacheWidgetConfig({
    ...DEFAULT_WIDGET_CONFIGS[WidgetId.SubscriptionQuota],
    quotaWarningPercent: 80,
  })
  hooks.useProfileListing.mockReturnValue(
    subscriptionListing(
      {
        upload: 1_000_000_000,
        download: 188_000_000_000,
        total: 214_748_364_800,
        expire: 1_900_000_000,
      },
      'A remote profile with a rather long name.yaml',
    ),
  )
  mount(onTestFinished, SubscriptionQuotaWidget, {
    width: 3,
    height: 2,
    pixelWidth: 216,
    pixelHeight: 140,
  })
  await expect.element(page.getByRole('alert')).toBeVisible()

  const card = quotaSlot('card')!
  const bounds = card.getBoundingClientRect()
  expect(bounds.width).toBe(216)
  expect(bounds.height).toBe(140)
  for (const name of ['percent', 'chip', 'remaining', 'expiry']) {
    const part = quotaSlot(name)!.getBoundingClientRect()
    expect(part.left, name).toBeGreaterThanOrEqual(bounds.left)
    expect(part.right, name).toBeLessThanOrEqual(bounds.right)
    expect(part.bottom, name).toBeLessThanOrEqual(bounds.bottom)
  }
  const content = quotaSlot('content')!
  expect(content.scrollHeight).toBeLessThanOrEqual(content.clientHeight)
  expect(content.scrollWidth).toBeLessThanOrEqual(content.clientWidth)
  const remaining = quotaSlot('remaining')!
  expect(remaining.scrollWidth).toBeLessThanOrEqual(remaining.clientWidth)
})

test('quota renders a straight waterline when animation is disabled', async ({
  onTestFinished,
}) => {
  cacheWidgetConfig({
    ...DEFAULT_WIDGET_CONFIGS[WidgetId.SubscriptionQuota],
    waveStyle: 'outline',
    animateWave: false,
  })
  mount(onTestFinished, SubscriptionQuotaWidget)
  await expect.element(page.getByText('70%')).toBeVisible()
  const wave = document.querySelector('[data-slot="subscription-quota-wave"]')!
  expect(wave.querySelectorAll('svg')).toHaveLength(1)
  expect(wave.getAnimations({ subtree: true })).toHaveLength(0)
  const outline = wave.querySelector<SVGPathElement>('path[fill="none"]')!
  expect(outline.getBBox().height).toBe(0)
})

test('quota fills the default wave with two layers that drift in opposite directions', async ({
  onTestFinished,
}) => {
  mount(onTestFinished, SubscriptionQuotaWidget)
  await expect.element(page.getByText('70%')).toBeVisible()
  const wave = document.querySelector('[data-slot="subscription-quota-wave"]')!
  expect(wave.querySelectorAll('svg path')).toHaveLength(2)
  expect(wave.querySelector('[fill="none"]')).toBeNull()
  expect(
    wave
      .getAnimations({ subtree: true })
      .map((animation) => (animation.effect as KeyframeEffect).getTiming())
      .map(({ direction }) => direction),
  ).toEqual(['normal', 'reverse'])
})

test('quota keeps the outlined wave as an option with its own drawing', async ({
  onTestFinished,
}) => {
  cacheWidgetConfig({
    ...DEFAULT_WIDGET_CONFIGS[WidgetId.SubscriptionQuota],
    waveStyle: 'outline',
  })
  mount(onTestFinished, SubscriptionQuotaWidget)
  await expect.element(page.getByText('70%')).toBeVisible()
  const wave = document.querySelector('[data-slot="subscription-quota-wave"]')!
  expect(wave.querySelectorAll('svg')).toHaveLength(2)
  expect(wave.querySelectorAll('path[fill="none"]')).toHaveLength(2)
})

test('quota checks an unconfirmed refresh from its header before allowing another update', async ({
  onTestFinished,
}) => {
  const refetch = vi
    .fn()
    .mockResolvedValueOnce({ isError: true, data: profileQuery.data })
    .mockResolvedValueOnce({ isError: true, data: profileQuery.data })
    .mockResolvedValueOnce({ isError: false, data: profileQuery.data })
  const update = vi
    .fn()
    .mockRejectedValueOnce(new MutationUnconfirmedError(new Error('timeout')))
    .mockResolvedValueOnce({ status: 'committed' })
  hooks.useProfileListing.mockReturnValue({ ...profileQuery, refetch })
  hooks.useProfileMutations.mockReturnValue({
    update: { isPending: false, mutateAsync: update },
  })
  mount(onTestFinished, SubscriptionQuotaWidget)
  await userEvent.click(
    page.getByRole('button', {
      name: m.dashboard_widget_subscription_quota_refresh(),
    }),
  )
  await expect
    .element(
      page.getByText(m.dashboard_widget_subscription_quota_unconfirmed()),
    )
    .toBeVisible()
  const check = page.getByRole('button', {
    name: m.dashboard_widget_operation_check(),
  })
  await userEvent.click(check)
  await expect
    .element(
      page.getByText(m.dashboard_widget_operation_check_failed()).first(),
    )
    .toBeVisible()
  expect(update).toHaveBeenCalledTimes(1)
  await userEvent.click(check)
  const refresh = page.getByRole('button', {
    name: m.dashboard_widget_subscription_quota_refresh(),
  })
  await expect.element(refresh).toBeEnabled()
  await userEvent.click(refresh)
  expect(update).toHaveBeenCalledTimes(2)
  await expect
    .poll(
      () =>
        document.querySelector('[data-slot="subscription-quota-content"]')
          ?.textContent,
    )
    .not.toContain(m.dashboard_widget_subscription_quota_unconfirmed())
})

test('quota refresh calls the profile update operation', async ({
  onTestFinished,
}) => {
  const update = vi.fn(async () => ({ status: 'committed' }))
  hooks.useProfileMutations.mockReturnValue({
    update: { isPending: false, mutateAsync: update },
  })
  mount(onTestFinished, SubscriptionQuotaWidget, { height: 3 })
  const refresh = page.getByRole('button', {
    name: m.dashboard_widget_subscription_quota_refresh(),
  })
  await expect.element(refresh).toBeEnabled()
  await userEvent.click(refresh)
  expect(update).toHaveBeenCalledWith({ uid: 'remote', option: null })
})

test('schedule reads a real next run and polls latest history at a low rate', async ({
  onTestFinished,
}) => {
  mount(onTestFinished, SubscriptionScheduleWidget, { gridDisabled: false })
  await expect
    .element(page.getByText(m.dashboard_widget_subscription_schedule_recent()))
    .toBeVisible()
  expect(hooks.useProfileSyncRunsSummary).toHaveBeenCalledWith('remote', {
    refetchInterval: 60_000,
  })
  expect(hooks.useProfileSyncStatusSummary).toHaveBeenCalledWith('remote')
  expect(document.querySelector('a[aria-disabled="true"]')).not.toBeNull()
})

test('schedule keeps the next update readable at its minimum height without scrolling', async ({
  onTestFinished,
}) => {
  mount(onTestFinished, SubscriptionScheduleWidget, {
    height: 2,
    pixelHeight: 160,
  })
  const expectedTime = formatDate('2026-01-01T02:00:00Z', 'HH:mm')
  await expect
    .element(page.getByText(expectedTime, { exact: true }))
    .toBeVisible()
  const content = document.querySelector<HTMLElement>(
    '[data-slot="subscription-schedule-content"]',
  )!
  expect(getComputedStyle(content).overflowY).toBe('hidden')
  expect(content.scrollHeight).toBeLessThanOrEqual(content.clientHeight)
  expect(content.querySelector('time')?.getAttribute('datetime')).toBe(
    '2026-01-01T02:00:00Z',
  )
})

test('schedule centers the profile and active state while syncing', async ({
  onTestFinished,
}) => {
  hooks.useProfileSyncStatusSummary.mockReturnValue({
    data: { active: [{ ...finishedRun, state: { kind: 'running' } }] },
    isPending: false,
    isError: false,
    refetch: vi.fn(),
  })
  mount(onTestFinished, SubscriptionScheduleWidget, {
    height: 2,
    pixelHeight: 160,
  })
  await expect
    .element(
      page.getByText(m.dashboard_widget_subscription_schedule_running(), {
        exact: true,
      }),
    )
    .toBeVisible()
  const content = document.querySelector<HTMLElement>(
    '[data-slot="subscription-schedule-content"]',
  )!
  expect(
    content.querySelector('[data-slot="subscription-schedule-active"]'),
  ).not.toBeNull()
  expect(
    content.querySelector('[data-slot="subscription-schedule-next-run"]'),
  ).toBeNull()
  expect(
    content.querySelector('[data-slot="subscription-schedule-recent"]'),
  ).toBeNull()
  expect(content.scrollHeight).toBeLessThanOrEqual(content.clientHeight)
})

test('schedule swaps an error into the summary instead of stacking it below the profile', async ({
  onTestFinished,
}) => {
  const current = hooks.useProfileSyncStatusSummary.getMockImplementation()!()
  hooks.useProfileSyncStatusSummary.mockReturnValue({
    ...current,
    data: {
      ...current.data,
      has_registration_error: true,
    },
  })
  mount(onTestFinished, SubscriptionScheduleWidget, {
    height: 2,
    pixelHeight: 160,
  })
  const error = m.dashboard_widget_subscription_schedule_registration_failed()
  await expect.element(page.getByRole('alert', { name: error })).toBeVisible()
  const content = document.querySelector<HTMLElement>(
    '[data-slot="subscription-schedule-content"]',
  )!
  expect(
    content.querySelector(
      '[data-slot="subscription-schedule-summary"] [role="alert"]',
    ),
  ).not.toBeNull()
  expect(
    content.querySelector('[data-slot="subscription-schedule-next-run"]'),
  ).toBeNull()
  expect(content.scrollHeight).toBeLessThanOrEqual(content.clientHeight)
})

test('schedule refresh starts one profile update', async ({
  onTestFinished,
}) => {
  const update = vi.fn(async () => ({ status: 'committed' }))
  hooks.useProfileMutations.mockReturnValue({
    update: { isPending: false, mutateAsync: update },
  })
  mount(onTestFinished, SubscriptionScheduleWidget)
  const refresh = page.getByRole('button', {
    name: m.dashboard_widget_subscription_schedule_refresh(),
  })
  await expect.element(refresh).toBeEnabled()
  await userEvent.click(refresh)
  expect(update).toHaveBeenCalledWith({ uid: 'remote', option: null })
})

test('proxy mode does not pretend an unknown runtime value is Rule', async ({
  onTestFinished,
}) => {
  hooks.useProxyMode.mockReturnValue({
    query: {
      data: { mode: 'unexpected' },
      isPending: false,
      isError: false,
      refetch: vi.fn(async () => ({ data: { mode: 'unexpected' } })),
    },
    isPending: false,
    upsert: vi.fn(async () => ({ status: 'committed' })),
  })
  mount(onTestFinished, ProxyModeWidget, { height: 2 })
  await expect
    .element(page.getByText(m.dashboard_widget_proxy_mode_unknown()))
    .toBeVisible()
  await expect
    .element(
      page.getByRole('button', { name: m.dashboard_widget_proxy_mode_rule() }),
    )
    .toHaveAttribute('aria-pressed', 'false')
})

test('proxy mode applies a selected runtime mode', async ({
  onTestFinished,
}) => {
  const upsert = vi.fn(async () => ({ status: 'committed' }))
  hooks.useProxyMode.mockReturnValue({
    query: {
      data: { mode: 'global' },
      isPending: false,
      isError: false,
      refetch: vi.fn(async () => ({ data: { mode: 'global' } })),
    },
    isPending: false,
    upsert,
  })
  mount(onTestFinished, ProxyModeWidget, { height: 2 })
  const direct = page.getByRole('button', {
    name: m.dashboard_widget_proxy_mode_direct(),
  })
  await expect.element(direct).toBeEnabled()
  await userEvent.click(direct)
  expect(upsert).toHaveBeenCalledWith('direct')
})

test('an unconfirmed mode remains blocked until a successful explicit read', async ({
  onTestFinished,
}) => {
  const refetch = vi
    .fn()
    .mockResolvedValueOnce({ isError: true, data: { mode: 'global' } })
    .mockResolvedValueOnce({ isError: true, data: { mode: 'global' } })
    .mockResolvedValueOnce({ isError: false, data: { mode: 'global' } })
  const upsert = vi
    .fn()
    .mockRejectedValueOnce(new MutationUnconfirmedError(new Error('timeout')))
    .mockResolvedValueOnce({ status: 'committed' })
  hooks.useProxyMode.mockReturnValue({
    query: {
      data: { mode: 'global' },
      isPending: false,
      isError: false,
      refetch,
    },
    isPending: false,
    upsert,
  })
  mount(onTestFinished, ProxyModeWidget)
  const direct = page.getByRole('button', {
    name: m.dashboard_widget_proxy_mode_direct(),
  })
  await userEvent.click(direct)
  await expect
    .element(page.getByText(m.dashboard_widget_proxy_mode_unconfirmed()))
    .toBeVisible()
  await expect.element(direct).toBeDisabled()
  expect(upsert).toHaveBeenCalledTimes(1)

  await userEvent.click(
    page.getByRole('button', { name: m.dashboard_widget_operation_check() }),
  )
  await expect
    .element(page.getByText(m.dashboard_widget_operation_check_failed()))
    .toBeVisible()
  await expect.element(direct).toBeDisabled()
  expect(upsert).toHaveBeenCalledTimes(1)

  await userEvent.click(
    page.getByRole('button', { name: m.dashboard_widget_operation_check() }),
  )
  await expect.element(direct).toBeEnabled()
  await userEvent.click(direct)
  expect(upsert).toHaveBeenCalledTimes(2)
})

test('proxy mode selection follows the confirmed runtime value with the three supported modes', async ({
  onTestFinished,
}) => {
  const upsert = vi.fn()
  hooks.useProxyMode.mockImplementation(function useModeFixture() {
    const [mode, setMode] = useState('rule')
    upsert.mockImplementation(async (next: string) => {
      setMode(next)
      return { status: 'committed' }
    })

    return {
      query: {
        data: { mode },
        isPending: false,
        isError: false,
        refetch: vi.fn(),
      },
      isPending: false,
      upsert,
    }
  })
  mount(onTestFinished, ProxyModeWidget, { height: 2 })
  const rule = page.getByRole('button', {
    name: m.dashboard_widget_proxy_mode_rule(),
  })
  const global = page.getByRole('button', {
    name: m.dashboard_widget_proxy_mode_global(),
  })

  await expect.element(rule).toHaveAttribute('aria-pressed', 'true')
  await expect.element(global).toBeEnabled()
  await userEvent.click(global)
  await expect.element(global).toHaveAttribute('aria-pressed', 'true')
  await expect.element(rule).toHaveAttribute('aria-pressed', 'false')
  expect(upsert).toHaveBeenCalledWith('global')
  expect(
    document.querySelectorAll('[data-slot="expressive-choice"] button'),
  ).toHaveLength(3)
  expect(
    document.querySelectorAll(
      '[data-slot="expressive-choice"][data-layout="flex"]',
    ),
  ).toHaveLength(1)
  expect(
    document.querySelector('[data-slot="widget-config-trigger"]'),
  ).toBeNull()
})

for (const display of ['progress', 'tank'] as const) {
  const mountDisplay = (
    onTestFinished: (fn: () => void) => void,
    config: Record<string, unknown> = {},
    options: Parameters<typeof mount>[2] = {},
  ) => {
    cacheWidgetConfig({
      ...DEFAULT_WIDGET_CONFIGS[WidgetId.SubscriptionQuota],
      display,
      ...config,
    })
    mount(onTestFinished, SubscriptionQuotaWidget, options)
  }
  const graphic = () => quotaSlot(display)
  const use = (used: number) =>
    hooks.useProfileListing.mockReturnValue(
      subscriptionListing({ upload: used, download: 0, total: 10_000_000 }),
    )
  const running = () =>
    graphic()!
      .getAnimations({ subtree: true })
      .filter((animation) => animation.effect instanceof KeyframeEffect)
      .filter((animation) => !('transitionProperty' in animation))

  test(`quota ${display} shows a moving full graphic`, async ({
    onTestFinished,
  }) => {
    use(0)
    mountDisplay(onTestFinished)
    await expect.element(page.getByText('100%')).toBeVisible()
    await expect.poll(() => running().length).toBeGreaterThan(0)

    if (display === 'progress') {
      expect(quotaSlot('progress-track')).toBeNull()
      expect(
        quotaSlot('progress-indicator')!.getBoundingClientRect().width,
      ).toBeCloseTo(graphic()!.getBoundingClientRect().width, 0)
    } else {
      expect(quotaSlot('wave')!.getBoundingClientRect().top).toBeGreaterThan(
        graphic()!.getBoundingClientRect().top,
      )
    }
  })

  test(`quota ${display} does not look full at 99%`, async ({
    onTestFinished,
  }) => {
    use(100_000)
    mountDisplay(onTestFinished)
    await expect.element(page.getByText('99%')).toBeVisible()

    if (display === 'progress') {
      const indicator = quotaSlot('progress-indicator')!
      const track = quotaSlot('progress-track')!
      await expect
        .poll(
          () =>
            track.getBoundingClientRect().left -
            indicator.getBoundingClientRect().right,
        )
        .toBeGreaterThanOrEqual(5)
      expect(
        quotaSlot('progress-stop')!.getBoundingClientRect().width,
      ).toBeGreaterThan(0)
    } else {
      expect(quotaSlot('wave')!.getAttribute('data-percent')).toBe('99')
    }
  })

  test(`quota ${display} is empty and still when exhausted`, async ({
    onTestFinished,
  }) => {
    use(10_000_000)
    mountDisplay(onTestFinished)
    await expect.element(page.getByText('0%')).toBeVisible()
    expect(running()).toHaveLength(0)

    if (display === 'progress') {
      expect(quotaSlot('progress-indicator')).toBeNull()
      expect(quotaSlot('progress-track')).not.toBeNull()
      expect(quotaSlot('progress-stop')).not.toBeNull()
    } else {
      expect(quotaSlot('wave')!.querySelectorAll('path')).toHaveLength(0)
    }
  })

  test(`quota ${display} pairs the error color with a warning`, async ({
    onTestFinished,
  }) => {
    use(9_000_000)
    mountDisplay(onTestFinished)
    await expect
      .element(page.getByRole('alert'))
      .toHaveTextContent(m.dashboard_widget_subscription_quota_low_chip())
    expect(graphic()!.querySelector('path')!.getAttribute('class')).toContain(
      'error',
    )
  })

  test(`quota ${display} keeps an operational notice readable`, async ({
    onTestFinished,
  }) => {
    hooks.useProfileListing.mockReturnValue({ ...profileQuery, isError: true })
    mountDisplay(onTestFinished)
    const notice = m.dashboard_widget_subscription_quota_stale_error()
    await expect
      .element(page.getByRole('alert', { name: notice }))
      .toBeVisible()
    expect(quotaSlot('remaining')).toBeNull()
    expect(quotaSlot('expiry')).toBeNull()
    expect(quotaSlot('notice')!.getBoundingClientRect().width).toBeGreaterThan(
      quotaSlot('content')!.clientWidth / 2,
    )
  })

  test(`quota ${display} draws no graphic when progress is off`, async ({
    onTestFinished,
  }) => {
    mountDisplay(onTestFinished, { showProgress: false })
    await expect.element(page.getByText('70%')).toBeVisible()
    expect(graphic()).toBeNull()
    expect(quotaSlot('wave')).toBeNull()
  })

  test(`quota ${display} rests flat when animation is off`, async ({
    onTestFinished,
  }) => {
    mountDisplay(onTestFinished, { animateWave: false })
    await expect.element(page.getByText('70%')).toBeVisible()
    expect(running()).toHaveLength(0)
    const path = graphic()!.querySelector('path')!
    if (display === 'progress') expect(path.getBBox().height).toBe(0)
    else expect(path.getBBox().y).toBe(0)
  })

  test(`quota ${display} fits the minimum widget size`, async ({
    onTestFinished,
  }) => {
    hooks.useProfileListing.mockReturnValue(
      subscriptionListing(
        {
          upload: 1_000_000_000,
          download: 188_000_000_000,
          total: 214_748_364_800,
          expire: 1_900_000_000,
        },
        'A remote profile with a rather long name.yaml',
      ),
    )
    mountDisplay(
      onTestFinished,
      {},
      { width: 3, height: 2, pixelWidth: 216, pixelHeight: 140 },
    )
    await expect.element(page.getByRole('alert')).toBeVisible()

    const bounds = quotaSlot('card')!.getBoundingClientRect()
    const content = quotaSlot('content')!
    expect(content.scrollHeight).toBeLessThanOrEqual(content.clientHeight)
    expect(content.scrollWidth).toBeLessThanOrEqual(content.clientWidth)
    for (const part of content.querySelectorAll('[data-slot]')) {
      const rect = part.getBoundingClientRect()
      const name = part.getAttribute('data-slot')!
      // The wave is wider than its box by design and is clipped.
      if (part.closest('[data-slot="subscription-quota-wave"]')) continue
      expect(rect.right, name).toBeLessThanOrEqual(bounds.right)
      expect(rect.bottom, name).toBeLessThanOrEqual(bounds.bottom)
      expect(rect.top, name).toBeGreaterThanOrEqual(
        content.getBoundingClientRect().top,
      )
    }
  })
}
