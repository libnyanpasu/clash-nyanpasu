import '@/assets/styles/tailwind.css'
import '@/assets/styles/index.css'
import { afterEach, expect, test, vi } from 'vitest'
import { render } from 'vitest-browser-react'
import { page, userEvent } from 'vitest/browser'
import { ContextMenuItem } from '@nyanpasu/ui/context-menu'
import ContextMenuProvider, {
  RegisterContextMenu,
  RegisterContextMenuContent,
  RegisterContextMenuTrigger,
} from '@/components/providers/context-menu-provider'
import { m } from '@/paraglide/messages'

vi.mock('@/utils/clipboard', () => ({
  readClipboardText: vi.fn(async () => ''),
  writeClipboardText: vi.fn(async () => {}),
}))

const dispatchLongPress = (
  target: Element,
  pointerType: 'touch' | 'pen' = 'touch',
) => {
  const rect = target.getBoundingClientRect()
  const clientX = rect.left + rect.width / 2
  const clientY = rect.top + rect.height / 2

  target.dispatchEvent(
    new PointerEvent('pointerdown', {
      bubbles: true,
      cancelable: true,
      button: 0,
      pointerId: 1,
      pointerType,
      isPrimary: true,
      clientX,
      clientY,
    }),
  )
}

function Harness({
  onActionA,
  onActionB,
}: {
  onActionA?: () => void
  onActionB?: () => void
}) {
  return (
    <ContextMenuProvider>
      <div className="flex flex-col gap-4 p-4">
        <RegisterContextMenu>
          <RegisterContextMenuTrigger asChild>
            <div data-testid="region-a" className="h-24 w-48 select-none">
              <div data-testid="child-a" className="h-full w-full">
                Region A
              </div>
            </div>
          </RegisterContextMenuTrigger>

          <RegisterContextMenuContent>
            <ContextMenuItem onSelect={onActionA}>Action A</ContextMenuItem>
          </RegisterContextMenuContent>
        </RegisterContextMenu>

        <RegisterContextMenu>
          <RegisterContextMenuTrigger asChild>
            <div data-testid="region-b" className="h-24 w-48 select-none">
              <span data-testid="child-b">Region B</span>
            </div>
          </RegisterContextMenuTrigger>

          <RegisterContextMenuContent>
            <ContextMenuItem onSelect={onActionB}>Action B</ContextMenuItem>
          </RegisterContextMenuContent>
        </RegisterContextMenu>

        <RegisterContextMenu>
          <RegisterContextMenuTrigger asChild>
            <div data-testid="region-text" className="flex flex-col gap-2">
              <p data-testid="selectable-text" className="select-text">
                Selectable log entry
              </p>
              <input
                data-testid="text-input"
                type="text"
                defaultValue="Editable text"
              />
            </div>
          </RegisterContextMenuTrigger>

          <RegisterContextMenuContent>
            <ContextMenuItem>Region Text Action</ContextMenuItem>
          </RegisterContextMenuContent>
        </RegisterContextMenu>
      </div>
    </ContextMenuProvider>
  )
}

afterEach(() => {
  window.getSelection()?.removeAllRanges()
})

test('first mouse right-click opens registered menu items', async () => {
  await render(<Harness />)

  await userEvent.click(page.getByTestId('child-b'), { button: 'right' })

  await expect
    .element(page.getByRole('menuitem', { name: 'Action B' }))
    .toBeVisible()
})

test('touch long-press opens registered menu items from a nested element', async () => {
  await render(<Harness />)

  dispatchLongPress(page.getByTestId('child-a').element(), 'touch')

  await expect
    .element(page.getByRole('menuitem', { name: 'Action A' }))
    .toBeVisible()
})

test('pen long-press opens registered menu items', async () => {
  await render(<Harness />)

  dispatchLongPress(page.getByTestId('child-b').element(), 'pen')

  await expect
    .element(page.getByRole('menuitem', { name: 'Action B' }))
    .toBeVisible()
})

