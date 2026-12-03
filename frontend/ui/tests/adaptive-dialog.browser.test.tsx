import '../../theme/src/styles/theme.css'
import '@/assets/styles/tailwind.css'
import { useState } from 'react'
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
} from '@nyanpasu/ui/adaptive-dialog'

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

test('AdaptiveDialog preserves local state across mobile breakpoint changes and hides handle when dismissible=false', async ({
  onTestFinished,
}) => {
  onTestFinished(async () => {
    await page.viewport(1280, 720)
  })

  await page.viewport(1100, 800)

  function StatefulEditor() {
    const [count, setCount] = useState(0)

    return (
      <>
        <button type="button" onClick={() => setCount((c) => c + 1)}>
          Count: {count}
        </button>
        <input aria-label="Draft note" defaultValue="" />
      </>
    )
  }

  await render(
    <AdaptiveDialog defaultOpen>
      <AdaptiveDialogContent dismissible={false}>
        <AdaptiveDialogHeader>
          <AdaptiveDialogTitle>Editor</AdaptiveDialogTitle>
        </AdaptiveDialogHeader>
        <AdaptiveDialogBody>
          <StatefulEditor />
        </AdaptiveDialogBody>
      </AdaptiveDialogContent>
    </AdaptiveDialog>,
  )

  await expect
    .poll(() => document.querySelector('[data-adaptive-mode="dialog"]'))
    .not.toBeNull()

  await userEvent.click(page.getByRole('button', { name: 'Count: 0' }))
  await userEvent.fill(page.getByLabelText('Draft note'), 'unsaved draft')

  await page.viewport(480, 800)
  await expect
    .poll(() => document.querySelector('[data-adaptive-mode="drawer"]'))
    .not.toBeNull()

  expect(document.querySelector('[data-slot="drawer-handle"]')).toBeNull()
  await expect
    .element(page.getByRole('button', { name: 'Count: 1' }))
    .toBeVisible()
  await expect
    .element(page.getByLabelText('Draft note'))
    .toHaveValue('unsaved draft')
})
