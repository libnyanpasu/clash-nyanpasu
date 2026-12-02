import '../../theme/src/styles/theme.css'
import '@/assets/styles/tailwind.css'
import { expect, test } from 'vitest'
import { render } from 'vitest-browser-react'
import { page, userEvent } from 'vitest/browser'
import {
  Input,
  NumericInput,
  PasswordInput,
  Textarea,
} from '@nyanpasu/ui/input'

test('Outlined Input uses two-layer notched fieldsets with opacity focus transition and aligned notch', async () => {
  const { container } = await render(
    <Input label="Controller Address" defaultValue="127.0.0.1:7890" />,
  )

  const input = page.getByRole('textbox')
  const inputEl = input.element() as HTMLInputElement
  const fieldsets = Array.from(container.querySelectorAll('fieldset'))
  expect(fieldsets).toHaveLength(2)

  const [baseFieldset, focusFieldset] = fieldsets
  expect(baseFieldset.getAttribute('aria-hidden')).toBe('true')
  expect(focusFieldset.getAttribute('aria-hidden')).toBe('true')
  expect(baseFieldset.className).toContain('rounded-medium')
  expect(baseFieldset.className).toContain('border-outline-variant')
  expect(baseFieldset.className).not.toContain('transition-all')

  expect(focusFieldset.className).toContain('rounded-medium')
  expect(focusFieldset.className).toContain('border-2')
  expect(focusFieldset.className).toContain('border-primary')
  expect(focusFieldset.className).toContain('transition-opacity')
  expect(focusFieldset.className).not.toContain('transition-all')

  const baseLegend = baseFieldset.querySelector('legend')
  const focusLegend = focusFieldset.querySelector('legend')
  expect(baseLegend?.textContent).toBe('Controller Address')
  expect(focusLegend?.textContent).toBe('Controller Address')
  expect(baseLegend?.className).toContain('ms-[11px]')
  expect(focusLegend?.className).toContain('ms-[10px]')

  const baseRect = baseFieldset.getBoundingClientRect()
  const focusRect = focusFieldset.getBoundingClientRect()
  expect(focusRect.left).toBeCloseTo(baseRect.left, 1)
  expect(focusRect.top).toBeCloseTo(baseRect.top, 1)
  expect(focusRect.width).toBeCloseTo(baseRect.width, 1)
  expect(focusRect.height).toBeCloseTo(baseRect.height, 1)

  const baseLegendRect = baseLegend!.getBoundingClientRect()
  const focusLegendRect = focusLegend!.getBoundingClientRect()
  expect(focusLegendRect.left).toBeCloseTo(baseLegendRect.left, 1)
  expect(focusLegendRect.width).toBeCloseTo(baseLegendRect.width, 1)
  expect(baseLegendRect.left - baseRect.left).toBeCloseTo(12, 1)

  expect(getComputedStyle(focusFieldset).transitionProperty).toBe('opacity')
  expect(getComputedStyle(focusFieldset).opacity).toBe('0')

  inputEl.focus()
  await expect.poll(() => getComputedStyle(focusFieldset).opacity).toBe('1')
})

test('Outlined empty Input opens legend notch on focus and applies error border when aria-invalid', async () => {
  const { container } = await render(
    <Input label="Mixed Port" aria-invalid="true" />,
  )

  const inputEl = page.getByRole('textbox').element() as HTMLInputElement
  const [baseFieldset, focusFieldset] = Array.from(
    container.querySelectorAll('fieldset'),
  )
  const baseLegend = baseFieldset.querySelector('legend')
  const focusLegend = focusFieldset.querySelector('legend')

  expect(baseLegend).not.toBeNull()
  expect(focusLegend).not.toBeNull()
  expect(getComputedStyle(baseLegend!).display).toBe('none')
  expect(getComputedStyle(focusLegend!).display).toBe('none')

  expect(baseFieldset.className).toContain('peer-aria-invalid:border-error')
  expect(focusFieldset.className).toContain('peer-aria-invalid:border-error')

  inputEl.focus()
  await expect.poll(() => getComputedStyle(baseLegend!).display).toBe('block')
  await expect.poll(() => getComputedStyle(focusLegend!).display).toBe('block')
  await expect.poll(() => getComputedStyle(focusFieldset).opacity).toBe('1')
})

test('NumericInput and outlined Textarea render notched fieldsets while filled and underlined omit them', async () => {
  const { container } = await render(
    <div>
      <NumericInput label="Port" defaultValue={7890} />
      <Textarea label="Bypass" defaultValue="localhost" />
      <Input variant="filled" label="Filled Field" defaultValue="abc" />
      <Input variant="underlined" label="Underlined Field" defaultValue="xyz" />
    </div>,
  )

  // Only NumericInput (outlined default) and Textarea (outlined default) render 2 fieldsets each.
  const fieldsets = Array.from(container.querySelectorAll('fieldset'))
  expect(fieldsets).toHaveLength(4)

  const textareaContainer = container.querySelector('[data-slot="textarea"]')
  expect(textareaContainer).not.toBeNull()
  expect(textareaContainer?.querySelectorAll('fieldset')).toHaveLength(2)
})

