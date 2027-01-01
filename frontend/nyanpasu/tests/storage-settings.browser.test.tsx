// Without the icon, only the button styles give the trigger its full hit area.
import '@/assets/styles/tailwind.css'
import { expect, test, vi, type TestContext } from 'vitest'
import { render } from 'vitest-browser-react'
import { userEvent } from 'vitest/browser'
import { SnackbarProvider } from '@nyanpasu/ui/snackbar'
import { TooltipProvider } from '@nyanpasu/ui/tooltip'
import { m } from '@/paraglide/messages'
import { formatBytes } from '@/utils/format-bytes'
import type { PlatformInfo } from '@nyanpasu/platform'
import { PlatformProvider } from '@nyanpasu/platform/react'
import type {
  ConfigBackupEntry,
  StorageLocationsInfo,
  StorageRelocationInfo,
  StorageUsage,
} from '@nyanpasu/rpc/types'
import { QueryClient } from '@tanstack/react-query'
import type { Channel } from '@tauri-apps/api/core'
import { clearMocks, mockIPC } from '@tauri-apps/api/mocks'
import {
  createTestRpc,
  rpcWrapper,
  type RpcHandler,
} from '../../query/tests/rpc-test-utils'
import { Route } from '../src/pages/(main)/main/settings/nyanpasu/storage/index'
import {
  AllPermissions,
  LuciPermissions,
  withPermissions,
} from './all-permissions'

const dialogs = vi.hoisted(() => ({
  message: vi.fn(async () => undefined),
  copy: vi.fn(async () => undefined),
}))
vi.mock('@/utils/notification', () => ({ message: dialogs.message }))
vi.mock('@/utils/clipboard', () => ({ writeClipboardText: dialogs.copy }))
vi.mock('@/components/page-title', () => ({
  PageTitle: () => <h1>{m.settings_label_storage()}</h1>,
}))

const StoragePage = Route.options.component ?? (() => null)

const desktop: PlatformInfo = { surface: 'desktop', clientOs: 'windows' }
const browser: PlatformInfo = { surface: 'browser', clientOs: 'windows' }

const LOCATIONS: StorageLocationsInfo = {
  config: 'C:\\Users\\me\\AppData\\Roaming\\Clash Nyanpasu\\config',
  data: 'C:\\Users\\me\\AppData\\Local\\Clash Nyanpasu\\data',
  logs: 'C:\\Users\\me\\AppData\\Local\\Clash Nyanpasu\\data\\logs',
  backups: 'C:\\Users\\me\\AppData\\Local\\Clash Nyanpasu\\data\\backups',
  install: 'C:\\Program Files\\Clash Nyanpasu',
}

/** Both directories at their defaults, with nothing left from a relocation. */
const RELOCATION: StorageRelocationInfo = {
  config: {
    path: LOCATIONS.config,
    source: { kind: 'default' },
    default: LOCATIONS.config,
    changeable: true,
    shadowed: [],
  },
  data: {
    path: LOCATIONS.data,
    source: { kind: 'default' },
    default: LOCATIONS.data,
    changeable: true,
    shadowed: [],
  },
  scheduled: false,
  last_failure: null,
  leftovers: [],
}

const MiB = 1024 * 1024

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
  categories: [
    { category: 'config', bytes: 3 * MiB, files: 12 },
    { category: 'binary', bytes: 150 * MiB, files: 8 },
    { category: 'state', bytes: 60 * MiB, files: 40 },
    { category: 'backups', bytes: 50 * MiB, files: 60 },
    { category: 'logs', bytes: 30 * MiB, files: 300 },
    { category: 'other', bytes: 10 * MiB, files: 72 },
  ],
  done: true,
}

/** Part of the way through: the running totals of the walk. */
const RUNNING: StorageUsage = {
  ...USAGE,
  categories: USAGE.categories.map((entry) => ({
    ...entry,
    bytes: entry.bytes / 2,
    files: entry.files / 2,
  })),
  done: false,
}

/** Sends the running totals, then never replies. */
const measureForever = (params?: Record<string, unknown>) => {
  const progress = params?.onProgress as Channel<StorageUsage>
  progress.onmessage(RUNNING)
  return new Promise(() => {})
}

const backup = (
  index: number,
  overrides: Partial<ConfigBackupEntry> = {},
): ConfigBackupEntry => ({
  name: `manual-2026120${index}T080000Z`,
  origin: { type: 'manual' },
  created_at_ms: Date.UTC(2026, 11, index, 8),
  app_version: '2.0.1',
  bytes: 10 * MiB,
  pruned_next: false,
  ...overrides,
})

