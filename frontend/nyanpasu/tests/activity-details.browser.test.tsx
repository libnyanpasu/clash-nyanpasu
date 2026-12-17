import { expect, test, vi } from 'vitest'
import { render } from 'vitest-browser-react'
import { page } from 'vitest/browser'
import { ErrorDetailsDialog } from '@/components/activity/error-details-dialog'
import { m } from '@/paraglide/messages'

const copy = vi.hoisted(() => vi.fn())
vi.mock('@/utils/clipboard', () => ({ writeClipboardText: copy }))
vi.mock('@/services/rpc', () => ({
  commands: {
    openCandidateConfigWindow: async () => {
      throw Error('candidate unavailable')
    },
  },
}))

test('copy and candidate failures leave the original diagnostic visible', async ({
  onTestFinished,
}) => {
  const close = vi.fn()
  const view = await render(
    <ErrorDetailsDialog
      feedback={{
        kind: 'error',
        message: 'failed',
        candidate: 'snapshot',
        details: 'diagnostic',
      }}
      onClose={close}
    />,
  )
  onTestFinished(() => view.unmount())
  copy
    .mockRejectedValueOnce(Error('clipboard unavailable'))
    .mockResolvedValueOnce(undefined)
  const button = page.getByRole('button', {
    name: m.common_copy_error_details(),
  })
  await button.click()
  await expect
    .element(page.getByRole('status'))
    .toHaveTextContent('clipboard unavailable')
  await button.click()
  await expect
    .element(page.getByRole('status'))
    .toHaveTextContent(m.activity_copied())
  await page.getByRole('button', { name: m.inspect_candidate_view() }).click()
  await expect
    .element(page.getByRole('status'))
    .toHaveTextContent('candidate unavailable')
  await expect.element(page.getByText('diagnostic')).toBeVisible()
  expect(close).not.toHaveBeenCalled()
})
