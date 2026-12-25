import { expect, test, vi, type TestContext } from 'vitest'
import { render } from 'vitest-browser-react'
import { SnackbarProvider } from '@nyanpasu/ui/snackbar'
import { TooltipProvider } from '@nyanpasu/ui/tooltip'
import { m } from '@/paraglide/messages'
import { formatBytes } from '@/utils/format-bytes'
import type { PlatformInfo } from '@nyanpasu/platform'
import { PlatformProvider } from '@nyanpasu/platform/react'
import type {
  DirCheck,
  DirLocationInfo,
  DirSource,
  RelocationCheck,
  RelocationRequest,
  StorageLocationsInfo,
  StorageRelocationInfo,
  StorageUsage,
} from '@nyanpasu/rpc/types'
import { QueryClient } from '@tanstack/react-query'
import { clearMocks, mockIPC } from '@tauri-apps/api/mocks'
import {
  createTestRpc,
  rpcWrapper,
  type RpcHandler,
} from '../../query/tests/rpc-test-utils'
import { Route } from '../src/pages/(main)/main/settings/nyanpasu/storage/index'
import { AllPermissions } from './all-permissions'

const dialogs = vi.hoisted(() => ({
  message: vi.fn(async () => undefined),
}))
vi.mock('@/utils/notification', () => ({ message: dialogs.message }))
vi.mock('@/components/page-title', () => ({
  PageTitle: () => <h1>{m.settings_label_storage()}</h1>,
}))

const StoragePage = Route.options.component ?? (() => null)

const desktop: PlatformInfo = { surface: 'desktop', clientOs: 'windows' }

const CONFIG = 'C:\\Users\\me\\AppData\\Roaming\\Clash Nyanpasu\\config'
const DATA = 'C:\\Users\\me\\AppData\\Local\\Clash Nyanpasu\\data'
const MiB = 1024 * 1024

const LOCATIONS: StorageLocationsInfo = {
  config: CONFIG,
  data: DATA,
  logs: `${DATA}\\logs`,
  backups: `${DATA}\\backups`,
  install: 'C:\\Program Files\\Clash Nyanpasu',
}

const USAGE: StorageUsage = {
  roots: [
    {
      root: 'config',
      status: 'measured',
      bytes: 3 * MiB,
      files: 12,
      unreadable: 0,
      first_unreadable: null,
    },
    {
      root: 'data',
      status: 'measured',
      bytes: 300 * MiB,
      files: 480,
      unreadable: 0,
      first_unreadable: null,
    },
  ],
  categories: [{ category: 'config', bytes: 303 * MiB, files: 492 }],
  done: true,
}

const location = (
  path: string,
  source: DirSource = { kind: 'default' },
  overrides: Partial<DirLocationInfo> = {},
): DirLocationInfo => ({
  path,
  source,
  default: path,
  changeable: source.kind !== 'environment' && source.kind !== 'portable',
  shadowed: [],
  ...overrides,
})

const relocation = (
  overrides: Partial<StorageRelocationInfo> = {},
): StorageRelocationInfo => ({
  config: location(CONFIG),
  data: location(DATA),
  scheduled: false,
  last_failure: null,
  leftovers: [],
  ...overrides,
})

const dirCheck = (overrides: Partial<DirCheck> = {}): DirCheck => ({
  root: 'data',
  from: DATA,
  from_source: { kind: 'default' },
  to: 'E:\\NyanpasuData',
  mode: 'move',
  blockers: [],
  suggestion: null,
  bytes: 300 * MiB,
  ...overrides,
})

