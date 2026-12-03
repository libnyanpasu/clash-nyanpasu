import { expect, test, vi } from 'vitest'
import { render } from 'vitest-browser-react'
import { page, userEvent } from 'vitest/browser'
import {
  SplitButton,
  SplitButtonAction,
  SplitButtonMenuContent,
  SplitButtonMenuItem,
  SplitButtonMenuTrigger,
} from '@nyanpasu/ui/split-button'

test('SplitButton triggers primary action independently and opens menu with chevron rotation and trigger morphing', async () => {
  const onPrimary = vi.fn()
  const onExport = vi.fn()

  await render(
    <SplitButton variant="flat" size="sm">
      <SplitButtonAction onClick={onPrimary}>Save</SplitButtonAction>
      <SplitButtonMenuTrigger aria-label="More save options" />
      <SplitButtonMenuContent>
        <SplitButtonMenuItem onSelect={onExport}>
          Export YAML
        </SplitButtonMenuItem>
      </SplitButtonMenuContent>
    </SplitButton>,
  )

  const primary = page.getByRole('button', { name: 'Save' })
  const trigger = page.getByRole('button', { name: 'More save options' })
  const triggerEl = trigger.element()

  await expect
    .element(primary)
    .toHaveAttribute('data-slot', 'split-button-action')
  await expect
    .element(trigger)
    .toHaveAttribute('data-slot', 'split-button-menu-trigger')
  await expect.element(trigger).toHaveAttribute('aria-expanded', 'false')

  // Primary action fires without opening menu
  await userEvent.click(primary)
  expect(onPrimary).toHaveBeenCalledTimes(1)
  await expect.element(trigger).toHaveAttribute('aria-expanded', 'false')

  // Opening menu morphs trigger to rounded-full and flips chevron state
  await userEvent.click(trigger)
  expect(triggerEl.getAttribute('aria-expanded')).toBe('true')
  expect(triggerEl.className).toContain('rounded-full')

  const chevron = triggerEl.querySelector('[data-slot="split-button-chevron"]')
  expect(chevron?.getAttribute('data-open')).toBe('true')

  const exportItem = page.getByRole('menuitem', { name: 'Export YAML' })
  await expect.element(exportItem).toBeVisible()

  await userEvent.click(exportItem)
  expect(onExport).toHaveBeenCalledTimes(1)
  await expect.element(exportItem).not.toBeInTheDocument()
  await expect.element(trigger).toHaveAttribute('aria-expanded', 'false')
})

test('SplitButton supports xs/tonal geometry and disabled state', async () => {
  const onPrimary = vi.fn()

  await render(
    <div>
      <SplitButton variant="tonal" size="xs">
        <SplitButtonAction onClick={onPrimary}>Quick</SplitButtonAction>
        <SplitButtonMenuTrigger aria-label="Quick options" />
        <SplitButtonMenuContent>
          <SplitButtonMenuItem>Option A</SplitButtonMenuItem>
        </SplitButtonMenuContent>
      </SplitButton>

      <SplitButton variant="stroked" disabled>
        <SplitButtonAction onClick={onPrimary}>Locked</SplitButtonAction>
        <SplitButtonMenuTrigger aria-label="Locked options" />
        <SplitButtonMenuContent>
          <SplitButtonMenuItem>Hidden</SplitButtonMenuItem>
        </SplitButtonMenuContent>
      </SplitButton>
    </div>,
  )

  const quickAction = page.getByRole('button', { name: 'Quick' }).element()
  expect(quickAction.className).toContain('rounded-e-extra-small')
  expect(quickAction.className).toContain('bg-secondary-container')

  const quickTrigger = page
    .getByRole('button', { name: 'Quick options' })
    .element()
  expect(quickTrigger.className).toContain('rounded-s-extra-small')

  const lockedAction = page.getByRole('button', { name: 'Locked' })
  const lockedTrigger = page.getByRole('button', { name: 'Locked options' })
  await expect.element(lockedAction).toBeDisabled()
  await expect.element(lockedTrigger).toBeDisabled()
})
