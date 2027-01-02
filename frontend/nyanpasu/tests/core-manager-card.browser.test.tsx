import '@/assets/styles/tailwind.css'
import { useState, type AnchorHTMLAttributes, type ReactNode } from 'react'
import { expect, test, vi } from 'vitest'
import { render } from 'vitest-browser-react'
import { page, userEvent } from 'vitest/browser'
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
import { UnsavedDraftProvider } from '@/components/providers/unsaved-draft-provider'
import { m } from '@/paraglide/messages'
import { ClashCores } from '@nyanpasu/query'
import type { ClashCore_Serialize as ClashCore } from '@nyanpasu/rpc/types'
import CoreManagerCard from '../src/pages/(main)/main/settings/clash/core-manager/_modules/core-manager-card'
import { CoreVariantView } from '../src/pages/(main)/main/settings/clash/core-manager/$core/index'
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
const LuCiPermissions = withCapabilities({
  ...DESKTOP_CAPABILITIES,
  commands: DESKTOP_CAPABILITIES.commands.filter(
    (command) => command.name !== 'set_core_variant',
  ),
})

const state = vi.hoisted(() => ({
  bridge: 'tauri',
  inspectUpdater: vi.fn(async () => ({ state: { failed: 'disk full' } })),
  queryPending: false,
  queryFetching: false,
  currentCore: 'mihomo' as ClashCore,
  coreKind: 'running',
  cores: {} as Record<string, Record<string, unknown>>,
  setVariant: vi.fn(
    async (_payload?: { coreType: string; tags: string[] }) => null,
  ),
  updateCore: vi.fn(async (_core?: string) => 1),
  refetchVersions: vi.fn(async () => state.cores),
  switchCore: vi.fn(async (_core: string) => null),
  navigate: vi.fn((_href: string) => {}),
  message: vi.fn(),
}))

function resetInvalidCores() {
  state.currentCore = 'mihomo'
  state.cores = {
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
  }
}

resetInvalidCores()

vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-router')>()),
  useBlocker: () => ({
    status: 'idle',
    proceed: vi.fn(),
    reset: vi.fn(),
  }),
  Link: ({
    to,
    params,
    search,
    onClick,
    children,
    ...rest
  }: AnchorHTMLAttributes<HTMLAnchorElement> & {
    to: string
    params?: Record<string, string>
    search?: Record<string, string>
  }) => {
    const resolvedPath = to.replace(
      /\$(\w+)/g,
      (_, key: string) => params?.[key] ?? `$${key}`,
    )
    const href = search
      ? `${resolvedPath}?${new URLSearchParams(search)}`
      : resolvedPath

    return (
      <a
        href={href}
        onClick={(event) => {
          event.preventDefault()
          onClick?.(event)
          if (
            !event.defaultPrevented ||
            event.currentTarget.getAttribute('aria-disabled') !== 'true'
          ) {
            state.navigate(href)
          }
        }}
        {...rest}
      >
        {children}
      </a>
    )
  },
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
    setVariant: { mutateAsync: state.setVariant },
    updateCore: { mutateAsync: state.updateCore, isPending: false },
    refetchVersions: state.refetchVersions,
    inspectUpdater: state.inspectUpdater,
    upsert: { mutateAsync: state.switchCore, isPending: false },
    restartSidecar: vi.fn(),
    fetchRemote: { mutateAsync: vi.fn(), isPending: false, isError: false },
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

function wrapProviders(children: ReactNode) {
  return (
    <TooltipProvider>
      <ToastProvider>
        <UnsavedDraftProvider>
          <BlockTaskProvider>
            <ActivityProvider>
              <CoreDownloads>{children}</CoreDownloads>
            </ActivityProvider>
          </BlockTaskProvider>
        </UnsavedDraftProvider>
      </ToastProvider>
    </TooltipProvider>
  )
}

function renderList(
  wrapper: typeof AllPermissions = AllPermissions,
  children: ReactNode = <CoreManagerCard />,
) {
  return render(wrapProviders(children), { wrapper })
}

function renderVariant(
  core: ClashCore,
  wrapper: typeof AllPermissions = AllPermissions,
) {
  return render(wrapProviders(<CoreVariantView core={core} />), { wrapper })
}