/** Checks every requested directory as an empty target on one roomy volume. */
const allowAll = (params?: Record<string, unknown>): RelocationCheck => {
  const request = params?.request as RelocationRequest
  const dirs: DirCheck[] = []
  for (const root of ['config', 'data'] as const) {
    const target = request[root]
    if (target == null) continue
    dirs.push(
      dirCheck({
        root,
        from: root === 'config' ? CONFIG : DATA,
        to: target.kind === 'folder' ? target.path : 'default',
      }),
    )
  }
  return {
    dirs,
    volumes: [
      {
        path: dirs[0]?.to ?? 'E:\\',
        copied: 303 * MiB,
        required: 400 * MiB,
        available: 800 * 1024 * MiB,
      },
    ],
    blockers: [],
  }
}

async function mount(
  onTestFinished: TestContext['onTestFinished'],
  handlers: Record<string, RpcHandler> = {},
) {
  mockIPC(() => undefined)
  const testRpc = createTestRpc({
    get_storage_locations: () => LOCATIONS,
    measure_storage_usage: () => USAGE,
    list_config_backups: () => [],
    get_storage_relocation: () => relocation(),
    check_storage_relocation: allowAll,
    ...handlers,
  })
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  const Wrapper = rpcWrapper(testRpc.rpc, client)
  const view = await render(
    <PlatformProvider platform={desktop}>
      <Wrapper>
        <TooltipProvider>
          <SnackbarProvider>
            <StoragePage />
          </SnackbarProvider>
        </TooltipProvider>
      </Wrapper>
    </PlatformProvider>,
    { wrapper: AllPermissions },
  )
  onTestFinished(async () => {
    await view.unmount()
    client.clear()
    testRpc.rpc.dispose()
    clearMocks()
    vi.clearAllMocks()
  })

  return { view, testRpc }
}

type View = Awaited<ReturnType<typeof render>>

const openMenu = async (view: View, name: string) => {
  await view
    .getByRole('button', {
      name: m.settings_storage_location_actions({ name }),
    })
    .click()
}

const menuItem = (view: View, name: string | RegExp) =>
  view.getByRole('menuitem', { name })

const sourceLabels = (view: View) =>
  [
    ...view.container.querySelectorAll<HTMLElement>(
      '[data-slot="storage-location-source"]',
    ),
  ].map((label) => label.dataset.source)

test('each source shows its label and what the menu allows', async ({
  onTestFinished,
}) => {
  const cases: {
    source: DirSource
    label: string | null
    change: boolean
    restore: boolean
  }[] = [
    { source: { kind: 'default' }, label: null, change: true, restore: false },
    {
      source: {
        kind: 'location_file',
        file: `${CONFIG}\\storage-location.yaml`,
      },
      label: m.settings_storage_source_location_file(),
      change: true,
      restore: true,
    },
    {
      source: { kind: 'legacy_registry' },
      label: m.settings_storage_source_legacy_registry(),
      change: true,
      restore: true,
    },
    {
      source: { kind: 'environment', variable: 'CLASH_NYANPASU_DATA_DIR' },
      label: m.settings_storage_source_environment(),
      change: false,
      restore: false,
    },
    {
      source: { kind: 'portable' },
      label: m.settings_storage_source_portable(),
      change: false,
      restore: false,
    },
  ]

  for (const { source, label, change, restore } of cases) {
    const { view } = await mount(onTestFinished, {
      get_storage_relocation: () =>
        relocation({ data: location(DATA, source) }),
    })

    await expect.element(view.getByText(DATA)).toBeVisible()
    await expect
      .poll(() => sourceLabels(view))
      .toEqual(label == null ? [] : [source.kind])
    if (label != null) {
      await expect.element(view.getByText(label)).toBeVisible()
    }

    await openMenu(view, m.settings_storage_location_data())
    const changeItem = menuItem(
      view,
      new RegExp(m.settings_storage_location_change()),
    )
    await expect.element(changeItem).toBeVisible()
    if (change) {
      await expect.element(changeItem).not.toHaveAttribute('data-disabled')
    } else {
      await expect.element(changeItem).toHaveAttribute('data-disabled')
    }
    if (source.kind === 'environment') {
      await expect
        .element(
          changeItem.getByText(
            m.settings_storage_location_fixed_environment({
              variable: source.variable,
            }),
          ),
        )
        .toBeVisible()
    }
    expect(
      menuItem(view, m.settings_storage_location_restore_default()).query() !=
        null,
    ).toBe(restore)

    await view.unmount()
  }
})

