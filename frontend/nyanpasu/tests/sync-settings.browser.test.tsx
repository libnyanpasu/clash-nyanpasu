import { useState, type ReactNode } from 'react'
import { expect, test, vi, type TestContext } from 'vitest'
import { render } from 'vitest-browser-react'
import { SnackbarProvider } from '@nyanpasu/ui/snackbar'
import { TooltipProvider } from '@nyanpasu/ui/tooltip'
import { m } from '@/paraglide/messages'
import type { PlatformInfo } from '@nyanpasu/platform'
import { PlatformProvider } from '@nyanpasu/platform/react'
import type {
  ProviderConfig,
  SnapshotSummary,
  SyncDevice,
  SyncError,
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
import { SyncSetupDraftProvider } from '../src/pages/(main)/main/settings/_modules/sync-setup-draft'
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
    join_strategy: 'prefer_remote',
    network: 'direct',
  },
  credentials_present: false,
  replica_credentials: [],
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

const WEBDAV = {
  kind: 'webdav',
  endpoint: 'https://dav.example.com/',
  root: '/sync',
  username: 'alice',
} as const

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
  page: ReactNode = <SyncPage />,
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
            <SnackbarProvider>{page}</SnackbarProvider>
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

test('restoring a snapshot asks first and says what it replaces', async ({
  onTestFinished,
}) => {
  const { view, testRpc } = await mount(onTestFinished, {
    get_sync_status: () => SYNCED,
    get_sync_settings: () => RUNNING,
    list_sync_snapshots: () => [
      {
        ...SNAPSHOTS[0],
        items: ['app/profiles', 'profiles/a.yaml', 'profiles/b.yaml'],
      },
    ],
    restore_sync_snapshot: () => ({ restored: 3 }),
  })

  await view.getByRole('button', { name: m.settings_sync_restore() }).click()

  const dialog = view.getByRole('dialog')
  await expect
    .element(dialog.getByText(m.settings_sync_restore_profiles()))
    .toBeVisible()
  await expect.element(dialog.getByText('a.yaml, b.yaml')).toBeVisible()
  await expect
    .element(dialog.getByRole('button', { name: m.common_cancel() }))
    .toHaveFocus()
  expect(dialog.getByRole('checkbox').query()).toBeNull()
  expect(dialog.getByText(m.settings_sync_restore_icons()).query()).toBeNull()

  await dialog.getByRole('button', { name: m.common_cancel() }).click()
  await expect.element(dialog).not.toBeInTheDocument()
  expect(calls(testRpc, 'restore_sync_snapshot')).toHaveLength(0)

  await view.getByRole('button', { name: m.settings_sync_restore() }).click()
  await view
    .getByRole('dialog')
    .getByRole('button', { name: m.settings_sync_restore() })
    .click()

  await expect
    .poll(() => calls(testRpc, 'restore_sync_snapshot')[0]?.[1])
    .toEqual({ snapshotId: SNAPSHOTS[0].id })
  await expect.element(view.getByRole('dialog')).not.toBeInTheDocument()
})

const calls = (
  testRpc: Awaited<ReturnType<typeof mount>>['testRpc'],
  method: string,
) => testRpc.invoke.mock.calls.filter(([name]) => name === method)

function mountCredentialSetup(
  onTestFinished: TestContext['onTestFinished'],
  provider: ProviderConfig,
  credentialsPresent: boolean,
) {
  return mount(onTestFinished, {
    get_sync_settings: (): SyncSettingsView => ({
      ...SETUP,
      settings: { ...SETUP.settings, provider },
      credentials_present: credentialsPresent,
    }),
    test_sync_connection: () => ({ head: null }),
    configure_sync: () => null,
    enable_sync: () => FIRST_CYCLE,
  })
}

async function expectConnectionRequests(
  { view, testRpc }: Awaited<ReturnType<typeof mount>>,
  request: object,
) {
  await view
    .getByRole('button', { name: m.settings_sync_test_connection() })
    .click()
  await expect
    .element(view.getByText(m.settings_sync_test_empty()))
    .toBeVisible()

  await view.getByRole('button', { name: m.settings_sync_enable() }).click()
  await expect.poll(() => calls(testRpc, 'enable_sync')).toHaveLength(1)

  for (const method of ['test_sync_connection', 'configure_sync']) {
    expect.soft(calls(testRpc, method)[0]?.[1], method).toMatchObject(request)
  }
}

