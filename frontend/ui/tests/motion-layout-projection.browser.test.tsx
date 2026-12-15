import { AnimatePresence, motion } from 'motion/react'
import { createRoot } from 'react-dom/client'
import { expect, test } from 'vitest'

const nextFrame = () =>
  new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))

// A shared title that moves between two slots, like the page title, above a
// box and rows that keep re-laying out while they animate.
function Scene({ step, wide }: { step: number; wide: boolean }) {
  const top = step % 2 === 0

  return (
    <div style={{ width: 600 }}>
      <div style={{ height: 64 }}>
        <AnimatePresence initial={false}>
          {top && (
            <motion.span key="top" layoutId="title" style={{ fontSize: 20 }}>
              Title
            </motion.span>
          )}
        </AnimatePresence>
      </div>

      <div style={{ height: 96 }}>
        <AnimatePresence initial={false}>
          {!top && (
            <motion.span key="main" layoutId="title" style={{ fontSize: 30 }}>
              Title
            </motion.span>
          )}
        </AnimatePresence>
      </div>

      <motion.div
        layout
        style={{ width: wide ? 400 : 100, height: 40, borderRadius: 12 }}
      />

      {Array.from({ length: 6 }, (_, index) => (
        <motion.div
          key={index}
          layout="position"
          style={{ marginLeft: (step * 13 * (index + 1)) % 200, height: 10 }}
        />
      ))}
    </div>
  )
}

// motion-dom 15.0.2 gave a layered node's layer budget check a projection
// delta that re-measuring had just cleared. The throw left the projection
// update half done, and every layout animation after it jumped to its end.
// The first throw also breaks the budget for the rest of the page, so this
// file holds this one test.
test('layout animations survive re-layouts while they run', async ({
  onTestFinished,
}) => {
  const errors: string[] = []
  const onError = (event: ErrorEvent) => {
    errors.push(event.message)
    event.preventDefault()
  }
  window.addEventListener('error', onError)
  onTestFinished(() => window.removeEventListener('error', onError))

  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  onTestFinished(() => {
    root.unmount()
    container.remove()
  })

  let wide = false

  for (let step = 0; step < 60; step++) {
    const renders = step % 3 === 0 ? 1 : 5

    for (let render = 0; render < renders; render++) {
      if (render % 2 === 0) {
        wide = !wide
      }

      root.render(<Scene step={step} wide={wide} />)
      await nextFrame()
    }
  }

  // A projection update throws in a frame of its own, after the renders.
  for (let frame = 0; frame < 30; frame++) {
    await nextFrame()
  }

  expect(errors).toEqual([])
})
