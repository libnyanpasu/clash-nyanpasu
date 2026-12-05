import { useLayoutEffect } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'
import {
  AppContentScrollArea,
  ScrollArea,
  useScrollArea,
  useScrollAreaViewport,
  useScrollAreaViewportElement,
} from '@nyanpasu/ui/scroll-area'

const nextFrame = () =>
  new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))

function mount(onTestFinished: (fn: () => void) => void) {
  const renders = { count: 0 }
  const seen: ReturnType<typeof useScrollArea>[] = []

  const Consumer = () => {
    const state = useScrollArea()
    renders.count += 1
    seen.push(state)
    return <div style={{ height: 4000 }} />
  }

  // Browser tests load no Tailwind, so give the viewport its height here.
  const style = document.createElement('style')
  style.textContent = '[data-slot="scroll-area-viewport"] { height: 100% }'
  document.head.append(style)
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  onTestFinished(() => {
    root.unmount()
    container.remove()
    style.remove()
  })
  root.render(
    <ScrollArea style={{ height: 400 }}>
      <Consumer />
    </ScrollArea>,
  )
  return { container, renders, seen }
}

async function scrollTo(viewport: HTMLElement, top: number) {
  viewport.scrollTop = top
  // Scroll events fire on the next frame; a second frame lets React commit.
  await nextFrame()
  await nextFrame()
}

test('scroll consumers re-render only when a scroll flag changes', async ({
  onTestFinished,
}) => {
  const { container, renders, seen } = mount(onTestFinished)
  await expect.poll(() => renders.count).toBeGreaterThan(0)
  const viewport = container.querySelector<HTMLElement>(
    '[data-slot="scroll-area-viewport"]',
  )!

  // Keep a continuous gesture even when CI frames exceed the 50ms idle delay.
  // Browser scroll events and React still run on real animation frames.
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  onTestFinished(() => {
    vi.clearAllTimers()
    vi.useRealTimers()
  })

  await scrollTo(viewport, 100)
  const before = renders.count
  for (let top = 200; top <= 3000; top += 100) {
    await scrollTo(viewport, top)
  }
  expect(renders.count).toBe(before)

  const last = seen.at(-1)!
  expect(last.isScrolling).toBe(true)
  expect(last.isTop).toBe(false)
  expect(last.isBottom).toBe(false)
  expect(last.scrollDirection).toBe('down')

  await scrollTo(viewport, 4000)
  expect(seen.at(-1)!.isBottom).toBe(true)

  await scrollTo(viewport, 0)
  expect(seen.at(-1)!.isTop).toBe(true)
  expect(seen.at(-1)!.scrollDirection).toBe('up')

  flushSync(() => vi.advanceTimersByTime(49))
  expect(seen.at(-1)!.isScrolling).toBe(true)
  flushSync(() => vi.advanceTimersByTime(1))
  expect(seen.at(-1)!.isScrolling).toBe(false)
})

test.for([
  ['ScrollArea', ScrollArea],
  ['AppContentScrollArea', AppContentScrollArea],
])(
  '%s gives layout effects the viewport without re-rendering other consumers',
  async ([, Area], { onTestFinished }) => {
    const renders = { ref: 0, scroll: 0 }
    const layoutElements: (HTMLDivElement | null)[] = []

    // Reads the element where a virtualizer does: in a layout effect.
    const ElementConsumer = () => {
      const element = useScrollAreaViewportElement()

      useLayoutEffect(() => {
        layoutElements.push(element)
      }, [element])

      return null
    }

    const RefConsumer = () => {
      useScrollAreaViewport()
      renders.ref += 1
      return null
    }

    const ScrollConsumer = () => {
      useScrollArea()
      renders.scroll += 1
      return null
    }

    const container = document.createElement('div')
    document.body.append(container)
    const root = createRoot(container)
    onTestFinished(() => {
      root.unmount()
      container.remove()
    })

    flushSync(() =>
      root.render(
        <Area>
          <ElementConsumer />
          <RefConsumer />
          <ScrollConsumer />
        </Area>,
      ),
    )

    const viewport = container.querySelector(
      '[data-slot="scroll-area-viewport"]',
    )

    expect(viewport).not.toBeNull()
    expect(layoutElements).toEqual([null, viewport])
    expect(renders).toEqual({ ref: 1, scroll: 1 })
  },
)

test('horizontal-only ScrollArea clamps its inner wrapper instead of expanding vertically', () => {
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)

  try {
    flushSync(() =>
      root.render(
        <>
          <ScrollArea scrollbars="horizontal" data-testid="horizontal">
            <div />
          </ScrollArea>
          <ScrollArea scrollbars="vertical" data-testid="vertical">
            <div />
          </ScrollArea>
          <ScrollArea scrollbars="both" data-testid="both">
            <div />
          </ScrollArea>
        </>,
      ),
    )

    const viewportOf = (id: string) =>
      container.querySelector<HTMLElement>(
        `[data-testid="${id}"] > [data-slot="scroll-area-viewport"]`,
      )!

    expect(viewportOf('horizontal').className).toContain('[&>div]:min-h-0!')
    expect(viewportOf('horizontal').className).toContain('[&>div]:flex-1!')
    expect(viewportOf('horizontal').className).not.toContain(
      '[&>div]:min-h-full!',
    )

    for (const id of ['vertical', 'both']) {
      expect(viewportOf(id).className).toContain('[&>div]:min-h-full!')
      expect(viewportOf(id).className).toContain('[&>div]:shrink-0!')
      expect(viewportOf(id).className).not.toContain('[&>div]:min-h-0!')
    }
  } finally {
    root.unmount()
    container.remove()
  }
})
