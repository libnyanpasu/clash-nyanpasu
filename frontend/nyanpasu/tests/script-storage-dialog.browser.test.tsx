import { expect, test } from 'vitest'
import '@nyanpasu/theme/styles/fonts.css'
import '@nyanpasu/theme/styles/theme.css'
import '@/assets/styles/tailwind.css'
import { render } from 'vitest-browser-react'
import { page } from 'vitest/browser'
import { Button } from '@nyanpasu/ui/button'
import { Dialog, DialogTrigger } from '@nyanpasu/ui/dialog'
import { TooltipProvider } from '@nyanpasu/ui/tooltip'
import type { HeldPermissions } from '@/components/auth/capabilities'
import { ScriptStorageDialogContent } from '@/pages/(main)/main/profiles/_modules/script-storage-dialog'
import { m } from '@/paraglide/messages'
import type {
  ProfileItem_Serialize,
  RpcDescribeResponse,
  ScriptStorageEntry,
  ScriptStorageList,
  ScriptStorageScope,
  ScriptStorageUsage,
} from '@nyanpasu/rpc/types'
import { QueryClient } from '@tanstack/react-query'
import { createTestRpc } from '../../query/tests/rpc-test-utils'
import { DEFAULT_TEST_CAPABILITIES, TestQueryProvider } from './query-provider'

const scriptProfile: ProfileItem_Serialize = {
  uid: 'script_fix',
  name: 'Geo Routing Script',
  type: 'transform',
  transform: {
    type: 'script',
    runtime: 'javascript',
    source: {
      type: 'local',
      binding: { type: 'managed', file: 'script_fix.js' },
    },
  },
}

const configProfile: ProfileItem_Serialize = {
  uid: 'cfg_main',
  name: 'Main Subscription',
  type: 'config',
  config: {
    type: 'file',
    transforms: ['script_fix'],
    source: {
      type: 'local',
      binding: { type: 'managed', file: 'cfg_main.yaml' },
    },
  },
}

function makeUsage(entries: ScriptStorageEntry[]): ScriptStorageUsage {
  const usedBytes = entries.reduce((sum, item) => sum + item.size_bytes, 0)
  return {
    key_count: entries.length,
    max_keys: 256,
    used_bytes: usedBytes,
    max_bytes: 1024 * 1024,
    global_used_bytes: usedBytes,
    max_global_bytes: 16 * 1024 * 1024,
  }
}

function capabilitiesFor(permissions: HeldPermissions): RpcDescribeResponse {
  return {
    ...DEFAULT_TEST_CAPABILITIES,
    transport: 'http',
    principal: { kind: 'token', id: 'tok_1', name: 'viewer' },
    role: null,
    permissions,
  }
}

function createStorageRpc(initialEntries: ScriptStorageEntry[]) {
  const entries = [...initialEntries]

  const scopeMatches = (
    entryScope: ScriptStorageScope,
    filter: ScriptStorageScope | null,
  ) => {
    if (!filter) return true
    if (filter.kind === 'script') return entryScope.kind === 'script'
    return (
      entryScope.kind === 'profile' &&
      entryScope.target_profile_id === filter.target_profile_id
    )
  }

  return createTestRpc({
    get_all_storage_items: () => [],
    list_script_storage_items: (params) => {
      const filter = (params?.scope ?? null) as ScriptStorageScope | null
      return {
        items: entries.filter((item) => scopeMatches(item.scope, filter)),
        usage: makeUsage(entries),
      } satisfies ScriptStorageList
    },
    set_script_storage_item: (params) => {
      const scope = ((params?.scope as ScriptStorageScope | null) ?? {
        kind: 'script',
      }) satisfies ScriptStorageScope
      const key = String(params?.key)
      const value = params?.value as ScriptStorageEntry['value']
      const size_bytes = new TextEncoder().encode(
        JSON.stringify(value),
      ).byteLength
      const idx = entries.findIndex(
        (item) => item.key === key && scopeMatches(item.scope, scope),
      )
      const next: ScriptStorageEntry = { scope, key, value, size_bytes }
      if (idx >= 0) {
        entries[idx] = next
      } else {
        entries.push(next)
      }
      return makeUsage(entries)
    },
    delete_script_storage_item: (params) => {
      const scope = ((params?.scope as ScriptStorageScope | null) ?? {
        kind: 'script',
      }) satisfies ScriptStorageScope
      const key = String(params?.key)
      const idx = entries.findIndex(
        (item) => item.key === key && scopeMatches(item.scope, scope),
      )
      if (idx >= 0) {
        entries.splice(idx, 1)
      }
      return makeUsage(entries)
    },
    clear_script_storage: (params) => {
      const scope = (params?.scope ?? null) as ScriptStorageScope | null
      for (let i = entries.length - 1; i >= 0; i -= 1) {
        if (scopeMatches(entries[i]!.scope, scope)) {
          entries.splice(i, 1)
        }
      }
      return makeUsage(entries)
    },
  })
}

test('without profile:read the dialog shows RestrictedContent and never queries list_script_storage_items', async ({
  onTestFinished,
}) => {
  const testRpc = createStorageRpc([
    {
      scope: { kind: 'script' },
      key: 'secret_token',
      value: 'hidden',
      size_bytes: 8,
    },
  ])
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })

  const view = await render(
    <TestQueryProvider
      client={client}
      rpc={testRpc.rpc}
      capabilities={capabilitiesFor({ proxy: 'read' })}
    >
      <TooltipProvider>
        <Dialog defaultOpen>
          <DialogTrigger asChild>
            <Button>Open</Button>
          </DialogTrigger>

          <ScriptStorageDialogContent
            profile={scriptProfile}
            profiles={[configProfile, scriptProfile]}
          />
        </Dialog>
      </TooltipProvider>
    </TestQueryProvider>,
  )
  onTestFinished(async () => {
    await view.unmount()
    testRpc.rpc.dispose()
    client.clear()
  })

  await expect.element(page.getByText(m.auth_restricted_title())).toBeVisible()
  expect(
    testRpc.invoke.mock.calls.some(
      ([method]) => method === 'list_script_storage_items',
    ),
  ).toBe(false)
})

