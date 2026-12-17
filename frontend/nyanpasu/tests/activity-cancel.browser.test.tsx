import { expect, test, vi } from 'vitest'
import { render } from 'vitest-browser-react'
import { page } from 'vitest/browser'
import { SnackbarProvider } from '@nyanpasu/ui/snackbar'
import { ActivityAction } from '@/components/activity/activity-action'
import { ActivityProvider } from '@/components/activity/activity-provider'
import { UpdatesBridge } from '@/components/activity/bridges/updates'
import { m } from '@/paraglide/messages'

const update = vi.hoisted(() => ({
  snapshot: { revision: 1, phase: 'downloading' },
  cancelDownload: vi.fn().mockResolvedValue(undefined),
}))
vi.mock('@/components/auth/capabilities', () => ({
  useCapabilities: () => ({ canCall: () => true }),
}))
vi.mock('@/components/providers/nyanpasu-update-provider', () => ({
  useNyanpasuUpdate: () => update,
}))
vi.mock('@nyanpasu/query', async (original) => ({
  ...(await original<typeof import('@nyanpasu/query')>()),
  useSync: () => ({ status: {} }),
}))

test('only a confirmed activity cancellation shows feedback', async ({
  onTestFinished,
}) => {
  const tree = () => (
    <SnackbarProvider>
      <ActivityProvider>
        <UpdatesBridge>
          <ActivityAction action={{ kind: 'cancelUpdate' }} />
        </UpdatesBridge>
      </ActivityProvider>
    </SnackbarProvider>
  )
  const view = await render(tree())
  onTestFinished(() => view.unmount())
  const phase = async (phase: string) => {
    update.snapshot = { phase, revision: update.snapshot.revision + 1 }
    await view.rerender(tree())
  }
  const result = page.getByText(m.settings_about_update_cancelled())
  await phase('cancelled')
  await expect.element(result).not.toBeInTheDocument()
  await phase('downloading')
  await page.getByText(m.settings_about_update_cancel_download()).click()
  await phase('cancelling')
  await expect.element(result).not.toBeInTheDocument()
  await phase('cancelled')
  await expect.element(result).toBeVisible()
  expect(update.cancelDownload).toHaveBeenCalledTimes(1)
})
