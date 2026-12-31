import { useState, type ReactNode } from 'react'
import { expect, test, vi } from 'vitest'
import { render } from 'vitest-browser-react'
import { ToastProvider } from '@nyanpasu/ui/toast'
import { TooltipProvider } from '@nyanpasu/ui/tooltip'
import { Controls } from '@/components/activity/activity-controls'
import { ActivityProvider } from '@/components/activity/activity-provider'
import {
  CoreDownloads,
  useCoreUpdateTask,
} from '@/components/activity/bridges/core-download'
import { CapabilitiesProvider } from '@/components/auth/capabilities'
import { BlockTaskProvider } from '@/components/providers/block-task-provider'
import { m } from '@/paraglide/messages'
import { ClashCores } from '@nyanpasu/query'
import CoreManagerCard from '../src/pages/(main)/main/settings/clash/core-manager/_modules/core-manager-card'
import { controls, terminal } from './activity-fixtures'
import { DEFAULT_TEST_CAPABILITIES } from './query-provider'

// The desktop owner also holds the commands the HTTP table leaves out.
const DESKTOP_CAPABILITIES = {
  ...DEFAULT_TEST_CAPABILITIES,
  commands: [
    ...DEFAULT_TEST_CAPABILITIES.commands,
    {
      name: 'update_core',
      effect: 'mutation' as const,
      permission: { resource: 'system' as const, access: 'write' as const },
      sensitive: false,
      allowed: true,
    },
  ],
}

function withCapabilities(snapshot: typeof DESKTOP_CAPABILITIES) {
  return function Capabilities({ children }: { children: ReactNode }) {
    return (
      <CapabilitiesProvider snapshot={snapshot}>
        {children}
      </CapabilitiesProvider>
    )
  }
}

const AllPermissions = withCapabilities(DESKTOP_CAPABILITIES)

const state = vi.hoisted(() => ({
  bridge: 'tauri',
  inspectUpdater: vi.fn(async () => ({ state: { failed: 'disk full' } })),
  queryPending: false,
  queryFetching: false,
  currentCore: 'mihomo',
  coreKind: 'running',
  cores: {
    mihomo: {
      name: 'Mihomo',
      slot: { version: null as string | null, source: 'invalid' },
      offer: { version: 'v1.19.32' },
    },
    'meow-alpha': {
      name: 'Meow Alpha',
      slot: { version: null as string | null, source: 'invalid' },
      offer: { version: 'alpha-3c27aca' },
    },
  },
  updateCore: vi.fn(async () => 1),
  refetchVersions: vi.fn(async () => state.cores),
  switchCore: vi.fn(async (_core: string) => null),
  message: vi.fn(),
}))

vi.mock('@nyanpasu/platform/react', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@nyanpasu/platform/react')>()),
  useRuntime: () => ({
    bridge: state.bridge,
    platform: {
      surface: state.bridge === 'tauri' ? 'desktop' : 'browser',
      clientOs: 'linux',
    },
  }),
}))
vi.mock('@nyanpasu/query', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@nyanpasu/query')>()),
  useClashCores: () => ({
    query: {
      data: state.queryPending ? undefined : state.cores,
      isPending: state.queryPending,
      isFetching: state.queryFetching,
    },
    updateCore: { mutateAsync: state.updateCore, isPending: false },
    refetchVersions: state.refetchVersions,
    inspectUpdater: state.inspectUpdater,
    upsert: { mutateAsync: state.switchCore, isPending: false },
    restartSidecar: vi.fn(),
    fetchRemote: { mutateAsync: vi.fn(), isPending: false },
  }),
  useCoreView: () => ({ view: { kind: state.coreKind } }),
  useDeleteClashConnections: () => ({ mutateAsync: vi.fn() }),
  useSetting: () => ({ value: state.currentCore, upsert: vi.fn() }),
}))
vi.mock('@/utils', () => ({ formatError: String }))
vi.mock('@/utils/notification', () => ({ message: state.message }))
vi.mock('@/paraglide/messages', () => ({
  m: new Proxy({}, { get: (_, key: string) => () => key }),
}))

