import { expect, test, vi, type TestContext } from 'vitest'
import { render } from 'vitest-browser-react'
import { page, userEvent } from 'vitest/browser'
import { TooltipProvider } from '@nyanpasu/ui/tooltip'
import '@/assets/styles/tailwind.css'
import '@nyanpasu/theme/styles/theme.css'
import { BlockTaskProvider } from '@/components/providers/block-task-provider'
import MembersPanel from '@/pages/(main)/main/profiles/$type/detail/_modules/members-panel'
import { m } from '@/paraglide/messages'
import { useProfile } from '@nyanpasu/query'
import type {
  ConfigDefinition_Serialize,
  ProfileDefinition_Deserialize,
  ProfileItem_Serialize,
} from '@nyanpasu/rpc/types'
import { QueryClient } from '@tanstack/react-query'
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router'
import { clearMocks, mockIPC } from '@tauri-apps/api/mocks'
import { TestQueryProvider } from './query-provider'

vi.hoisted(() => {
  Object.assign(globalThis, { isTauri: true })
})

vi.mock('@tauri-apps/api/webviewWindow', () => ({
  getCurrentWebviewWindow: () => ({ isMinimized: async () => false }),
}))

type Composition = Extract<ConfigDefinition_Serialize, { type: 'composition' }>

const files: ProfileItem_Serialize[] = ['hk', 'us', 'jp', 'base'].map(
  (uid) => ({
    uid,
    name: uid.toUpperCase(),
    type: 'config',
    config: {
      type: 'file',
      source: {
        type: 'local',
        binding: { type: 'managed', file: `${uid}.yaml` },
      },
    },
  }),
)

async function setup(
  composition: Composition,
  onTestFinished: TestContext['onTestFinished'],
) {
  vi.stubGlobal('isTauri', true)
  let current: ProfileItem_Serialize = {
    uid: 'mix',
    name: 'Mix',
    type: 'config',
    config: composition,
  }
  const writes: { method: string; params: Record<string, unknown> }[] = []
  mockIPC((command, args) => {
    expect(command).toBe('call_rpc')
    const { method, params } = args as {
      method: string
      params: Record<string, unknown>
    }
    if (method === 'get_profiles')
      return {
        current: 'mix',
        items: [current, ...files],
        global_transforms: [],
        valid: [],
      }
    if (method === 'replace_profile_definition') {
      writes.push({ method, params })
      const definition = params.definition as ProfileDefinition_Deserialize
      if (definition.type !== 'config') throw new Error('Unexpected')
      current = {
        ...current,
        config: definition.config as Composition,
      } as ProfileItem_Serialize
      return { status: 'committed', value: null }
    }
    throw new Error(`Unexpected RPC: ${method}`)
  })
  const queries = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  function Editor() {
    const { query } = useProfile()
    const profile = query.data?.items.find((item) => item.uid === 'mix')
    if (!profile || profile.type !== 'config') return null
    return (
      <MembersPanel
        key={profile.uid}
        profile={profile}
        layout="wide"
        onClose={() => {}}
      />
    )
  }
  const container = document.createElement('div')
  document.body.append(container)
  const route = createRootRoute({
    component: () => (
      <TestQueryProvider client={queries}>
        <BlockTaskProvider>
          <TooltipProvider>
            <div className="bg-surface text-on-surface w-full p-4">
              <Editor />
            </div>
          </TooltipProvider>
        </BlockTaskProvider>
      </TestQueryProvider>
    ),
  })
  const router = createRouter({
    routeTree: route,
    history: createMemoryHistory({ initialEntries: ['/'] }),
  })
  const view = await render(<RouterProvider router={router} />, { container })
  onTestFinished(async () => {
    await view.unmount()
    container.remove()
    queries.clear()
    clearMocks()
    vi.unstubAllGlobals()
  })
  await expect
    .poll(() => view.container.querySelector('[data-slot="profile-members"]'))
    .not.toBeNull()
  const item = (id: string) =>
    view.container.querySelector<HTMLElement>(
      `[data-slot="profile-members-item"][data-uid="${id}"]`,
    )!
  const ids = () =>
    Array.from(
      view.container.querySelectorAll('[data-slot="profile-members-item"]'),
    ).map((el) => el.getAttribute('data-uid'))
  const apply = () =>
    view.getByRole('button', { name: m.common_apply(), exact: true })
  const slot = (id: string, name: string) =>
    item(id).querySelector<HTMLElement>(
      `[data-slot="profile-members-${name}"]`,
    )!
  return { view, writes, ids, item, slot, apply }
}