test('Input renders startAdornment and endAdornment cleanly without overlapping the notched label', async () => {
  const { container } = await render(
    <Input
      label="Subscription URL"
      placeholder="example.com/config"
      startAdornment={<span data-test="start">https://</span>}
      endAdornment={<span data-test="end">.yaml</span>}
    />,
  )

  const startEl = container.querySelector(
    '[data-slot="input-start-adornment"]',
  )!
  const endEl = container.querySelector('[data-slot="input-end-adornment"]')!
  const labelEl = container.querySelector('label')!
  const inputEl = page.getByRole('textbox').element() as HTMLInputElement
  const [baseFieldset] = Array.from(container.querySelectorAll('fieldset'))
  const baseLegend = baseFieldset.querySelector('legend')!

  expect(startEl).not.toBeNull()
  expect(endEl).not.toBeNull()
  // Leading adornment floats the label into the notch so it never overlaps.
  expect(getComputedStyle(baseLegend).display).toBe('block')

  const startRect = startEl.getBoundingClientRect()
  const inputRect = inputEl.getBoundingClientRect()
  const endRect = endEl.getBoundingClientRect()
  const labelRect = labelEl.getBoundingClientRect()

  expect(startRect.right).toBeLessThanOrEqual(inputRect.left + 1)
  expect(inputRect.right).toBeLessThanOrEqual(endRect.left + 1)
  expect(labelRect.bottom).toBeLessThanOrEqual(startRect.top + 4)
})

test('PasswordInput toggles password visibility with accessible button state', async () => {
  const { container } = await render(
    <PasswordInput
      label="API Secret"
      aria-label="API Secret"
      defaultValue="s3cr3t"
      toggleLabel="Reveal secret"
    />,
  )

  const root = container.querySelector('[data-slot="password-input"]')
  expect(root).not.toBeNull()

  const input = root!.querySelector<HTMLInputElement>('input')!
  expect(input.type).toBe('password')

  const toggle = page.getByRole('button', { name: 'Reveal secret' })
  await expect.element(toggle).toHaveAttribute('aria-pressed', 'false')
  await expect.element(toggle).toHaveAttribute('type', 'button')

  await userEvent.click(toggle)
  expect(input.type).toBe('text')
  await expect.element(toggle).toHaveAttribute('aria-pressed', 'true')

  await userEvent.click(toggle)
  expect(input.type).toBe('password')
  await expect.element(toggle).toHaveAttribute('aria-pressed', 'false')
})

test('Label-less outlined Input, PasswordInput, and Textarea align fieldsets to top-0 and center content', async () => {
  const { container } = await render(
    <div>
      <Input aria-label="External Controller" defaultValue="127.0.0.1:9090" />
      <PasswordInput aria-label="Secret Token" defaultValue="s3cr3t" />
      <Textarea aria-label="Custom Rules" defaultValue="MATCH,DIRECT" />
    </div>,
  )

  const fieldsets = Array.from(container.querySelectorAll('fieldset'))
  expect(fieldsets).toHaveLength(6)

  for (let i = 0; i < fieldsets.length; i += 2) {
    const baseFieldset = fieldsets[i]
    const focusFieldset = fieldsets[i + 1]
    const wrapper = baseFieldset.parentElement!

    expect(getComputedStyle(baseFieldset).top).toBe('0px')
    expect(getComputedStyle(focusFieldset).top).toBe('0px')

    const wrapperRect = wrapper.getBoundingClientRect()
    const baseRect = baseFieldset.getBoundingClientRect()
    expect(Math.abs(baseRect.top - wrapperRect.top)).toBeLessThanOrEqual(1)
    expect(Math.abs(baseRect.height - wrapperRect.height)).toBeLessThanOrEqual(
      1,
    )
  }

  const inputEl = container.querySelector<HTMLInputElement>(
    'input[aria-label="External Controller"]',
  )!
  const inputWrapperRect = inputEl
    .closest('div.group')!
    .querySelector('fieldset')!
    .getBoundingClientRect()
  const inputRect = inputEl.getBoundingClientRect()
  const inputCenterY = inputRect.top + inputRect.height / 2
  const wrapperCenterY = inputWrapperRect.top + inputWrapperRect.height / 2
  expect(Math.abs(inputCenterY - wrapperCenterY)).toBeLessThanOrEqual(1)
})
