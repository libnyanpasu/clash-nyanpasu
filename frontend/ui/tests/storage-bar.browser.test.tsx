import type { ReactNode } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { expect, test } from 'vitest'
import {
  StorageBar,
  StorageBarLegend,
  StorageBarLegendItem,
  StorageBarLegendLabel,
  StorageBarLegendValue,
  StorageBarSegment,
  StorageBarTrack,
} from '@nyanpasu/ui/storage-bar'
import { Tooltip, TooltipProvider, TooltipTrigger } from '@nyanpasu/ui/tooltip'

// Browser tests load no Tailwind; these are the utilities the track lays out with.
const STYLES = `
  .flex { display: flex }
  .h-2 { height: 8px }
  .h-full { height: 100% }
  .w-full { width: 100% }
  .basis-0 { flex-basis: 0 }
  .gap-0\\.5 { gap: 0 }
`

function mount(onTestFinished: (fn: () => void) => void, node: ReactNode) {
  const style = document.createElement('style')
  style.textContent = STYLES
  document.head.append(style)
  const container = document.createElement('div')
  container.style.width = '600px'
  document.body.append(container)
  const root = createRoot(container)
  flushSync(() => root.render(node))
  onTestFinished(() => {
    root.unmount()
    container.remove()
    style.remove()
  })
  return container
}

const segments = (container: HTMLElement) =>
  Array.from(
    container.querySelectorAll<HTMLElement>(
      '[data-slot="storage-bar-segment"]',
    ),
  )

test('segment widths are proportional to their values', ({
  onTestFinished,
}) => {
  const container = mount(
    onTestFinished,
    <StorageBarTrack aria-label="usage">
      <StorageBarSegment value={1} tone="series-1" />
      <StorageBarSegment value={2} tone="series-2" />
      <StorageBarSegment value={3} tone="series-3" />
    </StorageBarTrack>,
  )

  const widths = segments(container).map(
    (segment) => segment.getBoundingClientRect().width,
  )
  expect(widths).toHaveLength(3)
  expect(widths[0]).toBeCloseTo(100, 0)
  expect(widths[1]).toBeCloseTo(200, 0)
  expect(widths[2]).toBeCloseTo(300, 0)
})

test('a segment whose value is zero or less renders nothing', ({
  onTestFinished,
}) => {
  const container = mount(
    onTestFinished,
    <StorageBarTrack aria-label="usage">
      <StorageBarSegment value={0} tone="series-1" />
      <StorageBarSegment value={4} tone="series-2" />
      <StorageBarSegment value={-1} tone="series-3" />
    </StorageBarTrack>,
  )

  expect(segments(container).map((segment) => segment.dataset.tone)).toEqual([
    'series-2',
  ])
})

test('the track is one labelled image that pulses only while busy', ({
  onTestFinished,
}) => {
  const container = mount(
    onTestFinished,
    <StorageBarTrack aria-label="Measuring storage" aria-busy>
      <StorageBarSegment value={1} tone="neutral" />
    </StorageBarTrack>,
  )

  const track = container.querySelector<HTMLElement>(
    '[data-slot="storage-bar-track"]',
  )
  expect(track?.getAttribute('role')).toBe('img')
  expect(track?.getAttribute('aria-label')).toBe('Measuring storage')
  expect(track?.getAttribute('aria-busy')).toBe('true')

  // The pulse is keyed to `aria-busy` and switched off under reduced motion.
  const classes = track?.className.split(' ') ?? []
  expect(classes).toContain('aria-busy:animate-pulse')
  expect(classes).toContain('motion-reduce:aria-busy:animate-none')
  expect(classes).not.toContain('animate-pulse')
})

test('a legend swatch uses the same tone as its segment', ({
  onTestFinished,
}) => {
  const container = mount(
    onTestFinished,
    <StorageBar>
      <StorageBarTrack aria-label="Logs 1 MB">
        <StorageBarSegment value={1} tone="series-5" />
      </StorageBarTrack>

      <StorageBarLegend>
        <StorageBarLegendItem tone="series-5">
          <StorageBarLegendLabel>Logs</StorageBarLegendLabel>
          <StorageBarLegendValue>1 MB</StorageBarLegendValue>
        </StorageBarLegendItem>
      </StorageBarLegend>
    </StorageBar>,
  )

  const swatch = container.querySelector<HTMLElement>(
    '[data-slot="storage-bar-legend-swatch"]',
  )
  expect(swatch?.getAttribute('aria-hidden')).toBe('true')
  expect(swatch?.classList.contains('bg-series-5')).toBe(true)
  expect(segments(container)[0]?.classList.contains('bg-series-5')).toBe(true)

  const item = container.querySelector('[data-slot="storage-bar-legend-item"]')
  expect(item?.tagName).toBe('LI')
  expect(item?.textContent).toBe('Logs1 MB')
})

test('a segment can be a tooltip trigger', ({ onTestFinished }) => {
  const container = mount(
    onTestFinished,
    <TooltipProvider>
      <StorageBarTrack aria-label="usage">
        <Tooltip>
          <TooltipTrigger asChild>
            <StorageBarSegment value={1} tone="series-1" />
          </TooltipTrigger>
        </Tooltip>
      </StorageBarTrack>
    </TooltipProvider>,
  )

  const [segment] = segments(container)
  expect(segment?.parentElement?.dataset.slot).toBe('storage-bar-track')
  expect(segment?.getAttribute('data-state')).toBe('closed')
})
