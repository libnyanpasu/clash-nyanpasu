import { useState } from 'react'
import { flushSync } from 'react-dom'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { render } from 'vitest-browser-react'
import { page, userEvent } from 'vitest/browser'
import '@/assets/styles/tailwind.css'
import '@nyanpasu/theme/styles/theme.css'
import type { ImportUrlRequest } from '@/components/profile-import/import-url-dialog'
import {
  ImportUrlProvider,
  useImportUrl,
} from '@/components/profile-import/import-url-provider'
import { BlockTaskProvider } from '@/components/providers/block-task-provider'
import { m } from '@/paraglide/messages'
import type { ProfileUrlProbe } from '@nyanpasu/rpc/types'
import { QueryClient } from '@tanstack/react-query'
import { clearMocks, mockIPC } from '@tauri-apps/api/mocks'
import { TestQueryProvider as QueryClientProvider } from './query-provider'

// Generated commands take the desktop IPC path that `mockIPC` serves.
beforeEach(() => vi.stubGlobal('isTauri', true))
afterEach(() => vi.unstubAllGlobals())

type RpcCall = { method: string; params: Record<string, unknown> }

const outcome = (value: unknown) => ({
  status: 'committed',
  value,
  commits: [],
  notifications_pending: false,
})

const LUA = 'function main(config)\n  return config\nend\n'

const luaProbe = {
  classification: {
    suggested: 'lua',
    evidence: [
      { kind: 'lua', signal: 'file_extension' },
      { kind: 'config', signal: 'subscription_quota' },
    ],
  },
  accepted: ['javascript', 'lua'],
  suggested_name: 'rename',
  subscription: { upload: 1, download: 1, total: 4 },
  suggested_update_interval_minutes: 360,
  content: LUA,
} satisfies ProfileUrlProbe

const request = {
  url: 'https://example.com/rename.lua',
  name: null,
  option: null,
} satisfies ImportUrlRequest

const otherRequest = {
  url: 'https://other.example.org/other.lua',
  name: null,
  option: null,
} satisfies ImportUrlRequest

type Reply = unknown | (() => unknown)

/**
 * Probes with `probes` and imports with `imports` in turn; an Error fails and a
 * function supplies the reply, for one a test holds back.
 */
function installRpcMock(
  calls: RpcCall[],
  probes: Reply[],
  imports: Reply[] = [],
) {
  const reply = (value: Reply) => {
    if (value instanceof Error) throw value
    return typeof value === 'function' ? value() : value
  }

  mockIPC((command, args) => {
    expect(command).toBe('call_rpc')
    const call = args as RpcCall
    calls.push(call)

    switch (call.method) {
      case 'probe_profile_url':
        return reply(probes.shift())
      case 'import_profile':
      case 'create_profile':
        return reply(imports.shift() ?? outcome('profile-1'))
      default:
        throw new Error(`Unexpected RPC: ${call.method}`)
    }
  })
}

let importUrl: ReturnType<typeof useImportUrl>

function Importer() {
  importUrl = useImportUrl()
  const [result, setResult] = useState<string>('pending')

  return (
    <button
      type="button"
      onClick={async () => setResult(String(await importUrl(request)))}
    >
      {`open ${result}`}
    </button>
  )
}

async function mount(onTestFinished: (fn: () => Promise<void>) => void) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  const view = await render(
    <QueryClientProvider client={queryClient}>
      <BlockTaskProvider>
        <ImportUrlProvider>
          <Importer />
        </ImportUrlProvider>
      </BlockTaskProvider>
    </QueryClientProvider>,
  )

  onTestFinished(async () => {
    await view.unmount()
    queryClient.clear()
    clearMocks()
  })

  await view.getByRole('button', { name: 'open pending' }).click()
  return view
}

type View = Awaited<ReturnType<typeof mount>>

const button = (view: View, name: string) =>
  view.getByRole('button', { name, exact: true })

const confirm = (view: View) => button(view, m.profile_import_url_confirm())

const nameInput = (view: View) =>
  view.getByRole('textbox', { name: m.profile_form_name_label() })

const linkInput = (view: View) =>
  view.getByRole('textbox', { name: m.profile_import_url_link_label() })

const kindSelect = (view: View) =>
  view.getByRole('combobox', { name: m.profile_import_url_kind_label() })

const methods = (calls: RpcCall[]) => calls.map((call) => call.method)

