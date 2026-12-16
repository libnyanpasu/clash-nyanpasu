import { expect, test } from 'vitest'
import { render } from 'vitest-browser-react'
import { page } from 'vitest/browser'
import { ActivityProvider } from '@/components/activity/activity-provider'
import {
  activityReducer,
  initialActivity,
} from '@/components/activity/activity-reducer'
import { NoticeOverlay } from '@/components/activity/notice-overlay'

test.for([360, 800, 1152])(
  'limits overlays at %i',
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
      <ActivityProvider initial={initial}>
        <NoticeOverlay />
      </ActivityProvider>,
    )
    onTestFinished(async () => {
      await view.unmount()
      await page.viewport(1280, 720)
    })
    expect(document.querySelectorAll('[data-slot="notice-card"]')).toHaveLength(
      width === 360 ? 1 : 3,
    )
    await expect.element(page.getByText('item0')).toBeVisible()
  },
)