test('moving both together is offered only while both directories can move', async ({
  onTestFinished,
}) => {
  const both = await mount(onTestFinished)
  await expect
    .element(
      both.view.getByRole('button', {
        name: new RegExp(m.settings_storage_move_both()),
      }),
    )
    .toBeVisible()
  await both.view.unmount()

  const fixed = await mount(onTestFinished, {
    get_storage_relocation: () =>
      relocation({
        config: location(CONFIG, {
          kind: 'environment',
          variable: 'CLASH_NYANPASU_CONFIG_DIR',
        }),
      }),
  })
  await expect.element(fixed.view.getByText(DATA)).toBeVisible()
  await expect.poll(() => sourceLabels(fixed.view)).toEqual(['environment'])
  expect(
    fixed.view
      .getByRole('button', { name: new RegExp(m.settings_storage_move_both()) })
      .query(),
  ).toBeNull()
})

test('moving the data directory checks the chosen folder and schedules it', async ({
  onTestFinished,
}) => {
  const check = vi.fn(allowAll)
  const schedule = vi.fn(() => null)
  const { view } = await mount(onTestFinished, {
    open_native_folder_dialog: () => 'E:\\NyanpasuData',
    check_storage_relocation: check,
    schedule_storage_relocation: schedule,
  })

  await openMenu(view, m.settings_storage_location_data())
  await menuItem(view, new RegExp(m.settings_storage_location_change())).click()

  const dialog = view.getByRole('dialog')
  await expect
    .element(
      dialog.getByRole('heading', {
        name: m.settings_storage_relocation_title_data(),
      }),
    )
    .toBeVisible()
  const confirm = dialog.getByRole('button', {
    name: m.settings_storage_relocation_confirm(),
  })
  await expect.element(confirm).toBeDisabled()

  await dialog
    .getByRole('button', { name: m.settings_storage_relocation_choose() })
    .click()

  const request: RelocationRequest = {
    config: null,
    data: { kind: 'folder', path: 'E:\\NyanpasuData' },
  }
  await expect.poll(() => check).toHaveBeenCalledWith({ request })
  await expect
    .element(
      dialog.getByText(
        m.settings_storage_relocation_mode_move({
          size: formatBytes(300 * MiB),
        }),
      ),
    )
    .toBeVisible()
  await expect
    .element(
      dialog.getByText(
        m.settings_storage_relocation_volume({
          path: 'E:\\NyanpasuData',
          required: formatBytes(400 * MiB),
          available: formatBytes(800 * 1024 * MiB),
        }),
      ),
    )
    .toBeVisible()
  await expect.element(confirm).toBeEnabled()

  await confirm.click()
  await expect.poll(() => schedule).toHaveBeenCalledWith({ request })
})

test('moving both puts config and data into the chosen parent folder', async ({
  onTestFinished,
}) => {
  const check = vi.fn(allowAll)
  const { view } = await mount(onTestFinished, {
    open_native_folder_dialog: () => 'D:\\Nyanpasu\\',
    check_storage_relocation: check,
  })

  await view
    .getByRole('button', { name: new RegExp(m.settings_storage_move_both()) })
    .click()
  const dialog = view.getByRole('dialog')
  await dialog
    .getByRole('button', { name: m.settings_storage_relocation_choose() })
    .click()

  await expect
    .poll(() => check)
    .toHaveBeenCalledWith({
      request: {
        config: { kind: 'folder', path: 'D:\\Nyanpasu\\config' },
        data: { kind: 'folder', path: 'D:\\Nyanpasu\\data' },
      },
    })
  await expect
    .poll(
      () =>
        // The dialog renders in a portal, outside the view's container.
        document.querySelectorAll('[data-slot="storage-relocation-dir"]')
          .length,
    )
    .toBe(2)
})

