// Without the stylesheet a button's loading overlay is not absolutely
// positioned, so its exit animation keeps the footer taller and then collapses
// it under the pointer, and a Cancel click lands on the page instead.
import '@/assets/styles/tailwind.css'
import '@nyanpasu/theme/styles/theme.css'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { render } from 'vitest-browser-react'
import { page, userEvent } from 'vitest/browser'
import { ToastProvider } from '@nyanpasu/ui/toast'
import { ImportUrlProvider } from '@/components/profile-import/import-url-provider'
import { BlockTaskProvider } from '@/components/providers/block-task-provider'
import ImportButton from '@/pages/(main)/main/profiles/_modules/import-button'
import ProfileQuickImport from '@/pages/(main)/main/profiles/_modules/profile-quick-import'
import SubscriptionUrlEditor from '@/pages/(main)/main/profiles/$type/detail/_modules/subscription-url-editor'
import { m } from '@/paraglide/messages'
import type { ProfileItem_Serialize } from '@nyanpasu/rpc/types'
import { QueryClient } from '@tanstack/react-query'
import { clearMocks, mockIPC } from '@tauri-apps/api/mocks'
import { TestQueryProvider as QueryClientProvider } from './query-provider'

// Generated commands take the desktop IPC path that `mockIPC` serves.
beforeEach(() => vi.stubGlobal('isTauri', true))
afterEach(() => vi.unstubAllGlobals())

const notifications = vi.hoisted(() => ({ message: vi.fn() }))
vi.mock('@/utils/notification', () => notifications)

type RpcCall = { method: string; params: Record<string, unknown> }

const outcome = (value: unknown) => ({
  status: 'committed',
  value,
  commits: [],
  notifications_pending: false,
})

const loopbackUrls = [
  'http://127.0.0.1:9090/subscription?token=abc%2F123',
  'https://[::1]:9443/profile?token=abc%2F123',
  'http://localhost:9090/profile?token=abc%2F123',
]

const profile = {
  uid: 'profile-1',
  name: 'Local subscription',
  type: 'config',
  config: {
    type: 'file',
    transforms: [],
    source: {
      type: 'remote',
      file: 'profile.yaml',
      url: 'https://example.com/subscription?token=old',
      option: {
        user_agent: null,
        with_proxy: false,
        self_proxy: false,
        update_interval_minutes: 0,
      },
    },
  },
} satisfies ProfileItem_Serialize

function installRpcMock(calls: RpcCall[]) {
  mockIPC((command, args) => {
    expect(command).toBe('call_rpc')
    const call = args as RpcCall
    calls.push(call)

    switch (call.method) {
      case 'probe_profile_url':
        return {
          classification: { suggested: 'config', evidence: [] },
          accepted: ['config', 'overlay', 'javascript', 'lua'],
          suggested_name: 'profile',
          subscription: {},
          suggested_update_interval_minutes: null,
          content: 'proxies: []\n',
        }
      case 'import_profile':
        return outcome('profile-1')
      case 'replace_profile_definition':
      case 'update_profile':
        return outcome(null)
      default:
        throw new Error(`Unexpected RPC: ${call.method}`)
    }
  })
}

async function mount(
  element: ReactNode,
  onTestFinished: (fn: () => void | Promise<void>) => void,
) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  const view = await render(
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <BlockTaskProvider>
          <ImportUrlProvider>{element}</ImportUrlProvider>
        </BlockTaskProvider>
      </ToastProvider>
    </QueryClientProvider>,
  )

  onTestFinished(async () => {
    await view.unmount()
    queryClient.clear()
    clearMocks()
    notifications.message.mockReset()
  })

  return view
}

/** Imports what the dialog suggests, as a remote subscription. */
async function confirmImport(view: Awaited<ReturnType<typeof render>>) {
  const confirmButton = view.getByRole('button', {
    name: m.profile_import_url_confirm(),
  })
  await confirmButton.click()
  await expect.element(confirmButton).not.toBeInTheDocument()
}