test('touch long-press updates target instead of reusing previous mouse right-click target', async () => {
  await render(<Harness />)

  await userEvent.click(page.getByTestId('child-a'), { button: 'right' })
  await expect
    .element(page.getByRole('menuitem', { name: 'Action A' }))
    .toBeVisible()

  await userEvent.keyboard('{Escape}')
  await expect
    .element(page.getByRole('menuitem', { name: 'Action A' }))
    .not.toBeInTheDocument()

  dispatchLongPress(page.getByTestId('child-b').element(), 'touch')

  await expect
    .element(page.getByRole('menuitem', { name: 'Action B' }))
    .toBeVisible()
  expect(page.getByRole('menuitem', { name: 'Action A' }).query()).toBeNull()
})

test('touch long-press on another region while menu is open opens the new region menu', async () => {
  await render(<Harness />)

  await userEvent.click(page.getByTestId('child-a'), { button: 'right' })
  await expect
    .element(page.getByRole('menuitem', { name: 'Action A' }))
    .toBeVisible()

  dispatchLongPress(page.getByTestId('child-b').element(), 'touch')

  await expect
    .element(page.getByRole('menuitem', { name: 'Action B' }))
    .toBeVisible()
  expect(page.getByRole('menuitem', { name: 'Action A' }).query()).toBeNull()
})

test('contextmenu event without prior pointerdown opens registered menu items', async () => {
  await render(<Harness />)

  const target = page.getByTestId('child-b').element()
  const rect = target.getBoundingClientRect()

  target.dispatchEvent(
    new MouseEvent('contextmenu', {
      bubbles: true,
      cancelable: true,
      button: 0,
      clientX: rect.left + rect.width / 2,
      clientY: rect.top + rect.height / 2,
    }),
  )

  await expect
    .element(page.getByRole('menuitem', { name: 'Action B' }))
    .toBeVisible()
})

test('mouse right-click preserves text selection captured on pointerdown', async () => {
  await render(<Harness />)

  const target = page.getByTestId('selectable-text').element()
  const range = document.createRange()
  range.selectNodeContents(target)
  const selection = window.getSelection()!
  selection.removeAllRanges()
  selection.addRange(range)

  const rect = target.getBoundingClientRect()
  const coords = {
    bubbles: true,
    cancelable: true,
    button: 2,
    clientX: rect.left + rect.width / 2,
    clientY: rect.top + rect.height / 2,
  }

  target.dispatchEvent(
    new PointerEvent('pointerdown', {
      ...coords,
      pointerId: 1,
      pointerType: 'mouse',
      isPrimary: true,
    }),
  )

  // Simulate browsers clearing selection before contextmenu fires.
  selection.removeAllRanges()

  target.dispatchEvent(new MouseEvent('contextmenu', coords))

  const copyItem = page.getByRole('menuitem', {
    name: new RegExp(`^${m.common_copy()}`),
  })
  await expect.element(copyItem).toBeVisible()
  expect(copyItem.element().getAttribute('data-disabled')).toBeNull()

  const menuContent = document.querySelector<HTMLElement>(
    '[data-slot="context-menu-content"]',
  )
  expect(menuContent?.className).toContain('backdrop-blur-xl')

  const highlight = document.querySelector<HTMLElement>(
    '[aria-hidden="true"] .bg-primary-container\\/55',
  )
  expect(highlight).not.toBeNull()
})

test('touch long-press on selectable text leaves native selection unobstructed', async () => {
  await render(<Harness />)

  const target = page.getByTestId('selectable-text').element()
  dispatchLongPress(target, 'touch')

  // Wait past Radix's 700ms long-press timer to confirm the menu stays closed.
  await new Promise((resolve) => setTimeout(resolve, 800))

  expect(
    document.querySelector('[data-slot="context-menu-content"]'),
  ).toBeNull()
})

test('touch long-press on text input leaves native caret and selection unobstructed', async () => {
  await render(<Harness />)

  const input = page.getByTestId('text-input').element()
  dispatchLongPress(input, 'touch')

  await new Promise((resolve) => setTimeout(resolve, 800))

  expect(
    document.querySelector('[data-slot="context-menu-content"]'),
  ).toBeNull()
})