test('the current core panel and unselected damaged cores expose a reinstall action after a failed version read', async ({
  onTestFinished,
}) => {
  resetInvalidCores()
  state.updateCore.mockClear()
  state.message.mockClear()

  const view = await renderList()
  onTestFinished(async () => view.unmount())

  // Current core hero offers Reinstall Core; unselected damaged slot offers Reinstall.
  await expect
    .poll(
      () =>
        view.container.querySelectorAll(
          `[aria-label="${m.settings_clash_core_manager_card_reinstall_core()}"]`,
        ).length,
    )
    .toBe(1)
  expect(
    view.container.querySelectorAll('[data-action="reinstall"]'),
  ).toHaveLength(1)
  await expect
    .poll(() => view.container.querySelectorAll('span.text-error').length)
    .toBe(3)

  await view
    .getByLabelText(m.settings_clash_core_manager_card_reinstall_core())
    .click()
  await expect.poll(() => state.updateCore.mock.calls.length).toBe(1)
  expect(state.updateCore).toHaveBeenCalledWith('mihomo')
})

test('equal versions do not add update actions, and unused cores with updates still show Switch in the list', async ({
  onTestFinished,
}) => {
  state.currentCore = 'mihomo'
  state.cores = {
    mihomo: {
      name: 'Mihomo',
      slot: { version: 'v0.22.0', source: 'managed' },
      offer: { version: '0.22.0' },
    },
    'clash-rs': {
      name: 'ClashRS',
      slot: { version: '0.9.4', source: 'managed' },
      offer: { version: '0.9.6' },
    },
    'meow-alpha': {
      name: 'Meow Alpha',
      slot: { version: '0.22.0-alpha+3c27aca', source: 'managed' },
      offer: { version: 'alpha-3c27aca' },
    },
  }
  const view = await renderList()
  onTestFinished(async () => view.unmount())

  expect(
    view.container.querySelectorAll(
      `[aria-label="${m.settings_clash_core_manager_card_click_to_update()}"]`,
    ),
  ).toHaveLength(0)

  const clashRsRow = view.container.querySelector<HTMLElement>(
    '[data-slot="core-manager-slot"][data-core="clash-rs"]',
  )!
  expect(clashRsRow.textContent).toContain('0.9.4')
  expect(clashRsRow.textContent).toContain('0.9.6')

  const rowButton = clashRsRow.querySelector<HTMLButtonElement>(
    '[data-slot="core-manager-row-action"]',
  )!
  expect(rowButton.dataset.action).toBe('switch')
  expect(rowButton.textContent).toContain(
    m.settings_clash_core_manager_card_switch_action(),
  )
  expect(rowButton.textContent).not.toContain(
    m.settings_clash_core_manager_card_update_action(),
  )
})

test('a pending core operation disables every action button while leaving detail rows navigable', async ({
  onTestFinished,
}) => {
  resetInvalidCores()
  state.navigate.mockClear()
  let releaseUpdate = () => {}
  state.updateCore.mockImplementationOnce(
    () =>
      new Promise<number>((resolve) => {
        releaseUpdate = () => resolve(1)
      }),
  )
  const view = await renderList()
  onTestFinished(async () => view.unmount())

  const reinstallLabel = m.settings_clash_core_manager_card_reinstall_core()
  await view.getByLabelText(reinstallLabel).click()

  const enabledActionButtons = 'button:not([disabled])'

  await expect
    .poll(() => view.container.querySelectorAll(enabledActionButtons).length)
    .toBe(0)

  // Clicking a disabled row action does not navigate, while clicking the row itself still does.
  const meowSlot = view.container.querySelector<HTMLElement>(
    '[data-slot="core-manager-slot"][data-core="meow-alpha"]',
  )!
  const disabledAction = meowSlot.querySelector<HTMLButtonElement>(
    '[data-slot="core-manager-row-action"]',
  )!
  expect(disabledAction.disabled).toBe(true)
  disabledAction.click()
  expect(state.navigate).not.toHaveBeenCalled()

  const detailLink = meowSlot.querySelector<HTMLAnchorElement>(
    '[data-slot="core-manager-core"]',
  )!
  expect(detailLink.getAttribute('aria-disabled')).toBeNull()
  detailLink.click()
  expect(state.navigate).toHaveBeenCalledWith(
    '/main/settings/clash/core-manager/meow-alpha',
  )

  releaseUpdate()

  await expect
    .poll(() => view.container.querySelectorAll(enabledActionButtons).length)
    .toBeGreaterThan(0)
})

