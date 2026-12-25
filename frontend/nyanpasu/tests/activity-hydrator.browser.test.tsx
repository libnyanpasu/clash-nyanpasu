import '@/assets/styles/tailwind.css'
import '@nyanpasu/theme/styles/theme.css'
import { expect, test, vi } from 'vitest'
import { render } from 'vitest-browser-react'
import { page } from 'vitest/browser'
import { ToastProvider } from '@nyanpasu/ui/toast'
import { ActivityEntry } from '@/components/activity/activity-entry'
import { ActivityHydrator } from '@/components/activity/activity-hydrator'
import { NoticeOverlay } from '@/components/activity/notice-overlay'
import { m } from '@/paraglide/messages'
import type {
  ActivitySnapshot_Serialize,
  ActivitySummary,
  Notice_Serialize,
} from '@nyanpasu/rpc/types'
import { QueryClient } from '@tanstack/react-query'
import { createTestRpc } from '../../query/tests/rpc-test-utils'
import { desktop, download } from './activity-fixtures'
import { TestQueryProvider } from './query-provider'

const app = vi.hoisted(() => ({
  refused: ['get_profiles_listing'],
  principal: { kind: 'desktop', window: 'main' },
}))
/** What HTTP leaves out of its command table. */
const LOCAL_ONLY = [
  'get_activity',
  'mark_activity_read',
  'dismiss_notice',
  'clear_activity_history',
  'restore_activity_history',
]
vi.mock('@/components/auth/capabilities', async (original) => ({
  ...(await original<typeof import('@/components/auth/capabilities')>()),
  useCapabilities: () => ({
    principal: app.principal,
    canCall: (method: string) => !app.refused.includes(method),
    hasPermission: () => true,
  }),
}))
vi.mock('@/components/profile-label', () => ({
  useProfileLookup: () => new Map(),
}))

function incident(): Notice_Serialize {
  const time = Date.now()
  return {
    id: 'incident',
    key: { kind: 'core_runtime' },
    source: 'core',
    revision: '8',
    state: 'active',
    severity: 'error',
    message: { kind: 'crashed' },
    count: 1,
    first_at: time,
    updated_at: time,
    task_id: null,
    persistent: true,
    busy: false,
    silent: false,
    actions: [],
    detail: null,
    version: null,
  }
}

function sample() {
  const data = desktop()
  const task = download()
  task.started_at = Date.now() - 3000
  task.updated_at = Date.now()
  data.tasks.push(task)
  data.notices.push(incident())
  const history: Notice_Serialize = {
    ...incident(),
    id: 'past',
    state: 'resolved',
    persistent: false,
    severity: 'success',
    message: { kind: 'service_ready' },
    source: 'service',
    key: { kind: 'service_connection' },
  }
  data.history.push({
    id: 'history',
    revision: '9',
    archived_at: Date.now(),
    item: { kind: 'notice', notice: history },
  })
  return data
}

async function mount(
  data: ActivitySnapshot_Serialize | ActivitySummary,
  refused = 'tasks' in data ? [] : LOCAL_ONLY,
) {
  const client = new QueryClient()
  app.refused = ['get_profiles_listing', ...refused]
  const testRpc = createTestRpc({
    get_activity: () => data,
    get_activity_summary: () => data,
    dismiss_notice: () => ({
      epoch: data.epoch,
      revision: data.revision,
      changed: true,
    }),
    mark_activity_read: () => ({
      epoch: data.epoch,
      revision: data.revision,
      changed: false,
    }),
    clear_activity_history: () => ({
      epoch: data.epoch,
      revision: data.revision,
      removed_ids: ['history'],
      skipped: 0,
      undo_id: 'undo',
      expires_at: Date.now() + 60_000,
    }),
    restore_activity_history: () => ({
      epoch: data.epoch,
      revision: data.revision,
      restored_ids: ['history'],
      skipped: 0,
      evicted_ids: [],
    }),
  })
  const view = await render(
    <TestQueryProvider client={client} rpc={testRpc.rpc}>
      <ToastProvider>
        <ActivityHydrator>
          <div className="bg-surface-container-low text-on-surface dark:bg-surface min-h-screen">
            <div className="bg-primary-container text-on-primary-container flex h-10 justify-end px-3">
              <ActivityEntry />
            </div>
            <NoticeOverlay />
          </div>
        </ActivityHydrator>
      </ToastProvider>
    </TestQueryProvider>,
  )
  return {
    ...testRpc,
    dispose: async () => {
      await view.unmount()
      client.clear()
      testRpc.rpc.dispose()
    },
  }
}

test('snapshot stays silent and clearing sends frozen history versions, then restores by handle', async ({
  onTestFinished,
}) => {
  const data = sample()
  const { invoke, dispose } = await mount(data)
  onTestFinished(dispose)
  const entry = page.getByRole('button', {
    name: m.activity_entry({ attention: 1, running: 1 }),
  })
  await expect.element(entry).toBeVisible()
  await expect
    .element(page.getByText(m.activity_view()))
    .not.toBeInTheDocument()
  await entry.click()
  await expect.element(page.getByText(m.activity_service_ready())).toBeVisible()
  expect(invoke).toHaveBeenCalledWith('mark_activity_read', {
    request: { epoch: 'desktop', through: '10' },
  })
  await page.getByText(m.activity_silence()).click()
  expect(invoke).toHaveBeenCalledWith('dismiss_notice', {
    request: { epoch: 'desktop', id: 'incident', revision: '8' },
  })
  await page.getByText(m.activity_clear({ count: 1 })).click()
  await page.getByText(m.activity_undo()).click()
  expect(invoke).toHaveBeenCalledWith('clear_activity_history', {
    request: { epoch: 'desktop', items: [{ id: 'history', revision: '9' }] },
  })
  expect(invoke).toHaveBeenCalledWith('restore_activity_history', {
    request: { epoch: 'desktop', undo_id: 'undo' },
  })
})

test('browser with write grants can only read the summary and mark the tab locally', async ({
  onTestFinished,
}) => {
  const data: ActivitySummary = {
    epoch: 'public',
    revision: '4',
    history: [],
    notices: [
      {
        id: 'public',
        area: 'service',
        count: 1,
        busy: false,
        revision: '4',
        severity: 'warning',
        state: 'active',
        updated_at: Date.now(),
      },
    ],
  }
  const { invoke, dispose } = await mount(data)
  onTestFinished(dispose)
  await page
    .getByRole('button', {
      name: m.activity_entry({ attention: 1, running: 0 }),
    })
    .click()
  await expect.element(page.getByText(m.activity_read_only())).toBeVisible()
  await page.getByRole('button', { name: m.activity_read() }).click()
  expect(
    invoke.mock.calls.every(([method]) => method === 'get_activity_summary'),
  ).toBe(true)
})

test('a session that may only read keeps the full view without its actions', async ({
  onTestFinished,
}) => {
  const { invoke, dispose } = await mount(
    sample(),
    LOCAL_ONLY.filter((name) => name !== 'get_activity'),
  )
  onTestFinished(dispose)
  await page
    .getByRole('button', {
      name: m.activity_entry({ attention: 1, running: 1 }),
    })
    .click()
  await expect.element(page.getByText(m.activity_read_only())).toBeVisible()
  await expect
    .element(page.getByText(m.activity_clear({ count: 1 })))
    .not.toBeInTheDocument()
  expect(invoke.mock.calls.every(([method]) => method === 'get_activity')).toBe(
    true,
  )
})
