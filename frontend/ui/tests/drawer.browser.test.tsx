import '@/assets/styles/tailwind.css'
import { useState } from 'react'
import { expect, test } from 'vitest'
import { render } from 'vitest-browser-react'
import { page, userEvent } from 'vitest/browser'
import {
  Drawer,
  DrawerClose,
  DrawerContent,
  DrawerHandle,
  DrawerTitle,
} from '../src/drawer'

function Harness() {
  const [open, setOpen] = useState(true)
  const [reopens, setReopens] = useState(0)
  const [clicks, setClicks] = useState(0)

  return (
    <>
      <button onClick={() => setClicks((value) => value + 1)}>
        Page action
      </button>
      <output data-testid="clicks">{clicks}</output>
      <output data-testid="reopens">{reopens}</output>
      <Drawer open={open} onOpenChange={setOpen}>
        <DrawerContent
          aria-describedby={undefined}
          style={{
            position: 'fixed',
            bottom: 0,
            left: 0,
            width: 300,
            height: 200,
            background: 'white',
          }}
        >
          <DrawerHandle />
          <DrawerTitle>Test drawer</DrawerTitle>
          <button
            onClick={() => {
              setOpen(false)
              requestAnimationFrame(() => {
                setOpen(true)
                setReopens((value) => value + 1)
              })
            }}
          >
            Close and reopen
          </button>
          <DrawerClose>Close drawer</DrawerClose>
        </DrawerContent>
      </Drawer>
    </>
  )
}

const drawerOffset = () => {
  const drawer = document.querySelector<HTMLElement>(
    '[data-slot=drawer-content]',
  )

  return drawer
    ? new DOMMatrix(getComputedStyle(drawer).transform).m42
    : Number.POSITIVE_INFINITY
}

const overlayOpacity = () => {
  const overlay = document.querySelector<HTMLElement>(
    '[data-slot=drawer-overlay]',
  )

  return overlay ? Number(getComputedStyle(overlay).opacity) : 0
}

function dispatchPointer(
  target: EventTarget,
  type: string,
  clientY: number,
  {
    clientX = 150,
    pointerId = 1,
    button = 0,
  }: { clientX?: number; pointerId?: number; button?: number } = {},
) {
  target.dispatchEvent(
    new PointerEvent(type, {
      bubbles: true,
      cancelable: true,
      pointerId,
      pointerType: 'mouse',
      isPrimary: true,
      button,
      buttons: type === 'pointerup' || type === 'pointercancel' ? 0 : 1,
      clientX,
      clientY,
    }),
  )
}

// Three animated reopen cycles can exhaust the 15s browser test budget on CI,
// leaving the final click with less than a second for its actionability checks.
test(
  'reopening during exit keeps one modal and eventually releases page clicks',
  { timeout: 30_000 },
  async ({ onTestFinished }) => {
    const view = await render(<Harness />)
    onTestFinished(() => view.unmount())

    for (let reopen = 1; reopen <= 3; reopen++) {
      await userEvent.click(
        page.getByRole('button', { name: 'Close and reopen' }),
      )
      await expect
        .element(page.getByTestId('reopens'))
        .toHaveTextContent(String(reopen))
      await expect
        .element(page.getByRole('dialog'))
        .toHaveAttribute('data-state', 'open')
      expect(
        document.querySelectorAll('[data-slot=drawer-content]'),
      ).toHaveLength(1)
      expect(
        document.querySelectorAll('[data-slot=drawer-overlay]'),
      ).toHaveLength(1)
    }

    await userEvent.click(page.getByRole('button', { name: 'Close drawer' }))
    await expect
      .poll(() => document.querySelector('[data-slot=drawer-content]'))
      .toBeNull()
    expect(document.querySelector('[data-slot=drawer-overlay]')).toBeNull()
    expect(document.body.style.pointerEvents).not.toBe('none')
    await userEvent.click(page.getByRole('button', { name: 'Page action' }))
    await expect.element(page.getByTestId('clicks')).toHaveTextContent('1')
  },
)

test('dragging the handle down past threshold dismisses the drawer', async ({
  onTestFinished,
}) => {
  const view = await render(<Harness />)
  onTestFinished(() => view.unmount())

  await expect.poll(drawerOffset, { timeout: 5000 }).toBeLessThan(0.05)
  await expect.poll(overlayOpacity, { timeout: 5000 }).toBeGreaterThan(0.99)

  const handle = document.querySelector<HTMLElement>(
    '[data-slot=drawer-handle]',
  )!
  const beforeDrag = drawerOffset()
  const startY = handle.getBoundingClientRect().top + 10

  dispatchPointer(handle, 'pointerdown', startY)
  dispatchPointer(window, 'pointermove', startY + 100)

  await expect.poll(() => handle.dataset.dragging).toBe('true')
  await expect.poll(drawerOffset).toBeCloseTo(beforeDrag + 100, 0)
  await expect.poll(overlayOpacity).toBeCloseTo(0.5, 1)

  dispatchPointer(window, 'pointerup', startY + 100)

  await expect
    .poll(() => document.querySelector('[data-slot=drawer-content]'))
    .toBeNull()
  expect(document.querySelector('[data-slot=drawer-overlay]')).toBeNull()
  expect(document.body.style.pointerEvents).not.toBe('none')
  await userEvent.click(page.getByRole('button', { name: 'Page action' }))
  await expect.element(page.getByTestId('clicks')).toHaveTextContent('1')
})

