import { useState, type ReactNode } from 'react'
import { onTestFinished as afterCase, expect, test, vi } from 'vitest'
import { render } from 'vitest-browser-react'
import { page } from 'vitest/browser'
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
    ...['update_core', 'set_core_variant', 'refresh_core_catalog'].map(
      (name) => ({
        name,
        effect: 'mutation' as const,
        permission: { resource: 'system' as const, access: 'write' as const },
        sensitive: false,
        allowed: true,
      }),
    ),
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
  queryPending: false,
  queryFetching: false,
  servicePhase: 'ready',
  serviceMode: false,
  currentCore: 'mihomo',
  coreKind: 'running',
  cores: {
    mihomo: {
      name: 'Mihomo',
      currentVersion: 'N/A',
      latestVersion: 'v1.19.32',
      versionReadError: true,
    },
    'meow-alpha': {
      name: 'Meow Alpha',
      currentVersion: 'N/A',
      latestVersion: 'alpha-3c27aca',
      versionReadError: true,
    },
  },
  setVariant: vi.fn(async () => null),
  updateCore: vi.fn(async () => 1),
  refetchVersions: vi.fn(async () => state.cores),
  switchCore: vi.fn(async (_core: string) => null),
  message: vi.fn(),
}))

vi.mock('@nyanpasu/query', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@nyanpasu/query')>()),
  useClashCores: () => ({
    query: {
      data: state.queryPending ? undefined : state.cores,
      isPending: state.queryPending,
      isFetching: state.queryFetching,
    },
    setVariant: { mutateAsync: state.setVariant },
    updateCore: { mutateAsync: state.updateCore, isPending: false },
    refetchVersions: state.refetchVersions,
    upsert: { mutateAsync: state.switchCore, isPending: false },
    restartSidecar: vi.fn(),
    fetchRemote: { mutateAsync: vi.fn(), isPending: false },
  }),
  useServiceStatus: () => ({
    data: { phase: state.servicePhase, compat: { kind: 'compatible' } },
  }),
  useCoreView: () => ({ view: { kind: state.coreKind } }),
  useDeleteClashConnections: () => ({ mutateAsync: vi.fn() }),
  useSetting: (key: string) => ({
    value:
      key === 'enable_service_mode' ? state.serviceMode : state.currentCore,
    upsert: vi.fn(),
  }),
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
  expect(state.updateCore).toHaveBeenCalledWith({
    coreType: 'mihomo',
    enrollService: false,
  })
})

