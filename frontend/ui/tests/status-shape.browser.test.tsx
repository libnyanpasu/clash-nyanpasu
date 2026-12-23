import '../../theme/src/styles/theme.css'
import '@/assets/styles/tailwind.css'
import { describe, expect, test } from 'vitest'
import { render } from 'vitest-browser-react'
import { cdp } from 'vitest/browser'
import {
  STATUS_SHAPE_MOTION,
  StatusShape,
  type StatusShapeState,
} from '@nyanpasu/ui/status-shape'

const Host = ({ state }: { state: StatusShapeState }) => (
  <div className="relative h-44 w-92 overflow-hidden">
    <StatusShape
      state={state}
      className="text-primary"
      motionConfig={{ running: { turnDuration: 4 } }}
    />
  </div>
)

const slot = (container: Element, name: string) =>
  container.querySelector<HTMLElement>(`[data-slot="${name}"]`)!

const turnSpeed = (container: Element) =>
  slot(container, 'status-shape-spinner').getAnimations()[0]?.playbackRate

const speedOf = (turnDuration: number) =>
  STATUS_SHAPE_MOTION.active.turnDuration! / turnDuration

const hasRipple = (container: Element) =>
  slot(container, 'status-shape').querySelector(
    '[data-slot="ripple-canvas"], [data-slot="ripple-item"]',
  ) !== null

describe('StatusShape', () => {
  test('turns only while on, faster while work runs, and keeps one animation', async () => {
    const { container, rerender } = await render(<Host state="idle" />)
    await expect.poll(() => turnSpeed(container)).toBe(0)
    const spin = slot(container, 'status-shape-spinner').getAnimations()[0]

    await rerender(<Host state="active" />)
    await expect.poll(() => turnSpeed(container)).toBeCloseTo(1)

    await rerender(<Host state="running" />)
    await expect.poll(() => turnSpeed(container)).toBeCloseTo(speedOf(4))

    await rerender(<Host state="error" />)
    await expect.poll(() => turnSpeed(container)).toBe(0)
    expect(slot(container, 'status-shape-spinner').getAnimations()).toEqual([
      spin,
    ])
  })

  test('is already turning when it mounts in an active state', async () => {
    const { container } = await render(<Host state="active" />)

    await expect.poll(() => turnSpeed(container)).toBe(1)
    expect(hasRipple(container)).toBe(false)
  })

  test.for<{
    from: StatusShapeState
    to: StatusShapeState
    ripple: boolean
  }>([
    { from: 'running', to: 'active', ripple: true },
    { from: 'running', to: 'error', ripple: true },
    { from: 'active', to: 'error', ripple: true },
    { from: 'idle', to: 'active', ripple: false },
    { from: 'running', to: 'idle', ripple: false },
    { from: 'active', to: 'idle', ripple: false },
  ])('$from to $to ripples: $ripple', async ({ from, to, ripple }) => {
    const { container, rerender } = await render(<Host state={from} />)

    await rerender(<Host state={to} />)

    expect(slot(container, 'status-shape')).toHaveAttribute('data-state', to)
    expect(hasRipple(container)).toBe(ripple)
    await expect.poll(() => hasRipple(container)).toBe(false)
  })

  test('swaps the outline without turning or rippling under reduced motion', async ({
    onTestFinished,
  }) => {
    const query = window.matchMedia('(prefers-reduced-motion)')
    const emulateReducedMotion = async (value: 'reduce' | 'no-preference') => {
      const changed = new Promise((resolve) => {
        query.addEventListener('change', resolve, { once: true })
      })
      await cdp().send('Emulation.setEmulatedMedia', {
        features: [{ name: 'prefers-reduced-motion', value }],
      })
      await changed
    }
    await emulateReducedMotion('reduce')
    onTestFinished(() => emulateReducedMotion('no-preference'))
    const { container, rerender } = await render(<Host state="running" />)
    const outline = () =>
      getComputedStyle(slot(container, 'material-shape')).clipPath
    const running = outline()

    await rerender(<Host state="error" />)

    expect(turnSpeed(container)).toBeUndefined()
    expect(hasRipple(container)).toBe(false)
    await expect.poll(outline).not.toBe(running)
  })
})