test('a short downward drag snaps back open and upward drag clamps at bottom', async ({
  onTestFinished,
}) => {
  const view = await render(<Harness />)
  onTestFinished(() => view.unmount())

  await expect.poll(drawerOffset, { timeout: 5000 }).toBeLessThan(0.05)

  const handle = document.querySelector<HTMLElement>(
    '[data-slot=drawer-handle]',
  )!
  const beforeDrag = drawerOffset()
  const startY = handle.getBoundingClientRect().top + 10

  // Dragging upward should clamp at y = 0 so the bottom edge never lifts.
  dispatchPointer(handle, 'pointerdown', startY)
  dispatchPointer(window, 'pointermove', startY - 40)
  await expect.poll(() => handle.dataset.dragging).toBe('true')
  expect(drawerOffset()).toBe(0)

  // Dragging slightly downward below the 35% threshold should snap back open.
  dispatchPointer(window, 'pointermove', startY + 30)
  await expect.poll(drawerOffset).toBeCloseTo(beforeDrag + 30, 0)

  // Pause briefly so release velocity settles to 0 and does not trigger flick dismissal.
  await new Promise((resolve) => setTimeout(resolve, 100))
  dispatchPointer(window, 'pointerup', startY + 30)
  // Simulate the trailing click emitted by a real browser after pointerup.
  handle.dispatchEvent(new MouseEvent('click', { bubbles: true }))

  await expect.poll(() => handle.dataset.dragging).toBeUndefined()
  await expect.poll(drawerOffset, { timeout: 5000 }).toBeLessThan(1)
  await expect.poll(overlayOpacity, { timeout: 5000 }).toBeGreaterThan(0.99)
  await expect.element(page.getByRole('dialog')).toBeVisible()
})

test('a fast downward flick on the handle dismisses the drawer', async ({
  onTestFinished,
}) => {
  const view = await render(<Harness />)
  onTestFinished(() => view.unmount())

  await expect.poll(drawerOffset, { timeout: 5000 }).toBeLessThan(1)

  const handle = document.querySelector<HTMLElement>(
    '[data-slot=drawer-handle]',
  )!
  const startY = handle.getBoundingClientRect().top + 10

  dispatchPointer(handle, 'pointerdown', startY)
  await new Promise((resolve) => setTimeout(resolve, 16))
  dispatchPointer(window, 'pointermove', startY + 30)
  dispatchPointer(window, 'pointerup', startY + 30)

  await expect
    .poll(() => document.querySelector('[data-slot=drawer-content]'))
    .toBeNull()
})

test('the handle supports single-click dismissal', async ({
  onTestFinished,
}) => {
  const view = await render(<Harness />)
  onTestFinished(() => view.unmount())

  await expect.poll(drawerOffset, { timeout: 5000 }).toBeLessThan(1)

  await userEvent.click(page.getByRole('button', { name: 'Drag to dismiss' }))

  await expect
    .poll(() => document.querySelector('[data-slot=drawer-content]'))
    .toBeNull()
})

test('the handle supports ArrowDown keyboard dismissal', async ({
  onTestFinished,
}) => {
  const view = await render(<Harness />)
  onTestFinished(() => view.unmount())

  await expect.poll(drawerOffset, { timeout: 5000 }).toBeLessThan(1)

  const handle = document.querySelector<HTMLElement>(
    '[data-slot=drawer-handle]',
  )!
  handle.focus()
  await userEvent.keyboard('{ArrowDown}')

  await expect
    .poll(() => document.querySelector('[data-slot=drawer-content]'))
    .toBeNull()
})

test('the handle remains horizontally centered even when unlayered button margin resets apply', async ({
  onTestFinished,
}) => {
  const style = document.createElement('style')
  style.textContent = ':where(button, input, select) { margin: 0; }'
  document.head.append(style)
  onTestFinished(() => style.remove())

  const view = await render(<Harness />)
  onTestFinished(() => view.unmount())

  await expect.poll(drawerOffset, { timeout: 5000 }).toBeLessThan(0.05)

  const content = document.querySelector<HTMLElement>(
    '[data-slot=drawer-content]',
  )!
  const handle = document.querySelector<HTMLElement>(
    '[data-slot=drawer-handle]',
  )!
  const pill = handle.firstElementChild as HTMLElement

  const contentRect = content.getBoundingClientRect()
  const handleRect = handle.getBoundingClientRect()
  const pillRect = pill.getBoundingClientRect()

  const contentCenterX = contentRect.left + contentRect.width / 2
  const handleCenterX = handleRect.left + handleRect.width / 2
  const pillCenterX = pillRect.left + pillRect.width / 2

  expect(Math.abs(handleCenterX - contentCenterX)).toBeLessThan(1)
  expect(Math.abs(pillCenterX - contentCenterX)).toBeLessThan(1)
})
