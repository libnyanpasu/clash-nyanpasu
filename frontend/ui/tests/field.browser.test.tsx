import '../../theme/src/styles/theme.css'
import '@/assets/styles/tailwind.css'
import { useState } from 'react'
import { expect, test } from 'vitest'
import { render } from 'vitest-browser-react'
import { page, userEvent } from 'vitest/browser'
import { Checkbox } from '@nyanpasu/ui/checkbox'
import {
  Field,
  FieldControl,
  FieldDescription,
  FieldError,
  FieldLabel,
  Label,
} from '@nyanpasu/ui/field'
import { Input } from '@nyanpasu/ui/input'

test('Field wires label, description, animated error alert, and inline FieldControl slots', async () => {
  function Harness() {
    const [error, setError] = useState<string | null>(null)
    const [checked, setChecked] = useState(false)

    return (
      <div>
        <Field controlId="controller-input" invalid={Boolean(error)} required>
          <FieldLabel>Controller</FieldLabel>
          <input id="controller-input" type="text" />
          <FieldDescription>Local REST endpoint.</FieldDescription>
          <FieldError message={error} />
        </Field>

        <Field controlId="lan-checkbox">
          <FieldControl>
            <Checkbox
              id="lan-checkbox"
              checked={checked}
              onCheckedChange={(next) => setChecked(next === true)}
            />
            <FieldLabel>Allow LAN</FieldLabel>
          </FieldControl>
        </Field>

        <Label htmlFor="standalone-input">Standalone</Label>
        <input id="standalone-input" type="text" />

        <button
          type="button"
          onClick={() =>
            setError((prev) => (prev ? null : 'Address is required'))
          }
        >
          Toggle Error
        </button>
      </div>
    )
  }

  const { container } = await render(<Harness />)

  expect(container.querySelector('[data-slot="field"]')).not.toBeNull()
  expect(
    container.querySelector('[data-slot="field-label"]')?.getAttribute('for'),
  ).toBe('controller-input')
  expect(container.querySelector('[data-slot="field-description"]')?.id).toBe(
    'controller-input-description',
  )
  expect(container.querySelector('[data-slot="field-control"]')).not.toBeNull()
  expect(container.querySelector('[data-slot="label"]')).not.toBeNull()
  expect(container.querySelector('[data-slot="field-error"]')).toBeNull()

  const toggleBtn = page.getByRole('button', { name: 'Toggle Error' })
  await userEvent.click(toggleBtn)

  const alert = page.getByRole('alert')
  await expect.element(alert).toBeInTheDocument()
  await expect.element(alert).toHaveTextContent('Address is required')
  await expect.element(alert).toHaveAttribute('aria-live', 'polite')
  await expect.element(alert).toHaveAttribute('data-slot', 'field-error')
  expect(
    container
      .querySelector('[data-slot="field"]')
      ?.getAttribute('data-invalid'),
  ).toBe('true')

  // Clicking the inline FieldLabel toggles the associated checkbox.
  await userEvent.click(page.getByText('Allow LAN'))
  await expect.element(page.getByRole('checkbox')).toBeChecked()

  // Clearing the error unmounts FieldError after exit animation.
  await userEvent.click(toggleBtn)
  await expect
    .poll(() => container.querySelector('[data-slot="field-error"]'))
    .toBeNull()
})

test('Field associates generated id with nested Input when controlId is omitted', async () => {
  await render(
    <Field required>
      <FieldLabel>Generated Host</FieldLabel>
      <Input />
    </Field>,
  )

  const input = page.getByRole('textbox', { name: 'Generated Host' })
  await expect.element(input).toBeInTheDocument()
  await expect.element(input).toHaveAttribute('required')

  await userEvent.click(page.getByText(/Generated Host/))
  await expect.element(input).toHaveFocus()
})
