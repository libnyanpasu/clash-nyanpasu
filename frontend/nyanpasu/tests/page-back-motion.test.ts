import { expect, test } from 'vitest'
import {
  completeFrames,
  followed,
  followPose,
  scrimOpacity,
} from '@/components/router/page-back-motion'

const size = { width: 400, height: 1000, cornerRadius: 40 }

test('the pages shrink to 85% and stay 8px clear of the window', () => {
  const { leaving, entering } = followPose(size, {
    followed: followed(1),
    edge: 'left',
    movedY: 10_000,
  })
  expect(leaving.x).toBeCloseTo(22)
  expect(leaving.y).toBeCloseTo(67)
  expect(entering.x).toBe(-96)
  expect(entering.y).toBe(leaving.y)
  // It waits smaller, clear of the window's corners.
  expect(entering.scale).toBeCloseTo(0.92 * 0.85)
  // From the right edge the page shrinks in place.
  expect(
    followPose(size, { followed: 1, edge: 'right', movedY: 0 }).leaving,
  ).toEqual({ x: 0, y: 0, scale: 0.85 })
})

test('completing starts where the finger left and ends at rest', () => {
  const from = followPose(size, { followed: 0.8, edge: 'left', movedY: 200 })
  const scrim = scrimOpacity('dark')
  const { frames } = completeFrames({
    width: size.width,
    from,
    scrim,
    followed: 0.8,
    speed: 0,
  })
  expect(frames[0]).toEqual({ ...from, leavingOpacity: 1, scrimOpacity: scrim })
  expect(frames.at(-1)).toMatchObject({
    entering: { x: 0, y: 0, scale: 1 },
    leavingOpacity: 0,
    scrimOpacity: 0,
  })
})

test('a fling shrinks the pages further for a moment', () => {
  const from = followPose(size, { followed: 1, edge: 'left', movedY: 0 })
  const smallest = (speed: number) =>
    Math.min(
      ...completeFrames({
        width: size.width,
        from,
        scrim: 0.2,
        followed: 1,
        speed,
      }).frames.map(({ entering }) => entering.scale),
    )
  expect(smallest(0)).toBeCloseTo(from.entering.scale)
  expect(smallest(10)).toBeLessThan(from.entering.scale - 0.01)
})
