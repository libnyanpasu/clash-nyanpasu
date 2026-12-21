import '@nyanpasu/theme/styles/theme.css'
import '@/assets/styles/tailwind.css'
import { expect, test, vi } from 'vitest'
import { render } from 'vitest-browser-react'
import { page, userEvent } from 'vitest/browser'
import {
  InputSelect,
  InputSelectContent,
  InputSelectControl,
  InputSelectError,
  InputSelectOption,
  type InputSelectProps,
} from '@nyanpasu/ui/input-select'

function Storage(props: Partial<InputSelectProps>) {
  return (
    <>
      <InputSelect
        defaultValue={64}
        variant="chip"
        unit="MiB"
        rule={{ kind: 'integer', min: 32, max: 4096 }}
        formatError={() => 'Enter 32–4096 MiB.'}
        {...props}
      >
        <InputSelectControl
          aria-label="Storage"
          toggleLabel="Storage presets"
        />
        <InputSelectContent renderCustomAction={(value) => 'Use ' + value}>
          <InputSelectOption value={16} disabled />
          <InputSelectOption value={32} />
          <InputSelectOption value={64} badge="Default" />
        </InputSelectContent>
        <InputSelectError />
      </InputSelect>
      <button type="button">Next</button>
    </>
  )
}

const input = page.getByRole('combobox', { name: 'Storage' })
const next = page.getByRole('button', { name: 'Next' })

test('focus selects just the number, keeps all presets and commits a custom value once', async () => {
  const change = vi.fn()
  await render(<Storage onValueChange={change} />)
  await input.click()
  const element = input.element() as HTMLInputElement
  expect([element.selectionStart, element.selectionEnd]).toEqual([0, 2])
  await userEvent.keyboard('3a')
  await expect.element(input).toHaveValue('3')
  await expect.element(input).toHaveAttribute('aria-invalid', 'false')
  expect(change).not.toHaveBeenCalled()
  await userEvent.keyboard('7')
  await expect
    .element(page.getByRole('option', { name: '64 MiB Default' }))
    .toBeVisible()
  await page.getByRole('option', { name: 'Use 37 MiB' }).click()
  await expect.element(input).toHaveFocus()
  await userEvent.keyboard('{Tab}')
  await expect.element(next).toHaveFocus()
  expect(change.mock.calls).toEqual([[37]])
})

test('Enter exposes a linked error, blur restores the controlled value with feedback', async () => {
  const revert = vi.fn()
  const change = vi.fn()
  await render(
    <Storage
      defaultValue={undefined}
      value={80}
      onValueChange={change}
      onRevertInvalid={revert}
    />,
  )
  await input.fill('31')
  await userEvent.keyboard('{Enter}')
  await expect.element(input).toHaveAttribute('aria-invalid', 'true')
  await expect.element(input).toHaveFocus()
  const error = page.getByText('Enter 32–4096 MiB.')
  await expect.element(error).toBeVisible()
  expect(input.element().getAttribute('aria-describedby')).toContain(
    error.element().id,
  )
  await userEvent.keyboard('{Tab}')
  await expect.element(input).toHaveValue('80')
  await expect.element(input).toHaveAttribute('aria-invalid', 'false')
  expect(revert.mock.calls).toEqual([['Enter 32–4096 MiB.', '31']])
  expect(change).not.toHaveBeenCalled()
})

test('arrows cycle enabled presets and Escape closes before cancelling', async () => {
  const change = vi.fn()
  await render(<Storage onValueChange={change} />)
  await input.fill('39')
  await userEvent.keyboard('{Escape}')
  await expect.element(input).toHaveValue('39')
  await expect.element(input).toHaveAttribute('aria-expanded', 'false')
  await userEvent.keyboard('{Escape}')
  await expect.element(input).toHaveValue('64')
  await userEvent.keyboard('{ArrowDown}')
  const selected = page.getByRole('option', { name: '64 MiB Default' })
  await expect.element(selected).toBeVisible()
  await expect
    .element(input)
    .toHaveAttribute('aria-activedescendant', selected.element().id)
  await userEvent.keyboard('{ArrowDown}{Enter}')
  await expect.element(input).toHaveValue('32')
  expect(change.mock.calls).toEqual([[32]])
})

test('clicking a preset replaces an invalid draft without firing a blur revert', async () => {
  const change = vi.fn()
  const revert = vi.fn()
  await render(<Storage onValueChange={change} onRevertInvalid={revert} />)
  await page.getByRole('button', { name: 'Storage presets' }).click()
  await input.fill('1')
  await page.getByRole('option', { name: '32 MiB' }).click()
  await expect.element(input).toHaveValue('32')
  await userEvent.keyboard('{Tab}')
  expect(change.mock.calls).toEqual([[32]])
  expect(revert).not.toHaveBeenCalled()
})

test('accepts a pasted unit, normalizes on blur and ignores IME Enter', async () => {
  const change = vi.fn()
  await render(<Storage onValueChange={change} />)
  await input.click()
  const data = new DataTransfer()
  data.setData('text/plain', '0033 MiB')
  input.element().dispatchEvent(
    new ClipboardEvent('paste', {
      clipboardData: data,
      bubbles: true,
      cancelable: true,
    }),
  )
  await expect.element(input).toHaveValue('0033')
  input.element().dispatchEvent(
    new KeyboardEvent('keydown', {
      key: 'Enter',
      bubbles: true,
      isComposing: true,
    }),
  )
  expect(change).not.toHaveBeenCalled()
  await userEvent.keyboard('{Tab}')
  await expect.element(input).toHaveValue('33')
  expect(change.mock.calls).toEqual([[33]])
})

test.each(['outlined', 'filled'] as const)(
  '%s retains invalid decimals, checks precision and custom rules',
  async (variant) => {
    const change = vi.fn()
    await render(
      <Storage
        variant={variant}
        defaultValue={0}
        rule={{
          kind: 'decimal',
          min: -1,
          max: 1,
          decimalScale: 2,
          validate: (n) => (n === 0.5 ? 'Reserved' : null),
        }}
        formatError={(error) =>
          error.code === 'custom' ? error.message : error.code
        }
        invalidBlurBehavior="keep"
        onValueChange={change}
      />,
    )
    await input.fill('-0.155')
    await userEvent.keyboard('{Tab}')
    await expect.element(page.getByText('precision')).toBeVisible()
    await expect.element(input).toHaveValue('-0.155')
    await input.fill('0.5')
    await userEvent.keyboard('{Enter}')
    await expect.element(page.getByText('Reserved')).toBeVisible()
    await input.fill('-0.50')
    await userEvent.keyboard('{Enter}')
    await expect.element(input).toHaveValue('-0.5')
    expect(change.mock.calls).toEqual([[-0.5]])
  },
)

test('native controls inherit the disabled fieldset', async () => {
  await render(
    <fieldset disabled>
      <Storage />
    </fieldset>,
  )
  await expect.element(input).toBeDisabled()
  await expect
    .element(page.getByRole('button', { name: 'Storage presets' }))
    .toBeDisabled()
})