test('the current core panel and unselected cores expose a reinstall action after a failed version read', async ({
  onTestFinished,
}) => {
  state.updateCore.mockClear()
  state.message.mockClear()

  const view = await render(
    <TooltipProvider>
      <ToastProvider>
        <BlockTaskProvider>
          <ActivityProvider>
            <CoreDownloads>
              <CoreManagerCard />
            </CoreDownloads>
          </ActivityProvider>
        </BlockTaskProvider>
      </ToastProvider>
    </TooltipProvider>,
    { wrapper: AllPermissions },
  )
  onTestFinished(async () => view.unmount())

  await expect
    .poll(
      () =>
        view.container.querySelectorAll(
          `[aria-label="${m.settings_clash_core_manager_card_reinstall_core()}"]`,
        ).length,
    )
    .toBe(2)
  await expect
    .poll(() => view.container.querySelectorAll(`span.text-error`).length)
    .toBe(3)

  await view
    .getByLabelText(m.settings_clash_core_manager_card_reinstall_core())
    .nth(0)
    .click()
  await expect.poll(() => state.updateCore.mock.calls.length).toBe(1)
  expect(state.updateCore).toHaveBeenCalledWith('mihomo')
})

test('equal versions do not add update actions to any core', async ({
  onTestFinished,
}) => {
  state.currentCore = 'mihomo'
  state.cores = {
    mihomo: {
      name: 'Mihomo',
      slot: { version: 'v0.22.0', source: 'managed' },
      offer: { version: '0.22.0' },
    },
    'meow-alpha': {
      name: 'Meow Alpha',
      slot: { version: '0.22.0-alpha+3c27aca', source: 'managed' },
      offer: { version: 'alpha-3c27aca' },
    },
  }
  const view = await render(
    <TooltipProvider>
      <ToastProvider>
        <BlockTaskProvider>
          <ActivityProvider>
            <CoreDownloads>
              <CoreManagerCard />
            </CoreDownloads>
          </ActivityProvider>
        </BlockTaskProvider>
      </ToastProvider>
    </TooltipProvider>,
    { wrapper: AllPermissions },
  )
  onTestFinished(async () => view.unmount())

  expect(
    view.container.querySelectorAll(
      `[aria-label="${m.settings_clash_core_manager_card_click_to_update()}"]`,
    ),
  ).toHaveLength(0)
})

test('a pending core operation disables every core action until it settles', async ({
  onTestFinished,
}) => {
  state.currentCore = 'mihomo'
  state.cores = {
    mihomo: {
      name: 'Mihomo',
      slot: { version: null, source: 'invalid' },
      offer: { version: 'v1.19.32' },
    },
    'meow-alpha': {
      name: 'Meow Alpha',
      slot: { version: null, source: 'invalid' },
      offer: { version: 'alpha-3c27aca' },
    },
  }
  let releaseUpdate = () => {}
  state.updateCore.mockImplementationOnce(
    () =>
      new Promise<number>((resolve) => {
        releaseUpdate = () => resolve(1)
      }),
  )
  const view = await render(
    <TooltipProvider>
      <ToastProvider>
        <BlockTaskProvider>
          <ActivityProvider>
            <CoreDownloads>
              <CoreManagerCard />
            </CoreDownloads>
          </ActivityProvider>
        </BlockTaskProvider>
      </ToastProvider>
    </TooltipProvider>,
    { wrapper: AllPermissions },
  )
  onTestFinished(async () => view.unmount())

  const reinstallLabel = m.settings_clash_core_manager_card_reinstall_core()
  await view.getByLabelText(reinstallLabel).nth(0).click()

  const coreActions =
    'button:not([disabled]):not([data-slot="connected-button-group-item"])'

  await expect
    .poll(() => view.container.querySelectorAll(coreActions).length)
    .toBe(0)
  expect(
    view.container.querySelectorAll(
      `[aria-label="${reinstallLabel}"]:not([disabled])`,
    ),
  ).toHaveLength(0)

  releaseUpdate()

  await expect
    .poll(() => view.container.querySelectorAll(coreActions).length)
    .toBeGreaterThan(0)
})

test.for(['pending', 'fetching'])(
  '%s shows every core family and icon with only version skeletons',
  async (phase, { onTestFinished }) => {
    state.queryPending = phase === 'pending'
    state.queryFetching = phase === 'fetching'
    const view = await render(
      <TooltipProvider>
        <ToastProvider>
          <BlockTaskProvider>
            <ActivityProvider>
              <CoreDownloads>
                <CoreManagerCard />
              </CoreDownloads>
            </ActivityProvider>
          </BlockTaskProvider>
        </ToastProvider>
      </TooltipProvider>,
      { wrapper: AllPermissions },
    )
    onTestFinished(async () => {
      state.queryPending = false
      state.queryFetching = false
      await view.unmount()
    })

    // One skeleton per core entry, plus the current core panel.
    expect(
      view.container.querySelectorAll('[data-slot="core-manager-skeleton"]'),
    ).toHaveLength(Object.keys(ClashCores).length + 1)
    expect(
      view.container.querySelectorAll('[data-slot="core-manager-core"]'),
    ).toHaveLength(Object.keys(ClashCores).length)
    for (const name of ['Mihomo', 'ClashRS', 'Meow']) {
      await expect
        .element(view.getByRole('group', { name, exact: true }))
        .toBeVisible()
    }
    await expect
      .element(view.getByAltText('Mihomo', { exact: true }))
      .toBeVisible()
    expect(
      view.container.querySelector('[data-slot="core-manager-card"]'),
    ).toHaveAttribute('aria-busy', phase === 'pending' ? 'true' : 'false')
  },
)

