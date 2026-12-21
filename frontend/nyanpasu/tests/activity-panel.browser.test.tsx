import '@/assets/styles/tailwind.css'
import '@nyanpasu/theme/styles/theme.css'
import { expect, test } from 'vitest'
import { render } from 'vitest-browser-react'
import { page } from 'vitest/browser'
import { ActivityEntry } from '@/components/activity/activity-entry'
import { ActivityProvider } from '@/components/activity/activity-provider'
import {
  activityReducer,
  initialActivity,
} from '@/components/activity/activity-reducer'
import { m } from '@/paraglide/messages'
import { SnackbarProvider } from '@nyanpasu/ui'

test.for([1152, 360])(
  'activity at width %i groups tasks and supports undo',
  async (width, { onTestFinished }) => {
    await page.viewport(width, 700)
    const now = Date.now()
    let initial = activityReducer(
      initialActivity,
      {
        type: 'upsert',
        notice: {
          key: 'error',
          source: 'core',
          severity: 'error',
          title: { text: 'Core failure' },
        },
      },
      now,
    )
    initial = activityReducer(
      initial,
      {
        type: 'task',
        task: {
          id: 'sync',
          source: 'sync',
          status: 'running',
          title: { text: 'Working' },
        },
      },
      now - 2000,
    )
    initial = activityReducer(
      initial,
      {
        type: 'upsert',
        notice: {
          key: 'done',
          source: 'update',
          severity: 'success',
          title: { text: 'Downloaded' },
        },
      },
      now,
    )
    const view = await render(
      <SnackbarProvider>
        <ActivityProvider initial={initial}>
          <ActivityEntry />
        </ActivityProvider>
      </SnackbarProvider>,
    )
    onTestFinished(async () => {
      await view.unmount()
      await page.viewport(1280, 720)
    })
    const entry = page.getByRole('button', {
      name: m.activity_entry({ attention: 1, running: 1 }),
    })
    await entry.click()
    await expect.element(page.getByText('Working')).toBeVisible()
    expect(
      document.querySelector(
        width === 360
          ? '[data-slot="drawer-content"]'
          : '[data-slot="popover-content"]',
      ),
    ).toBeTruthy()
    await page.getByRole('button', { name: m.traffic_filters_label() }).click()
    await page.getByRole('menuitemradio', { name: m.activity_core() }).click()
    await expect.element(page.getByText('Core failure')).toBeVisible()
    await expect.element(page.getByText('Working')).not.toBeInTheDocument()
    await page.getByRole('button', { name: m.traffic_filters_label() }).click()
    await page
      .getByRole('menuitemradio', { name: m.activity_service() })
      .click()
    await expect.element(page.getByText(m.activity_filtered())).toBeVisible()
    await expect
      .element(page.getByText(m.activity_clear({ count: 1 })))
      .toBeVisible()
    await page.getByRole('button', { name: m.traffic_filters_label() }).click()
    await page.getByRole('menuitemradio', { name: m.activity_all() }).click()
    await page.getByText(m.activity_clear({ count: 1 })).click()
    await page.getByText(m.activity_undo()).click()
    await entry.click()
    await expect.element(page.getByText('Downloaded')).toBeVisible()
  },
)