test('the suggested kind is preselected, with its reasons, and only accepted kinds are offered', async ({
  onTestFinished,
}) => {
  const calls: RpcCall[] = []
  installRpcMock(calls, [luaProbe])
  const view = await mount(onTestFinished)

  await expect.element(kindSelect(view)).toHaveTextContent('Lua')
  // Only the reasons for the suggested kind are listed.
  await expect
    .element(
      view.getByText(
        m.profile_import_url_detected_by({
          reasons: m.profile_import_url_signal_file_extension(),
        }),
        { exact: true },
      ),
    )
    .toBeVisible()
  await expect
    .element(view.getByText('example.com', { exact: true }))
    .toHaveAttribute('title', request.url)
  await expect.element(nameInput(view)).toHaveValue('rename')
  await expect
    .element(
      view.getByText(m.profile_import_url_update_interval({ minutes: 360 })),
    )
    .toBeVisible()

  await kindSelect(view).click()
  await expect
    .element(
      view.getByRole('option', { name: m.profile_import_url_kind_config() }),
    )
    .toHaveAttribute('aria-disabled', 'true')
  await expect
    .element(
      view.getByRole('option', { name: m.profile_import_url_kind_overlay() }),
    )
    .toHaveAttribute('aria-disabled', 'true')
  await view.getByRole('option', { name: 'Lua' }).click()

  await confirm(view).click()

  await expect.element(button(view, 'open profile-1')).toBeVisible()
  expect(calls).toEqual([
    {
      method: 'probe_profile_url',
      params: { url: request.url, option: null },
    },
    {
      method: 'import_profile',
      params: {
        url: request.url,
        name: null,
        option: null,
        transform: { type: 'script', runtime: 'lua' },
        folder: null,
      },
    },
  ])
})

test('a local import creates the downloaded content without downloading again', async ({
  onTestFinished,
}) => {
  const calls: RpcCall[] = []
  installRpcMock(calls, [luaProbe])
  const view = await mount(onTestFinished)

  await view
    .getByRole('switch', { name: m.profile_import_url_follow_label() })
    .click()
  await expect
    .element(view.getByText(m.profile_import_url_mode_local_hint()))
    .toBeVisible()
  await confirm(view).click()

  await expect.element(button(view, 'open profile-1')).toBeVisible()
  expect(methods(calls)).toEqual(['probe_profile_url', 'create_profile'])
  expect(calls[1].params).toEqual({
    request: {
      metadata: { name: 'rename', desc: null },
      definition: {
        type: 'transform',
        transform: {
          type: 'script',
          runtime: 'lua',
          source: {
            type: 'local',
            binding: { type: 'managed', file: 'pending.yaml' },
          },
        },
      },
      folder: null,
    },
    fileData: LUA,
  })
})

test('a name the user changes is pinned on a remote import', async ({
  onTestFinished,
}) => {
  const calls: RpcCall[] = []
  installRpcMock(calls, [luaProbe])
  const view = await mount(onTestFinished)

  await nameInput(view).fill('My rename')
  await confirm(view).click()

  await expect.element(button(view, 'open profile-1')).toBeVisible()
  expect(calls.at(-1)?.params.name).toBe('My rename')
})

test('without a suggestion the user picks a kind before importing', async ({
  onTestFinished,
}) => {
  const calls: RpcCall[] = []
  installRpcMock(calls, [
    { ...luaProbe, classification: { suggested: null, evidence: [] } },
  ])
  const view = await mount(onTestFinished)

  await expect
    .element(view.getByText(m.profile_import_url_no_suggestion()))
    .toBeVisible()
  await expect.element(confirm(view)).toBeDisabled()
  await expect
    .element(kindSelect(view))
    .toHaveTextContent(m.profile_import_url_kind_placeholder())

  await kindSelect(view).click()
  await view.getByRole('option', { name: 'JavaScript' }).click()
  await confirm(view).click()

  await expect.element(button(view, 'open profile-1')).toBeVisible()
  expect(calls.at(-1)?.params.transform).toEqual({
    type: 'script',
    runtime: 'javascript',
  })
})

test('a failed download can be retried', async ({ onTestFinished }) => {
  const calls: RpcCall[] = []
  installRpcMock(calls, [new Error('connection refused'), luaProbe])
  const view = await mount(onTestFinished)

  await expect.element(view.getByText('connection refused')).toBeVisible()
  await button(view, m.profile_import_url_retry()).click()

  await expect.element(kindSelect(view)).toHaveTextContent('Lua')
  expect(methods(calls)).toEqual(['probe_profile_url', 'probe_profile_url'])
})

test('content no kind accepts is reported, without an import', async ({
  onTestFinished,
}) => {
  installRpcMock([], [{ ...luaProbe, accepted: [] }])
  const view = await mount(onTestFinished)

  await expect
    .element(view.getByText(m.profile_import_url_unsupported_hint()))
    .toBeVisible()
  await expect.element(confirm(view)).not.toBeInTheDocument()
})