test('the remaining cores can be selected', async ({ onTestFinished }) => {
  state.currentCore = 'mihomo'
  state.switchCore.mockClear()
  const view = await render(
    <TooltipProvider>
      <ToastProvider>
        <BlockTaskProvider>
          <ActivityProvider>
            <CoreDownloads>
              <CoreManagerCard />
            </CoreDownloads>
          </ActivityProvider>
        </BlockTaskProvider>
      </ToastProvider>
    </TooltipProvider>,
    { wrapper: AllPermissions },
  )
  onTestFinished(async () => view.unmount())

  for (const core of Object.keys(ClashCores) as (keyof typeof ClashCores)[]) {
    if (core === state.currentCore) continue
    await view.container
      .querySelector<HTMLElement>(`[data-core="${core}"]`)!
      .click()
    await expect.poll(() => state.switchCore.mock.lastCall?.[0]).toBe(core)
  }
})

test('the current core cannot be selected again', async ({
  onTestFinished,
}) => {
  state.currentCore = 'mihomo'
  state.switchCore.mockClear()
  const view = await render(
    <TooltipProvider>
      <ToastProvider>
        <BlockTaskProvider>
          <ActivityProvider>
            <CoreDownloads>
              <CoreManagerCard />
            </CoreDownloads>
          </ActivityProvider>
        </BlockTaskProvider>
      </ToastProvider>
    </TooltipProvider>,
    { wrapper: AllPermissions },
  )
  onTestFinished(async () => view.unmount())

  const current = view.container.querySelector<HTMLElement>(
    '[data-core="mihomo"]',
  )!
  expect(current).toHaveAttribute('aria-pressed', 'true')
  current.click()

  expect(state.switchCore).not.toHaveBeenCalled()
})

test.for([
  { kind: 'running', tone: 'primary', shape: 'active' },
  { kind: 'restarting', tone: 'tertiary', shape: 'running' },
  { kind: 'stopped', tone: 'neutral', shape: 'idle' },
  { kind: 'stopped_error', tone: 'error', shape: 'error' },
])(
  'the current core panel is tinted and animated by a $kind core',
  async ({ kind, tone, shape }, { onTestFinished }) => {
    state.coreKind = kind
    const view = await render(
      <TooltipProvider>
        <ToastProvider>
          <BlockTaskProvider>
            <ActivityProvider>
              <CoreDownloads>
                <CoreManagerCard />
              </CoreDownloads>
            </ActivityProvider>
          </BlockTaskProvider>
        </ToastProvider>
      </TooltipProvider>,
      { wrapper: AllPermissions },
    )
    onTestFinished(async () => {
      state.coreKind = 'running'
      await view.unmount()
    })

    const panel = view.container.querySelector(
      '[data-slot="core-manager-current-core"]',
    )!
    expect(panel).toHaveAttribute('data-tone', tone)
    expect(panel.querySelector('[data-slot="status-shape"]')).toHaveAttribute(
      'data-state',
      shape,
    )
  },
)

