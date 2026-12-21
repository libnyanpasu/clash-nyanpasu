import type { ReactNode } from 'react'
import { expect, test, vi } from 'vitest'
import { render } from 'vitest-browser-react'
import { page } from 'vitest/browser'
import { ActivityProvider } from '@/components/activity/activity-provider'
import '@/assets/styles/tailwind.css'
import '@nyanpasu/theme/styles/theme.css'
import { SnackbarProvider } from '@nyanpasu/ui/snackbar'
import { FeedbackProvider } from '@/components/providers/feedback-provider'
import { m } from '@/paraglide/messages'
import { ask, message } from '@/utils/notification'
import { PlatformProvider } from '@nyanpasu/platform/react'
import { RpcFailure } from '@nyanpasu/rpc'

vi.mock(import('@nyanpasu/platform'), { spy: true })
function Providers({ children }: { children: ReactNode }) {
  return (
    <PlatformProvider platform={{ surface: 'browser', clientOs: 'linux' }}>
      <SnackbarProvider>
        <ActivityProvider>
          <FeedbackProvider>{children}</FeedbackProvider>
        </ActivityProvider>
      </SnackbarProvider>
    </PlatformProvider>
  )
}

test('ask uses an alert dialog and resolves the chosen answer', async ({
  onTestFinished,
}) => {
  const view = await render(
    <Providers>
      <p>content</p>
    </Providers>,
  )
  onTestFinished(() => view.unmount())

  const denied = ask('Delete this profile?', {
    title: 'Delete profile',
    kind: 'warning',
  })
  await expect
    .element(page.getByText('Delete this profile?'))
    .toBeInTheDocument()
  await expect.element(page.getByText('Delete profile')).toBeInTheDocument()
  await expect
    .element(page.getByRole('alertdialog'))
    .toHaveAttribute('data-tone', 'destructive')

  await page.getByRole('button', { name: m.common_no() }).click()
  await expect(denied).resolves.toBe(false)

  const confirmed = ask('Reload the core?')
  await expect.element(page.getByText('Reload the core?')).toBeInTheDocument()
  await page.getByRole('button', { name: m.common_yes() }).click()
  await expect(confirmed).resolves.toBe(true)
})

test('ask falls back to the browser adapter without a mounted host', async ({
  onTestFinished,
}) => {
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)
  onTestFinished(() => confirm.mockRestore())

  await expect(ask('Leave the editor?')).resolves.toBe(true)
  expect(confirm).toHaveBeenCalledWith('Leave the editor?')
})

test('info messages without details use a snackbar', async ({
  onTestFinished,
}) => {
  const view = await render(
    <Providers>
      <p>content</p>
    </Providers>,
  )
  onTestFinished(() => view.unmount())

  const shown = message('Settings saved')
  await expect.element(page.getByText('Settings saved')).toBeInTheDocument()
  await expect.element(page.getByRole('alertdialog')).not.toBeInTheDocument()

  await expect(shown).resolves.toBeUndefined()
  const toast = page
    .getByText('Settings saved')
    .element()
    .closest('[data-slot="toast"]')
  expect(toast).toBeTruthy()
})

test('errors use an alert dialog and copy details on request', async ({
  onTestFinished,
}) => {
  const view = await render(
    <Providers>
      <p>content</p>
    </Providers>,
  )
  const copied = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue()
  onTestFinished(() => {
    copied.mockRestore()
    return view.unmount()
  })

  const failure = new RpcFailure('save_profile', {
    kind: 'application_error',
    message: 'Could not save the profile',
    code: 'write_failed',
    retryable: false,
    operation_id: null,
  })
  const shown = message('Could not save the profile', {
    kind: 'error',
    error: failure,
  })
  await expect
    .element(page.getByText('Could not save the profile'))
    .toBeInTheDocument()
  await page.getByRole('button', { name: m.common_details() }).click()
  await expect
    .element(page.getByRole('alertdialog'))
    .toHaveAttribute('data-tone', 'destructive')
  await expect
    .element(page.getByRole('button', { name: m.common_close() }))
    .toBeInTheDocument()
  await page
    .getByRole('button', { name: m.common_copy_error_details() })
    .click()

  await expect.poll(() => copied.mock.calls).toHaveLength(1)
  expect(copied.mock.calls[0][0]).toContain('"method": "save_profile"')
  await page.getByRole('button', { name: m.common_close() }).click()
  await expect(shown).resolves.toBeUndefined()
})

test('warnings use an alert dialog without a copy action', async ({
  onTestFinished,
}) => {
  const view = await render(
    <Providers>
      <p>content</p>
    </Providers>,
  )
  onTestFinished(() => view.unmount())

  const shown = message('The update check timed out', {
    title: 'Update check',
    kind: 'warning',
  })
  await expect
    .element(page.getByText('The update check timed out'))
    .toBeInTheDocument()
  await page.getByRole('button', { name: m.common_details() }).click()
  await expect
    .element(page.getByRole('alertdialog'))
    .toHaveAttribute('data-tone', 'destructive')
  await expect
    .element(page.getByRole('button', { name: m.common_close() }))
    .toBeInTheDocument()
  await expect
    .element(page.getByRole('button', { name: m.common_copy_error_details() }))
    .not.toBeInTheDocument()

  await page.getByRole('button', { name: m.common_close() }).click()
  await expect(shown).resolves.toBeUndefined()
})

test('transient info snackbars do not dismiss an active confirmation and queued modals settle individually', async ({
  onTestFinished,
}) => {
  const view = await render(
    <Providers>
      <p>content</p>
    </Providers>,
  )
  onTestFinished(() => view.unmount())

  let confirmSettled = false
  const confirm = ask('Delete this profile?', {
    title: 'Delete profile',
    kind: 'warning',
  }).then((value) => {
    confirmSettled = true
    return value
  })

  await expect.element(page.getByRole('alertdialog')).toBeInTheDocument()

  const notice = message('Background sync completed')
  await expect
    .element(page.getByText('Background sync completed'))
    .toBeInTheDocument()

  const queuedWarning = message('A later warning arrived', {
    title: 'Warning',
    kind: 'warning',
  })

  expect(confirmSettled).toBe(false)
  await expect
    .element(page.getByText('Delete this profile?'))
    .toBeInTheDocument()

  await page.getByRole('button', { name: m.common_yes() }).click()
  await expect(confirm).resolves.toBe(true)
  await expect(notice).resolves.toBeUndefined()

  await expect
    .element(page.getByText('A later warning arrived'))
    .toBeInTheDocument()
  await expect(queuedWarning).resolves.toBeUndefined()
})

test('desktop errors return before details open and never invoke native messaging', async ({
  onTestFinished,
}) => {
  const view = await render(
    <Providers>
      <p>content</p>
    </Providers>,
  )
  const platform = await import('@nyanpasu/platform')
  const runtime = platform.detectRuntime()
  const detect = vi.mocked(platform.detectRuntime).mockReturnValue({
    ...runtime,
    bridge: 'tauri',
    platform: { ...runtime.platform, surface: 'desktop' },
  })
  onTestFinished(() => {
    detect.mockRestore()
    return view.unmount()
  })
  await message('Save failed', { kind: 'error', candidate: 'test' })
  await expect.element(page.getByRole('alertdialog')).not.toBeInTheDocument()
  await page.getByRole('button', { name: m.common_details() }).click()
  await expect
    .element(page.getByRole('button', { name: m.inspect_candidate_view() }))
    .toBeInTheDocument()
})