function credentialStatus(
  view: Awaited<ReturnType<typeof mount>>['view'],
  present: boolean,
) {
  return view.getByText(
    present
      ? m.settings_sync_credentials_present()
      : m.settings_sync_credentials_absent(),
  )
}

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

test('connecting with fields missing or invalid points at them', async ({
  onTestFinished,
}) => {
  const { view, testRpc } = await mount(onTestFinished)
  const enable = view.getByRole('button', { name: m.settings_sync_enable() })
  const endpoint = view.getByRole('textbox', {
    name: m.settings_sync_endpoint(),
  })
  const problem = () =>
    view.container.querySelector('[data-slot="sync-setup-problem"]')

  await expect.element(endpoint).toBeVisible()
  expect(problem()).toBeNull()

  await enable.click()
  await expect
    .element(view.getByText(m.settings_sync_field_required()))
    .toBeVisible()
  await expect.element(endpoint).toHaveAttribute('aria-invalid', 'true')
  expect(problem()?.textContent).toContain(
    m.settings_sync_fix_field({ field: m.settings_sync_endpoint() }),
  )

  await endpoint.fill('/dav')
  await view
    .getByRole('button', { name: m.settings_sync_test_connection() })
    .click()
  await expect
    .element(view.getByText(m.settings_sync_field_address()))
    .toBeVisible()

  expect(calls(testRpc, 'test_sync_connection')).toHaveLength(0)
  expect(calls(testRpc, 'configure_sync')).toHaveLength(0)

  await endpoint.fill('https://dav.example.com')
  await expect.poll(problem).toBeNull()
})

test('the unfinished setup is kept after leaving the page and coming back', async ({
  onTestFinished,
}) => {
  function Harness() {
    const [open, setOpen] = useState(true)

    return (
      <SyncSetupDraftProvider>
        <button type="button" onClick={() => setOpen((value) => !value)}>
          toggle
        </button>
        {open && <SyncPage />}
      </SyncSetupDraftProvider>
    )
  }

  const { view } = await mount(onTestFinished, {}, <Harness />)
  const endpoint = view.getByRole('textbox', {
    name: m.settings_sync_endpoint(),
  })
  await endpoint.fill('https://dav.example.com')
  await view.getByLabelText(m.settings_sync_password()).fill('typed-password')

  const toggle = view.getByRole('button', { name: 'toggle' })
  await toggle.click()
  await expect.element(endpoint).not.toBeInTheDocument()
  await toggle.click()

  await expect.element(endpoint).toHaveValue('https://dav.example.com')
  await expect
    .element(view.getByLabelText(m.settings_sync_password()))
    .toHaveValue('typed-password')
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
    const provider = { ...WEBDAV, username }
    const setup = await mountCredentialSetup(
      onTestFinished,
      provider,
      credentialsPresent,
    )
    const { view } = setup

    if (password) {
      await view.getByLabelText(m.settings_sync_password()).fill(password)
    }

    await expectConnectionRequests(setup, {
      settings: { provider },
      secrets,
    })
  },
)

test('switching from WebDAV to S3 omits the typed WebDAV password', async ({
  onTestFinished,
}) => {
  const setup = await mountCredentialSetup(onTestFinished, WEBDAV, true)
  const { view } = setup

  await expect.element(credentialStatus(view, true)).toBeVisible()

  await view.getByLabelText(m.settings_sync_password()).fill('typed-password')
  await view
    .getByRole('radio', { name: m.settings_sync_provider_s3(), exact: false })
    .click()
  await view.getByLabelText(m.settings_sync_secret_key()).fill('typed-key')
  await view.getByLabelText(m.settings_sync_bucket()).fill('vault')
  await view.getByLabelText(m.settings_sync_access_key()).fill('AKIA123')

  await expect.element(credentialStatus(view, false)).toBeVisible()
  expect(credentialStatus(view, true).query()).toBeNull()

  await expectConnectionRequests(setup, {
    settings: { provider: { kind: 's3' } },
    secrets: { password: null, secret_access_key: 'typed-key' },
  })
})