test('with profile:read only the dialog displays entries in read-only mode with disabled write actions', async ({
  onTestFinished,
}) => {
  const testRpc = createStorageRpc([
    {
      scope: { kind: 'script' },
      key: 'region_hint',
      value: 'hk',
      size_bytes: 4,
    },
  ])
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })

  const view = await render(
    <TestQueryProvider
      client={client}
      rpc={testRpc.rpc}
      capabilities={capabilitiesFor({ profile: 'read' })}
    >
      <TooltipProvider>
        <Dialog defaultOpen>
          <DialogTrigger asChild>
            <Button>Open</Button>
          </DialogTrigger>

          <ScriptStorageDialogContent
            profile={scriptProfile}
            profiles={[configProfile, scriptProfile]}
          />
        </Dialog>
      </TooltipProvider>
    </TestQueryProvider>,
  )
  onTestFinished(async () => {
    await view.unmount()
    testRpc.rpc.dispose()
    client.clear()
  })

  await expect.element(page.getByText('region_hint')).toBeVisible()
  await expect.element(page.getByText(m.auth_read_only_banner())).toBeVisible()
  await expect
    .element(
      page.getByRole('button', { name: m.profile_script_storage_add_action() }),
    )
    .toBeDisabled()
  await expect
    .element(
      page.getByRole('button', {
        name: m.profile_script_storage_delete_entry({ key: 'region_hint' }),
      }),
    )
    .toBeDisabled()
})

test('supports switching scopes, adding and editing JSON entries, deleting items, and secondary-confirmed clearing', async ({
  onTestFinished,
}) => {
  const testRpc = createStorageRpc([
    {
      scope: { kind: 'script' },
      key: 'script_flag',
      value: true,
      size_bytes: 4,
    },
    {
      scope: { kind: 'profile', target_profile_id: 'cfg_main' },
      key: 'profile_override',
      value: { retries: 2 },
      size_bytes: 15,
    },
  ])
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })

  const view = await render(
    <TestQueryProvider client={client} rpc={testRpc.rpc}>
      <TooltipProvider>
        <Dialog>
          <DialogTrigger asChild>
            <Button>Open Storage</Button>
          </DialogTrigger>

          <ScriptStorageDialogContent
            profile={scriptProfile}
            profiles={[configProfile, scriptProfile]}
          />
        </Dialog>
      </TooltipProvider>
    </TestQueryProvider>,
  )
  onTestFinished(async () => {
    await view.unmount()
    testRpc.rpc.dispose()
    client.clear()
  })

  // Closed dialog does not query list_script_storage_items eagerly.
  expect(
    testRpc.invoke.mock.calls.some(
      ([method]) => method === 'list_script_storage_items',
    ),
  ).toBe(false)

  await page.getByRole('button', { name: 'Open Storage' }).click()
  await expect.element(page.getByText('script_flag')).toBeVisible()
  await expect
    .poll(
      () =>
        document.querySelector('[data-slot="script-storage-quota-keys-value"]')
          ?.textContent,
    )
    .toBe('2 / 256')

  // Validate invalid JSON inline before calling RPC.
  const keyInput = document.querySelector<HTMLInputElement>(
    '[data-slot="script-storage-key-input"]',
  )!
  const valueInput = document.querySelector<HTMLTextAreaElement>(
    '[data-slot="script-storage-value-input"]',
  )!
  await page.elementLocator(keyInput).fill('next_key')
  await page.elementLocator(valueInput).fill('{broken')
  await page
    .getByRole('button', { name: m.profile_script_storage_add_action() })
    .click()
  await expect
    .element(page.getByText(m.profile_script_storage_error_value_invalid()))
    .toBeVisible()

  // Fix JSON and save entry into script scope.
  await page.elementLocator(valueInput).fill('{"mode":"fast"}')
  await page
    .getByRole('button', { name: m.profile_script_storage_add_action() })
    .click()
  await expect.element(page.getByText('next_key')).toBeVisible()

  // Delete single entry.
  await page
    .getByRole('button', {
      name: m.profile_script_storage_delete_entry({ key: 'script_flag' }),
    })
    .click()
  await expect
    .poll(() => document.querySelector('[data-storage-key="script_flag"]'))
    .toBeNull()

  // Switch to profile scope and inspect profile_override for cfg_main.
  await page
    .getByRole('radio', { name: m.profile_script_storage_scope_profile() })
    .click()
  await expect.element(page.getByText('profile_override')).toBeVisible()

  // Clear profile scope via secondary AlertDialog confirmation.
  await page
    .getByRole('button', { name: m.profile_script_storage_clear_action() })
    .click()
  await expect
    .element(page.getByText(m.profile_script_storage_clear_confirm_title()))
    .toBeVisible()
  await page
    .getByRole('button', {
      name: m.profile_script_storage_clear_confirm_action(),
      exact: true,
    })
    .click()
  await expect
    .element(page.getByText(m.profile_script_storage_empty()))
    .toBeVisible()
})
