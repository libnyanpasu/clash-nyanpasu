import '@/assets/styles/tailwind.css'
import '@nyanpasu/theme/styles/theme.css'
import { expect, onTestFinished, test } from 'vitest'
import { render } from 'vitest-browser-react'
import { LinearProgress } from '@nyanpasu/ui/progress'

const boxOf = (container: HTMLElement, slot: string) =>
  container
    .querySelector<HTMLElement>(`[data-slot="${slot}"]`)!
    .getBoundingClientRect()

test('the delayed second wave waits offscreen instead of covering the first', async () => {
  const view = await render(
    <LinearProgress variant="wavy" size="md" indeterminate />,
  )
  onTestFinished(async () => view.unmount())

  const root = boxOf(view.container, 'linear-progress')
  const second = boxOf(
    view.container,
    'linear-progress-indeterminate-secondary',
  )

  expect(second.right).toBeLessThanOrEqual(root.left)
})

test('the first known value does not shrink in from the full track', async () => {
  const view = await render(
    <LinearProgress variant="wavy" size="md" indeterminate />,
  )
  onTestFinished(async () => view.unmount())
  // Compute the track's width, which a reused element would transition from.
  const track = boxOf(view.container, 'linear-progress-track')

  await view.rerender(<LinearProgress variant="wavy" size="md" value={10} />)

  const indicator = boxOf(view.container, 'linear-progress-indicator')
  expect(indicator.width).toBeLessThan(track.width * 0.2)
})