test('a directory already in the chosen folder stays and the other still moves', async ({
  onTestFinished,
}) => {
  const schedule = vi.fn(() => null)
  const { view } = await mount(onTestFinished, {
    open_native_folder_dialog: () => 'D:\\Nyanpasu',
    check_storage_relocation: (params) => {
      const check = allowAll(params)
      return {
        ...check,
        dirs: check.dirs.map((dir) =>
          dir.root === 'config'
            ? {
                ...dir,
                mode: null,
                bytes: 0,
                blockers: [{ kind: 'unchanged' }],
              }
            : dir,
        ),
      }
    },
    schedule_storage_relocation: schedule,
  })

  await view
    .getByRole('button', { name: new RegExp(m.settings_storage_move_both()) })
    .click()
  const dialog = view.getByRole('dialog')
  await dialog
    .getByRole('button', { name: m.settings_storage_relocation_choose() })
    .click()

  await expect
    .element(
      dialog.getByText(m.settings_storage_relocation_blocker_unchanged()),
    )
    .toBeVisible()
  const confirm = dialog.getByRole('button', {
    name: m.settings_storage_relocation_confirm(),
  })
  await expect.element(confirm).toBeEnabled()
  await confirm.click()
  await expect.poll(() => schedule).toHaveBeenCalledTimes(1)
})

test('a folder with the directory already in it is adopted', async ({
  onTestFinished,
}) => {
  const { view } = await mount(onTestFinished, {
    open_native_folder_dialog: () => 'E:\\NyanpasuData',
    check_storage_relocation: () => ({
      dirs: [dirCheck({ mode: 'adopt', bytes: 0 })],
      volumes: [],
      blockers: [],
    }),
  })

  await openMenu(view, m.settings_storage_location_data())
  await menuItem(view, new RegExp(m.settings_storage_location_change())).click()
  const dialog = view.getByRole('dialog')
  await dialog
    .getByRole('button', { name: m.settings_storage_relocation_choose() })
    .click()

  await expect
    .element(dialog.getByText(m.settings_storage_relocation_mode_adopt()))
    .toBeVisible()
  await expect
    .element(
      dialog.getByRole('button', {
        name: m.settings_storage_relocation_confirm(),
      }),
    )
    .toBeEnabled()
})

test('a blocked folder offers its suggestion, which is checked again', async ({
  onTestFinished,
}) => {
  const suggestion = 'E:\\Stuff\\Clash Nyanpasu\\data'
  const check = vi.fn((params?: Record<string, unknown>): RelocationCheck => {
    const request = params?.request as RelocationRequest
    const path = request.data?.kind === 'folder' ? request.data.path : ''
    if (path === suggestion) {
      return allowAll(params)
    }
    return {
      dirs: [
        dirCheck({
          to: path,
          mode: null,
          blockers: [{ kind: 'not_empty' }],
          suggestion,
        }),
      ],
      volumes: [],
      blockers: [],
    }
  })
  const { view } = await mount(onTestFinished, {
    open_native_folder_dialog: () => 'E:\\Stuff',
    check_storage_relocation: check,
  })

  await openMenu(view, m.settings_storage_location_data())
  await menuItem(view, new RegExp(m.settings_storage_location_change())).click()
  const dialog = view.getByRole('dialog')
  await dialog
    .getByRole('button', { name: m.settings_storage_relocation_choose() })
    .click()

  await expect
    .element(
      dialog.getByText(m.settings_storage_relocation_blocker_not_empty()),
    )
    .toBeVisible()
  const confirm = dialog.getByRole('button', {
    name: m.settings_storage_relocation_confirm(),
  })
  await expect.element(confirm).toBeDisabled()

  await dialog
    .getByRole('button', {
      name: m.settings_storage_relocation_use_suggestion({ path: suggestion }),
    })
    .click()

  await expect
    .poll(() => check)
    .toHaveBeenLastCalledWith({
      request: { config: null, data: { kind: 'folder', path: suggestion } },
    })
  await expect.element(confirm).toBeEnabled()
})