test('equal versions do not add update actions to any core', async ({
  onTestFinished,
}) => {
  state.currentCore = 'mihomo'
  state.cores = {
    mihomo: {
      name: 'Mihomo',
      currentVersion: 'v0.22.0',
      latestVersion: '0.22.0',
      versionReadError: false,
    },
    'meow-alpha': {
      name: 'Meow Alpha',
      currentVersion: '0.22.0-alpha+3c27aca',
      latestVersion: 'alpha-3c27aca',
      versionReadError: false,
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
      currentVersion: 'N/A',
      latestVersion: 'v1.19.32',
      versionReadError: true,
    },
    'meow-alpha': {
      name: 'Meow Alpha',
      currentVersion: 'N/A',
      latestVersion: 'alpha-3c27aca',
      versionReadError: true,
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

test('a unit failed state on UpdaterProgressSummary surfaces the error message', async ({
  onTestFinished,
}) => {
  state.currentCore = 'mihomo'
  state.cores = {
    mihomo: {
      name: 'Mihomo',
      currentVersion: 'N/A',
      latestVersion: 'v1.19.32',
      versionReadError: true,
    },
    'meow-alpha': {
      name: 'Meow Alpha',
      currentVersion: 'N/A',
      latestVersion: 'alpha-3c27aca',
      versionReadError: true,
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
  onTestFinished(async () => view.unmount())

  await view
    .getByLabelText(m.settings_clash_core_manager_card_reinstall_core())
    .nth(0)
    .click()

  await expect.poll(() => state.updateCore.mock.calls.length).toBe(1)
  control.report = terminal('failed', '1')
  await view.rerender(tree())
  expect(control.snackbar).toHaveBeenCalledWith(
    expect.objectContaining({ tone: 'error' }),
  )
  expect(state.message).not.toHaveBeenCalled()
})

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
      currentVersion: 'N/A',
      latestVersion: 'v1.19.32',
      versionReadError: true,
    },
    'meow-alpha': {
      name: 'Meow Alpha',
      currentVersion: 'N/A',
      latestVersion: 'alpha-3c27aca',
      versionReadError: true,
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

function slotView(desktop: boolean, saved: string[], blocked = false) {
  const slot = {
    core: 'mihomo',
    source: 'managed',
    selected: true,
    blocked: blocked ? 'invalid_record' : null,
    unanchored: false,
    version: 'v1.19.36',
  }
  const summary = { core: 'mihomo', version: 'v1.19.36', blocked: null }
  const stable = { id: 'channel:stable', name: 'Stable' }
  const base = {
    version: 'v1.19.36',
    blocked: null,
    tags: [stable],
    checksum: 'authoritative',
  }
  state.currentCore = 'mihomo'
  Object.assign(state.cores.mihomo, {
    currentVersion: slot.version,
    latestVersion: slot.version,
    versionReadError: false,
    slot,
    offer: summary,
    ignoredLooseCopy: desktop,
    installedTags: [stable.id],
    catalog: desktop
      ? {
          summary,
          selected_tags: saved,
          updated_at: '2026-12-26T00:00:00Z',
          variants: [
            base,
            {
              ...base,
              tags: [
                stable,
                { id: 'cpu:v3', name: 'x86-64-v3', description: 'AVX2' },
              ],
              checksum: 'parsed',
            },
            {
              ...base,
              tags: [stable, { id: 'cpu:v4', name: 'x86-64-v4' }],
              blocked: 'unsupported_slot',
            },
          ],
        }
      : undefined,
  })
  Object.assign(state.cores['meow-alpha'], {
    slot: {
      ...slot,
      core: 'meow-alpha',
      selected: false,
      source: 'missing',
      blocked: 'missing',
    },
  })
  state.switchCore.mockClear()
  state.updateCore.mockClear()
  state.setVariant.mockClear()

  return render(
    <TooltipProvider>
      <ToastProvider>
        <BlockTaskProvider>
          <ActivityProvider>
            <CoreDownloads>
              <CoreManagerCard repair={!blocked} />
            </CoreDownloads>
          </ActivityProvider>
        </BlockTaskProvider>
      </ToastProvider>
    </TooltipProvider>,
    {
      wrapper: desktop
        ? AllPermissions
        : withCapabilities(DEFAULT_TEST_CAPABILITIES),
    },
  )
}

test('repair opens the selected slot dialog and saving a replacement never installs or switches it', async ({
  onTestFinished,
}) => {
  const view = await slotView(true, ['channel:stable', 'cpu:gone'])
  onTestFinished(async () => view.unmount())
  const dialog = page.getByRole('dialog')
  await expect.element(dialog).toBeVisible()
  await expect.poll(() => dialog.element().textContent).toContain('cpu:gone')
  expect(dialog.element().textContent).toContain(
    m.settings_clash_core_manager_ignored(),
  )
  expect(dialog.element().textContent).toContain(
    m.settings_clash_core_manager_parsed(),
  )
  await expect
    .element(page.getByRole('radio', { name: /x86-64-v4/ }))
    .toBeDisabled()
  await expect
    .element(
      page.getByRole('button', {
        name: m.settings_clash_core_manager_install(),
        exact: true,
      }),
    )
    .toBeDisabled()
  await page.getByRole('radio', { name: /AVX2/ }).click()
  expect(state.setVariant).not.toHaveBeenCalled()
  await page.getByText(m.settings_clash_core_manager_save()).click()
  await expect.poll(() => state.setVariant.mock.calls.length).toBe(1)
  expect(state.setVariant).toHaveBeenCalledWith({
    coreType: 'mihomo',
    tags: ['channel:stable', 'cpu:v3'],
  })
  expect(state.updateCore).not.toHaveBeenCalled()
  expect(state.switchCore).not.toHaveBeenCalled()

  // Closing the dialog allows opening another slot's variant dialog cleanly.
  await page.getByRole('button', { name: m.common_close() }).click()
  await expect.element(dialog).not.toBeInTheDocument()

  await view
    .getByRole('button', {
      name: `Meow Alpha ${m.settings_clash_core_manager_variants()}`,
    })
    .click()
  await expect.element(dialog).toBeVisible()
  await expect.poll(() => dialog.element().textContent).toContain('Meow Alpha')
})

test('an explicit install can replace the same version with a different saved variant', async ({
  onTestFinished,
}) => {
  const view = await slotView(true, ['cpu:v3', 'channel:stable'])
  onTestFinished(async () => view.unmount())
  await expect
    .element(page.getByRole('radio', { name: /AVX2/ }))
    .toHaveAttribute('aria-checked', 'true')
  await page
    .getByRole('button', {
      name: m.settings_clash_core_manager_install(),
      exact: true,
    })
    .click()
  await expect.poll(() => state.updateCore.mock.calls.length).toBe(1)
  expect(state.updateCore).toHaveBeenCalledWith({
    coreType: 'mihomo',
    enrollService: false,
  })
  expect(state.setVariant).not.toHaveBeenCalled()
})

test('WebUI explains desktop-only downloads and cannot switch to a missing core', async ({
  onTestFinished,
}) => {
  const view = await slotView(false, [])
  onTestFinished(async () => view.unmount())
  const dialog = page.getByRole('dialog')
  await expect.element(dialog).toBeVisible()
  await expect
    .poll(() => dialog.element().textContent)
    .toContain(m.settings_clash_core_manager_desktop())
  expect(document.querySelector('[role=radio]')).toBeNull()
  expect(
    view.container.querySelector('[data-core="meow-alpha"]'),
  ).toBeDisabled()
  expect(document.querySelector('[data-slot="core-install"]')).toBeNull()
})

test('a blocked selected core exposes inline repair actions and can open the variant dialog on demand', async ({
  onTestFinished,
}) => {
  const view = await slotView(true, ['channel:stable'], true)
  onTestFinished(async () => view.unmount())

  const panel = view.container.querySelector(
    '[data-slot="core-manager-current-core"]',
  )!
  expect(panel).toHaveAttribute('data-tone', 'error')
  expect(panel.querySelector('[data-slot="status-shape"]')).toHaveAttribute(
    'data-state',
    'error',
  )
  expect(panel.querySelector('[role="alert"]')?.textContent).toContain(
    m.error_runtime_core_invalid_record(),
  )

  const downloadButton = view.getByRole('button', {
    name: m.settings_clash_core_manager_download(),
    exact: true,
  })
  await expect.element(downloadButton).toBeVisible()
  await downloadButton.click()
  await expect.poll(() => state.updateCore.mock.calls.length).toBe(1)
  expect(state.updateCore).toHaveBeenCalledWith({
    coreType: 'mihomo',
    enrollService: false,
  })

  await view
    .getByRole('button', {
      name: m.settings_clash_core_manager_configure_variants(),
    })
    .click()
  await expect.element(page.getByRole('dialog')).toBeVisible()
  expect(document.querySelector('[data-slot="core-install"]')).toBeTruthy()
})

test('slot rows expose distinct origin badges and open the variant dialog cleanly', async ({
  onTestFinished,
}) => {
  const view = await slotView(true, ['channel:stable'], false)
  onTestFinished(async () => view.unmount())

  // Close the auto-opened repair dialog first, then inspect slot rows.
  const dialog = page.getByRole('dialog')
  await expect.element(dialog).toBeVisible()
  await page.getByRole('button', { name: m.common_close() }).click()
  await expect.element(dialog).not.toBeInTheDocument()

  const triggers = view.container.querySelectorAll<HTMLElement>(
    '[data-slot="core-variants-trigger"]',
  )
  expect(triggers.length).toBeGreaterThanOrEqual(2)
  const slots = view.container.querySelectorAll<HTMLElement>(
    '[data-slot="core-manager-slot"]',
  )
  expect(slots[0]?.textContent).toContain(
    m.settings_clash_core_manager_managed(),
  )

  triggers[1]!.click()
  await expect.element(dialog).toBeVisible()
  await expect.poll(() => dialog.element().textContent).toContain('Meow Alpha')
})

test('a failed core switch shows an inline alert instead of a modal error notification', async ({
  onTestFinished,
}) => {
  state.currentCore = 'mihomo'
  state.cores = {
    mihomo: {
      name: 'Mihomo',
      currentVersion: 'v1.19.36',
      latestVersion: 'v1.19.36',
      versionReadError: false,
    },
    'meow-alpha': {
      name: 'Meow Alpha',
      currentVersion: 'alpha-3c27aca',
      latestVersion: 'alpha-3c27aca',
      versionReadError: false,
    },
  }
  state.message.mockClear()
  state.switchCore.mockRejectedValueOnce(new Error('switch boom'))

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

  view.container.querySelector<HTMLElement>('[data-core="meow-alpha"]')!.click()
  await expect
    .poll(
      () =>
        view.container.querySelector(
          '[data-slot="core-manager-operation-error"]',
        )?.textContent,
    )
    .toContain('switch boom')
  expect(state.message).not.toHaveBeenCalled()
})

test('service enrollment requires an explicit signed install', async ({
  onTestFinished,
}) => {
  const view = await slotView(true, ['channel:stable'])
  onTestFinished(async () => view.unmount())
  await expect.element(page.getByRole('dialog')).toBeVisible()
  expect(state.updateCore).not.toHaveBeenCalled()
  await page
    .getByRole('button', { name: m.settings_clash_core_manager_enroll() })
    .click()
  await expect.poll(() => state.updateCore.mock.calls.length).toBe(1)
  expect(state.updateCore).toHaveBeenCalledWith({
    coreType: 'mihomo',
    enrollService: true,
  })
  expect(state.switchCore).not.toHaveBeenCalled()
})

test.each([
  ['not_installed', false],
  ['daemon_stopped', false],
  ['incompatible', false],
  ['ready', true],
] as const)(
  'enrollment is hidden with service %s and service mode %s',
  async (phase, mode) => {
    state.servicePhase = phase
    state.serviceMode = mode
    afterCase(() => {
      state.servicePhase = 'ready'
      state.serviceMode = false
    })
    const view = await slotView(true, ['channel:stable'])
    afterCase(async () => view.unmount())
    const dialog = page.getByRole('dialog')
    await expect.element(dialog).toBeVisible()
    expect(dialog.element().textContent).not.toContain(
      m.settings_clash_core_manager_enroll(),
    )
    expect(document.querySelector('[data-slot="core-install"]')).toBeTruthy()
  },
)
