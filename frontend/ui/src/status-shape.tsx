import {
  animate,
  motion,
  useMotionValue,
  useMotionValueEvent,
  useReducedMotion,
  type AnimationPlaybackControls,
} from 'motion/react'
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  type ComponentProps,
} from 'react'
import { cn } from '@nyanpasu/utils'
import { M3E_MOTION } from './m3e-motion'
import { MaterialShape } from './material-shape'
import { Ripple, useRipple } from './ripple'

export type StatusShapeState = 'idle' | 'active' | 'running' | 'error'

export interface StatusShapeMotion {
  /** Seconds one full turn takes; `null` keeps the shape still. */
  turnDuration: number | null
  /** Number of petals of the outline. */
  petals: number
  /** How deep the petals cut into the outline. */
  depth: number
  scale: number
}

/** Off is still and small, on turns slowly, work turns faster, a failure stops. */
export const STATUS_SHAPE_MOTION: Readonly<
  Record<StatusShapeState, Readonly<StatusShapeMotion>>
> = {
  idle: { turnDuration: null, petals: 12, depth: 5, scale: 0.78 },
  active: { turnDuration: 16, petals: 12, depth: 5, scale: 1 },
  running: { turnDuration: 6, petals: 12, depth: 7, scale: 1 },
  error: { turnDuration: null, petals: 8, depth: 10, scale: 1 },
}

/** Length of the endless turn; the playback speed sets the real pace. */
const BASE_TURN_DURATION_S = 16
const IDLE_ROTATE_DEG = -60
const ERROR_SHAKE_DEG = [0, -10, 8, -5, 3, 0]
const ERROR_SHAKE_DURATION_S = 0.6

const RIPPLE_OPACITY = 0.16
const RIPPLE_SPARKLE_OPACITY = 0.45
const RIPPLE_RADIUS_SCALE = 0.85

const toSpeed = (turnDuration: number | null) =>
  turnDuration == null ? 0 : BASE_TURN_DURATION_S / turnDuration

/** Whether entering `state` settles something the user was waiting on. */
const settlesInto = (previous: StatusShapeState, state: StatusShapeState) =>
  state === 'active'
    ? previous === 'running'
    : state === 'error' && (previous === 'running' || previous === 'active')

export type StatusShapeProps = Omit<ComponentProps<'span'>, 'children'> & {
  state: StatusShapeState
  /** Overrides `STATUS_SHAPE_MOTION` for single states and values. */
  motionConfig?: Partial<Record<StatusShapeState, Partial<StatusShapeMotion>>>
  /** Size, position and fill of the shape itself. */
  shapeClassName?: string
}

/**
 * Decorative corner shape that shows a state through its motion, and spreads
 * one ripple over its host when work completes or fails.
 *
 * It fills the nearest positioned ancestor, which has to clip its overflow.
 * The shape and the ripple use the text color of `className`; set it there
 * rather than inheriting it, because the ripple reads the color once, before
 * a color transition on the host has finished.
 */
export function StatusShape({
  state,
  motionConfig,
  shapeClassName,
  className,
  ...props
}: StatusShapeProps) {
  const reducedMotion = Boolean(useReducedMotion())
  const { turnDuration, petals, depth, scale } = {
    ...STATUS_SHAPE_MOTION[state],
    ...motionConfig?.[state],
  }
  const targetSpeed = toSpeed(turnDuration)

  const layerRef = useRef<HTMLSpanElement>(null)
  const shapeRef = useRef<HTMLSpanElement>(null)
  const spinnerRef = useRef<HTMLSpanElement>(null)
  const spinRef = useRef<AnimationPlaybackControls | null>(null)
  const previousStateRef = useRef(state)

  const speed = useMotionValue(targetSpeed)
  const getHost = useCallback(() => layerRef.current, [])
  const { ripples, trigger, onClear } = useRipple({ getHost })

  useMotionValueEvent(speed, 'change', (value) => {
    if (spinRef.current) {
      spinRef.current.speed = value
    }
  })

  // One endless turn runs on the compositor. Only its playback speed changes,
  // so every state continues from the current angle.
  useLayoutEffect(() => {
    if (reducedMotion || !spinnerRef.current) {
      return
    }

    const spin = animate(
      spinnerRef.current,
      { transform: ['rotate(0deg)', 'rotate(360deg)'] },
      { duration: BASE_TURN_DURATION_S, ease: 'linear', repeat: Infinity },
    )
    spin.speed = speed.get()
    spinRef.current = spin

    return () => {
      spinRef.current = null
      spin.cancel()
    }
  }, [reducedMotion, speed])

  useEffect(() => {
    const controls = animate(
      speed,
      targetSpeed,
      M3E_MOTION.expressive.slowEffects,
    )

    return () => controls.stop()
  }, [speed, targetSpeed])

  useEffect(() => {
    const previous = previousStateRef.current
    previousStateRef.current = state

    const shape = shapeRef.current

    if (reducedMotion || !shape || !settlesInto(previous, state)) {
      return
    }

    // Layout metrics, so the shape's own scale and shake do not move the origin.
    trigger({
      x: shape.offsetLeft + shape.offsetWidth / 2,
      y: shape.offsetTop + shape.offsetHeight / 2,
    })
  }, [reducedMotion, state, trigger])

  return (
    <span
      {...props}
      ref={layerRef}
      aria-hidden
      data-slot="status-shape"
      data-state={state}
      className={cn('pointer-events-none absolute inset-0', className)}
    >
      <Ripple
        ripples={ripples}
        opacity={RIPPLE_OPACITY}
        sparkleOpacity={RIPPLE_SPARKLE_OPACITY}
        radiusScale={RIPPLE_RADIUS_SCALE}
        target="touch"
        onClear={onClear}
      />

      <motion.span
        ref={shapeRef}
        data-slot="status-shape-figure"
        className={cn(
          'absolute -top-10 -right-10 size-36 opacity-12',
          shapeClassName,
        )}
        initial={false}
        animate={{
          scale,
          rotate:
            state === 'error'
              ? reducedMotion
                ? 0
                : ERROR_SHAKE_DEG
              : state === 'idle'
                ? IDLE_ROTATE_DEG
                : 0,
        }}
        transition={
          reducedMotion
            ? M3E_MOTION.instant
            : {
                scale: M3E_MOTION.expressive.slowSpatial,
                rotate:
                  state === 'error'
                    ? { duration: ERROR_SHAKE_DURATION_S, ease: 'easeOut' }
                    : M3E_MOTION.expressive.slowSpatial,
              }
        }
      >
        <span
          ref={spinnerRef}
          data-slot="status-shape-spinner"
          className="block size-full"
        >
          <MaterialShape
            petals={petals}
            depth={depth}
            className="size-full bg-current"
          />
        </span>
      </motion.span>
    </span>
  )
}