test('a link edited after a failure is the one downloaded and imported', async ({
  onTestFinished,
}) => {
  const calls: RpcCall[] = []
  installRpcMock(calls, [new Error('not found'), luaProbe])
  const view = await mount(onTestFinished)

  await button(view, m.profile_import_url_edit()).click()
  await expect.element(linkInput(view)).toHaveValue(request.url)

  await linkInput(view).fill('not a link')
  await expect
    .element(button(view, m.profile_import_url_download()))
    .toBeDisabled()
  await expect.element(view.getByRole('alert')).toBeVisible()

  await linkInput(view).fill(otherRequest.url)
  await userEvent.keyboard('{Enter}')
  await confirm(view).click()

  await expect.element(button(view, 'open profile-1')).toBeVisible()
  expect(calls.map((call) => call.params.url)).toEqual([
    request.url,
    otherRequest.url,
    otherRequest.url,
  ])
})

test('retrying through the system proxy downloads and imports with it', async ({
  onTestFinished,
}) => {
  const calls: RpcCall[] = []
  installRpcMock(calls, [new Error('timed out'), luaProbe])
  const view = await mount(onTestFinished)

  await button(view, m.profile_import_url_retry_with_system_proxy()).click()
  await confirm(view).click()

  await expect.element(button(view, 'open profile-1')).toBeVisible()
  const option = { with_proxy: true, self_proxy: false }
  expect(calls.map((call) => call.params.option)).toEqual([
    null,
    option,
    option,
  ])
})

test('a failed import keeps the choices and can be tried again', async ({
  onTestFinished,
}) => {
  const calls: RpcCall[] = []
  installRpcMock(calls, [luaProbe], [new Error('disk full')])
  const view = await mount(onTestFinished)

  await nameInput(view).fill('My rename')
  await confirm(view).click()

  await expect.element(view.getByRole('alert')).toBeVisible()
  await expect.element(nameInput(view)).toHaveValue('My rename')

  await confirm(view).click()

  await expect.element(button(view, 'open profile-1')).toBeVisible()
  expect(methods(calls)).toEqual([
    'probe_profile_url',
    'import_profile',
    'import_profile',
  ])
  expect(calls.at(-1)?.params.name).toBe('My rename')
})

test('a request arriving during an import waits for its turn', async ({
  onTestFinished,
}) => {
  const calls: RpcCall[] = []
  const held = Promise.withResolvers<unknown>()
  installRpcMock(
    calls,
    [luaProbe, { ...luaProbe, suggested_name: 'other' }],
    [() => held.promise, outcome('profile-2')],
  )
  const view = await mount(onTestFinished)

  await confirm(view).click()
  await expect.poll(() => methods(calls)).toContain('import_profile')

  const second = vi.fn()
  // Committed at once, so a request that took the dialog over would show here.
  flushSync(() => {
    importUrl(otherRequest).then(second)
  })

  expect(methods(calls)).toEqual(['probe_profile_url', 'import_profile'])
  await expect.element(nameInput(view)).toHaveValue('rename')
  await expect.element(button(view, m.common_cancel())).toBeDisabled()

  held.resolve(outcome('profile-1'))

  await expect.element(nameInput(view)).toHaveValue('other')
  // The first button is behind the open dialog's modality.
  await expect.element(view.getByText('open profile-1')).toBeInTheDocument()
  expect(second).not.toHaveBeenCalled()

  await confirm(view).click()

  await expect.poll(() => second.mock.calls).toEqual([['profile-2']])
  expect(calls.at(-1)?.params.url).toBe(otherRequest.url)
})

test('cancelling resolves without importing', async ({ onTestFinished }) => {
  const calls: RpcCall[] = []
  installRpcMock(calls, [luaProbe])
  const view = await mount(onTestFinished)

  await expect.element(confirm(view)).toBeVisible()
  await button(view, m.common_cancel()).click()

  await expect.element(button(view, 'open null')).toBeVisible()
  expect(methods(calls)).toEqual(['probe_profile_url'])
})

test('a short window does not squash the link field', async ({
  onTestFinished,
}) => {
  installRpcMock([], [luaProbe])
  await page.viewport(900, 500)
  onTestFinished(() => page.viewport(414, 896))
  const view = await mount(onTestFinished)

  await button(view, m.profile_import_url_edit()).click()

  const fieldHeight = () =>
    linkInput(view).element().closest<HTMLElement>('[data-slot="input"]')!
      .offsetHeight

  await expect.poll(fieldHeight).toBeGreaterThanOrEqual(64)

  // Short enough that the dialog body has to scroll.
  await page.viewport(900, 180)
  await expect.poll(fieldHeight).toBeGreaterThanOrEqual(64)
})
