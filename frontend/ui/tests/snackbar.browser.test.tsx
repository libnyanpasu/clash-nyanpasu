import '../../theme/src/styles/theme.css'
import '@/assets/styles/tailwind.css'
import { useState } from 'react'
import { expect, test, vi } from 'vitest'
import { render } from 'vitest-browser-react'
import { page, userEvent } from 'vitest/browser'
import {
  Snackbar,
  SnackbarAction,
  SnackbarClose,
  SnackbarDescription,
  SnackbarProvider,
  SnackbarTitle,
  useSnackbar,
} from '@nyanpasu/ui/snackbar'

test('Controlled Snackbar preserves backward compatibility with Title, Description, Action, and Close slots', async () => {
  const onAction = vi.fn()

  function Harness() {
    const [open, setOpen] = useState(true)

    return (
      <SnackbarProvider>
        <Snackbar open={open} onOpenChange={setOpen} duration={60_000}>
          <div className="flex flex-1 flex-col">
            <SnackbarTitle>Saved</SnackbarTitle>
            <SnackbarDescription>Settings updated.</SnackbarDescription>
          </div>
          <SnackbarAction altText="Undo change" onClick={onAction}>
            Undo
          </SnackbarAction>
          <SnackbarClose aria-label="Close toast" />
        </Snackbar>
      </SnackbarProvider>
    )
  }

  await render(<Harness />)

  await expect
    .poll(() => document.querySelector('[data-slot="snackbar"]'))
    .not.toBeNull()
  expect(
    document.querySelector('[data-slot="snackbar-title"]')?.textContent,
  ).toBe('Saved')
  expect(
    document.querySelector('[data-slot="snackbar-description"]')?.textContent,
  ).toBe('Settings updated.')

  const action = page.getByRole('button', { name: 'Undo' })
  await expect.element(action).toHaveAttribute('data-slot', 'snackbar-action')
  expect(action.element().className).toContain('text-inverse-primary')

  await userEvent.click(action)
  expect(onAction).toHaveBeenCalledTimes(1)

  await expect
    .poll(() => document.querySelector('[data-slot="snackbar"]'))
    .toBeNull()
})

test('useSnackbar enqueues transient snackbars with action, error tone, and programmatic dismiss', async () => {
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
              closeLabel: 'Dismiss notice',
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
    <SnackbarProvider>
      <Trigger />
    </SnackbarProvider>,
  )

  await userEvent.click(page.getByRole('button', { name: 'Show Default' }))

  await expect
    .poll(() => document.querySelector('[data-slot="snackbar"]'))
    .not.toBeNull()
  await expect.element(page.getByText('Profile updated')).toBeInTheDocument()

  await userEvent.click(page.getByRole('button', { name: 'Undo' }))
  expect(onUndo).toHaveBeenCalledTimes(1)

  await expect
    .poll(() => document.querySelector('[data-slot="snackbar"]'))
    .toBeNull()

  await userEvent.click(page.getByRole('button', { name: 'Show Error' }))
  await expect
    .poll(() =>
      document
        .querySelector('[data-slot="snackbar"]')
        ?.getAttribute('data-tone'),
    )
    .toBe('error')

  await userEvent.click(page.getByRole('button', { name: 'Dismiss Last' }))
  await expect
    .poll(() => document.querySelector('[data-slot="snackbar"]'))
    .toBeNull()
})

function Trigger() {
  const { enqueue } = useSnackbar()
  return (
    <button
      type="button"
      onClick={() => {
        enqueue({ message: 'First' })
        enqueue({ message: 'Second' })
        enqueue({ message: 'Last', tone: 'error' })
      }}
    >
      Send
    </button>
  )
}

test('only the latest notification remains and hovering preserves its remaining time', async ({
  onTestFinished,
}) => {
  const view = await render(
    <SnackbarProvider>
      <Trigger />
    </SnackbarProvider>,
  )
  onTestFinished(() => {
    vi.useRealTimers()
    return view.unmount()
  })
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
  document.querySelector('button')!.click()
  await expect.element(page.getByRole('alert')).toHaveTextContent('Last')
  const cards = document.querySelectorAll('[data-slot="snackbar"]')
  expect(cards).toHaveLength(1)
  vi.advanceTimersByTime(3000)
  cards[0].dispatchEvent(new PointerEvent('pointermove', { bubbles: true }))
  vi.advanceTimersByTime(5000)
  expect(cards[0].isConnected).toBe(true)
  cards[0].parentElement?.parentElement?.dispatchEvent(
    new PointerEvent('pointerleave'),
  )
  vi.advanceTimersByTime(1001)
  vi.useRealTimers()
  await expect.element(page.getByRole('alert')).not.toBeInTheDocument()
})
