// The overlay blocks clicks on the entry while the drawer closes after a clear.
import '@/assets/styles/tailwind.css'
import { expect, test, vi } from 'vitest'
import { render } from 'vitest-browser-react'
import { page } from 'vitest/browser'
import { SnackbarProvider } from '@nyanpasu/ui/snackbar'
import { ActivityEntry } from '@/components/activity/activity-entry'
import { ActivityProvider } from '@/components/activity/activity-provider'
import {
  activityReducer,
  initialActivity,
} from '@/components/activity/activity-reducer'
import { updateProviders } from '@/components/activity/bridges/block-tasks'
import { NoticeOverlay } from '@/components/activity/notice-overlay'
import { m } from '@/paraglide/messages'

const mocks = vi.hoisted(() => ({
  write: true,
  refresh: vi.fn(),
  retry: vi.fn(),
}))
vi.mock('@/components/auth/capabilities', () => ({
  useCapabilities: () => ({
    hasPermission: (p: string) => p !== 'profile:write' || mocks.write,
    canCall: () => mocks.write,
  }),
}))
vi.mock('@/components/profile-label', () => ({
  useProfileLookup: () =>
    new Map([
      ['a', {}],
      ['b', {}],
    ]),
}))
vi.mock('@tanstack/react-router', async (original) => ({
  ...(await original<typeof import('@tanstack/react-router')>()),
  Link: ({ children }: { children: string }) => <a>{children}</a>,
}))
vi.mock('@nyanpasu/query', async (original) => ({
  ...(await original<typeof import('@nyanpasu/query')>()),
  isRemoteItem: () => true,
  useProfileMutations: () => ({ update: { mutateAsync: mocks.refresh } }),
  useUpdateClashProxiesProvider: () => ({ mutateAsync: mocks.retry }),
  useUpdateClashRulesProvider: () => ({}),
}))

const mount = (initial: typeof initialActivity) =>
  render(
    <SnackbarProvider>
      <ActivityProvider initial={initial}>
        <ActivityEntry />
        <NoticeOverlay />
      </ActivityProvider>
    </SnackbarProvider>,
  )

test.for([true, false])(
  'group view targets both members and respects write access %s',
  async (write, { onTestFinished }) => {
    mocks.write = write
    mocks.refresh.mockReset()
    const events = ['Alpha', 'Beta'].map(
      (name, i) =>
        ({
          type: 'upsert',
          notice: {
            key: 'server/epoch/' + name,
            groupKey: 'server/epoch/subscriptions',
            source: 'profile',
            severity: 'error',
            title: { text: name },
            subscription: { name, uid: i ? 'b' : 'a' },
          },
        }) as const,
    )
    const view = await mount(
      events.reduce(
        (state, e) => activityReducer(state, e, 1),
        initialActivity,
      ),
    )
    onTestFinished(() => view.unmount())
    await expect
      .element(page.getByText(/Alpha.*Beta|Beta.*Alpha/))
      .toBeVisible()
    await page.getByText(m.activity_view()).click()
    await expect.element(page.getByText('Alpha')).toBeVisible()
    expect(
      document.querySelectorAll('[data-slot="activity-event"]'),
    ).toHaveLength(1)
    const retry = page.getByText(m.activity_retry_all())
    if (!write) {
      await expect.element(retry).not.toBeInTheDocument()
      return
    }
    mocks.refresh
      .mockRejectedValueOnce(Error('offline'))
      .mockResolvedValueOnce(undefined)
    await retry.click()
    await expect.poll(() => mocks.refresh.mock.calls.length).toBe(2)
    // The owner resolves each successful member through its next delta.
    await expect.element(page.getByText('Beta')).toBeVisible()
    expect(mocks.refresh.mock.calls.map(([input]) => input.uid).sort()).toEqual(
      ['a', 'b'],
    )
  },
)

test('clear history leaves the batch parent and failed child actionable', async ({
  onTestFinished,
}) => {
  let initial = activityReducer(
    initialActivity,
    {
      type: 'upsert',
      notice: {
        key: 'other',
        severity: 'info',
        source: 'core',
        title: { text: 'old' },
        silent: true,
      },
    },
    1,
  )
  await updateProviders(
    'retryProvider',
    ['A', 'B'],
    async (name) => {
      if (name === 'B') throw Error('offline')
    },
    (event) => {
      initial = activityReducer(initial, event, 2)
    },
  )
  const view = await mount(initial)
  onTestFinished(() => view.unmount())
  await page.getByText(m.activity_view()).click()
  await expect.element(page.getByText('Error: offline')).toBeVisible()
  await page.getByText(m.activity_clear({ count: 1 })).click()
  await page
    .getByRole('button', {
      name: m.activity_entry({ attention: 1, running: 0 }),
    })
    .click()
  await page.getByText(m.activity_batch_proxy()).click()
  await page.getByText(m.activity_retry()).click()
  await expect.poll(() => mocks.retry.mock.calls.length).toBe(1)
  expect(mocks.retry).toHaveBeenCalledWith('B')
})