test.for([
  { bridge: 'tauri', live: true },
  // LuCI has no event push, so the finished row is only ever read.
  { bridge: 'luci', live: false },
])(
  'a failed download names its reason over $bridge',
  async ({ bridge, live }, { onTestFinished }) => {
    state.bridge = bridge
    state.currentCore = 'mihomo'
    state.cores = {
      mihomo: {
        name: 'Mihomo',
        slot: {
          version: null,
          source: bridge === 'luci' ? 'missing' : 'invalid',
        },
        offer: { version: 'v1.19.32' },
      },
      'meow-alpha': {
        name: 'Meow Alpha',
        slot: { version: null, source: 'invalid' },
        offer: { version: 'alpha-3c27aca' },
      },
    }
    state.updateCore.mockClear()
    state.message.mockClear()
    const control = controls()
    const tree = () => (
      <Controls value={{ ...control }}>
        <ToastProvider>
          <TooltipProvider>
            <BlockTaskProvider>
              <ActivityProvider>
                <CoreDownloads>
                  <CoreManagerCard />
                </CoreDownloads>
              </ActivityProvider>
            </BlockTaskProvider>
          </TooltipProvider>
        </ToastProvider>
      </Controls>
    )
    const view = await render(tree(), { wrapper: AllPermissions })
    onTestFinished(async () => {
      state.bridge = 'tauri'
      await view.unmount()
    })

    await view
      .getByLabelText(m.settings_clash_core_manager_card_reinstall_core())
      .nth(0)
      .click()

    await expect.poll(() => state.updateCore.mock.calls.length).toBe(1)
    const report = terminal('failed', '1')!
    control.report = live ? report : { ...report, live: undefined }
    await view.rerender(tree())
    await expect
      .poll(() => vi.mocked(control.snackbar).mock.calls)
      .toEqual([
        [
          {
            message: 'activity_core_download_failed: disk full',
            tone: 'error',
          },
        ],
      ])
    expect(state.message).not.toHaveBeenCalled()
  },
)

test('download survives leaving core manager', async ({ onTestFinished }) => {
  let finish = () => {}
  state.updateCore.mockImplementationOnce(
    () =>
      new Promise<number>((resolve) => {
        finish = () => resolve(2)
      }),
  )
  function Start({ leave }: { leave: () => void }) {
    const { task } = useCoreUpdateTask('mihomo')
    return (
      <button
        onClick={() => {
          task.execute()
          leave()
        }}
      >
        Download
      </button>
    )
  }
  function Screen() {
    const [left, setLeft] = useState(false)
    if (left) return <p>Left</p>
    return <Start leave={() => setLeft(true)} />
  }
  const control = controls()
  state.refetchVersions.mockClear()
  const tree = () => (
    <Controls value={{ ...control }}>
      <ToastProvider>
        <BlockTaskProvider>
          <ActivityProvider>
            <CoreDownloads>
              <Screen />
            </CoreDownloads>
          </ActivityProvider>
        </BlockTaskProvider>
      </ToastProvider>
    </Controls>
  )
  const view = await render(tree())
  onTestFinished(() => view.unmount())
  await view.getByText('Download').click()
  await expect.element(view.getByText('Left')).toBeVisible()
  control.report = terminal('succeeded', '2')
  await view.rerender(tree())
  expect(control.snackbar).not.toHaveBeenCalled()
  finish()
  await expect.poll(() => state.refetchVersions.mock.calls.length).toBe(1)
  expect(control.snackbar).toHaveBeenCalledOnce()
})

test('a host without remote versions or updates still switches cores', async ({
  onTestFinished,
}) => {
  state.currentCore = 'mihomo'
  state.cores = {
    mihomo: {
      name: 'Mihomo',
      slot: { version: null, source: 'invalid' },
      offer: { version: 'v1.19.32' },
    },
    'meow-alpha': {
      name: 'Meow Alpha',
      slot: { version: null, source: 'invalid' },
      offer: { version: 'alpha-3c27aca' },
    },
  }
  state.switchCore.mockClear()
  const unavailable = ['refresh_core_catalog', 'update_core']
  const luci = {
    ...DESKTOP_CAPABILITIES,
    commands: DESKTOP_CAPABILITIES.commands.map((command) => ({
      ...command,
      allowed: command.allowed && !unavailable.includes(command.name),
    })),
  }
  const view = await render(
    <TooltipProvider>
      <ToastProvider>
        <BlockTaskProvider>
          <ActivityProvider>
            <CoreDownloads>
              <CoreManagerCard />
            </CoreDownloads>
          </ActivityProvider>
        </BlockTaskProvider>
      </ToastProvider>
    </TooltipProvider>,
    { wrapper: withCapabilities(luci) },
  )
  onTestFinished(async () => view.unmount())

  expect(
    view.container.querySelectorAll(
      `[aria-label="${m.settings_clash_core_manager_card_reinstall_core()}"]`,
    ),
  ).toHaveLength(0)
  expect(view.container.textContent).not.toContain(
    m.settings_clash_core_manager_card_fetch_remote(),
  )

  view.container.querySelector<HTMLElement>('[data-core="meow-alpha"]')!.click()
  await expect
    .poll(() => state.switchCore.mock.lastCall?.[0])
    .toBe('meow-alpha')
})
