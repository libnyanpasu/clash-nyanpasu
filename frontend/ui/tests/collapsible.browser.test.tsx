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

test('Accordion trigger insets hover pill cleanly inside AccordionItem and spaces expanded content', async () => {
  const { Accordion, AccordionContent, AccordionItem, AccordionTrigger } =
    await import('@nyanpasu/ui/accordion')

  const { container } = await render(
    <Accordion defaultValue="tokens">
      <AccordionItem value="tokens">
        <AccordionTrigger>Single CSS token source</AccordionTrigger>
        <AccordionContent>
          Both @nyanpasu/nyanpasu and @nyanpasu/gallery import tokens.css.
        </AccordionContent>
      </AccordionItem>
    </Accordion>,
  )

  const item = container.querySelector<HTMLElement>(
    '[data-slot="accordion-item"]',
  )!
  const header = container.querySelector<HTMLElement>(
    '[data-slot="accordion-header"]',
  )!
  const trigger = container.querySelector<HTMLElement>(
    '[data-slot="accordion-trigger"]',
  )!
  const contentInner = container.querySelector<HTMLElement>(
    '[data-slot="accordion-content"] > div',
  )!

  expect(trigger.className).toContain('rounded-large')
  expect(trigger.className).toContain('justify-between')
  expect(header.className).toContain('p-1.5')
  expect(contentInner.className).toContain('pt-2')

  const itemRect = item.getBoundingClientRect()
  const triggerRect = trigger.getBoundingClientRect()
  const contentRect = contentInner.getBoundingClientRect()
  expect(triggerRect.left).toBeGreaterThan(itemRect.left)
  expect(triggerRect.right).toBeLessThan(itemRect.right)
  expect(contentRect.top).toBeGreaterThan(triggerRect.bottom)
})