test('an installed system service blocks the move', async ({
  onTestFinished,
}) => {
  const { view } = await mount(onTestFinished, {
    open_native_folder_dialog: () => 'E:\\NyanpasuData',
    check_storage_relocation: (params) => ({
      ...allowAll(params),
      blockers: [{ kind: 'service_installed' }],
    }),
  })

  await openMenu(view, m.settings_storage_location_data())
  await menuItem(view, new RegExp(m.settings_storage_location_change())).click()
  const dialog = view.getByRole('dialog')
  await dialog
    .getByRole('button', { name: m.settings_storage_relocation_choose() })
    .click()

  await expect
    .element(
      dialog.getByText(m.settings_storage_relocation_service_installed()),
    )
    .toBeVisible()
  await expect
    .element(
      dialog.getByRole('button', {
        name: m.settings_storage_relocation_confirm(),
      }),
    )
    .toBeDisabled()
})

test('restoring the default location needs no folder', async ({
  onTestFinished,
}) => {
  const check = vi.fn(allowAll)
  const { view } = await mount(onTestFinished, {
    get_storage_relocation: () =>
      relocation({
        config: location('D:\\Nyanpasu\\config', {
          kind: 'location_file',
          file: `${CONFIG}\\storage-location.yaml`,
        }),
      }),
    check_storage_relocation: check,
  })

  await openMenu(view, m.settings_storage_location_config())
  await menuItem(view, m.settings_storage_location_restore_default()).click()

  const dialog = view.getByRole('dialog')
  await expect
    .element(
      dialog.getByRole('heading', {
        name: m.settings_storage_relocation_title_restore_config(),
      }),
    )
    .toBeVisible()
  expect(
    dialog
      .getByRole('button', { name: m.settings_storage_relocation_choose() })
      .query(),
  ).toBeNull()
  await expect
    .poll(() => check)
    .toHaveBeenCalledWith({
      request: { config: { kind: 'default' }, data: null },
    })
})

test('the notices show a failure and leftovers, with their actions', async ({
  onTestFinished,
}) => {
  const retry = vi.fn(() => ({ removed: 2, leftovers: [] }))
  const dismiss = vi.fn(() => null)
  const { view } = await mount(onTestFinished, {
    get_storage_relocation: () =>
      relocation({
        last_failure: {
          kind: 'insufficient_space',
          volume: {
            path: 'E:\\NyanpasuData',
            copied: 300 * MiB,
            required: 400 * MiB,
            available: 100 * MiB,
          },
        },
        leftovers: [`${DATA}\\old\\storage.db`, `${DATA}\\old\\jobs.redb`],
      }),
    retry_storage_cleanup: retry,
    dismiss_storage_notice: dismiss,
  })

  await expect
    .element(view.getByText(m.settings_storage_notice_failed_title()))
    .toBeVisible()
  await expect
    .element(
      view.getByText(
        m.settings_storage_failure_insufficient_space({
          path: 'E:\\NyanpasuData',
          required: formatBytes(400 * MiB),
          available: formatBytes(100 * MiB),
        }),
      ),
    )
    .toBeVisible()
  const leftovers = m.settings_storage_notice_leftovers_title({ count: 2 })
  await expect.element(view.getByText(leftovers)).toBeVisible()

  await view.getByRole('button', { name: leftovers }).click()
  await menuItem(view, m.settings_storage_notice_retry_cleanup()).click()
  await expect.poll(() => retry).toHaveBeenCalledTimes(1)

  await view
    .getByRole('button', { name: m.settings_storage_notice_failed_title() })
    .click()
  await menuItem(view, m.settings_storage_notice_dismiss()).click()
  await expect
    .poll(() => dismiss)
    .toHaveBeenCalledWith({ notice: 'relocation_failed' })
})