test('quick import submits legal loopback URLs unchanged and rejects invalid schemes', async ({
  onTestFinished,
}) => {
  const calls: RpcCall[] = []
  installRpcMock(calls)
  const view = await mount(<ProfileQuickImport />, onTestFinished)
  const input = view.getByPlaceholder(m.profile_quick_import_placeholder())

  for (const url of loopbackUrls) {
    await input.fill(url)
    await view.getByRole('button').nth(1).click()
    await confirmImport(view)
    await expect
      .poll(() => calls.length)
      .toBe(2 * (loopbackUrls.indexOf(url) + 1))
    expect(calls.slice(-2)).toEqual([
      { method: 'probe_profile_url', params: { url, option: null } },
      {
        method: 'import_profile',
        params: {
          url,
          name: null,
          option: null,
          transform: null,
          folder: null,
        },
      },
    ])
  }

  notifications.message.mockClear()
  await input.fill('ftp://127.0.0.1:9090/profile')
  await view.getByRole('button').nth(1).click()
  await expect.poll(() => notifications.message.mock.calls.length).toBe(1)
  expect(calls).toHaveLength(2 * loopbackUrls.length)
})

test('the Remote entry imports with the advanced options and Back keeps them', async ({
  onTestFinished,
}) => {
  const calls: RpcCall[] = []
  installRpcMock(calls)
  const view = await mount(
    <ImportButton kind="file" folder="folder-1" />,
    onTestFinished,
  )

  await view.getByRole('button', { name: m.profile_import_title() }).click()
  await page.getByRole('menuitem', { name: m.profile_source_remote() }).click()

  const link = page.getByRole('textbox', {
    name: m.profile_import_url_link_label(),
  })
  const download = page.getByRole('button', {
    name: m.profile_import_url_download(),
  })
  // Nothing is downloaded, or reported as wrong, before a link is typed.
  await expect.element(download).toBeDisabled()
  expect(page.getByText('Invalid URL').query()).toBeNull()
  await link.fill('127.0.0.1:9090/profile')
  await expect.element(page.getByText('Invalid URL')).toBeVisible()
  const probes = () =>
    calls.filter((call) => call.method === 'probe_profile_url')
  expect(probes()).toHaveLength(0)

  await link.fill(loopbackUrls[0])
  await page.getByText(m.profile_import_url_advanced_label()).click()
  const userAgent = page.getByRole('textbox', {
    name: m.profile_form_option_user_agent_label(),
  })
  await userAgent.fill('clash.meta')
  await page
    .getByRole('textbox', {
      name: m.profile_form_option_update_interval_label(),
    })
    .fill('90')
  await page.getByRole('switch').nth(0).click()
  await download.click()

  await page.getByRole('button', { name: m.profile_back() }).click()
  await expect.element(link).toHaveValue(loopbackUrls[0])
  await page.getByText(m.profile_import_url_advanced_label()).click()
  await expect.element(userAgent).toHaveValue('clash.meta')
  await download.click()
  await confirmImport(view)

  const option = {
    user_agent: 'clash.meta',
    with_proxy: true,
    self_proxy: false,
    update_interval_minutes: 90,
  }
  await expect
    .poll(() => calls.at(-1))
    .toEqual({
      method: 'import_profile',
      params: {
        url: loopbackUrls[0],
        name: null,
        option,
        transform: null,
        folder: 'folder-1',
      },
    })
  expect(probes()[0]).toEqual({
    method: 'probe_profile_url',
    params: { url: loopbackUrls[0], option },
  })
})

test('subscription URL editor sends the typed URL in one replace RPC', async ({
  onTestFinished,
}) => {
  const calls: RpcCall[] = []
  installRpcMock(calls)
  const view = await mount(
    <SubscriptionUrlEditor profile={profile}>
      <span>Edit subscription</span>
    </SubscriptionUrlEditor>,
    onTestFinished,
  )

  await view.getByRole('button', { name: 'Edit subscription' }).click()
  const input = view.getByRole('textbox').first()
  await input.fill(loopbackUrls[1])
  await view
    .getByRole('button', { name: m.profile_subscription_url_save() })
    .click()

  await expect.element(view.getByRole('dialog')).not.toBeInTheDocument()
  expect(calls).toHaveLength(1)
  expect(calls[0]).toEqual({
    method: 'replace_profile_definition',
    params: {
      uid: 'profile-1',
      definition: {
        type: 'config',
        config: {
          type: 'file',
          transforms: [],
          source: {
            ...profile.config.source,
            url: loopbackUrls[1],
          },
        },
      },
    },
  })
})

