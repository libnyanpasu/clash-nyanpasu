import { expect, test, vi } from 'vitest'
import { render } from 'vitest-browser-react'
import { page } from 'vitest/browser'
import { ActivityEntryButton, NoticeCard } from '@nyanpasu/ui'

test('cards announce errors and keep secondary actions before primary', async () => {
  const close = vi.fn()
  await render(
    <>
      <ActivityEntryButton
        label="Activity"
        expanded={false}
        running
        count={120}
      />
      <NoticeCard
        tone="error"
        title="Stopped"
        closeLabel="Dismiss"
        icon="!"
        onClose={close}
        secondaryAction="Logs"
        primaryAction="Restart"
      />
    </>,
  )
  expect(page.getByRole('alert').element().textContent).toContain('LogsRestart')
  expect(
    page.getByRole('button', { name: 'Activity' }).element().textContent,
  ).toContain('99+')
  await page.getByRole('button', { name: 'Dismiss' }).click()
  expect(close).toHaveBeenCalledOnce()
})
