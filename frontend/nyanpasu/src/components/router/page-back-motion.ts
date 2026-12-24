import { cubicBezier } from 'motion/react'

/**
 * Android's own animation between two activities (`CrossActivityBackAnimation`
 * and `DefaultCrossActivityBackAnimation` of the window manager's shell), with
 * the values Android 17 ships. Both pages shrink together and follow the finger
 * up and down, the previous one waiting smaller to the left; completing brings
 * it into place while the current one goes on to the right and fades out.
 */

const MIN_SCALE = 0.85
const WINDOW_MARGIN_PX = 8
const ENTERING_MAX_SCALE = 0.95
const ENTERING_OFFSET_FRACTION = 0.15
const ENTERING_MIN_OFFSET_PX = 96

const COMPLETE_MS = 450
const FADE_OUT_FRACTION = 0.2
const FRAMES = 54

const SCRIM_OPACITY = { light: 0.2, dark: 0.8 }

// A released finger's speed shrinks both pages a little more for a moment.
const FLING_FREQUENCY = Math.sqrt(200)
const FLING_DAMPING = 0.75
const FLING_DAMPED_FREQUENCY =
  FLING_FREQUENCY * Math.sqrt(1 - FLING_DAMPING ** 2)
const FLING_FACTOR = 2 * (1 - MIN_SCALE)
const FLING_MIN = 1.2
const FLING_MAX = 10

const easeGesture = cubicBezier(0.1, 0.1, 0, 1)

// The two segments of Material's emphasized easing.
const EMPHASIZED_SPLIT = 1 / 6
const easeEmphasizedIn = cubicBezier(0.3, 0, 0.8, 0.15)
const easeEmphasizedOut = cubicBezier(0.05, 0.7, 0.1, 1)
export const easeEmphasized = (t: number) =>
  t < EMPHASIZED_SPLIT
    ? 0.4 * easeEmphasizedIn(t / EMPHASIZED_SPLIT)
    : 0.4 +
      0.6 * easeEmphasizedOut((t - EMPHASIZED_SPLIT) / (1 - EMPHASIZED_SPLIT))

/** Where a page is: its centre's distance from the window's, and its size. */
export type Pose = { x: number; y: number; scale: number }

export type PosePair = { leaving: Pose; entering: Pose }

export type BackFrame = PosePair & {
  leavingOpacity: number
  scrimOpacity: number
}

type Window = { width: number; height: number; cornerRadius: number }

const REST: Pose = { x: 0, y: 0, scale: 1 }

const mix = (from: Pose, to: Pose, amount: number): Pose => ({
  x: from.x + (to.x - from.x) * amount,
  y: from.y + (to.y - from.y) * amount,
  scale: from.scale + (to.scale - from.scale) * amount,
})

/** How far the pages are for a gesture's progress; both run from 0 to 1. */
export const followed = (progress: number) => easeGesture(progress)

export const scrimOpacity = (theme: keyof typeof SCRIM_OPACITY) =>
  SCRIM_OPACITY[theme]

/** The pages under the finger, which has moved `movedY` since it touched. */
export function followPose(
  { width, height, cornerRadius }: Window,
  gesture: { followed: number; edge: 'left' | 'right'; movedY: number },
): PosePair {
  const scale = 1 - (1 - MIN_SCALE) * gesture.followed

  const reach = Math.min(1, Math.abs(gesture.movedY) / (height / 2))
  const room = Math.max(0, (height * (1 - scale)) / 2 - WINDOW_MARGIN_PX)
  const y = room * (1 - (1 - reach) ** 2) * Math.sign(gesture.movedY)

  const shift =
    gesture.edge === 'left'
      ? (width * (1 - MIN_SCALE)) / 2 - WINDOW_MARGIN_PX
      : 0
  const waiting = Math.min(
    ENTERING_MAX_SCALE,
    (height - 2 * cornerRadius) / height,
  )
  const offset = Math.max(
    ENTERING_MIN_OFFSET_PX,
    ENTERING_OFFSET_FRACTION * waiting * width,
  )
  return {
    leaving: { x: shift * gesture.followed, y, scale },
    entering: { x: -offset, y, scale: waiting * scale },
  }
}

/** The extra scale `seconds` after a release with `speed`, in 1/s. */
const flingScale = (speed: number, seconds: number) => {
  const offset =
    (speed / FLING_DAMPED_FREQUENCY) *
    Math.exp(-FLING_DAMPING * FLING_FREQUENCY * seconds) *
    Math.sin(FLING_DAMPED_FREQUENCY * seconds)
  return Math.min(1, 1 - offset)
}

/**
 * The frames that complete the gesture, evenly spaced over `duration`. `speed`
 * is how fast `followed` changed as the finger was released.
 */
export function completeFrames({
  width,
  from,
  scrim,
  followed,
  speed,
}: {
  width: number
  from: PosePair
  scrim: number
  followed: number
  speed: number
}): { duration: number; frames: BackFrame[] } {
  const leftEdge = (width * (1 - from.leaving.scale)) / 2 + from.leaving.x
  const gone: Pose = { x: leftEdge + ENTERING_MIN_OFFSET_PX, y: 0, scale: 1 }

  const fling = Math.min(
    FLING_MAX,
    Math.max(speed * FLING_FACTOR, followed < 0.1 ? FLING_MIN : 0),
  )

  const frames = Array.from({ length: FRAMES + 1 }, (_, index) => {
    const t = index / FRAMES
    const amount = easeEmphasized(t)
    // The spring may outlast the frames; the last one is at rest.
    const extra = t === 1 ? 1 : flingScale(fling, (t * COMPLETE_MS) / 1000)
    const leaving = mix(from.leaving, gone, amount)
    const entering = mix(from.entering, REST, amount)
    return {
      leaving: { ...leaving, scale: leaving.scale * extra },
      entering: { ...entering, scale: entering.scale * extra },
      leavingOpacity: Math.max(0, 1 - t / FADE_OUT_FRACTION),
      scrimOpacity: scrim * (1 - t),
    }
  })
  return { duration: COMPLETE_MS, frames }
}
