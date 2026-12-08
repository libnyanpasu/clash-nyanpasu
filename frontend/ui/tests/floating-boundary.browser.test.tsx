import '../../theme/src/styles/theme.css'
import '@/assets/styles/tailwind.css'
import { useState } from 'react'
import { expect, test } from 'vitest'
import { render } from 'vitest-browser-react'
import { page } from 'vitest/browser'
import { FloatingBoundaryProvider } from '@nyanpasu/ui/floating-boundary'
import {
  HoverCard,
  HoverCardContent,
  HoverCardTrigger,
} from '@nyanpasu/ui/hover-card'
import {
  Menubar,
  MenubarContent,
  MenubarItem,
  MenubarMenu,
  MenubarTrigger,
} from '@nyanpasu/ui/menubar'
import { Popover, PopoverContent, PopoverTrigger } from '@nyanpasu/ui/popover'
import {
  SharedTooltip,
  SharedTooltipTrigger,
} from '@nyanpasu/ui/shared-tooltip'

const TOP_CHROME_HEIGHT = 88

function BoundedWindowHarness() {
  const [boundary, setBoundary] = useState<HTMLDivElement | null>(null)

  return (
    <div className="flex h-dvh w-full flex-col overflow-hidden">
      <div
        data-testid="top-chrome"
        style={{ height: TOP_CHROME_HEIGHT }}
        className="flex shrink-0 items-center px-3"
      >
        <Menubar>
          <MenubarMenu>
            <MenubarTrigger>File</MenubarTrigger>
            <MenubarContent>
              <MenubarItem>Open</MenubarItem>
            </MenubarContent>
          </MenubarMenu>
        </Menubar>
      </div>

      <div
        ref={setBoundary}
        data-testid="content-boundary"
        className="relative flex min-h-0 flex-1 flex-col p-4"
      >
        <FloatingBoundaryProvider boundary={boundary}>
          <div className="flex items-start gap-4">
            <SharedTooltip openDelay={0} closeDelay={0} side="top">
              <SharedTooltipTrigger
                content={
                  <div style={{ height: 120, width: 180 }}>
                    Shared Tooltip History
                  </div>
                }
              >
                <button type="button">Delay Trigger</button>
              </SharedTooltipTrigger>
            </SharedTooltip>

            <HoverCard defaultOpen>
              <HoverCardTrigger asChild>
                <button type="button">Hover Trigger</button>
              </HoverCardTrigger>
              <HoverCardContent side="top">
                <div style={{ height: 120 }}>Bounded Hover Card</div>
              </HoverCardContent>
            </HoverCard>

            <Popover>
              <PopoverTrigger asChild>
                <button type="button">Popover Trigger</button>
              </PopoverTrigger>
              <PopoverContent side="top">
                <div style={{ height: 120 }}>Bounded Popover</div>
              </PopoverContent>
            </Popover>
          </div>
        </FloatingBoundaryProvider>
      </div>
    </div>
  )
}

test('content-anchored overlays flip below top chrome while Menubar stays exempt', async () => {
  await render(<BoundedWindowHarness />)

  const boundary = document.querySelector(
    '[data-testid="content-boundary"]',
  ) as HTMLElement
  expect(boundary).not.toBeNull()
  const boundaryTop = boundary.getBoundingClientRect().top
  expect(boundaryTop).toBeGreaterThanOrEqual(TOP_CHROME_HEIGHT)

  // HoverCard with side="top" near the top edge must flip to stay below top chrome.
  await expect
    .poll(() => {
      const content = document.querySelector('[data-slot="hover-card-content"]')
      return content?.getAttribute('data-side')
    })
    .toBe('bottom')
  const hoverCardRect = document
    .querySelector('[data-slot="hover-card-content"]')!
    .getBoundingClientRect()
  expect(hoverCardRect.top).toBeGreaterThanOrEqual(boundaryTop)

  // SharedTooltip (default side="top") must flip to stay below top chrome.
  await page.getByRole('button', { name: 'Delay Trigger' }).hover()
  await expect
    .poll(() => {
      const tooltip = document.querySelector('[role="tooltip"]')
      return tooltip?.getAttribute('data-side')
    })
    .toBe('bottom')
  const tooltipRect = document
    .querySelector('[role="tooltip"]')!
    .getBoundingClientRect()
  expect(tooltipRect.top).toBeGreaterThanOrEqual(boundaryTop)

  // Popover with side="top" must flip to stay below top chrome.
  await page.getByRole('button', { name: 'Popover Trigger' }).click()
  await expect
    .poll(() => {
      const popover = document.querySelector('[data-slot="popover-content"]')
      return popover?.getAttribute('data-side')
    })
    .toBe('bottom')
  const popoverRect = document
    .querySelector('[data-slot="popover-content"]')!
    .getBoundingClientRect()
  expect(popoverRect.top).toBeGreaterThanOrEqual(boundaryTop)

  // Menubar inside top chrome opens normally without being constrained by content boundary.
  await page.getByRole('menuitem', { name: 'File' }).click()
  await expect
    .element(page.getByRole('menuitem', { name: 'Open' }))
    .toBeVisible()
})
