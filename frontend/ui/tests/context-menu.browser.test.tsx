import { useState } from 'react'
import { expect, test, vi } from 'vitest'
import { render } from 'vitest-browser-react'
import { page, userEvent } from 'vitest/browser'
import {
  ContextMenu,
  ContextMenuCheckboxItem,
  ContextMenuContent,
  ContextMenuGroup,
  ContextMenuItem,
  ContextMenuLabel,
  ContextMenuRadioGroup,
  ContextMenuRadioItem,
  ContextMenuSeparator,
  ContextMenuShortcut,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  ContextMenuTrigger,
} from '@nyanpasu/ui/context-menu'

test('ContextMenu renders every item kind with its menu slot', async () => {
  const onEdit = vi.fn()

  function Example() {
    const [pinned, setPinned] = useState(false)
    const [mode, setMode] = useState('rule')

    return (
      <ContextMenu>
        <ContextMenuTrigger asChild>
          <div data-testid="ctx-target">Right click target</div>
        </ContextMenuTrigger>

        <ContextMenuContent>
          <ContextMenuGroup>
            <ContextMenuLabel>Actions</ContextMenuLabel>
            <ContextMenuItem onSelect={onEdit}>
              Edit
              <ContextMenuShortcut>⌘E</ContextMenuShortcut>
            </ContextMenuItem>
            <ContextMenuItem disabled>Disabled Action</ContextMenuItem>
          </ContextMenuGroup>

          <ContextMenuSeparator />

          <ContextMenuGroup>
            <ContextMenuCheckboxItem
              checked={pinned}
              onCheckedChange={setPinned}
            >
              Pinned
            </ContextMenuCheckboxItem>

            <ContextMenuSub>
              <ContextMenuSubTrigger>Mode</ContextMenuSubTrigger>
              <ContextMenuSubContent>
                <ContextMenuRadioGroup value={mode} onValueChange={setMode}>
                  <ContextMenuRadioItem value="rule">Rule</ContextMenuRadioItem>
                  <ContextMenuRadioItem value="global">
                    Global
                  </ContextMenuRadioItem>
                </ContextMenuRadioGroup>
              </ContextMenuSubContent>
            </ContextMenuSub>
          </ContextMenuGroup>
        </ContextMenuContent>
      </ContextMenu>
    )
  }

  await render(<Example />)

  const target = page.getByTestId('ctx-target')
  await userEvent.click(target, { button: 'right' })

  const content = document.querySelector('[data-slot="context-menu-content"]')
  expect(content).not.toBeNull()

  const editItem = page.getByRole('menuitem', { name: /Edit/ })
  await expect.element(editItem).toBeVisible()
  expect(editItem.element().getAttribute('data-slot')).toBe('context-menu-item')

  const disabledItem = page.getByRole('menuitem', { name: 'Disabled Action' })
  expect(disabledItem.element().className).toContain(
    'data-[disabled]:opacity-38',
  )

  const checkboxItem = page.getByRole('menuitemcheckbox', { name: 'Pinned' })
  expect(checkboxItem.element().getAttribute('data-slot')).toBe(
    'context-menu-checkbox-item',
  )

  const modeTrigger = page.getByRole('menuitem', { name: 'Mode' })
  modeTrigger.element().focus()
  await userEvent.keyboard('{ArrowRight}')

  const globalRadio = page.getByRole('menuitemradio', { name: 'Global' })
  await expect.element(globalRadio).toBeVisible()
  expect(globalRadio.element().getAttribute('data-slot')).toBe(
    'context-menu-radio-item',
  )

  await globalRadio.click()
  await expect.element(content as HTMLElement).not.toBeInTheDocument()
})

test('ContextMenu is compact for a mouse and comfortable for touch', async () => {
  await render(
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <div data-testid="density-target">Density target</div>
      </ContextMenuTrigger>
      <ContextMenuContent>
        <ContextMenuItem>Edit</ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>,
  )

  const target = page.getByTestId('density-target')
  const item = page.getByRole('menuitem', { name: 'Edit' })

  await userEvent.click(target, { button: 'right' })
  await expect.element(item).toHaveClass('min-h-9')

  await userEvent.keyboard('{Escape}')
  await expect.element(item).not.toBeInTheDocument()

  target.element().dispatchEvent(
    new PointerEvent('pointerdown', {
      bubbles: true,
      cancelable: true,
      pointerId: 1,
      pointerType: 'touch',
      isPrimary: true,
    }),
  )
  await expect.element(item).toHaveClass('min-h-13')

  await userEvent.keyboard('{Escape}')
  await expect.element(item).not.toBeInTheDocument()

  await userEvent.click(target, { button: 'right' })
  await expect.element(item).toHaveClass('min-h-9')
})

test('opening ContextMenu never covers the pointer', async () => {
  await render(
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <div data-testid="pointer-target" style={{ width: 96, height: 96 }} />
      </ContextMenuTrigger>
      <ContextMenuContent>
        <ContextMenuItem>Edit</ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>,
  )

  const target = page.getByTestId('pointer-target').element()
  const rect = target.getBoundingClientRect()
  const clientX = rect.left + 48
  target.dispatchEvent(
    new MouseEvent('contextmenu', {
      bubbles: true,
      cancelable: true,
      button: 2,
      clientX,
      clientY: rect.top + 48,
    }),
  )

  const lefts: number[] = []
  await expect
    .poll(
      () => {
        const content = document.querySelector<HTMLElement>(
          '[data-slot="context-menu-content"]',
        )
        // Radix parks the content off screen until it has a position.
        if (content?.dataset.side) {
          lefts.push(content.getBoundingClientRect().left)
        }
        return content && getComputedStyle(content).transform
      },
      { interval: 5 },
    )
    .toBe('none')

  const visible = lefts.filter((left) => left > 0)
  expect(visible.length).toBeGreaterThan(0)
  expect(Math.min(...visible)).toBeGreaterThan(clientX)
})

test('flipped ContextMenu submenu stays interactive when pointer moves directly into it', async () => {
  await page.viewport(360, 420)
  const onMove = vi.fn()

  await render(
    <div style={{ display: 'flex', justifyContent: 'flex-end', padding: 8 }}>
      <ContextMenu>
        <ContextMenuTrigger asChild>
          <div
            data-testid="right-edge-target"
            style={{ width: 96, padding: 8 }}
          >
            Right edge
          </div>
        </ContextMenuTrigger>

        <ContextMenuContent>
          <ContextMenuItem>Rename</ContextMenuItem>

          <ContextMenuSub>
            <ContextMenuSubTrigger>Move to folder</ContextMenuSubTrigger>
            <ContextMenuSubContent style={{ width: 160 }}>
              <ContextMenuItem onSelect={onMove}>Home</ContextMenuItem>
            </ContextMenuSubContent>
          </ContextMenuSub>
        </ContextMenuContent>
      </ContextMenu>
    </div>,
  )

  await userEvent.click(page.getByTestId('right-edge-target'), {
    button: 'right',
  })
  await page.getByRole('menuitem', { name: 'Move to folder' }).click()

  await expect
    .poll(
      () =>
        document.querySelector<HTMLElement>(
          '[data-slot="context-menu-sub-content"]',
        )?.dataset.side,
    )
    .toBe('left')

  await page.getByRole('menuitem', { name: 'Home' }).click()

  expect(onMove).toHaveBeenCalledOnce()
})
