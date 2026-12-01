import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { render } from 'vitest-browser-react'
import { page } from 'vitest/browser'
import { Modal } from '@nyanpasu/ui/modal'
import { ImportUrlProvider } from '@/components/profile-import/import-url-provider'
import { BlockTaskProvider } from '@/components/providers/block-task-provider'
import { ProfileType } from '@/pages/(main)/main/profiles/_modules/consts'
import CreateProfileModal from '@/pages/(main)/main/profiles/_modules/create-profile-modal'
import { createDomainRouteScript } from '@/pages/(main)/main/profiles/_modules/domain-route-script'
import { m } from '@/paraglide/messages'
import { ProfileTemplate } from '@nyanpasu/query'
import { QueryClient } from '@tanstack/react-query'
import { clearMocks, mockIPC } from '@tauri-apps/api/mocks'
import { TestQueryProvider } from './query-provider'

beforeEach(() => vi.stubGlobal('isTauri', true))
afterEach(() => vi.unstubAllGlobals())

const entry = 'Fixture entry'
const exit = 'Fixture exit'
const domains = [
  'selected.route.test',
  'local.route.test',
  'blocked.route.test',
  'other.route.test',
].join('\n')

async function mount(onTestFinished: (fn: () => Promise<void>) => void) {
  const calls: { method: string; params: Record<string, unknown> }[] = []
  mockIPC(
    (command, args) => {
      expect(command).toBe('call_rpc')
      const call = args as (typeof calls)[number]
      calls.push(call)
      if (call.method !== 'create_profile') {
        throw new Error(`Unexpected RPC: ${call.method}`)
      }
      return {
        status: 'committed',
        value: 'new-transform',
        commits: [],
        notifications_pending: false,
      }
    },
    { shouldMockEvents: true },
  )
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  const view = await render(
    <TestQueryProvider client={client}>
      <BlockTaskProvider>
        <ImportUrlProvider>
          <Modal open>
            <CreateProfileModal kind={ProfileType.JavaScript} source="local" />
          </Modal>
        </ImportUrlProvider>
      </BlockTaskProvider>
    </TestQueryProvider>,
  )
  onTestFinished(async () => {
    await view.unmount()
    client.clear()
    clearMocks()
  })

  const preset = view.getByRole('switch', {
    name: m.profile_domain_route_template(),
  })
  const submit = view.getByRole('button', { name: m.common_submit() })
  return { view, calls, preset, submit }
}

test('validates a route and saves only an unattached local transform', async ({
  onTestFinished,
}) => {
  const { view, calls, preset, submit } = await mount(onTestFinished)
  await expect.element(preset).not.toBeChecked()
  await preset.click()
  await submit.click()
  await expect
    .element(view.getByText(m.profile_domain_route_nodes_error()))
    .toBeVisible()
  expect(calls).toHaveLength(0)

  await view
    .getByRole('textbox', { name: m.profile_domain_route_entry() })
    .fill(entry)
  await view
    .getByRole('textbox', { name: m.profile_domain_route_exit() })
    .fill(exit)
  const hosts = view.getByRole('textbox', {
    name: m.profile_domain_route_domains(),
  })
  await hosts.fill('*.example.test')
  await submit.click()
  await expect
    .element(view.getByText(m.profile_domain_route_domains_error()))
    .toBeVisible()
  expect(calls).toHaveLength(0)

  await hosts.fill(domains)
  await submit.click()
  const expected = createDomainRouteScript(entry, exit, domains)
  if ('error' in expected) throw new Error(expected.error)
  await expect
    .poll(() => calls)
    .toEqual([
      {
        method: 'create_profile',
        params: {
          request: {
            metadata: { name: m.profile_domain_route_template(), desc: null },
            folder: null,
            definition: {
              type: 'transform',
              transform: {
                type: 'script',
                runtime: 'javascript',
                source: {
                  type: 'local',
                  binding: { type: 'managed', file: 'pending.yaml' },
                },
              },
            },
          },
          fileData: expected.source,
        },
      },
    ])
})

test('leaves other script types and the default local template unchanged', async ({
  onTestFinished,
}) => {
  const { view, calls, preset, submit } = await mount(onTestFinished)
  await preset.click()
  await view.getByRole('radio', { name: 'Lua' }).click()
  await expect.element(preset).not.toBeInTheDocument()
  await view.getByRole('radio', { name: 'JavaScript' }).click()
  await expect.element(preset).not.toBeChecked()
  await submit.click()
  await expect.poll(() => calls.length).toBe(1)
  expect(calls[0].params.fileData).toBe(ProfileTemplate.javascript)
})

test('keeps a selected JavaScript file when the preset is switched off', async ({
  onTestFinished,
}) => {
  const { calls, preset, submit } = await mount(onTestFinished)
  const source = 'export default function main(profile) { return profile }'
  const input = document.querySelector<HTMLInputElement>('input[type="file"]')!
  await page
    .elementLocator(input)
    .upload(new File([source], 'local.js', { type: 'text/javascript' }))
  await preset.click()
  await preset.click()
  await submit.click()
  await expect.poll(() => calls.length).toBe(1)
  expect(calls[0].params.fileData).toBe(source)
})
