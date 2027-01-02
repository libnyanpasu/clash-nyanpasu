import '../../theme/src/styles/theme.css'
import '@/assets/styles/tailwind.css'
import { expect, test, vi } from 'vitest'
import { render } from 'vitest-browser-react'
import { page, userEvent } from 'vitest/browser'
import { CopyButton } from '@nyanpasu/ui/copy-button'
import { Modal, ModalContent, ModalTitle } from '@nyanpasu/ui/modal'

test('CopyButton invokes onCopy, transitions copied state, and resets after duration', async () => {
  const onCopy = vi.fn(async () => {})

  await render(
    <CopyButton
      onCopy={onCopy}
      copiedDurationMs={500}
      copyLabel="Copy token"
      copiedLabel="Token copied"
    />,
  )

  const button = page.getByRole('button', { name: 'Copy token' })
  await expect.element(button).toHaveAttribute('data-slot', 'copy-button')
  await expect.element(button).toHaveAttribute('data-copied', 'false')
  await expect.element(button).toHaveAttribute('type', 'button')

  await userEvent.click(button)
  expect(onCopy).toHaveBeenCalledTimes(1)

  const copiedButton = page.getByRole('button', { name: 'Token copied' })
  await expect.element(copiedButton).toHaveAttribute('data-copied', 'true')

  await expect
    .poll(() =>
      document
        .querySelector('[data-slot="copy-button"]')
        ?.getAttribute('data-copied'),
    )
    .toBe('false')
})

test('CopyButton writes value to clipboard and reports errors via onCopyError', async () => {
  const writeText = vi
    .fn<(text: string) => Promise<void>>()
    .mockResolvedValueOnce(undefined)
    .mockRejectedValueOnce(new Error('Clipboard blocked'))
  const onCopyError = vi.fn()

  const originalClipboard = navigator.clipboard
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText },
  })

  try {
    await render(
      <CopyButton
        value="127.0.0.1:7890"
        copiedDurationMs={1000}
        onCopyError={onCopyError}
      >
        Copy Address
      </CopyButton>,
    )

    const button = page.getByRole('button', { name: 'Copy Address' })
    await userEvent.click(button)
    expect(writeText).toHaveBeenCalledWith('127.0.0.1:7890')
    await expect.element(page.getByRole('status')).toHaveTextContent('Copied')
    await expect.element(button).toHaveAccessibleName('Copy Address')
    // Longer than copiedDurationMs; expect.poll gives up after 1 s by default.
    await expect
      .poll(
        () =>
          document
            .querySelector('[data-slot="copy-button"]')
            ?.getAttribute('data-copied'),
        { timeout: 5000 },
      )
      .toBe('false')

    await userEvent.click(button)
    await expect.poll(() => onCopyError.mock.calls.length).toBe(1)
    expect(
      document
        .querySelector('[data-slot="copy-button"]')
        ?.getAttribute('data-copied'),
    ).toBe('false')
  } finally {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: originalClipboard,
    })
  }
})

test('CopyButton copies value where navigator.clipboard is missing', async () => {
  const copied: string[] = []
  const handleCopy = (event: ClipboardEvent) => {
    copied.push(event.clipboardData?.getData('text/plain') ?? '')
  }
  const originalClipboard = navigator.clipboard
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: undefined,
  })
  window.addEventListener('copy', handleCopy)

  try {
    await render(
      <Modal open>
        <ModalContent>
          <ModalTitle>Node</ModalTitle>
          <CopyButton value="port: 7890">Copy YAML</CopyButton>
        </ModalContent>
      </Modal>,
    )

    await userEvent.click(page.getByRole('button', { name: 'Copy YAML' }))

    await expect.element(page.getByRole('status')).toHaveTextContent('Copied')
    expect(copied).toEqual(['port: 7890'])
  } finally {
    window.removeEventListener('copy', handleCopy)
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: originalClipboard,
    })
  }
})
