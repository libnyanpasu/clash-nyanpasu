import '../../theme/src/styles/theme.css'
import '@/assets/styles/tailwind.css'
import { useState } from 'react'
import { expect, test, vi } from 'vitest'
import { render } from 'vitest-browser-react'
import { page, userEvent } from 'vitest/browser'
import { Label } from '@nyanpasu/ui/field'
import { RadioCard, RadioGroup, RadioGroupItem } from '@nyanpasu/ui/radio-group'

test('RadioGroup selects via click and arrow keys and renders animated indicator on checked item', async () => {
  const onValueChange = vi.fn()

  function Harness() {
    const [value, setValue] = useState('rule')

    return (
      <RadioGroup
        aria-label="Proxy mode"
        value={value}
        onValueChange={(next) => {
          onValueChange(next)
          setValue(next)
        }}
      >
        <div className="flex items-center gap-2">
          <RadioGroupItem id="mode-rule" value="rule" />
          <Label htmlFor="mode-rule">Rule</Label>
        </div>
        <div className="flex items-center gap-2">
          <RadioGroupItem id="mode-global" value="global" />
          <Label htmlFor="mode-global">Global</Label>
        </div>
        <div className="flex items-center gap-2">
          <RadioGroupItem id="mode-direct" value="direct" disabled />
          <Label htmlFor="mode-direct">Direct</Label>
        </div>
      </RadioGroup>
    )
  }

  const { container } = await render(<Harness />)

  const rule = page.getByRole('radio', { name: 'Rule' })
  const global = page.getByRole('radio', { name: 'Global' })
  const direct = page.getByRole('radio', { name: 'Direct' })

  await expect.element(rule).toBeChecked()
  await expect.element(global).not.toBeChecked()
  await expect.element(direct).toBeDisabled()

  expect(container.querySelector('[data-slot="radio-group"]')).not.toBeNull()
  expect(
    container.querySelectorAll('[data-slot="radio-group-item"]'),
  ).toHaveLength(3)
  expect(
    container.querySelectorAll('[data-slot="radio-group-indicator"]'),
  ).toHaveLength(1)

  await userEvent.click(global)
  await expect.element(global).toBeChecked()
  await expect.element(rule).not.toBeChecked()
  expect(onValueChange).toHaveBeenCalledWith('global')

  await userEvent.keyboard('{ArrowUp>}')
  await expect.element(rule).toBeChecked()
  await userEvent.keyboard('{/ArrowUp}')
  expect(onValueChange).toHaveBeenLastCalledWith('rule')
})

test('RadioCard exposes card slots and updates selection on click', async () => {
  const { container } = await render(
    <RadioGroup aria-label="Theme mode" defaultValue="light">
      <RadioCard
        value="light"
        title="Light"
        description="Bright surface ladder"
      />
      <RadioCard
        value="dark"
        title="Dark"
        description="Low-glare dark surfaces"
      />
    </RadioGroup>,
  )

  const cards = container.querySelectorAll('[data-slot="radio-card"]')
  expect(cards).toHaveLength(2)

  const lightCard = page.getByRole('radio', { name: /Light/ })
  const darkCard = page.getByRole('radio', { name: /Dark/ })

  await expect.element(lightCard).toBeChecked()
  await expect
    .poll(
      () =>
        container.querySelectorAll('[data-slot="radio-card-indicator"]').length,
    )
    .toBe(1)

  await userEvent.click(darkCard)
  await expect.element(darkCard).toBeChecked()
  await expect.element(lightCard).not.toBeChecked()
  await expect
    .poll(
      () =>
        container.querySelectorAll('[data-slot="radio-card-indicator"]').length,
    )
    .toBe(1)
})
