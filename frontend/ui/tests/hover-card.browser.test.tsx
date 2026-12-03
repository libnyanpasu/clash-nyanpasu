import '../../theme/src/styles/theme.css'
import '@/assets/styles/tailwind.css'
import { expect, test } from 'vitest'
import { render } from 'vitest-browser-react'
import { page } from 'vitest/browser'
import {
  HoverCard,
  HoverCardContent,
  HoverCardTrigger,
} from '@nyanpasu/ui/hover-card'

test('HoverCard opens on hover and supports solid and glass floating surfaces', async () => {
  await render(
    <div className="flex gap-8 p-8">
      <HoverCard openDelay={0} closeDelay={0}>
        <HoverCardTrigger asChild>
          <a href="#solid">Solid Preview Trigger</a>
        </HoverCardTrigger>
        <HoverCardContent surface="solid">
          <div>Solid Hover Card Body</div>
        </HoverCardContent>
      </HoverCard>

      <HoverCard defaultOpen>
        <HoverCardTrigger asChild>
          <a href="#glass">Glass Preview Trigger</a>
        </HoverCardTrigger>
        <HoverCardContent surface="glass">
          <div>Glass Hover Card Body</div>
        </HoverCardContent>
      </HoverCard>
    </div>,
  )

  const glassContent = document.querySelector(
    '[data-slot="hover-card-content"][data-surface="glass"]',
  )
  expect(glassContent).not.toBeNull()
  expect(glassContent?.className).toContain('backdrop-blur-xl')
  await expect.element(page.getByText('Glass Hover Card Body')).toBeVisible()

  await page.getByRole('link', { name: 'Solid Preview Trigger' }).hover()

  await expect
    .poll(() =>
      document.querySelector(
        '[data-slot="hover-card-content"][data-surface="solid"]',
      ),
    )
    .not.toBeNull()
  const solidContent = document.querySelector(
    '[data-slot="hover-card-content"][data-surface="solid"]',
  )
  expect(solidContent?.className).toContain('bg-surface-container-high')
  await expect.element(page.getByText('Solid Hover Card Body')).toBeVisible()
})
