import '../../theme/src/styles/theme.css'
import '@/assets/styles/tailwind.css'
import { expect, test } from 'vitest'
import { render } from 'vitest-browser-react'
import { page, userEvent } from 'vitest/browser'
import {
  AdaptiveDialog,
  AdaptiveDialogBody,
  AdaptiveDialogClose,
  AdaptiveDialogContent,
  AdaptiveDialogDescription,
  AdaptiveDialogFooter,
  AdaptiveDialogHeader,
  AdaptiveDialogTitle,
  AdaptiveDialogTrigger,
  Sheet,
  SheetBody,
  SheetClose,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from '@nyanpasu/ui/sheet'

test('Sheet slides from right or left with M3E rounded inner edges and dismisses cleanly', async () => {
  await render(
    <div className="flex gap-4">
      <Sheet>
        <SheetTrigger asChild>
          <button type="button">Open Right Sheet</button>
        </SheetTrigger>
        <SheetContent side="right" size="md">
          <SheetHeader>
            <SheetTitle>Inspector</SheetTitle>
            <SheetDescription>Connection details</SheetDescription>
          </SheetHeader>
          <SheetBody>
            <div>Body Content</div>
          </SheetBody>
          <SheetFooter>
            <SheetClose>Close Sheet</SheetClose>
          </SheetFooter>
        </SheetContent>
      </Sheet>

      <Sheet>
        <SheetTrigger asChild>
          <button type="button">Open Left Sheet</button>
        </SheetTrigger>
        <SheetContent side="left" size="sm">
          <SheetHeader>
            <SheetTitle>Filters</SheetTitle>
          </SheetHeader>
          <SheetFooter>
            <SheetClose>Done</SheetClose>
          </SheetFooter>
        </SheetContent>
      </Sheet>
    </div>,
  )

  await page.getByRole('button', { name: 'Open Right Sheet' }).click()
  const rightSheet = document.querySelector('[data-slot="sheet-content"]')
  expect(rightSheet).not.toBeNull()
  expect(rightSheet?.getAttribute('data-side')).toBe('right')
  expect(rightSheet?.className).toContain('rounded-l-extra-large')
  expect(rightSheet?.className).toContain('bg-surface-container-low')
  await expect.element(page.getByText('Body Content')).toBeVisible()

  await page.getByRole('button', { name: 'Close Sheet' }).click()
  await expect
    .poll(() => document.querySelector('[data-slot="sheet-content"]'))
    .toBeNull()

  await page.getByRole('button', { name: 'Open Left Sheet' }).click()
  const leftSheet = document.querySelector('[data-slot="sheet-content"]')
  expect(leftSheet).not.toBeNull()
  expect(leftSheet?.getAttribute('data-side')).toBe('left')
  expect(leftSheet?.className).toContain('rounded-r-extra-large')

  await userEvent.keyboard('{Escape}')
  await expect
    .poll(() => document.querySelector('[data-slot="sheet-content"]'))
    .toBeNull()
})

test('Sheet blocks Escape dismissal when dismissible is false', async () => {
  await render(
    <Sheet defaultOpen>
      <SheetContent dismissible={false}>
        <SheetHeader>
          <SheetTitle>Locked Sheet</SheetTitle>
        </SheetHeader>
        <SheetFooter>
          <SheetClose>Explicit Close</SheetClose>
        </SheetFooter>
      </SheetContent>
    </Sheet>,
  )

  await expect.element(page.getByText('Locked Sheet')).toBeVisible()
  await userEvent.keyboard('{Escape}')
  await expect.element(page.getByText('Locked Sheet')).toBeVisible()

  await page.getByRole('button', { name: 'Explicit Close' }).click()
  await expect
    .poll(() => document.querySelector('[data-slot="sheet-content"]'))
    .toBeNull()
})

test('AdaptiveDialog renders centered Dialog on medium+ viewports and bottom Drawer on compact viewports', async ({
  onTestFinished,
}) => {
  onTestFinished(async () => {
    await page.viewport(1280, 720)
  })

  await page.viewport(1100, 800)

  await render(
    <AdaptiveDialog>
      <AdaptiveDialogTrigger asChild>
        <button type="button">Open Adaptive</button>
      </AdaptiveDialogTrigger>
      <AdaptiveDialogContent size="md">
        <AdaptiveDialogHeader>
          <AdaptiveDialogTitle>Adaptive Title</AdaptiveDialogTitle>
          <AdaptiveDialogDescription>
            Responsive overlay description
          </AdaptiveDialogDescription>
        </AdaptiveDialogHeader>
        <AdaptiveDialogBody>
          <div>Adaptive Body</div>
        </AdaptiveDialogBody>
        <AdaptiveDialogFooter>
          <AdaptiveDialogClose>Dismiss</AdaptiveDialogClose>
        </AdaptiveDialogFooter>
      </AdaptiveDialogContent>
    </AdaptiveDialog>,
  )

  await page.getByRole('button', { name: 'Open Adaptive' }).click()
  await expect
    .poll(() => document.querySelector('[data-slot="dialog-surface"]'))
    .not.toBeNull()
  expect(document.querySelector('[data-adaptive-mode="dialog"]')).not.toBeNull()
  expect(document.querySelector('[data-slot="drawer-handle"]')).toBeNull()

  await page.getByRole('button', { name: 'Dismiss' }).click()
  await expect
    .poll(() => document.querySelector('[data-slot="dialog-surface"]'))
    .toBeNull()

  // Switch to compact viewport (< 900px triggers useIsMobile).
  await page.viewport(480, 800)
  await page.getByRole('button', { name: 'Open Adaptive' }).click()

  await expect
    .poll(() => document.querySelector('[data-slot="drawer-content"]'))
    .not.toBeNull()
  expect(document.querySelector('[data-adaptive-mode="drawer"]')).not.toBeNull()
  expect(document.querySelector('[data-slot="drawer-handle"]')).not.toBeNull()
  await expect.element(page.getByText('Adaptive Body')).toBeVisible()
})
