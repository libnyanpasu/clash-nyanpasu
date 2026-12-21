import { expect, test } from 'vitest'
import { render } from 'vitest-browser-react'
import { page } from 'vitest/browser'
import { ToastProvider } from '@nyanpasu/ui/toast'
import { ActivityProvider } from '@/components/activity/activity-provider'
import {
  activityReducer,
  initialActivity,
} from '@/components/activity/activity-reducer'
import { NoticeOverlay } from '@/components/activity/notice-overlay'

test.for([360, 800, 1152])(
  'shows at most one unified toast at width %i without notice cards',
  async (width, { onTestFinished }) => {
    await page.viewport(width, 700)
    let initial = initialActivity
    for (let i = 0; i < 5; i++)
      initial = activityReducer(
        initial,
        {
          type: 'upsert',
          notice: {
            key: String(i),
            source: 'core',
            severity: i ? 'info' : 'error',
            title: { text: 'item' + i },
          },
        },
        i,
      )
    const view = await render(
      <ToastProvider>
        <ActivityProvider initial={initial}>
          <NoticeOverlay />
        </ActivityProvider>
      </ToastProvider>,
    )
    onTestFinished(async () => {
      await view.unmount()
      await page.viewport(1280, 720)
    })
    expect(document.querySelectorAll('[data-slot="notice-card"]')).toHaveLength(
      0,
    )
    await expect.element(page.getByText('item0')).toBeVisible()
    expect(document.querySelectorAll('[data-slot="toast"]')).toHaveLength(1)
  },
)