test('edits a prefix, adds, removes and reorders members, then applies', async ({
  onTestFinished,
}) => {
  await page.viewport(1100, 1000)
  const { view, writes, ids, item, slot, apply } = await setup(
    {
      type: 'composition',
      base: 'base',
      extend_proxies_from: ['hk', { profile: 'us', prefix: 'US | ' }],
      transforms: ['dns'],
    },
    onTestFinished,
  )
  await expect.poll(ids).toEqual(['hk', 'us'])
  await expect.element(apply()).not.toBeInTheDocument()
  // The base is shown apart, and says it is never prefixed.
  expect(view.container.textContent).toContain(m.profile_members_base_hint())
  expect(item('us').textContent).toContain(
    m.profile_members_prefix_value({ prefix: 'US | ' }),
  )
  expect(item('hk').textContent).not.toContain(
    m.profile_members_prefix_value({ prefix: '' }),
  )

  await userEvent.click(slot('hk', 'edit-prefix'))
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('textbox').fill('HK | ')
  await dialog.getByRole('button', { name: m.common_save() }).click()
  await expect
    .poll(() => item('hk').textContent)
    .toContain(m.profile_members_prefix_value({ prefix: 'HK | ' }))

  await view.getByRole('combobox', { name: m.profile_members_add() }).click()
  await page.getByRole('option', { name: 'JP' }).click()
  await expect.poll(ids).toEqual(['hk', 'us', 'jp'])

  await userEvent.dragAndDrop(item('jp'), item('hk'))
  await expect.poll(ids).toEqual(['jp', 'hk', 'us'])

  await userEvent.click(slot('us', 'remove'))
  await expect.poll(ids).toEqual(['jp', 'hk'])

  await apply().click()
  await expect.poll(() => writes.length).toBe(1)
  expect(writes[0]).toEqual({
    method: 'replace_profile_definition',
    params: {
      uid: 'mix',
      definition: {
        type: 'config',
        config: {
          type: 'composition',
          base: 'base',
          extend_proxies_from: ['jp', { profile: 'hk', prefix: 'HK | ' }],
          transforms: ['dns'],
        },
      },
    },
  })
  await expect.element(apply()).not.toBeInTheDocument()
})

test('a prefix over the limit is refused inline', async ({
  onTestFinished,
}) => {
  await page.viewport(1100, 1000)
  const { writes, ids, slot, apply } = await setup(
    { type: 'composition', extend_proxies_from: ['hk', 'us'] },
    onTestFinished,
  )
  await expect.poll(ids).toEqual(['hk', 'us'])

  await userEvent.click(slot('hk', 'edit-prefix'))
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('textbox').fill('x'.repeat(33))
  await dialog.getByRole('button', { name: m.common_save() }).click()
  await expect
    .element(dialog.getByText(m.profile_members_prefix_too_long({ max: 32 })))
    .toBeVisible()
  await expect.element(apply()).not.toBeInTheDocument()
  expect(writes).toHaveLength(0)
})

test('the duplicate-name policy is written only when it is not the default', async ({
  onTestFinished,
}) => {
  await page.viewport(1100, 1000)
  const { view, writes, ids, apply } = await setup(
    { type: 'composition', extend_proxies_from: ['hk', 'us'] },
    onTestFinished,
  )
  await expect.poll(ids).toEqual(['hk', 'us'])
  expect(view.container.textContent).toContain(
    m.profile_members_policy_rename_description(),
  )

  await view
    .getByRole('combobox', { name: m.profile_members_policy_title() })
    .click()
  await page
    .getByRole('option', {
      name: new RegExp(`^${m.profile_members_policy_drop()}`),
    })
    .click()
  await expect
    .element(view.getByText(m.profile_members_policy_drop_description()))
    .toBeVisible()
  await apply().click()
  await expect.poll(() => writes.length).toBe(1)
  expect(writes[0]!.params.definition).toEqual({
    type: 'config',
    config: {
      type: 'composition',
      extend_proxies_from: ['hk', 'us'],
      duplicate_names: 'drop',
    },
  })

  await view
    .getByRole('combobox', { name: m.profile_members_policy_title() })
    .click()
  await page
    .getByRole('option', {
      name: new RegExp(`^${m.profile_members_policy_rename()}`),
    })
    .click()
  await apply().click()
  await expect.poll(() => writes.length).toBe(2)
  expect(writes[1]!.params.definition).toEqual({
    type: 'config',
    config: { type: 'composition', extend_proxies_from: ['hk', 'us'] },
  })
})

test('removing every member of a bare composition cannot be applied', async ({
  onTestFinished,
}) => {
  await page.viewport(1100, 1000)
  const { view, ids, slot, apply } = await setup(
    { type: 'composition', extend_proxies_from: ['hk'] },
    onTestFinished,
  )
  await expect.poll(ids).toEqual(['hk'])
  await userEvent.click(slot('hk', 'remove'))
  await expect.poll(ids).toEqual([])
  await expect
    .element(view.getByText(m.profile_members_empty_error()))
    .toBeVisible()
  await expect.element(apply()).toBeDisabled()
})
