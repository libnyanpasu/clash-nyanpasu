import '../../theme/src/styles/theme.css'
import '@/assets/styles/tailwind.css'
import { expect, test } from 'vitest'
import { render } from 'vitest-browser-react'
import { page } from 'vitest/browser'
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
