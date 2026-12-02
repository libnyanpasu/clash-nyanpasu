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

test('Accordion trigger spans item width cleanly and separates expanded content top spacing', async () => {
  const { Accordion, AccordionContent, AccordionItem, AccordionTrigger } =
    await import('@nyanpasu/ui/accordion')

  const { container } = await render(
    <Accordion defaultValue="tokens">
      <AccordionItem value="tokens">
        <AccordionTrigger>Single CSS token source</AccordionTrigger>
        <AccordionContent>
          <span>
            Both @nyanpasu/nyanpasu and @nyanpasu/gallery import tokens.css.
          </span>
        </AccordionContent>
      </AccordionItem>
    </Accordion>,
  )

  const item = container.querySelector<HTMLElement>(
    '[data-slot="accordion-item"]',
  )!
  const trigger = container.querySelector<HTMLElement>(
    '[data-slot="accordion-trigger"]',
  )!
  const contentInner = container.querySelector<HTMLElement>(
    '[data-slot="accordion-content"] > div',
  )!
  const contentText = contentInner.querySelector('span')!

  expect(trigger.className).toContain('justify-between')
  expect(contentInner.className).toContain('pt-3')

  const itemRect = item.getBoundingClientRect()
  const triggerRect = trigger.getBoundingClientRect()
  const textRect = contentText.getBoundingClientRect()
  expect(triggerRect.left).toBe(itemRect.left)
  expect(triggerRect.right).toBe(itemRect.right)
  expect(textRect.top - triggerRect.bottom).toBeGreaterThanOrEqual(10)
})
