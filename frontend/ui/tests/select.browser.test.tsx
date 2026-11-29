import '../../theme/src/styles/theme.css'
import '@/assets/styles/tailwind.css'
import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, test } from 'vitest'
import { render } from 'vitest-browser-react'
import { page } from 'vitest/browser'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@nyanpasu/ui/select'

function mount(
  element: React.ReactNode,
  onTestFinished: (fn: () => void) => void,
) {
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  onTestFinished(() => {
    root.unmount()
    container.remove()
  })
  root.render(element)
  return container
}

test('Select displays its selected item label while closed before opening and after closing', async ({
  onTestFinished,
}) => {
  function Demo() {
    const [value, setValue] = useState('mihomo')

    return (
      <Select variant="outlined" value={value} onValueChange={setValue}>
        <SelectTrigger aria-label="Proxy core">
          <SelectValue placeholder="Select proxy core" />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="mihomo">Mihomo (Meta)</SelectItem>
          <SelectItem value="clash-rs">Clash RS</SelectItem>
        </SelectContent>
      </Select>
    )
  }

  const container = mount(<Demo />, onTestFinished)

  await expect
    .poll(() => container.querySelector('button[role="combobox"]')?.textContent)
    .toContain('Mihomo (Meta)')
})

test('SelectContent uses M3E notched outline, smooth focus opacity layer, rounded menu surface, and leading checkmark', async () => {
  await render(
    <Select
      variant="outlined"
      surface="glass"
      density="compact"
      defaultValue="mihomo"
    >
      <SelectTrigger aria-label="Proxy core">
        <SelectValue placeholder="Select proxy core" />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="mihomo">Mihomo (Meta)</SelectItem>
        <SelectItem value="clash-rs">Clash RS</SelectItem>
      </SelectContent>
    </Select>,
  )

  const trigger = page.getByRole('combobox', { name: 'Proxy core' })
  const triggerEl = trigger.element()

  const fieldsets = Array.from(triggerEl.querySelectorAll('fieldset'))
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
  expect(baseLegend?.textContent).toBe('Select proxy core')
  expect(focusLegend?.textContent).toBe('Select proxy core')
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

  await trigger.click()

  expect(triggerEl.getAttribute('data-state')).toBe('open')
  await expect.poll(() => getComputedStyle(focusFieldset).opacity).toBe('1')

  const content = document.querySelector('[data-slot="select-content"]')
  expect(content).not.toBeNull()
  expect(content?.className).toContain('rounded-medium')
  expect(content?.className).toContain('p-1')
  expect(content?.className).toContain('backdrop-blur-xl')

  const selectedOption = page.getByRole('option', { name: 'Mihomo (Meta)' })
  await expect.element(selectedOption).toBeVisible()
  const selectedEl = selectedOption.element()
  expect(selectedEl.getAttribute('data-slot')).toBe('select-item')
  expect(selectedEl.className).toContain('rounded-small')
  expect(selectedEl.className).toContain('min-h-10')
  expect(selectedEl.className).toContain(
    'data-[state=checked]:bg-primary-container',
  )

  const indicator = selectedEl.querySelector(
    '[data-slot="select-item-indicator"]',
  )
  expect(indicator).not.toBeNull()
  expect(indicator?.className).not.toContain('ms-auto')
  expect(selectedEl.firstElementChild).toBe(indicator)

  const option = page.getByRole('option', { name: 'Clash RS' })
  await expect.element(option).toBeVisible()
  expect(option.element().getAttribute('data-slot')).toBe('select-item')
  expect(option.element().className).toContain('rounded-small')
  expect(option.element().className).toContain('min-h-10')
})

test('Outlined Select without placeholder omits legend notch and uses full-height outline', async () => {
  await render(
    <Select variant="outlined" defaultValue="mihomo">
      <SelectTrigger aria-label="Proxy core">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="mihomo">Mihomo (Meta)</SelectItem>
      </SelectContent>
    </Select>,
  )

  const triggerEl = page.getByRole('combobox', { name: 'Proxy core' }).element()
  const fieldsets = Array.from(triggerEl.querySelectorAll('fieldset'))
  expect(fieldsets).toHaveLength(2)

  for (const fieldset of fieldsets) {
    expect(fieldset.className).toContain('top-0')
    expect(fieldset.querySelector('legend')).toBeNull()
  }
})