test('subscription URL editor blocks invalid URLs and resets unsaved input on reopen', async ({
  onTestFinished,
}) => {
  const calls: RpcCall[] = []
  installRpcMock(calls)
  const view = await mount(
    <SubscriptionUrlEditor profile={profile}>
      <span>Edit subscription</span>
    </SubscriptionUrlEditor>,
    onTestFinished,
  )

  await view.getByRole('button', { name: 'Edit subscription' }).click()
  const input = view.getByRole('textbox').first()
  await input.fill('ftp://127.0.0.1:9090/profile')
  await view
    .getByRole('button', { name: m.profile_subscription_url_save() })
    .click()
  await expect.element(view.getByText('Invalid URL')).toBeVisible()
  await expect.element(input).toHaveValue('ftp://127.0.0.1:9090/profile')
  expect(calls).toHaveLength(0)

  await view.getByRole('button', { name: m.common_cancel() }).click()
  await view.getByRole('button', { name: 'Edit subscription' }).click()
  await expect
    .element(view.getByRole('textbox').first())
    .toHaveValue(profile.config.source.url)
})

test('a pending subscription save cannot be dismissed before it finishes', async ({
  onTestFinished,
}) => {
  let finish!: () => void
  const saving = new Promise<void>((resolve) => {
    finish = resolve
  })
  const calls: string[] = []
  mockIPC(
    async (command, args) => {
      expect(command).toBe('call_rpc')
      const call = args as RpcCall
      calls.push(call.method)
      if (call.method === 'replace_profile_definition') {
        await saving
        return outcome(null)
      }
      throw new Error(`Unexpected RPC: ${call.method}`)
    },
    { shouldMockEvents: true },
  )
  onTestFinished(() => finish())
  const view = await mount(
    <SubscriptionUrlEditor profile={profile} asChild>
      <button>edit subscription</button>
    </SubscriptionUrlEditor>,
    onTestFinished,
  )
  await view.getByRole('button', { name: 'edit subscription' }).click()
  await view.getByRole('textbox').fill(loopbackUrls[0])
  await view
    .getByRole('button', { name: m.profile_subscription_url_save() })
    .click()
  await expect.poll(() => calls).toContain('replace_profile_definition')
  await expect
    .element(view.getByRole('button', { name: m.common_cancel() }))
    .toBeDisabled()
  await userEvent.keyboard('{Escape}')
  await expect.element(view.getByRole('dialog')).toBeInTheDocument()
  finish()
  await expect.element(view.getByRole('dialog')).not.toBeInTheDocument()
  expect(calls).toEqual(['replace_profile_definition'])
})

test('a link that cannot be downloaded stays in the dialog to retry', async ({
  onTestFinished,
}) => {
  // The envelope a refusal from the backend arrives in.
  const refusal = {
    kind: 'application_error',
    message: 'connection timed out',
  }
  const calls: string[] = []
  mockIPC(
    (command, args) => {
      expect(command).toBe('call_rpc')
      const call = args as RpcCall
      calls.push(call.method)
      if (calls.length === 1) {
        return Promise.reject(refusal)
      }
      return outcome(null)
    },
    { shouldMockEvents: true },
  )
  const view = await mount(
    <SubscriptionUrlEditor profile={profile} asChild>
      <button>edit subscription</button>
    </SubscriptionUrlEditor>,
    onTestFinished,
  )
  await view.getByRole('button', { name: 'edit subscription' }).click()
  await view.getByRole('textbox').fill(loopbackUrls[0])
  await view
    .getByRole('button', { name: m.profile_subscription_url_save() })
    .click()

  const alert = view.getByRole('alert')
  await expect.element(view.getByText('connection timed out')).toBeVisible()
  await expect
    .element(view.getByText(m.profile_subscription_url_unchanged()))
    .toBeVisible()
  await expect.element(alert).toBeVisible()
  await expect.element(view.getByRole('textbox')).toHaveValue(loopbackUrls[0])
  await expect
    .element(view.getByRole('button', { name: m.common_cancel() }))
    .not.toBeDisabled()

  await view.getByRole('button', { name: m.profile_import_url_retry() }).click()
  await expect.element(view.getByRole('dialog')).not.toBeInTheDocument()
  expect(calls).toEqual([
    'replace_profile_definition',
    'replace_profile_definition',
  ])
})
