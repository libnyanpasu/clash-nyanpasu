import { act } from 'react'
import { expect, test, vi } from 'vitest'
import { render } from 'vitest-browser-react'
import { page } from 'vitest/browser'
import { SnackbarProvider } from '@nyanpasu/ui/snackbar'
import {
  ActivityProvider,
  useActivity,
} from '@/components/activity/activity-provider'
import {
  activityReducer,
  initialActivity,
  selectOverlay,
} from '@/components/activity/activity-reducer'
import type { ActivityState } from '@/components/activity/types'
import { m } from '@/paraglide/messages'
import ActivityDebug from '../src/pages/(main)/main/settings/about/developer-debug/_modules/activity-debug'

const click = (label: string) => page.getByText(label, { exact: true }).click()
const advance = async (ms: number) => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms)
  })
}

test('simulations merge retries, finish tasks, and reset without clearing real activity', async ({
  onTestFinished,
}) => {
  const initial = activityReducer(
    initialActivity,
    {
      type: 'upsert',
      notice: {
        key: 'core.runtime',
        source: 'core',
        severity: 'warning',
        title: { text: 'real' },
      },
    },
    1,
  )
  let state: ActivityState = initial
  function Monitor() {
    state = useActivity()
    return null
  }
  const view = await render(
    <SnackbarProvider>
      <ActivityProvider initial={initial}>
        <ActivityDebug />
        <Monitor />
      </ActivityProvider>
    </SnackbarProvider>,
  )
  onTestFinished(async () => {
    vi.useRealTimers()
    await view.unmount()
  })
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
  await click(m.activity_debug_recover())
  await advance(4500)
  expect(state.notices).toHaveLength(2)
  expect(state.notices[0]).toMatchObject({ busy: true, count: 3, actions: [] })
  await advance(1500)
  expect(state.notices[0].state).toBe('resolved')
  await click(m.activity_debug_stop())
  await advance(6000)
  expect(state.notices[0]).toMatchObject({
    count: 3,
    severity: 'error',
    actions: [],
  })
  await click(m.activity_debug_overflow())
  expect(selectOverlay(state, 3).overflow).toBe(4)
  await click(m.activity_debug_batch())
  await click(m.activity_debug_download())
  await click(m.activity_debug_pending())
  await advance(5000)
  const download = state.tasks.find((task) => task.progress?.bytes)
  // Browser interactions may also advance the timer between clicks.
  expect(download?.progress?.done).toBeGreaterThanOrEqual(10 * 1048576)
  expect(download?.progress?.done).toBeLessThan(20 * 1048576)
  expect(state.tasks).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        status: 'failed',
        progress: { done: 4, total: 5, failed: 1 },
      }),
      expect.objectContaining({
        status: 'running',
        progress: expect.objectContaining({ total: 20 * 1048576 }),
      }),
      expect.objectContaining({ source: 'service', status: 'running' }),
    ]),
  )
  await click(m.activity_debug_batch())
  await advance(900)
  await click(m.activity_debug_batch())
  expect(state.tasks.filter((item) => item.status === 'queued')).toHaveLength(5)
  await click(m.activity_debug_reset())
  await advance(10000)
  expect(state).toEqual(initial)
})

test('replacement and error actions use the live snackbar and dialog', async ({
  onTestFinished,
}) => {
  const view = await render(
    <SnackbarProvider>
      <ActivityProvider>
        <ActivityDebug />
      </ActivityProvider>
    </SnackbarProvider>,
  )
  onTestFinished(async () => {
    vi.useRealTimers()
    await view.unmount()
  })
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
  await click(m.activity_debug_burst())
  await advance(900)
  await expect
    .element(page.getByText(m.activity_debug_sample({ name: '3 / 3' })))
    .toBeVisible()
  await click(m.activity_debug_burst())
  await click(m.activity_debug_error())
  await advance(900)
  await page.getByRole('button', { name: m.common_details() }).click()
  await expect
    .element(page.getByText('EACCES: debug/settings.yaml'))
    .toBeVisible()
})
