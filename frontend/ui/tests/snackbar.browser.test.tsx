import '../../theme/src/styles/theme.css'
import '@/assets/styles/tailwind.css'
import { useState } from 'react'
import { expect, test, vi } from 'vitest'
import { render } from 'vitest-browser-react'
import { page, userEvent } from 'vitest/browser'
import { SnackbarProvider, useSnackbar } from '@nyanpasu/ui/snackbar'
import { FloatingInsetProvider, ToastProvider, useToast } from '@nyanpasu/ui'

test('useSnackbar alias renders inside the unified Toast pill with action, error tone, and dismiss', async () => {
  const onUndo = vi.fn()

  function Trigger() {
    const snackbar = useSnackbar()
    const [lastId, setLastId] = useState<string | null>(null)

    return (
      <div>
        <button
          type="button"
          onClick={() => {
            const id = snackbar.enqueue({
              title: 'Synced',
              message: 'Profile updated',
              actionLabel: 'Undo',
              onAction: onUndo,
              duration: 60_000,
            })
            setLastId(id)
          }}
        >
          Show Default
        </button>
        <button
          type="button"
          onClick={() => {
            const id = snackbar.enqueue({
              message: 'Connection failed',
              tone: 'error',
              duration: 60_000,
            })
            setLastId(id)
          }}
        >
          Show Error
        </button>
        <button
          type="button"
          onClick={() => {
            if (lastId) snackbar.dismiss(lastId)
          }}
        >
          Dismiss Last
        </button>
      </div>
    )
  }

  await render(
    <FloatingInsetProvider>
      <SnackbarProvider>
        <Trigger />
      </SnackbarProvider>
    </FloatingInsetProvider>,
  )

  await userEvent.click(page.getByRole('button', { name: 'Show Default' }))

  await expect
    .poll(() => document.querySelector('[data-slot="toast"]'))
    .not.toBeNull()
  expect(document.querySelector('[data-slot="toast-close"]')).toBeNull()
  await expect.element(page.getByText('Profile updated')).toBeInTheDocument()

  await userEvent.click(page.getByRole('button', { name: 'Undo' }))
  expect(onUndo).toHaveBeenCalledTimes(1)

  await expect
    .poll(() => document.querySelector('[data-slot="toast"]'))
    .toBeNull()

  await userEvent.click(page.getByRole('button', { name: 'Show Error' }))
  await expect
    .poll(() =>
      document.querySelector('[data-slot="toast"]')?.getAttribute('data-tone'),
    )
    .toBe('error')

  await userEvent.click(page.getByRole('button', { name: 'Dismiss Last' }))
  await expect
    .poll(() => document.querySelector('[data-slot="toast"]'))
    .toBeNull()
})

test('useSnackbar replaces active notification so only the latest toast remains', async ({
  onTestFinished,
}) => {
  function BurstTrigger() {
    const { enqueue } = useSnackbar()
    return (
      <button
        type="button"
        onClick={() => {
          enqueue({ message: 'First' })
          enqueue({ message: 'Second' })
          enqueue({ message: 'Last', tone: 'error', duration: 2000 })
        }}
      >
        Send
      </button>
    )
  }

  const view = await render(
    <FloatingInsetProvider>
      <SnackbarProvider>
        <BurstTrigger />
      </SnackbarProvider>
    </FloatingInsetProvider>,
  )
  onTestFinished(() => {
    vi.useRealTimers()
    return view.unmount()
  })

  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
  document.querySelector('button')!.click()

  await expect.element(page.getByRole('alert')).toHaveTextContent('Last')
  expect(document.querySelectorAll('[data-slot="toast"]')).toHaveLength(1)

  vi.advanceTimersByTime(2001)
  vi.useRealTimers()
  await expect.element(page.getByRole('alert')).not.toBeInTheDocument()
})

test('useToast deduplicates repeated keys and caps queued bursts', async () => {
  function QueueTrigger() {
    const toast = useToast()
    return (
      <div>
        <button
          type="button"
          onClick={() => {
            toast.show({ key: 'copy', message: 'Copied', duration: 60_000 })
            toast.show({ key: 'copy', message: 'Copied', duration: 60_000 })
          }}
        >
          Copy Twice
        </button>
        <button
          type="button"
          onClick={() => {
            for (let i = 1; i <= 6; i += 1) {
              toast.show({ message: `Notice ${i}`, duration: 60_000 })
            }
          }}
        >
          Burst 6
        </button>
        <span data-testid="queued">{toast.queuedCount}</span>
        <span data-testid="dropped">{toast.droppedCount}</span>
      </div>
    )
  }

  await render(
    <FloatingInsetProvider>
      <ToastProvider maxQueue={3}>
        <QueueTrigger />
      </ToastProvider>
    </FloatingInsetProvider>,
  )

  await userEvent.click(page.getByRole('button', { name: 'Copy Twice' }))
  await expect
    .poll(() => page.getByTestId('queued').element().textContent)
    .toBe('0')

  await userEvent.click(page.getByRole('button', { name: 'Burst 6' }))
  await expect
    .poll(() => page.getByTestId('queued').element().textContent)
    .toBe('3')
  expect(page.getByTestId('dropped').element().textContent).toBe('3')
})
