import '@/assets/styles/tailwind.css'
import { expect, test } from 'vitest'
import { render } from 'vitest-browser-react'
import { AnimatedHeight } from '@nyanpasu/ui/animated-item'

const view = (lines: number, width: number) => (
  <div style={{ width }}>
    <AnimatedHeight>
      <span style={{ display: 'block', height: lines * 40 }} />
    </AnimatedHeight>
  </div>
)

async function heightsUntil(element: HTMLElement, settled: number) {
  const heights: number[] = []

  while (heights.at(-1) !== settled && heights.length < 300) {
    await new Promise(requestAnimationFrame)
    heights.push(element.getBoundingClientRect().height)
  }

  return heights
}

test('new content eases to its height, a new width applies at once', async () => {
  const { container, rerender } = await render(view(1, 300))
  const box = container.querySelector<HTMLElement>(
    '[data-slot="animated-height"]',
  )!
  // The first measurement only replaces the automatic height.
  await expect
    .poll(() => (box.firstElementChild as HTMLElement).style.height)
    .toBe('40px')

  await rerender(view(3, 300))
  const grown = await heightsUntil(box, 120)
  expect(grown.at(-1)).toBe(120)
  expect(grown.some((height) => height > 41 && height < 119)).toBe(true)

  await rerender(view(1, 200))
  const resized = await heightsUntil(box, 40)
  expect(resized.at(-1)).toBe(40)
  expect(resized.some((height) => height > 41 && height < 119)).toBe(false)
})
