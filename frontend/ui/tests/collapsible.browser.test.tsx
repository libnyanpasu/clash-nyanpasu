import '../../theme/src/styles/theme.css'
import '@/assets/styles/tailwind.css'
import { expect, test } from 'vitest'
import { render } from 'vitest-browser-react'
import { page, userEvent } from 'vitest/browser'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@nyanpasu/ui/collapsible'

test('Collapsible toggles content mount/unmount with AnimatePresence and updates aria-expanded', async () => {
  const { container } = await render(
    <Collapsible>
      <CollapsibleTrigger>Toggle details</CollapsibleTrigger>
      <CollapsibleContent className="pt-2">
        <p>Hidden diagnostic details</p>
      </CollapsibleContent>
    </Collapsible>,
  )

  const trigger = page.getByRole('button', { name: 'Toggle details' })
  expect(container.querySelector('[data-slot="collapsible"]')).not.toBeNull()
  await expect
    .element(trigger)
    .toHaveAttribute('data-slot', 'collapsible-trigger')
  await expect.element(trigger).toHaveAttribute('aria-expanded', 'false')
  expect(
    container.querySelector('[data-slot="collapsible-content"]'),
  ).toBeNull()

  await userEvent.click(trigger)
  await expect.element(trigger).toHaveAttribute('aria-expanded', 'true')
  await expect
    .poll(() => container.querySelector('[data-slot="collapsible-content"]'))
    .not.toBeNull()
  await expect
    .element(page.getByText('Hidden diagnostic details'))
    .toBeInTheDocument()

  await userEvent.click(trigger)
  await expect.element(trigger).toHaveAttribute('aria-expanded', 'false')
  await expect
    .poll(() => container.querySelector('[data-slot="collapsible-content"]'))
    .toBeNull()
})