test('the first load shows every core family and icon with only version skeletons', async ({
  onTestFinished,
}) => {
  state.queryPending = true
  const view = await renderList()
  onTestFinished(async () => {
    state.queryPending = false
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
  ).toHaveAttribute('aria-busy', 'true')
})

test('checking for updates keeps every row at its settled height', async ({
  onTestFinished,
}) => {
  const previous = state.cores
  const missing = { version: null, source: 'missing', blocked: 'missing' }
  state.currentCore = 'mihomo'
  state.cores = {
    mihomo: {
      name: 'Mihomo',
      slot: { version: '1.19.36', source: 'bundled' },
      offer: { version: 'v1.19.36' },
    },
    'mihomo-alpha': { name: 'Mihomo Alpha', slot: missing },
    'clash-rs': {
      name: 'ClashRS',
      slot: { version: '0.9.4', source: 'managed' },
      offer: { version: '0.9.6' },
      installedTags: ['channel:stable', 'cpu:v3'],
    },
    'clash-rs-alpha': { name: 'ClashRS Alpha', slot: missing },
    meow: { name: 'Meow', slot: { version: null, source: 'invalid' } },
    'meow-alpha': {
      name: 'Meow Alpha',
      slot: missing,
      offer: { version: 'alpha-3c27aca' },
    },
  }
  const view = await renderList()
  onTestFinished(async () => {
    state.cores = previous
    state.queryFetching = false
    await view.unmount()
  })

  const heights = () =>
    Array.from(
      view.container.querySelectorAll(
        '[data-slot="core-manager-current-core"], [data-slot="core-manager-slot"]',
      ),
      (row) => row.getBoundingClientRect().height,
    )
  const settled = heights()
  expect(settled).toHaveLength(Object.keys(ClashCores).length + 1)

  state.queryFetching = true
  await view.rerender(wrapProviders(<CoreManagerCard />))

  expect(heights()).toEqual(settled)
  expect(
    view.container.querySelector('[data-slot="core-manager-skeleton"]'),
  ).toBeNull()
})

test('row click navigates to the variant subpage while trailing buttons act per state without navigating', async ({
  onTestFinished,
}) => {
  state.currentCore = 'mihomo'
  state.switchCore.mockClear()
  state.updateCore.mockClear()
  state.navigate.mockClear()

  const missing = { version: null, source: 'missing', blocked: 'missing' }
  state.cores = {
    mihomo: {
      name: 'Mihomo',
      slot: { version: '1.19.36', source: 'bundled' },
      offer: { version: 'v1.19.36' },
    },
    'mihomo-alpha': {
      name: 'Mihomo Alpha',
      slot: missing,
      offer: { version: 'alpha-4f2c1d0', blocked: null },
    },
    'clash-rs': {
      name: 'ClashRS',
      slot: { version: '0.9.4', source: 'managed' },
      offer: { version: '0.9.6', blocked: null },
    },
    'clash-rs-alpha': {
      name: 'ClashRS Alpha',
      slot: {
        version: '0.9.5-alpha',
        source: 'managed',
        blocked: 'unsupported_slot',
      },
      offer: { version: '0.9.5-alpha', blocked: null },
    },
    meow: {
      name: 'Meow',
      slot: { version: null, source: 'invalid', blocked: 'invalid_record' },
      offer: { version: '0.33.0', blocked: null },
    },
    'meow-alpha': {
      name: 'Meow Alpha',
      slot: missing,
      offer: { version: null, blocked: 'unsupported_slot' },
    },
  }

  const view = await renderList()
  onTestFinished(async () => view.unmount())

  const slotOf = (core: ClashCore) =>
    view.container.querySelector<HTMLElement>(
      `[data-slot="core-manager-slot"][data-core="${core}"]`,
    )!
  const actionOf = (core: ClashCore) =>
    slotOf(core).querySelector<HTMLButtonElement>(
      '[data-slot="core-manager-row-action"]',
    )
  const linkOf = (core: ClashCore) =>
    slotOf(core).querySelector<HTMLAnchorElement>(
      '[data-slot="core-manager-core"]',
    )!

  // In use: no button, no divider; row navigates without switching.
  expect(actionOf('mihomo')).toBeNull()
  expect(
    slotOf('mihomo').querySelector('[data-slot="item-split-action-divider"]'),
  ).toBeNull()
  linkOf('mihomo').click()
  expect(state.navigate).toHaveBeenLastCalledWith(
    '/main/settings/clash/core-manager/mihomo',
  )
  expect(state.switchCore).not.toHaveBeenCalled()

  // Installed and unused: Switch button acts without navigating; row link navigates without switching.
  expect(actionOf('clash-rs')?.dataset.action).toBe('switch')
  state.navigate.mockClear()
  actionOf('clash-rs')!.click()
  await expect.poll(() => state.switchCore.mock.lastCall?.[0]).toBe('clash-rs')
  expect(state.navigate).not.toHaveBeenCalled()

  state.switchCore.mockClear()
  linkOf('clash-rs').click()
  expect(state.navigate).toHaveBeenLastCalledWith(
    '/main/settings/clash/core-manager/clash-rs',
  )
  expect(state.switchCore).not.toHaveBeenCalled()

  // Missing with offer: description is just missing label, action is Download.
  expect(slotOf('mihomo-alpha').textContent).toContain(
    m.settings_clash_core_manager_missing(),
  )
  expect(actionOf('mihomo-alpha')?.dataset.action).toBe('download')
  state.navigate.mockClear()
  actionOf('mihomo-alpha')!.click()
  await expect
    .poll(() => state.updateCore.mock.lastCall?.[0])
    .toBe('mihomo-alpha')
  expect(state.navigate).not.toHaveBeenCalled()

  // Damaged record: action is Reinstall.
  expect(actionOf('meow')?.dataset.action).toBe('reinstall')
  state.updateCore.mockClear()
  state.navigate.mockClear()
  actionOf('meow')!.click()
  await expect.poll(() => state.updateCore.mock.lastCall?.[0]).toBe('meow')
  expect(state.navigate).not.toHaveBeenCalled()

  // Installed-but-blocked for another reason: no Switch button, blocked reason stays visible.
  expect(actionOf('clash-rs-alpha')).toBeNull()
  expect(
    slotOf('clash-rs-alpha').querySelector('[data-slot="core-slot-blocked"]')
      ?.textContent,
  ).toContain(m.error_runtime_core_unsupported_slot())

  // Missing with blocked offer: no Download button.
  expect(actionOf('meow-alpha')).toBeNull()
})

test('row height passes through intermediate values when download progress expands', async ({
  onTestFinished,
}) => {
  state.currentCore = 'mihomo'
  state.cores = {
    mihomo: {
      name: 'Mihomo',
      slot: { version: '1.19.36', source: 'bundled' },
      offer: { version: '1.19.36' },
    },
    'mihomo-alpha': {
      name: 'Mihomo Alpha',
      slot: { version: null, source: 'missing', blocked: 'missing' },
      offer: { version: 'alpha-4f2c1d0', blocked: null },
    },
  }

  let releaseDownload = () => {}
  state.updateCore.mockImplementationOnce(
    () =>
      new Promise<number>((resolve) => {
        releaseDownload = () => resolve(7)
      }),
  )

  const view = await renderList()
  onTestFinished(async () => {
    releaseDownload()
    await view.unmount()
  })

  const row = view.container.querySelector<HTMLElement>(
    '[data-slot="core-manager-slot"][data-core="mihomo-alpha"]',
  )!
  const initialHeight = row.getBoundingClientRect().height

  const observed: number[] = []
  let sampling = true
  const sample = () => {
    observed.push(row.getBoundingClientRect().height)
    if (sampling) {
      requestAnimationFrame(sample)
    }
  }
  const rafId = requestAnimationFrame(sample)

  row
    .querySelector<HTMLButtonElement>('[data-slot="core-manager-row-action"]')!
    .click()

  await expect
    .poll(() => row.getBoundingClientRect().height)
    .toBeGreaterThan(initialHeight + 20)

  sampling = false
  cancelAnimationFrame(rafId)

  const finalHeight = row.getBoundingClientRect().height
  expect(
    observed.some((h) => h > initialHeight + 1 && h < finalHeight - 1),
  ).toBe(true)
})

test.for([
  { kind: 'running', tone: 'primary', shape: 'active' },
  { kind: 'restarting', tone: 'tertiary', shape: 'running' },
  { kind: 'stopped', tone: 'neutral', shape: 'idle' },
  { kind: 'stopped_error', tone: 'error', shape: 'error' },
])(
  'the current core panel is tinted and animated by a $kind core',
  async ({ kind, tone, shape }, { onTestFinished }) => {
    resetInvalidCores()
    state.coreKind = kind
    const view = await renderList()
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
          ...(bridge === 'luci' && { blocked: 'missing' }),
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
        {wrapProviders(<CoreManagerCard />)}
      </Controls>
    )
    const view = await render(tree(), {
      wrapper: bridge === 'luci' ? LuCiPermissions : AllPermissions,
    })
    onTestFinished(async () => {
      state.bridge = 'tauri'
      await view.unmount()
    })

    const action =
      bridge === 'luci'
        ? m.settings_clash_core_manager_download()
        : m.settings_clash_core_manager_card_reinstall_core()
    await view.getByRole('button', { name: action, exact: true }).nth(0).click()

    await expect.poll(() => state.updateCore.mock.calls.length).toBe(1)
    expect(state.updateCore).toHaveBeenCalledWith('mihomo')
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
    <Controls value={{ ...control }}>{wrapProviders(<Screen />)}</Controls>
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

test('a host without remote versions or updates still switches installed cores', async ({
  onTestFinished,
}) => {
  state.currentCore = 'mihomo'
  state.cores = {
    mihomo: {
      name: 'Mihomo',
      slot: { version: 'v1.19.32', source: 'bundled' },
      offer: { version: 'v1.19.32' },
    },
    'meow-alpha': {
      name: 'Meow Alpha',
      slot: { version: 'alpha-3c27aca', source: 'managed' },
      offer: { version: 'alpha-3c27aca' },
    },
    meow: {
      name: 'Meow',
      slot: { version: null, source: 'invalid' },
      offer: { version: '0.33.0' },
    },
  }
  state.switchCore.mockClear()
  const unavailable = ['refresh_core_catalog', 'update_core']
  const restricted = {
    ...DESKTOP_CAPABILITIES,
    commands: DESKTOP_CAPABILITIES.commands.map((command) => ({
      ...command,
      allowed: command.allowed && !unavailable.includes(command.name),
    })),
  }
  const view = await renderList(withCapabilities(restricted))
  onTestFinished(async () => view.unmount())

  expect(
    view.container.querySelectorAll(
      '[data-action="reinstall"], [data-action="download"]',
    ),
  ).toHaveLength(0)
  expect(view.container.textContent).not.toContain(
    m.settings_clash_core_manager_card_fetch_remote(),
  )

  const switchButton = view.container.querySelector<HTMLButtonElement>(
    '[data-slot="core-manager-slot"][data-core="meow-alpha"] [data-slot="core-manager-row-action"]',
  )!
  expect(switchButton.dataset.action).toBe('switch')
  switchButton.click()
  await expect
    .poll(() => state.switchCore.mock.lastCall?.[0])
    .toBe('meow-alpha')
})

function setupSlotData(
  desktop: boolean,
  saved: string[],
  {
    blocked = false,
    source = 'managed',
    installedTags = ['channel:stable'],
    version = 'v1.19.36',
  } = {},
) {
  const slot = {
    core: 'mihomo',
    source,
    selected: true,
    blocked: blocked ? 'invalid_record' : null,
    unanchored: false,
    version,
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
  state.cores = {
    mihomo: {
      name: 'Mihomo',
      slot,
      offer: summary,
      installedTags,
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
    },
    'meow-alpha': {
      name: 'Meow Alpha',
      slot: {
        ...slot,
        core: 'meow-alpha',
        selected: false,
        source: 'missing',
        blocked: 'missing',
      },
    },
  }
  state.switchCore.mockClear()
  state.updateCore.mockClear()
  state.setVariant.mockClear()
  state.navigate.mockClear()
}

test('variant subpage warns on unavailable saved variant, raises save dock on draft, preserves draft across refetch, and saves or discards cleanly', async ({
  onTestFinished,
}) => {
  setupSlotData(true, ['channel:stable', 'cpu:gone'])
  const view = await renderVariant('mihomo')
  onTestFinished(async () => view.unmount())

  await expect.poll(() => view.container.textContent).toContain('cpu:gone')
  expect(view.container.textContent).toContain(
    m.settings_clash_core_manager_parsed(),
  )
  await expect
    .element(page.getByRole('radio', { name: /x86-64-v4/ }))
    .toBeDisabled()
  await expect
    .element(
      view.container.querySelector<HTMLElement>('[data-slot="core-install"]')!,
    )
    .toBeDisabled()

  // Selecting a replacement raises the floating save dock and disables install with save-first hint.
  await page.getByRole('radio', { name: /AVX2/ }).click()
  expect(state.setVariant).not.toHaveBeenCalled()
  await expect
    .poll(() => document.querySelector('[data-slot="core-variant-save-dock"]'))
    .not.toBeNull()
  expect(view.container.textContent).toContain(
    m.settings_clash_core_manager_save_before_install(),
  )

  // A background catalog refetch must not drop the user's draft.
  state.cores = {
    ...state.cores,
    mihomo: {
      ...state.cores.mihomo,
      catalog: {
        ...(state.cores.mihomo.catalog as Record<string, unknown>),
        updated_at: '2026-12-27T00:00:00Z',
      },
    },
  }
  await view.rerender(wrapProviders(<CoreVariantView core="mihomo" />))
  await expect
    .element(page.getByRole('radio', { name: /AVX2/ }))
    .toHaveAttribute('aria-checked', 'true')
  expect(
    document.querySelector('[data-slot="core-variant-save-dock"]'),
  ).not.toBeNull()

  // Discard clears the draft and hides the dock.
  document
    .querySelector<HTMLButtonElement>(
      '[data-slot="core-variant-save-dock-discard"]',
    )!
    .click()
  await expect
    .poll(() => document.querySelector('[data-slot="core-variant-save-dock"]'))
    .toBeNull()
  await expect
    .element(page.getByRole('radio', { name: /AVX2/ }))
    .toHaveAttribute('aria-checked', 'false')

  // Save failure shows an inline alert and keeps the draft.
  state.setVariant.mockRejectedValueOnce(new Error('disk readonly'))
  await page.getByRole('radio', { name: /AVX2/ }).click()
  await expect
    .poll(() =>
      document.querySelector('[data-slot="core-variant-save-dock-apply"]'),
    )
    .not.toBeNull()
  document
    .querySelector<HTMLButtonElement>(
      '[data-slot="core-variant-save-dock-apply"]',
    )!
    .click()
  await expect
    .poll(
      () =>
        view.container.querySelector('[data-slot="core-variant-error"]')
          ?.textContent,
    )
    .toContain('disk readonly')
  expect(
    document.querySelector('[data-slot="core-variant-save-dock"]'),
  ).not.toBeNull()

  // Successful save clears the draft and never installs or switches.
  document
    .querySelector<HTMLButtonElement>(
      '[data-slot="core-variant-save-dock-apply"]',
    )!
    .click()
  await expect.poll(() => state.setVariant.mock.calls.length).toBe(2)
  expect(state.setVariant).toHaveBeenLastCalledWith({
    coreType: 'mihomo',
    tags: ['channel:stable', 'cpu:v3'],
  })
  await expect
    .poll(() => document.querySelector('[data-slot="core-variant-save-dock"]'))
    .toBeNull()
  expect(state.updateCore).not.toHaveBeenCalled()
  expect(state.switchCore).not.toHaveBeenCalled()
})

test('bundled Mihomo keeps the base badge when the draft changes and disables install until saved', async ({
  onTestFinished,
}) => {
  setupSlotData(true, ['channel:stable'], {
    source: 'bundled',
    installedTags: [],
    version: '1.19.36',
  })
  const view = await renderVariant('mihomo')
  onTestFinished(async () => view.unmount())

  const installed = page.getByRole('radio', {
    name: new RegExp(m.settings_clash_core_manager_installed()),
  })
  await expect.element(installed).toHaveAttribute('aria-checked', 'true')
  const installBtn = view.container.querySelector<HTMLButtonElement>(
    '[data-slot="core-install"]',
  )!
  expect(installBtn.disabled).toBe(false)
  expect(installBtn.textContent).toContain(
    m.settings_clash_core_manager_reinstall_action(),
  )

  await installed.click()
  await userEvent.keyboard('{ArrowDown}')
  await expect
    .element(page.getByRole('radio', { name: /AVX2/ }))
    .toHaveAttribute('aria-checked', 'true')
  await expect.element(installed).toHaveAttribute('aria-checked', 'false')
  expect(installBtn.disabled).toBe(true)
  expect(
    document.querySelector('[data-slot="core-variant-save-dock-apply"]'),
  ).not.toBeNull()
  expect(state.updateCore).not.toHaveBeenCalled()
})

test('an installed variant with a newer catalog release offers an update in the subpage', async ({
  onTestFinished,
}) => {
  setupSlotData(true, ['channel:stable'], { version: '1.19.35' })
  const view = await renderVariant('mihomo')
  onTestFinished(async () => view.unmount())

  const installBtn = view.container.querySelector<HTMLButtonElement>(
    '[data-slot="core-install"]',
  )!
  expect(installBtn.disabled).toBe(false)
  expect(installBtn.textContent).toContain(
    m.settings_clash_core_manager_card_update_action(),
  )
})

test('managed tags match regardless of order and allow an explicit reinstall', async ({
  onTestFinished,
}) => {
  setupSlotData(true, ['channel:stable', 'cpu:v3'], {
    installedTags: ['cpu:v3', 'channel:stable'],
  })
  const view = await renderVariant('mihomo')
  onTestFinished(async () => view.unmount())

  await expect
    .element(
      page
        .getByRole('radio', { name: /AVX2/ })
        .getByText(m.settings_clash_core_manager_installed()),
    )
    .toBeVisible()
  const installBtn = view.container.querySelector<HTMLButtonElement>(
    '[data-slot="core-install"]',
  )!
  expect(installBtn.textContent).toContain(
    m.settings_clash_core_manager_reinstall_action(),
  )
  installBtn.click()
  await expect.poll(() => state.updateCore.mock.calls.length).toBe(1)
  expect(state.updateCore).toHaveBeenCalledWith('mihomo')
})

test('an explicit install can replace the same version with a different saved variant', async ({
  onTestFinished,
}) => {
  setupSlotData(true, ['cpu:v3', 'channel:stable'])
  const view = await renderVariant('mihomo')
  onTestFinished(async () => view.unmount())

  await expect
    .element(
      page.getByRole('radio', {
        name: new RegExp(m.settings_clash_core_manager_installed()),
      }),
    )
    .toHaveAttribute('aria-checked', 'false')
  await expect
    .element(page.getByRole('radio', { name: /AVX2/ }))
    .toHaveAttribute('aria-checked', 'true')
  const installBtn = view.container.querySelector<HTMLButtonElement>(
    '[data-slot="core-install"]',
  )!
  expect(installBtn.textContent).toContain(
    m.settings_clash_core_manager_card_download_action(),
  )
  installBtn.click()
  await expect.poll(() => state.updateCore.mock.calls.length).toBe(1)
  expect(state.updateCore).toHaveBeenCalledWith('mihomo')
  expect(state.setVariant).not.toHaveBeenCalled()
})

test('WebUI explains desktop-only downloads on the subpage and omits download/switch buttons for missing cores', async ({
  onTestFinished,
}) => {
  setupSlotData(false, [])
  const webUiWrapper = withCapabilities(DEFAULT_TEST_CAPABILITIES)
  const listView = await renderList(webUiWrapper)
  onTestFinished(async () => listView.unmount())

  expect(
    listView.container.querySelector(
      '[data-slot="core-manager-slot"][data-core="meow-alpha"] [data-slot="core-manager-row-action"]',
    ),
  ).toBeNull()

  const variantView = await renderVariant('mihomo', webUiWrapper)
  onTestFinished(async () => variantView.unmount())

  expect(variantView.container.textContent).toContain(
    m.settings_clash_core_manager_desktop(),
  )
  expect(variantView.container.querySelector('[role="radio"]')).toBeNull()
  expect(
    variantView.container.querySelector('[data-slot="core-install"]'),
  ).toBeNull()
})

test('a blocked selected core exposes inline repair actions in the hero and links to the variant subpage', async ({
  onTestFinished,
}) => {
  setupSlotData(true, ['channel:stable'], { blocked: true })
  const view = await renderList()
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
  expect(state.updateCore).toHaveBeenCalledWith('mihomo')

  const variantsLink = view.container.querySelector<HTMLAnchorElement>(
    '[data-slot="core-manager-configure-variants"]',
  )!
  expect(variantsLink.getAttribute('href')).toBe(
    '/main/settings/clash/core-manager/mihomo',
  )
  variantsLink.click()
  expect(state.navigate).toHaveBeenCalledWith(
    '/main/settings/clash/core-manager/mihomo',
  )
})

test('only the bundled slot carries its bundled label in the description and rolling Alpha can be installed from its subpage', async ({
  onTestFinished,
}) => {
  const previous = state.cores
  const alpha = { id: 'channel:alpha', name: 'Alpha' }
  const base = {
    version: null,
    blocked: null,
    tags: [alpha],
    checksum: 'parsed',
  }
  const offer = { core: 'mihomo-alpha', version: null, blocked: null }
  const missing = { version: null, source: 'missing', blocked: 'missing' }
  state.currentCore = 'mihomo'
  state.updateCore.mockClear()
  state.cores = {
    mihomo: {
      name: 'Mihomo',
      slot: { version: '1.19.36', source: 'bundled' },
      offer: { version: 'v1.19.36' },
    },
    'mihomo-alpha': {
      name: 'Mihomo Alpha',
      slot: missing,
      offer,
      catalog: {
        summary: offer,
        updated_at: '2026-12-26T00:00:00Z',
        selected_tags: [alpha.id],
        variants: [
          base,
          {
            ...base,
            tags: [alpha, { id: 'cpu:x86-64-v3', name: 'x86-64-v3' }],
          },
        ],
      },
    },
    'clash-rs': { name: 'ClashRS', slot: missing },
    'clash-rs-alpha': { name: 'ClashRS Alpha', slot: missing },
    meow: { name: 'Meow', slot: { version: '0.33.0', source: 'external' } },
    'meow-alpha': {
      name: 'Meow Alpha',
      slot: { version: 'alpha-3c27aca', source: 'managed' },
      offer: { version: 'alpha-3c27aca' },
    },
  }

  const listView = await renderList()
  onTestFinished(async () => {
    state.cores = previous
    await listView.unmount()
  })

  const bundled = m.settings_clash_core_manager_bundled()
  const rows = listView.container.querySelectorAll(
    '[data-slot="core-manager-slot"]',
  )
  expect(Array.from(rows, (row) => row.textContent?.includes(bundled))).toEqual(
    [true, false, false, false, false, false],
  )
  expect(rows[1]?.querySelector('[data-slot="core-slot-blocked"]')).toBeNull()
  expect(rows[4]?.textContent).toContain(
    m.settings_clash_core_manager_external(),
  )

  const variantView = await renderVariant('mihomo-alpha')
  onTestFinished(async () => variantView.unmount())

  expect(variantView.container.textContent).not.toContain(bundled)
  expect(variantView.container.textContent).toContain(
    m.settings_clash_core_manager_parsed(),
  )
  expect(variantView.container.textContent).not.toContain(
    m.settings_clash_core_manager_installed(),
  )
  const radios = page.getByRole('radio')
  await expect.element(radios.nth(0)).toBeEnabled()
  await radios.nth(1).click()
  await expect.element(radios.nth(1)).toHaveAttribute('aria-checked', 'true')
  await radios.nth(0).click()
  const installBtn = variantView.container.querySelector<HTMLButtonElement>(
    '[data-slot="core-install"]',
  )!
  installBtn.click()
  await expect.poll(() => state.updateCore.mock.calls.length).toBe(1)
  expect(state.updateCore).toHaveBeenCalledWith('mihomo-alpha')
})

test('a failed core switch shows an inline alert instead of a modal error notification', async ({
  onTestFinished,
}) => {
  state.currentCore = 'mihomo'
  state.cores = {
    mihomo: {
      name: 'Mihomo',
      slot: { version: 'v1.19.36', source: 'managed' },
      offer: { version: 'v1.19.36' },
    },
    'meow-alpha': {
      name: 'Meow Alpha',
      slot: { version: 'alpha-3c27aca', source: 'managed' },
      offer: { version: 'alpha-3c27aca' },
    },
  }
  state.message.mockClear()
  state.switchCore.mockRejectedValueOnce(new Error('switch boom'))

  const view = await renderList()
  onTestFinished(async () => view.unmount())

  view.container
    .querySelector<HTMLButtonElement>(
      '[data-slot="core-manager-slot"][data-core="meow-alpha"] [data-slot="core-manager-row-action"]',
    )!
    .click()
  await expect
    .poll(
      () =>
        view.container.querySelector(
          '[data-slot="core-manager-operation-error"]',
        )?.textContent,
    )
    .toContain('switch boom')
  const link = view.container.querySelector<HTMLAnchorElement>(
    '[data-slot="core-manager-operation-error"] a',
  )
  expect(link?.getAttribute('href')).toMatch(
    /^\/main\/logs\/list\?source=core&view=process&at=\d+$/,
  )
  expect(state.message).not.toHaveBeenCalled()
})