test('touch contextmenu event on selectable text is neither prevented nor hijacked', async () => {
  await render(<Harness />)

  const target = page.getByTestId('selectable-text').element()
  dispatchLongPress(target, 'touch')

  const contextMenuEvent = new MouseEvent('contextmenu', {
    bubbles: true,
    cancelable: true,
    button: 0,
  })
  const notPrevented = target.dispatchEvent(contextMenuEvent)

  expect(notPrevented).toBe(true)
  expect(
    document.querySelector('[data-slot="context-menu-content"]'),
  ).toBeNull()
})

test('mouse right-click on selectable text still opens registered menu items', async () => {
  await render(<Harness />)

  await userEvent.click(page.getByTestId('selectable-text'), {
    button: 'right',
  })

  await expect
    .element(page.getByRole('menuitem', { name: 'Region Text Action' }))
    .toBeVisible()
})

test('right-clicking elsewhere while a context menu is open shows the new target items', async () => {
  await render(<Harness />)

  await userEvent.click(page.getByTestId('child-a'), { button: 'right' })
  await expect
    .element(page.getByRole('menuitem', { name: 'Action A' }))
    .toBeVisible()

  const rightClickAt = async (element: Element) => {
    // Allow Radix DismissableLayer's setTimeout(0) pointerdown listener to attach.
    await new Promise((resolve) => setTimeout(resolve, 20))

    const rect = element.getBoundingClientRect()
    const clientX = rect.left + rect.width / 2
    const clientY = rect.top + rect.height / 2
    const coords = {
      bubbles: true,
      cancelable: true,
      button: 2,
      clientX,
      clientY,
    }

    // While the previous modal menu is open, body has pointer-events: none, so
    // pointerdown hits <html> and dismisses the open menu.
    const downTarget = document.elementFromPoint(clientX, clientY) ?? element
    downTarget.dispatchEvent(
      new PointerEvent('pointerdown', {
        ...coords,
        pointerId: 1,
        pointerType: 'mouse',
        isPrimary: true,
      }),
    )

    // Once React removes pointer-events: none, mouse-up/WM_CONTEXTMENU hits the
    // element under the pointer.
    await expect.poll(() => document.body.style.pointerEvents).not.toBe('none')

    const upTarget = document.elementFromPoint(clientX, clientY) ?? element
    upTarget.dispatchEvent(new MouseEvent('contextmenu', coords))
  }

  // Right-click Region B while Region A's modal menu is open.
  await rightClickAt(page.getByTestId('child-b').element())
  await expect
    .element(page.getByRole('menuitem', { name: 'Action B' }))
    .toBeVisible()
  expect(page.getByRole('menuitem', { name: 'Action A' }).query()).toBeNull()

  // Right-click Region A again while Region B's modal menu is open.
  await rightClickAt(page.getByTestId('child-a').element())
  await expect
    .element(page.getByRole('menuitem', { name: 'Action A' }))
    .toBeVisible()
  expect(page.getByRole('menuitem', { name: 'Action B' }).query()).toBeNull()

  // Also cover reopening on the same target after a touch long-press.
  await userEvent.keyboard('{Escape}')
  await expect
    .element(page.getByRole('menuitem', { name: 'Action A' }))
    .not.toBeInTheDocument()

  dispatchLongPress(page.getByTestId('child-a').element(), 'touch')
  await expect
    .element(page.getByRole('menuitem', { name: 'Action A' }))
    .toBeVisible()

  await rightClickAt(page.getByTestId('child-a').element())
  await expect
    .element(page.getByRole('menuitem', { name: 'Action A' }))
    .toBeVisible()
})

test('mouse right-click after a touch tap on selectable text still opens the menu', async () => {
  await render(<Harness />)

  const target = page.getByTestId('selectable-text').element()
  dispatchLongPress(target, 'touch')
  target.dispatchEvent(
    new PointerEvent('pointerup', {
      bubbles: true,
      cancelable: true,
      button: 0,
      pointerId: 1,
      pointerType: 'touch',
      isPrimary: true,
    }),
  )

  await userEvent.click(page.getByTestId('selectable-text'), {
    button: 'right',
  })

  await expect
    .element(page.getByRole('menuitem', { name: 'Region Text Action' }))
    .toBeVisible()
})