test.for([
  {
    scenario: 'sends empty secrets after changing the endpoint',
    field: 'endpoint' as const,
    nextValue: 'https://other.example.com/',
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
    const setup = await mountCredentialSetup(onTestFinished, WEBDAV, true)
    const { view } = setup

    await expect.element(credentialStatus(view, true)).toBeVisible()

    const label =
      field === 'endpoint'
        ? m.settings_sync_endpoint()
        : m.settings_sync_username()
    await view.getByRole('textbox', { name: label }).fill(nextValue)

    await expect.element(credentialStatus(view, secrets === null)).toBeVisible()

    await expectConnectionRequests(setup, {
      secrets,
    })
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
    const setup = await mountCredentialSetup(
      onTestFinished,
      provider,
      credentialsPresent,
    )
    const { view } = setup

    if (endpoint !== undefined) {
      await view.getByLabelText(m.settings_sync_endpoint()).fill(endpoint)
    }
    if (accessKeyId) {
      await view.getByLabelText(m.settings_sync_access_key()).fill(accessKeyId)
    }

    await expect.element(credentialStatus(view, secrets === null)).toBeVisible()

    await expectConnectionRequests(setup, {
      settings: {
        provider: {
          ...provider,
          endpoint: endpoint === '' ? null : (endpoint ?? provider.endpoint),
          access_key_id: accessKeyId ?? provider.access_key_id,
        },
      },
      secrets,
    })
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
  await expect
    .element(view.getByText(m.settings_sync_backup_notice()))
    .toBeVisible()
  await view
    .getByRole('combobox', { name: m.settings_sync_join_title() })
    .click()
  await view
    .getByRole('option', { name: m.settings_sync_join_review() })
    .click()
  await expect
    .element(view.getByText(m.settings_sync_join_review_description()))
    .toBeVisible()
  await view.getByRole('button', { name: m.settings_sync_enable() }).click()

  await expect.poll(() => calls(testRpc, 'enable_sync')).toHaveLength(1)
  expect(calls(testRpc, 'enable_sync')[0][1]).toEqual({ strategy: 'review' })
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

test('only items with a newer schema prompt an app update', async ({
  onTestFinished,
}) => {
  const status: SyncStatus = {
    ...SYNCED,
    last_result: 'degraded',
    blocked_items: [{ item: 'profiles/a.yaml', reason: { kind: 'not_utf8' } }],
  }
  const { view, client } = await mount(onTestFinished, {
    get_sync_status: () => status,
    get_sync_settings: () => RUNNING,
  })
  const hint = view.getByText(m.settings_sync_schema_too_new())
  await expect
    .element(
      view.getByText(m.settings_sync_blocked({ items: 'profiles/a.yaml' })),
    )
    .toBeVisible()
  expect(hint.query()).toBeNull()

  client.setQueryData<SyncStatus>(['getSyncStatus'], {
    ...status,
    revision: 3,
    blocked_items: [
      ...status.blocked_items,
      {
        item: 'app/profiles',
        reason: { kind: 'schema_too_new', remote_revision: 3, supported: 2 },
      },
    ],
  })
  await expect.element(hint).toBeVisible()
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

const REVIEWS: [SyncError, () => string][] = [
  [
    { kind: 'vault_cleared', head: null, shared: false },
    m.settings_sync_rebuild,
  ],
  [{ kind: 'vault_mismatch', found: 'vault_2' }, m.settings_sync_rejoin],
  [
    {
      kind: 'mass_deletion',
      total_files: 3,
      items: ['profiles/home.yaml', 'profiles/office.yaml'],
      plan_id: 'plan_1',
    },
    m.settings_sync_delete_files,
  ],
]

test.for(REVIEWS)(
  'requires explicit approval for %j',
  async ([error, action], { onTestFinished }) => {
    const { view, testRpc } = await mount(onTestFinished, {
      get_sync_settings: () => RUNNING,
      get_sync_status: () => ({
        ...SYNCED,
        last_result: 'failed',
        last_error: error,
      }),
      sync_now: () => FIRST_CYCLE,
    })
    const review = view.getByRole('button', { name: m.settings_sync_review() })
    await review.click()
    const dialog = view.getByRole('alertdialog')
    const cancel = dialog.getByRole('button', { name: m.common_cancel() })
    await expect.element(cancel).toHaveFocus()
    if (error.kind === 'mass_deletion') {
      for (const item of error.items)
        await expect.element(dialog.getByText(item)).toBeVisible()
    } else {
      await expect
        .element(dialog.getByText(m.settings_sync_rejoin_notice()))
        .toBeVisible()
    }
    await cancel.click()
    await expect.element(dialog).not.toBeInTheDocument()
    expect(calls(testRpc, 'sync_now')).toHaveLength(0)
    await review.click()
    if (error.kind !== 'mass_deletion') {
      await dialog
        .getByRole('combobox', { name: m.settings_sync_rejoin_strategy() })
        .click()
      await view
        .getByRole('option', { name: m.settings_sync_join_local() })
        .click()
      await expect
        .element(dialog.getByText(m.settings_sync_join_local_description()))
        .toBeVisible()
    }
    await dialog.getByRole('button', { name: action() }).click()
    await expect.poll(() => calls(testRpc, 'sync_now')).toHaveLength(1)
    expect(calls(testRpc, 'sync_now')[0][1]).toEqual({
      confirmRevision: SYNCED.revision,
      strategy: error.kind === 'mass_deletion' ? null : 'prefer_local',
    })
  },
)

test('background refresh keeps cancel focused and prevents approving a replaced deletion plan', async ({
  onTestFinished,
}) => {
  const error: SyncError = {
    kind: 'mass_deletion',
    total_files: 1,
    items: ['profiles/a.yaml'],
    plan_id: 'first',
  }
  const status: SyncStatus = {
    ...SYNCED,
    last_result: 'failed',
    last_error: error,
  }
  const { view, client, testRpc } = await mount(onTestFinished, {
    get_sync_settings: () => RUNNING,
    get_sync_status: () => status,
  })
  await view.getByRole('button', { name: m.settings_sync_review() }).click()
  const dialog = view.getByRole('alertdialog')
  const cancel = dialog.getByRole('button', { name: m.common_cancel() })
  const confirm = dialog.getByRole('button', {
    name: m.settings_sync_delete_files(),
  })
  await expect.element(cancel).toHaveFocus()
  const focus = document.activeElement
  client.setQueryData(['getSyncStatus'], {
    ...status,
    phase: 'fetching',
    revision: 3,
  })
  await expect
    .element(view.getByText(m.settings_sync_status_running()))
    .toBeVisible()
  expect(document.activeElement).toBe(focus)
  await expect.element(confirm).toBeEnabled()
  client.setQueryData(['getSyncStatus'], {
    ...status,
    revision: 4,
    last_error: { ...error, plan_id: 'second', items: ['profiles/b.yaml'] },
  })
  await expect
    .element(dialog.getByText(m.settings_sync_stale_review()))
    .toBeVisible()
  await expect.element(confirm).toBeDisabled()
  await expect.element(dialog.getByText('profiles/a.yaml')).toBeVisible()
  expect(document.activeElement).toBe(focus)
  await cancel.click()
  await view.getByRole('button', { name: m.settings_sync_review() }).click()
  await expect.element(dialog.getByText('profiles/b.yaml')).toBeVisible()
  await expect.element(confirm).toBeEnabled()
  expect(calls(testRpc, 'sync_now')).toHaveLength(0)
})

test('setup locks the device name and conflict policy while saving', async ({
  onTestFinished,
}) => {
  const saving = Promise.withResolvers<null>()
  const { view, testRpc } = await mount(onTestFinished, {
    get_sync_settings: () => ({
      ...RUNNING,
      settings: { ...RUNNING.settings, enabled: false },
    }),
    configure_sync: () => saving.promise,
    enable_sync: () => FIRST_CYCLE,
  })
  await view.getByRole('button', { name: m.settings_sync_enable() }).click()
  try {
    await expect
      .element(
        view.getByRole('textbox', { name: m.settings_sync_device_name() }),
      )
      .toBeDisabled()
    await expect
      .element(
        view.getByRole('combobox', { name: m.settings_sync_policy_title() }),
      )
      .toBeDisabled()
  } finally {
    saving.resolve(null)
  }
  await expect.poll(() => calls(testRpc, 'enable_sync')).toHaveLength(1)
})

const WITH_REPLICAS: SyncSettingsView = {
  ...RUNNING,
  settings: {
    ...RUNNING.settings,
    replicas: [
      { id: 'mirror', role: 'mirror', provider: WEBDAV, network: 'system' },
      {
        id: 'backup',
        role: 'standby',
        provider: { kind: 'fs', root: '/mnt/backup' },
        network: 'direct',
      },
    ],
  },
}

const MIRROR_FAILED: SyncStatus = {
  ...SYNCED,
  head: {
    device_name: 'desk',
    generation: 8,
    created_at: '2026-12-31T05:00:00Z',
  },
  targets: {
    mirror: {
      head: {
        device_name: 'laptop',
        generation: 7,
        created_at: '2026-12-30T05:00:00Z',
      },
      last_success_at: Math.floor(Date.now() / 1000) - 3600,
      connection_error: { kind: 'unreachable' },
      last_error: { kind: 'unreachable' },
      copied_commit: 'previous',
    },
  },
}

test('a delayed mirror reports its own failure and retries without changing primary status', async ({
  onTestFinished,
}) => {
  const { view, testRpc } = await mount(onTestFinished, {
    get_sync_settings: () => WITH_REPLICAS,
    get_sync_status: () => MIRROR_FAILED,
    mirror_sync_replica: () => null,
  })
  await expect.element(view.getByText(m.settings_sync_primary())).toBeVisible()
  await expect.element(view.getByText(m.settings_sync_mirror())).toBeVisible()
  await expect.element(view.getByText(m.settings_sync_standby())).toBeVisible()
  await expect.element(view.getByText(m.settings_sync_behind())).toBeVisible()
  await expect
    .element(view.getByText(m.settings_sync_error_unreachable()))
    .toBeVisible()
  expect(
    view.container.querySelector('[data-slot="sync-status-section"]')
      ?.textContent,
  ).not.toContain(m.settings_sync_error_unreachable())
  const deviceReads = calls(testRpc, 'list_sync_devices').length
  await view
    .getByRole('button', { name: m.settings_sync_copy_now() })
    .first()
    .click()
  await expect.poll(() => calls(testRpc, 'mirror_sync_replica')).toHaveLength(1)
  expect(calls(testRpc, 'mirror_sync_replica')[0][1]).toMatchObject({
    id: 'mirror',
  })
  expect(calls(testRpc, 'sync_now')).toHaveLength(0)
  await expect
    .element(
      view.getByRole('button', { name: m.settings_sync_copy_now() }).first(),
    )
    .toBeEnabled()
  expect(calls(testRpc, 'list_sync_devices')).toHaveLength(deviceReads)
})

for (const role of ['mirror', 'standby']) {
  test(`adds a ${role} with its own endpoint`, async ({ onTestFinished }) => {
    const { view, testRpc } = await mount(onTestFinished, {
      get_sync_settings: () => RUNNING,
      get_sync_status: () => SYNCED,
      save_sync_replica: () => null,
    })
    await view
      .getByRole('button', { name: m.settings_sync_add_target() })
      .click()
    const dialog = view.getByRole('dialog')
    if (role === 'standby') {
      await dialog
        .getByRole('combobox', { name: m.settings_sync_role() })
        .click()
      await view
        .getByRole('option', { name: m.settings_sync_standby() })
        .click()
    }
    await dialog
      .getByRole('radio', { name: m.settings_sync_provider_fs(), exact: false })
      .click()
    await dialog
      .getByRole('textbox', { name: m.settings_sync_root() })
      .fill('/mnt/backup')
    await dialog.getByRole('button', { name: m.settings_sync_save() }).click()
    await expect.poll(() => calls(testRpc, 'save_sync_replica')).toHaveLength(1)
    expect(calls(testRpc, 'save_sync_replica')[0][1]).toMatchObject({
      id: null,
      role,
      provider: { kind: 'fs', root: '/mnt/backup' },
      secrets: null,
    })
    expect(calls(testRpc, 'configure_sync')).toHaveLength(0)
    await expect.element(dialog).not.toBeInTheDocument()
    await view
      .getByRole('button', { name: m.settings_sync_add_target() })
      .click()
    await expect
      .element(dialog.getByRole('textbox', { name: m.settings_sync_root() }))
      .toHaveValue('')
    await expect
      .element(dialog.getByRole('combobox', { name: m.settings_sync_role() }))
      .toHaveTextContent(m.settings_sync_mirror())
  })
}

test('promotion needs confirmation and refreshes the primary connection', async ({
  onTestFinished,
}) => {
  let viewData = WITH_REPLICAS
  const { view, testRpc } = await mount(onTestFinished, {
    get_sync_settings: () => viewData,
    get_sync_status: () => SYNCED,
    promote_sync_replica: () => {
      viewData = {
        ...RUNNING,
        settings: {
          ...RUNNING.settings,
          provider: { kind: 'fs', root: '/mnt/backup' },
          primary_id: 'backup',
        },
      }
      return null
    },
  })
  const promote = view
    .getByRole('button', { name: m.settings_sync_promote() })
    .last()
  await promote.click()
  await expect
    .element(view.getByRole('dialog').getByText('/mnt/backup'))
    .toBeVisible()
  await view.getByRole('button', { name: m.common_cancel() }).click()
  await expect.element(view.getByRole('dialog')).not.toBeInTheDocument()
  expect(calls(testRpc, 'promote_sync_replica')).toHaveLength(0)
  await promote.click()
  await view
    .getByRole('dialog')
    .getByRole('button', { name: m.settings_sync_promote() })
    .click()
  await expect
    .poll(
      () =>
        view.container.querySelector('[data-slot="sync-storage-provider"]')
          ?.textContent,
    )
    .toContain('/mnt/backup')
  expect(calls(testRpc, 'promote_sync_replica')[0][1]).toMatchObject({
    id: 'backup',
  })
})

test('disabled sync can switch the initial primary and remove a saved replica', async ({
  onTestFinished,
}) => {
  let settings = { ...WITH_REPLICAS.settings, enabled: false }
  const { view, testRpc } = await mount(onTestFinished, {
    get_sync_settings: () => ({ ...WITH_REPLICAS, settings }),
    promote_sync_replica: () => {
      settings = {
        ...settings,
        primary_id: 'backup',
        provider: { kind: 'fs', root: '/mnt/backup' },
        replicas: settings.replicas?.slice(0, 1),
      }
      return null
    },
    remove_sync_replica: () => {
      settings = { ...settings, replicas: [] }
      return null
    },
  })
  const root = view.getByRole('textbox', { name: m.settings_sync_root() })
  await expect.element(root).toHaveValue('/mnt/vault')
  expect(
    view.container.querySelectorAll('[data-slot="sync-unencrypted-notice"]'),
  ).toHaveLength(1)
  expect(
    view.container.querySelector(
      '[data-slot="sync-setup-section"] [data-slot="sync-unencrypted-notice"]',
    ),
  ).not.toBeNull()
  await root.fill('/stale-draft')
  await view
    .getByRole('group', { name: /backup/ })
    .getByRole('button', { name: m.settings_sync_promote() })
    .click()
  await view
    .getByRole('dialog')
    .getByRole('button', { name: m.settings_sync_promote() })
    .click()
  await expect.element(root).toHaveValue('/mnt/backup')
  await view
    .getByRole('button', { name: m.settings_sync_remove_target() })
    .click()
  await view
    .getByRole('dialog')
    .getByRole('button', { name: m.settings_sync_remove_target() })
    .click()
  await expect
    .element(view.getByText(m.settings_sync_mirror()))
    .not.toBeInTheDocument()
  expect(calls(testRpc, 'enable_sync')).toHaveLength(0)
  expect(calls(testRpc, 'list_sync_devices')).toHaveLength(0)
})

test('replica editor rejects credential URLs and hides legacy credentials in labels and confirmations', async ({
  onTestFinished,
}) => {
  const { view, testRpc } = await mount(onTestFinished, {
    get_sync_settings: () => ({
      ...RUNNING,
      settings: {
        ...RUNNING.settings,
        replicas: [
          {
            id: 'mirror',
            role: 'mirror',
            network: 'system',
            provider: {
              ...WEBDAV,
              endpoint: 'https://sentinel@dav.example.com/?signature=sentinel',
            },
          },
        ],
      },
    }),
    get_sync_status: () => SYNCED,
  })
  const row = view.getByRole('group', { name: /dav.example.com/ })
  await expect.element(row).toBeVisible()
  expect(view.container.textContent).not.toContain('sentinel')
  await row.getByRole('button', { name: m.settings_sync_promote() }).click()
  const dialog = view.getByRole('dialog')
  await expect.element(dialog).not.toHaveTextContent('sentinel')
  await dialog.getByRole('button', { name: m.common_cancel() }).click()
  await expect.element(dialog).not.toBeInTheDocument()
  const edit = row.getByRole('button', { name: m.settings_sync_storage_edit() })
  await edit.click()
  const endpoint = dialog.getByRole('textbox', {
    name: m.settings_sync_endpoint(),
  })
  await expect.element(endpoint).toHaveValue('https://dav.example.com/')
  for (const url of [
    'https://sentinel@dav.example.com/',
    'https://dav.example.com/?signature=sentinel',
  ]) {
    await endpoint.fill(url)
    await dialog.getByRole('button', { name: m.settings_sync_save() }).click()
    await expect
      .element(dialog.getByText(m.settings_sync_field_address()))
      .toBeVisible()
  }
  expect(calls(testRpc, 'save_sync_replica')).toHaveLength(0)
  await dialog.getByRole('button', { name: m.common_cancel() }).click()
  await expect.element(edit).toHaveFocus()
  await edit.click()
  await expect.element(endpoint).toHaveValue('https://dav.example.com/')
})

test('a pending manual copy leaves failover available', async ({
  onTestFinished,
}) => {
  const copy = Promise.withResolvers<null>()
  const { view, testRpc } = await mount(onTestFinished, {
    get_sync_settings: () => WITH_REPLICAS,
    get_sync_status: () => SYNCED,
    mirror_sync_replica: () => copy.promise,
    promote_sync_replica: () => null,
  })
  try {
    await view
      .getByRole('button', { name: m.settings_sync_copy_now() })
      .first()
      .click()
    await expect
      .poll(() => calls(testRpc, 'mirror_sync_replica'))
      .toHaveLength(1)
    await view
      .getByRole('button', { name: m.settings_sync_promote() })
      .last()
      .click()
    await view
      .getByRole('dialog')
      .getByRole('button', { name: m.settings_sync_promote() })
      .click()
    await expect
      .poll(() => calls(testRpc, 'promote_sync_replica'))
      .toHaveLength(1)
  } finally {
    copy.resolve(null)
  }
})

test('a redacted primary locks options until repaired but can still be disabled', async ({
  onTestFinished,
}) => {
  let enabled = true
  const { view, testRpc } = await mount(onTestFinished, {
    get_sync_settings: () => ({
      ...RUNNING,
      settings: {
        ...RUNNING.settings,
        provider: WEBDAV,
        enabled,
        primary_requires_repair: true,
      },
    }),
    get_sync_status: () => (enabled ? SYNCED : STATUS),
    disable_sync: () => {
      enabled = false
      return null
    },
  })
  await expect
    .element(view.getByText(m.settings_sync_repair_endpoint()))
    .toBeVisible()
  await expect
    .element(
      view.getByRole('combobox', { name: m.settings_sync_interval_title() }),
    )
    .toBeDisabled()
  await view
    .getByRole('button', { name: m.settings_sync_disable(), exact: false })
    .click()
  await expect
    .element(view.getByRole('button', { name: m.settings_sync_enable() }))
    .toBeDisabled()
  expect(calls(testRpc, 'configure_sync')).toHaveLength(0)
  const address = view.getByLabelText(m.settings_sync_endpoint())
  await expect.element(address).toHaveValue('')
  await address.fill('https://updated.example.org/')
  await expect
    .element(view.getByRole('button', { name: m.settings_sync_enable() }))
    .toBeDisabled()
  await view.getByLabelText(m.settings_sync_password()).fill('replacement')
  await expect
    .element(view.getByRole('button', { name: m.settings_sync_enable() }))
    .toBeEnabled()
})
