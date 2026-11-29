import { expect, test } from 'vitest'
import { render } from 'vitest-browser-react'
import { page } from 'vitest/browser'
import { Popover, PopoverContent, PopoverTrigger } from '@nyanpasu/ui/popover'

test('Popover renders with solid or glass surface and M3E shape tokens', async () => {
  await render(
    <div className="flex gap-4">
      <Popover>
        <PopoverTrigger asChild>
          <button type="button">Open Default</button>
        </PopoverTrigger>
        <PopoverContent>
          <div>Default Popover</div>
        </PopoverContent>
      </Popover>

      <Popover>
        <PopoverTrigger asChild>
          <button type="button">Open Glass</button>
        </PopoverTrigger>
        <PopoverContent surface="glass" shape="large">
          <div>Glass Popover</div>
        </PopoverContent>
      </Popover>
    </div>,
  )

  await page.getByRole('button', { name: 'Open Default' }).click()
  const defaultContent = document.querySelector('[data-slot="popover-content"]')
  expect(defaultContent).not.toBeNull()
  expect(defaultContent?.className).toContain('rounded-extra-large')
  expect(defaultContent?.className).toContain('bg-surface-container-high')
  await expect.element(page.getByText('Default Popover')).toBeVisible()

  await page.getByRole('button', { name: 'Open Glass' }).click()
  const glassContents = document.querySelectorAll(
    '[data-slot="popover-content"]',
  )
  const glassContent = glassContents[glassContents.length - 1]
  expect(glassContent?.className).toContain('rounded-large')
  expect(glassContent?.className).toContain('backdrop-blur-xl')
  await expect.element(page.getByText('Glass Popover')).toBeVisible()
})
