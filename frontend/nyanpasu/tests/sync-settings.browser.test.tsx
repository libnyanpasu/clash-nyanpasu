import { expect, test, vi, type TestContext } from 'vitest'
import { render } from 'vitest-browser-react'
import { SnackbarProvider } from '@nyanpasu/ui/snackbar'
import { TooltipProvider } from '@nyanpasu/ui/tooltip'
import { m } from '@/paraglide/messages'
import type { PlatformInfo } from '@nyanpasu/platform'
import { PlatformProvider } from '@nyanpasu/platform/react'
import type {
  SnapshotSummary,
  SyncDevice,
  SyncRunView,
  SyncSettingsView,
  SyncStatus,
} from '@nyanpasu/rpc/types'
import { QueryClient } from '@tanstack/react-query'
import {
  createTestRpc,
  rpcWrapper,
  type RpcHandler,
} from '../../query/tests/rpc-test-utils'
import { Route } from '../src/pages/(main)/main/settings/sync/index'
import { AllPermissions } from './all-permissions'

const dialogs = vi.hoisted(() => ({ message: vi.fn(async () => undefined) }))
vi.mock('@/utils/notification', () => ({ message: dialogs.message }))
vi.mock('@/components/page-title', () => ({
  PageTitle: () => <h1>{m.settings_label_sync()}</h1>,
}))

const SyncPage = Route.options.component ?? (() => null)

const desktop: PlatformInfo = { surface: 'desktop', clientOs: 'windows' }

const STATUS: SyncStatus = {
  revision: 1,
  availability: 'disabled',
  phase: 'idle',
  open_conflicts: 0,
  blocked_items: [],
}

const SETUP: SyncSettingsView = {
  settings: {
    enabled: false,
    provider: null,
    device_name: 'desk',
    conflict_policy: 'manual',
    interval_minutes: 30,
    sync_on_change: true,
    network: 'direct',
  },
  credentials_present: false,
  provider_kinds: ['webdav', 's3', 'fs'],
}

const RUNNING: SyncSettingsView = {
  ...SETUP,
  settings: {
    ...SETUP.settings,
    enabled: true,
    provider: { kind: 'fs', root: '/mnt/vault' },
  },
}

const SYNCED: SyncStatus = {
  ...STATUS,
  revision: 2,
  availability: 'enabled',
  last_result: 'synced',
  last_success_at: Math.floor(Date.now() / 1000) - 120,
  last_changes: { pushed: 2, pulled: 1, merged: 0 },
}

const EMPTY_SECRETS = { password: null, secret_access_key: null }

const FIRST_CYCLE: SyncRunView = {
  outcome: 'synced',
  pushed: 0,
  pulled: 0,
  merged: 0,
  blocked: [],
  conflicts: 0,
}

const SNAPSHOTS: SnapshotSummary[] = [
  {
    id: 'snap_1',
    created_at: new Date(Date.now() - 3_600_000).toISOString(),
    items: ['settings/clash.yaml'],
  },
]

const DEVICES: SyncDevice[] = [
  {
    id: 'd_laptop',
    name: 'laptop',
    last_commit_at: new Date(Date.now() - 60_000).toISOString(),
    generation: 8,
    this_device: false,
  },
  {
    id: 'd_desk',
    name: 'desk',
    last_commit_at: new Date(Date.now() - 3_600_000).toISOString(),
    generation: 7,
    this_device: true,
  },
]