const BACKUPS: ConfigBackupEntry[] = [
  backup(2),
  backup(1, {
    name: 'migration-20261201T080000Z-2.0.0-to-2.0.1',
    origin: { type: 'migration', from: '2.0.0', target: '2.0.1' },
    app_version: null,
  }),
  backup(0, { pruned_next: true }),
]

async function mount(
  onTestFinished: TestContext['onTestFinished'],
  handlers: Record<string, RpcHandler> = {},
  platform: PlatformInfo = desktop,
  wrapper: typeof AllPermissions = AllPermissions,
) {
  // The usage query hands the command a Tauri channel for its progress.
  mockIPC(() => undefined)
  const testRpc = createTestRpc({
    get_storage_locations: () => LOCATIONS,
    measure_storage_usage: () => USAGE,
    list_config_backups: () => BACKUPS,
    get_storage_relocation: () => RELOCATION,
    ...handlers,
  })
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  const Wrapper = rpcWrapper(testRpc.rpc, client)
  const view = await render(
    <PlatformProvider platform={platform}>
      <Wrapper>
        <TooltipProvider>
          <SnackbarProvider>
            <StoragePage />
          </SnackbarProvider>
        </TooltipProvider>
      </Wrapper>
    </PlatformProvider>,
    { wrapper },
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

const backupMenus = (view: Awaited<ReturnType<typeof render>>) =>
  view.container.querySelectorAll<HTMLElement>(
    '[data-slot="storage-backup-menu"]',
  )

const section = (view: Awaited<ReturnType<typeof render>>, slot: string) =>
  view.container.querySelector<HTMLElement>(`[data-slot="${slot}"]`)

test('the three sections show usage, locations and backups', async ({
  onTestFinished,
}) => {
  const { view } = await mount(onTestFinished)

  await expect
    .element(view.getByText(formatBytes(303 * MiB), { exact: true }))
    .toBeVisible()
  await expect
    .element(
      view.getByText(
        m.settings_storage_usage_roots({
          config: formatBytes(3 * MiB),
          data: formatBytes(300 * MiB),
        }),
      ),
    )
    .toBeVisible()

  const track = view.getByRole('img')
  await expect.element(track).toHaveAttribute('aria-busy', 'false')
  await expect
    .element(track)
    .toHaveAccessibleName(new RegExp(m.settings_storage_category_binary()))
  expect(
    section(view, 'storage-usage-card')?.querySelectorAll(
      '[data-slot="storage-bar-segment"]',
    ),
  ).toHaveLength(6)

  await expect.element(view.getByText(LOCATIONS.config)).toBeVisible()
  await expect.element(view.getByText(LOCATIONS.install!)).toBeVisible()
  // The logs directory shows the logs category's size.
  expect(section(view, 'storage-locations-section')?.textContent).toContain(
    formatBytes(30 * MiB),
  )

  const rows = section(view, 'storage-backup-list')?.querySelectorAll(
    '[data-slot="storage-backup-item"]',
  )
  expect(rows).toHaveLength(3)
  await expect
    .element(view.getByText(m.settings_storage_backup_kind_migration()))
    .toBeVisible()
  await expect
    .element(view.getByText('v2.0.0 → v2.0.1', { exact: false }))
    .toBeVisible()
  await expect
    .element(
      view.getByText(m.settings_storage_backup_pruned_next(), { exact: false }),
    )
    .toBeVisible()
  await expect
    .element(
      view.getByText(
        m.settings_storage_backup_create_summary({
          count: 3,
          size: formatBytes(30 * MiB),
        }),
      ),
    )
    .toBeVisible()
})

test('while measuring, the locations and backups are already usable', async ({
  onTestFinished,
}) => {
  const { view } = await mount(onTestFinished, {
    measure_storage_usage: () => new Promise(() => {}),
  })

  await expect
    .element(view.getByRole('img'))
    .toHaveAttribute('aria-busy', 'true')
  await expect.element(view.getByText(LOCATIONS.data)).toBeVisible()
  await expect
    .element(
      view.getByRole('button', {
        name: new RegExp(m.settings_storage_usage_refresh()),
      }),
    )
    .toBeDisabled()
  await expect
    .element(view.getByText(m.settings_storage_backup_kind_manual()).first())
    .toBeVisible()
})

test('a running measurement shows its totals so far in the bar', async ({
  onTestFinished,
}) => {
  const { view } = await mount(onTestFinished, {
    measure_storage_usage: measureForever,
  })

  const track = view.getByRole('img')
  await expect.element(track).toHaveAttribute('aria-busy', 'true')
  await expect
    .element(view.getByText(formatBytes(151.5 * MiB), { exact: true }))
    .toBeVisible()
  await expect
    .element(view.getByText(m.settings_storage_usage_progress({ count: 246 })))
    .toBeVisible()
  expect(
    section(view, 'storage-usage-card')?.querySelectorAll(
      '[data-slot="storage-bar-segment"]',
    ),
  ).toHaveLength(6)
  expect(section(view, 'storage-usage-card')?.textContent).toContain(
    formatBytes(75 * MiB),
  )
  // The locations wait for the final figures.
  expect(section(view, 'storage-locations-section')?.textContent).not.toContain(
    formatBytes(15 * MiB),
  )
})

test('the final figures replace the running totals', async ({
  onTestFinished,
}) => {
  const { view } = await mount(onTestFinished, {
    measure_storage_usage: (params) => {
      const progress = params?.onProgress as Channel<StorageUsage>
      progress.onmessage(RUNNING)
      return USAGE
    },
  })

  await expect
    .element(view.getByText(formatBytes(303 * MiB), { exact: true }))
    .toBeVisible()
  await expect
    .element(view.getByRole('img'))
    .toHaveAttribute('aria-busy', 'false')
})

test('a partly unreadable and an unavailable root are both stated', async ({
  onTestFinished,
}) => {
  const { view } = await mount(onTestFinished, {
    measure_storage_usage: (): StorageUsage => ({
      ...USAGE,
      roots: [
        {
          ...USAGE.roots[0],
          unreadable: 2,
          first_unreadable: `${LOCATIONS.config}\\locked.yaml`,
        },
        { ...USAGE.roots[1], status: 'unavailable', bytes: 0 },
      ],
    }),
  })

  await expect
    .element(
      view.getByText(
        m.settings_storage_usage_total_at_least({
          size: formatBytes(303 * MiB),
        }),
      ),
    )
    .toBeVisible()
  await expect
    .element(view.getByText(m.settings_storage_usage_unreadable({ count: 2 })))
    .toBeVisible()
  await expect
    .element(view.getByText(`${LOCATIONS.config}\\locked.yaml`))
    .toBeVisible()
  await expect
    .element(view.getByText(m.settings_storage_location_unavailable()).first())
    .toBeVisible()
})

test('without backups the list explains what a backup holds', async ({
  onTestFinished,
}) => {
  const { view } = await mount(onTestFinished, {
    list_config_backups: () => [],
  })

  await expect
    .element(view.getByText(m.settings_storage_backups_empty_title()))
    .toBeVisible()
  await expect
    .element(view.getByText(m.settings_storage_backup_create_empty()))
    .toBeVisible()
  expect(
    view
      .getByRole('button', {
        name: new RegExp(m.settings_storage_backup_open_folder()),
      })
      .query(),
  ).toBeNull()
})

test('more than six backups fold behind a show-more row', async ({
  onTestFinished,
}) => {
  const many = Array.from({ length: 7 }, (_, index) => backup(9 - index))
  const { view } = await mount(onTestFinished, {
    list_config_backups: () => many,
  })

  const more = view.getByRole('button', {
    name: m.settings_storage_backups_show_more({ count: 1 }),
  })
  await expect.element(more).toBeVisible()
  expect(
    section(view, 'storage-backup-list')?.querySelectorAll(
      '[data-slot="storage-backup-item"]',
    ),
  ).toHaveLength(6)

  await more.click()

  await expect
    .poll(
      () =>
        section(view, 'storage-backup-list')?.querySelectorAll(
          '[data-slot="storage-backup-item"]',
        ).length,
    )
    .toBe(7)
  expect(more.query()).toBeNull()
})

test('a location menu opens the folder and copies the path', async ({
  onTestFinished,
}) => {
  const openConfig = vi.fn(() => null)
  const { view } = await mount(onTestFinished, {
    open_app_config_dir: openConfig,
  })
  const menu = view.getByRole('button', {
    name: m.settings_storage_location_actions({
      name: m.settings_storage_location_config(),
    }),
  })

  await menu.click()
  await view
    .getByRole('menuitem', { name: m.settings_storage_location_open() })
    .click()
  await expect.poll(() => openConfig).toHaveBeenCalledTimes(1)

  await menu.click()
  await view
    .getByRole('menuitem', { name: m.settings_storage_location_copy_path() })
    .click()
  await expect.poll(() => dialogs.copy).toHaveBeenCalledWith(LOCATIONS.config)
  await expect
    .element(view.getByText(m.settings_storage_location_path_copied()))
    .toBeVisible()
})

test('a backup opens from its menu', async ({ onTestFinished }) => {
  const open = vi.fn(() => null)
  const { view } = await mount(onTestFinished, { open_config_backup: open })

  await expect.poll(() => backupMenus(view).length).toBe(3)
  const menus = backupMenus(view)
  await userEvent.click(menus[0])
  expect(open).not.toHaveBeenCalled()
  await view
    .getByRole('menuitem', { name: m.settings_storage_backup_open() })
    .click()

  await expect
    .poll(() => open)
    .toHaveBeenCalledExactlyOnceWith({
      name: BACKUPS[0].name,
    })
})

test('deleting a backup asks first and cannot be dismissed while it runs', async ({
  onTestFinished,
}) => {
  let finish: () => void = () => {}
  let backups = BACKUPS
  const remove = vi.fn(
    ({ name }: { name: string }) =>
      new Promise<null>((resolve) => {
        finish = () => {
          backups = backups.filter((entry) => entry.name !== name)
          resolve(null)
        }
      }),
  )
  const { view } = await mount(onTestFinished, {
    list_config_backups: () => backups,
    delete_config_backup: (params) => remove(params as { name: string }),
  })

  await expect.poll(() => backupMenus(view).length).toBe(3)
  const menus = backupMenus(view)
  await userEvent.click(menus[2])
  await view
    .getByRole('menuitem', { name: m.settings_storage_backup_delete() })
    .click()

  const dialog = view.getByRole('dialog')
  await expect
    .element(
      dialog.getByRole('heading', {
        name: m.settings_storage_backup_delete_title(),
      }),
    )
    .toBeVisible()
  expect(remove).not.toHaveBeenCalled()

  await dialog
    .getByRole('button', { name: m.settings_storage_backup_delete_confirm() })
    .click()
  await expect
    .poll(() => remove)
    .toHaveBeenCalledWith({ name: BACKUPS[2].name })

  await userEvent.keyboard('{Escape}')
  await expect.element(dialog).toBeVisible()

  finish()

  await expect.poll(() => view.getByRole('dialog').query()).toBeNull()
  await expect
    .poll(
      () =>
        section(view, 'storage-backup-list')?.querySelectorAll(
          '[data-slot="storage-backup-item"]',
        ).length,
    )
    .toBe(2)
})

test('the WebUI shows only that storage is a desktop feature', async ({
  onTestFinished,
}) => {
  const { view, testRpc } = await mount(
    onTestFinished,
    {},
    browser,
    withPermissions({ settings: 'write', system: 'write' }),
  )

  await expect
    .element(view.getByText(m.settings_storage_desktop_only()))
    .toBeVisible()
  expect(testRpc.invoke).not.toHaveBeenCalled()
})

test('a LuCI dialog manages the backups but opens no folder on the router', async ({
  onTestFinished,
}) => {
  const { view, testRpc } = await mount(
    onTestFinished,
    {},
    { ...browser, backendHost: 'openwrt' },
    LuciPermissions,
  )

  await expect
    .poll(
      () =>
        view.container.querySelectorAll('[data-slot="storage-backup-item"]')
          .length,
    )
    .toBe(3)
  expect(
    view.getByText(m.settings_storage_backup_open_folder()).query(),
  ).toBeNull()

  await userEvent.click(backupMenus(view)[0])
  await expect
    .element(
      view.getByRole('menuitem', { name: m.settings_storage_backup_delete() }),
    )
    .toBeVisible()
  expect(
    view
      .getByRole('menuitem', { name: m.settings_storage_backup_open() })
      .query(),
  ).toBeNull()
  for (const method of ['get_storage_locations', 'measure_storage_usage']) {
    expect(testRpc.invoke).not.toHaveBeenCalledWith(method, expect.anything())
  }
})

test('labels backups made before joining a sync vault', async ({
  onTestFinished,
}) => {
  const { view } = await mount(onTestFinished, {
    list_config_backups: () => [
      backup(3, { name: 'sync-20261203T080000Z', origin: { type: 'sync' } }),
      ...BACKUPS,
    ],
  })
  await expect
    .element(view.getByText(m.settings_storage_backup_kind_sync()))
    .toBeVisible()
})