async function mount(
  onTestFinished: TestContext['onTestFinished'],
  handlers: Record<string, RpcHandler> = {},
) {
  const testRpc = createTestRpc({
    get_sync_status: () => STATUS,
    get_sync_settings: () => SETUP,
    list_sync_conflicts: () => [],
    list_sync_snapshots: () => [],
    list_sync_devices: () => DEVICES,
    ...handlers,
  })
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  const Wrapper = rpcWrapper(testRpc.rpc, client)
  const view = await render(
    <PlatformProvider platform={desktop}>
      <AllPermissions>
        <Wrapper>
          <TooltipProvider>
            <SnackbarProvider>
              <SyncPage />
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

  return { view, testRpc, client }
}

test('a failed settings read blocks stale forms until retry succeeds', async ({
  onTestFinished,
}) => {
  let settings: SyncSettingsView | undefined
  const { view, client, testRpc } = await mount(onTestFinished, {
    get_sync_settings: () => {
      if (!settings) throw new Error('read failed')
      return settings
    },
  })
  const retry = view.getByRole('button', { name: m.settings_sync_retry() })
  const endpoint = view.getByRole('textbox', {
    name: m.settings_sync_endpoint(),
  })
  await expect.element(retry).toBeVisible()
  expect(endpoint.query()).toBeNull()

  settings = SETUP
  await retry.click()
  await expect.element(endpoint).toBeVisible()
  settings = undefined
  await client.refetchQueries()
  await expect.element(retry).toBeVisible()
  expect(endpoint.query()).toBeNull()

  settings = RUNNING
  await retry.click()
  await expect
    .poll(() =>
      view.container.querySelector('[data-slot="sync-options-section"]'),
    )
    .not.toBeNull()
  expect(endpoint.query()).toBeNull()
  expect(calls(testRpc, 'configure_sync')).toHaveLength(0)
})

test('a failed settings read shows error details, disable recovery and snapshots', async ({
  onTestFinished,
}) => {
  const { view, testRpc } = await mount(onTestFinished, {
    get_sync_status: () => SYNCED,
    get_sync_settings: () => {
      throw new Error('read failed')
    },
    list_sync_snapshots: () => SNAPSHOTS,
    disable_sync: () => null,
  })

  await expect.element(view.getByText('read failed')).toBeVisible()
  await expect
    .poll(() => view.container.querySelector('[data-slot="sync-load-failed"]'))
    .not.toBeNull()
  await expect
    .poll(
      () =>
        view.container.querySelectorAll('[data-slot="sync-snapshot-item"]')
          .length,
    )
    .toBe(1)
  expect(
    view.container.querySelector('[data-slot="sync-setup-section"]'),
  ).toBeNull()
  expect(
    view.container.querySelector('[data-slot="sync-options-section"]'),
  ).toBeNull()
  expect(
    view.container.querySelector('[data-slot="sync-storage-section"]'),
  ).toBeNull()

  await view.getByRole('button', { name: m.settings_sync_disable() }).click()
  await expect.poll(() => calls(testRpc, 'disable_sync')).toHaveLength(1)
})

test('recovery stays visible while snapshots trigger a settings refetch', async ({
  onTestFinished,
}) => {
  const refetch = Promise.withResolvers<SyncSettingsView>()
  let firstRead = true
  const { view } = await mount(onTestFinished, {
    get_sync_settings: () => {
      if (firstRead) {
        firstRead = false
        throw new Error('read failed')
      }
      return refetch.promise
    },
    list_sync_snapshots: () => SNAPSHOTS,
  })

  try {
    await expect
      .element(view.getByRole('button', { name: m.settings_sync_retry() }))
      .toBeDisabled()
    await expect.element(view.getByText('read failed')).toBeVisible()
    await expect
      .element(view.getByRole('button', { name: m.settings_sync_restore() }))
      .toBeVisible()
  } finally {
    refetch.resolve(SETUP)
  }

  await expect
    .element(view.getByRole('textbox', { name: m.settings_sync_endpoint() }))
    .toBeVisible()
})

const calls = (
  testRpc: Awaited<ReturnType<typeof mount>>['testRpc'],
  method: string,
) => testRpc.invoke.mock.calls.filter(([name]) => name === method)

test('sync that is off offers setup rather than a switch', async ({
  onTestFinished,
}) => {
  const { view } = await mount(onTestFinished)

  await expect
    .element(view.getByText(m.settings_sync_status_off()))
    .toBeVisible()
  await expect
    .element(
      view.getByRole('radio', {
        name: m.settings_sync_provider_webdav(),
        exact: false,
      }),
    )
    .toHaveAttribute('aria-checked', 'true')
  expect(view.getByRole('switch').query()).toBeNull()
  expect(
    view.container.querySelector('[data-slot="sync-options-section"]'),
  ).toBeNull()
})

test('a connection test says which vault the endpoint holds', async ({
  onTestFinished,
}) => {
  const { view, testRpc } = await mount(onTestFinished, {
    test_sync_connection: () => ({
      head: { generation: 7, device_name: 'laptop', created_at: '' },
    }),
  })

  await view
    .getByRole('textbox', { name: m.settings_sync_endpoint() })
    .fill('https://dav.example.com')
  await view
    .getByRole('button', { name: m.settings_sync_test_connection() })
    .click()

  await expect
    .element(
      view.getByText(
        m.settings_sync_test_found({ device: 'laptop', generation: 7 }),
      ),
    )
    .toBeVisible()
  expect(calls(testRpc, 'test_sync_connection')[0][1]).toMatchObject({
    settings: {
      provider: { kind: 'webdav', endpoint: 'https://dav.example.com' },
    },
    secrets: EMPTY_SECRETS,
  })

  // A changed draft no longer matches the answer.
  await view.getByRole('textbox', { name: m.settings_sync_root() }).fill('a')
  await expect
    .element(
      view.getByText(
        m.settings_sync_test_found({ device: 'laptop', generation: 7 }),
      ),
    )
    .not.toBeInTheDocument()
})

test.for([
  {
    scenario: 'sends empty credentials for anonymous access',
    username: null,
    credentialsPresent: false,
    secrets: EMPTY_SECRETS,
  },
  {
    scenario: 'discards a typed password for anonymous access',
    username: null,
    password: 'typed-password',
    credentialsPresent: false,
    secrets: EMPTY_SECRETS,
  },
  {
    scenario: 'sends empty credentials after interrupted setup with a username',
    username: 'alice',
    credentialsPresent: false,
    secrets: EMPTY_SECRETS,
  },
  {
    scenario: 'reuses saved credentials',
    username: 'alice',
    credentialsPresent: true,
    secrets: null,
  },
])(
  'WebDAV $scenario',
  async (
    { username, password, credentialsPresent, secrets },
    { onTestFinished },
  ) => {
    const provider = {
      kind: 'webdav',
      endpoint: 'https://dav.example.com/',
      root: '/sync',
      username,
    } as const
    const { view, testRpc } = await mount(onTestFinished, {
      get_sync_settings: (): SyncSettingsView => ({
        ...SETUP,
        settings: { ...SETUP.settings, provider },
        credentials_present: credentialsPresent,
      }),
      test_sync_connection: () => ({ head: null }),
      configure_sync: () => null,
      enable_sync: () => FIRST_CYCLE,
    })

    if (password) {
      await view.getByLabelText(m.settings_sync_password()).fill(password)
    }

    await view
      .getByRole('button', { name: m.settings_sync_test_connection() })
      .click()
    await expect
      .element(view.getByText(m.settings_sync_test_empty()))
      .toBeVisible()

    await view.getByRole('button', { name: m.settings_sync_enable() }).click()
    await expect.poll(() => calls(testRpc, 'enable_sync')).toHaveLength(1)

    for (const method of ['test_sync_connection', 'configure_sync']) {
      expect.soft(calls(testRpc, method)[0][1], method).toMatchObject({
        settings: { provider },
        secrets,
      })
    }
  },
)

test('switching from WebDAV to S3 omits the typed WebDAV password', async ({
  onTestFinished,
}) => {
  const savedProvider = {
    kind: 'webdav',
    endpoint: 'https://dav.example.com/',
    root: '/sync',
    username: 'alice',
  } as const
  const { view, testRpc } = await mount(onTestFinished, {
    get_sync_settings: (): SyncSettingsView => ({
      ...SETUP,
      settings: { ...SETUP.settings, provider: savedProvider },
      credentials_present: true,
    }),
    test_sync_connection: () => ({ head: null }),
    configure_sync: () => null,
    enable_sync: () => FIRST_CYCLE,
  })

  await expect
    .element(view.getByText(m.settings_sync_credentials_present()))
    .toBeVisible()

  await view.getByLabelText(m.settings_sync_password()).fill('typed-password')
  await view
    .getByRole('radio', { name: m.settings_sync_provider_s3(), exact: false })
    .click()
  await view.getByLabelText(m.settings_sync_secret_key()).fill('typed-key')

  await expect
    .element(view.getByText(m.settings_sync_credentials_absent()))
    .toBeVisible()
  expect(
    view.getByText(m.settings_sync_credentials_present()).query(),
  ).toBeNull()

  await view
    .getByRole('button', { name: m.settings_sync_test_connection() })
    .click()
  await expect
    .element(view.getByText(m.settings_sync_test_empty()))
    .toBeVisible()

  await view.getByRole('button', { name: m.settings_sync_enable() }).click()
  await expect.poll(() => calls(testRpc, 'enable_sync')).toHaveLength(1)

  for (const method of ['test_sync_connection', 'configure_sync']) {
    expect.soft(calls(testRpc, method)[0][1], method).toMatchObject({
      settings: { provider: { kind: 's3' } },
      secrets: { password: null, secret_access_key: 'typed-key' },
    })
  }
})

test.for([
  {
    scenario: 'sends empty secrets after changing the endpoint',
    field: 'endpoint' as const,
    nextValue: 'https://other.example.com/',
    secrets: EMPTY_SECRETS,
  },
  {
    scenario: 'sends empty secrets for a relative endpoint',
    field: 'endpoint' as const,
    nextValue: '/dav',
    secrets: EMPTY_SECRETS,
  },
  {
    scenario: 'reuses saved secrets after removing the origin’s trailing slash',
    field: 'endpoint' as const,
    nextValue: 'https://dav.example.com',
    secrets: null,
  },
  {
    scenario: 'sends empty secrets after clearing the username',
    field: 'username' as const,
    nextValue: '',
    secrets: EMPTY_SECRETS,
  },
])(
  'WebDAV with saved credentials $scenario',
  async ({ field, nextValue, secrets }, { onTestFinished }) => {
    const savedProvider = {
      kind: 'webdav',
      endpoint: 'https://dav.example.com/',
      root: '/sync',
      username: 'alice',
    } as const
    const { view, testRpc } = await mount(onTestFinished, {
      get_sync_settings: (): SyncSettingsView => ({
        ...SETUP,
        settings: { ...SETUP.settings, provider: savedProvider },
        credentials_present: true,
      }),
      test_sync_connection: () => ({ head: null }),
      configure_sync: () => null,
      enable_sync: () => FIRST_CYCLE,
    })

    await expect
      .element(view.getByText(m.settings_sync_credentials_present()))
      .toBeVisible()

    const label =
      field === 'endpoint'
        ? m.settings_sync_endpoint()
        : m.settings_sync_username()
    await view.getByRole('textbox', { name: label }).fill(nextValue)

    await expect
      .element(
        view.getByText(
          secrets === null
            ? m.settings_sync_credentials_present()
            : m.settings_sync_credentials_absent(),
        ),
      )
      .toBeVisible()

    await view
      .getByRole('button', { name: m.settings_sync_test_connection() })
      .click()
    await expect
      .element(view.getByText(m.settings_sync_test_empty()))
      .toBeVisible()

    await view.getByRole('button', { name: m.settings_sync_enable() }).click()
    await expect.poll(() => calls(testRpc, 'enable_sync')).toHaveLength(1)

    for (const method of ['test_sync_connection', 'configure_sync']) {
      expect.soft(calls(testRpc, method)[0][1], method).toMatchObject({
        secrets,
      })
    }
  },
)

test.for([
  {
    scenario: 'sends empty secrets after interrupted setup',
    credentialsPresent: false,
    secrets: EMPTY_SECRETS,
  },
  {
    scenario: 'reuses saved secrets when endpoint and access key match',
    credentialsPresent: true,
    secrets: null,
  },
  {
    scenario: 'sends empty secrets after changing the endpoint',
    credentialsPresent: true,
    endpoint: 'https://other-s3.example.com/',
    secrets: EMPTY_SECRETS,
  },
  {
    scenario: 'reuses saved secrets after removing the origin’s trailing slash',
    credentialsPresent: true,
    endpoint: 'https://s3.example.com',
    secrets: null,
  },
  {
    scenario: 'reuses saved secrets with the default endpoint',
    credentialsPresent: true,
    savedEndpoint: null,
    secrets: null,
  },
  {
    scenario: 'sends empty secrets after clearing a custom endpoint',
    credentialsPresent: true,
    endpoint: '',
    secrets: EMPTY_SECRETS,
  },
  {
    scenario: 'sends empty secrets after changing the access key',
    credentialsPresent: true,
    accessKeyId: 'AKIA456',
    secrets: EMPTY_SECRETS,
  },
])(
  'S3 with a blank secret key $scenario',
  async (
    {
      accessKeyId,
      credentialsPresent,
      endpoint,
      savedEndpoint = 'https://s3.example.com/',
      secrets,
    },
    { onTestFinished },
  ) => {
    const provider = {
      kind: 's3',
      endpoint: savedEndpoint,
      region: 'auto',
      bucket: 'vault',
      root: '/sync',
      access_key_id: 'AKIA123',
      virtual_host_style: false,
    } as const
    const { view, testRpc } = await mount(onTestFinished, {
      get_sync_settings: (): SyncSettingsView => ({
        ...SETUP,
        settings: { ...SETUP.settings, provider },
        credentials_present: credentialsPresent,
      }),
      test_sync_connection: () => ({ head: null }),
      configure_sync: () => null,
      enable_sync: () => FIRST_CYCLE,
    })

    if (endpoint !== undefined) {
      await view.getByLabelText(m.settings_sync_endpoint()).fill(endpoint)
    }
    if (accessKeyId) {
      await view.getByLabelText(m.settings_sync_access_key()).fill(accessKeyId)
    }

    await expect
      .element(
        view.getByText(
          secrets === null
            ? m.settings_sync_credentials_present()
            : m.settings_sync_credentials_absent(),
        ),
      )
      .toBeVisible()

    await view
      .getByRole('button', { name: m.settings_sync_test_connection() })
      .click()
    await expect
      .element(view.getByText(m.settings_sync_test_empty()))
      .toBeVisible()

    await view.getByRole('button', { name: m.settings_sync_enable() }).click()
    await expect.poll(() => calls(testRpc, 'enable_sync')).toHaveLength(1)

    for (const method of ['test_sync_connection', 'configure_sync']) {
      expect.soft(calls(testRpc, method)[0][1], method).toMatchObject({
        settings: {
          provider: {
            ...provider,
            endpoint: endpoint === '' ? null : (endpoint ?? provider.endpoint),
            access_key_id: accessKeyId ?? provider.access_key_id,
          },
        },
        secrets,
      })
    }
  },
)

test('starting sync saves the choices, then runs the first cycle', async ({
  onTestFinished,
}) => {
  const { view, testRpc } = await mount(onTestFinished, {
    configure_sync: () => null,
    enable_sync: () => FIRST_CYCLE,
  })

  await view
    .getByRole('radio', { name: m.settings_sync_provider_fs(), exact: false })
    .click()
  await view
    .getByRole('textbox', { name: m.settings_sync_root() })
    .fill('/mnt/vault')
  await view
    .getByRole('combobox', { name: m.settings_sync_policy_title() })
    .click()
  await view
    .getByRole('option', { name: m.settings_sync_policy_local_wins() })
    .click()
  await view.getByRole('button', { name: m.settings_sync_enable() }).click()

  await expect.poll(() => calls(testRpc, 'enable_sync')).toHaveLength(1)
  expect(calls(testRpc, 'configure_sync')[0][1]).toMatchObject({
    settings: {
      enabled: false,
      provider: { kind: 'fs', root: '/mnt/vault' },
      device_name: 'desk',
      conflict_policy: 'local_wins',
    },
    secrets: null,
  })
  const order = testRpc.invoke.mock.calls.map(([name]) => name)
  expect(order.indexOf('configure_sync')).toBeLessThan(
    order.indexOf('enable_sync'),
  )
})

test('running sync shows its last cycle, options and devices', async ({
  onTestFinished,
}) => {
  const { view, testRpc } = await mount(onTestFinished, {
    get_sync_status: () => SYNCED,
    get_sync_settings: () => RUNNING,
    configure_sync: () => null,
  })

  await expect
    .element(view.getByText(m.settings_sync_status_up_to_date()))
    .toBeVisible()
  await expect
    .element(
      view.getByText(
        m.settings_sync_changes({ pushed: 2, pulled: 1, merged: 0 }),
        { exact: false },
      ),
    )
    .toBeVisible()

  await expect
    .poll(
      () =>
        view.container.querySelectorAll('[data-slot="sync-device-item"]')
          .length,
    )
    .toBe(2)
  expect(
    view.container.querySelector('[data-this-device]')?.textContent,
  ).toContain(m.settings_sync_device_this())

  await view
    .getByRole('combobox', { name: m.settings_sync_interval_title() })
    .click()
  await view
    .getByRole('option', {
      name: m.settings_sync_interval_minutes({ minutes: 60 }),
    })
    .click()
  await expect.poll(() => calls(testRpc, 'configure_sync')).toHaveLength(1)
  expect(calls(testRpc, 'configure_sync')[0][1]).toMatchObject({
    settings: { enabled: true, interval_minutes: 60 },
    secrets: null,
  })
})

test('stopping sync keeps the vault and the configuration', async ({
  onTestFinished,
}) => {
  const { view, testRpc } = await mount(onTestFinished, {
    get_sync_status: () => SYNCED,
    get_sync_settings: () => RUNNING,
    disable_sync: () => null,
  })

  await view
    .getByRole('button', { name: m.settings_sync_disable(), exact: false })
    .click()

  await expect.poll(() => calls(testRpc, 'disable_sync')).toHaveLength(1)
})

test('a failed cycle says why', async ({ onTestFinished }) => {
  const { view } = await mount(onTestFinished, {
    get_sync_status: () => ({
      ...SYNCED,
      last_result: 'failed',
      last_error: { kind: 'unauthorized' },
    }),
    get_sync_settings: () => RUNNING,
  })

  await expect
    .element(view.getByText(m.settings_sync_status_failed()))
    .toBeVisible()
  await expect
    .element(view.getByText(m.settings_sync_error_unauthorized()))
    .toBeVisible()
})
