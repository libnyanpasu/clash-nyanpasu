import { animate, motion, useMotionValue, useReducedMotion } from 'motion/react'
import { useEffect, useRef, type ComponentProps } from 'react'
import { cn } from '@nyanpasu/utils'

const COOKIE_SYMMETRY_DEG = 60
const SQUARE_SYMMETRY_DEG = 90
const SPIN_TURN_DURATION_S = 2.4
const SPIN_VELOCITY_DEG_PER_S = 360 / SPIN_TURN_DURATION_S
const SPIN_RAMP_DEG = 36
const SPIN_RAMP_DURATION_S = 0.35
const SPIN_SETTLE_MIN_COAST_DEG = 15

function cookiePolygon(depth: number) {
  return `polygon(${Array.from({ length: 96 }, (_, index) => {
    const angle = (index / 96) * Math.PI * 2
    const radius = 47 - (depth * (1 - Math.cos(6 * angle))) / 2
    return `${50 + radius * Math.cos(angle)}% ${50 + radius * Math.sin(angle)}%`
  }).join(',')})`
}

const COOKIE = cookiePolygon(8)
const SOFT_COOKIE = cookiePolygon(2)
const SQUARE = `polygon(${Array.from({ length: 96 }, (_, index) => {
  const angle = (index / 96) * Math.PI * 2
  const radius =
    50 / Math.max(Math.abs(Math.cos(angle)), Math.abs(Math.sin(angle)))
  return `${50 + radius * Math.cos(angle)}% ${50 + radius * Math.sin(angle)}%`
}).join(',')})`

export function MaterialShape({
  active = true,
  depth,
  inactiveSquare = false,
  spinning = false,
  className,
  style,
  ...props
}: ComponentProps<typeof motion.span> & {
  active?: boolean
  depth?: number
  inactiveSquare?: boolean
  spinning?: boolean
}) {
  const reducedMotion = useReducedMotion()
  const rotate = useMotionValue(0)
  const wasSpinningRef = useRef(false)
  const symmetryDeg =
    depth === undefined && !active && inactiveSquare
      ? SQUARE_SYMMETRY_DEG
      : COOKIE_SYMMETRY_DEG
  const symmetryDegRef = useRef(symmetryDeg)

  useEffect(() => {
    symmetryDegRef.current = symmetryDeg
  }, [symmetryDeg])

  useEffect(() => {
    if (reducedMotion) {
      wasSpinningRef.current = Boolean(spinning)
      rotate.set(0)
      return
    }

    let cancelled = false
    let controls: ReturnType<typeof animate> | undefined

    if (spinning) {
      wasSpinningRef.current = true
      const current = rotate.get()
      const rampTarget = current + SPIN_RAMP_DEG
      controls = animate(rotate, rampTarget, {
        duration: SPIN_RAMP_DURATION_S,
        ease: [0.55, 0.085, 0.68, 0.53],
        onComplete: () => {
          if (cancelled) return
          controls = animate(rotate, rampTarget + 360, {
            duration: SPIN_TURN_DURATION_S,
            ease: 'linear',
            repeat: Infinity,
          })
        },
      })
    } else if (wasSpinningRef.current) {
      wasSpinningRef.current = false
      const current = rotate.get()
      const step = symmetryDegRef.current
      const target =
        Math.ceil((current + SPIN_SETTLE_MIN_COAST_DEG) / step) * step
      const delta = target - current
      const settleDuration = Math.min(
        0.85,
        Math.max(0.28, (delta / SPIN_VELOCITY_DEG_PER_S) * 1.84),
      )
      controls = animate(rotate, target, {
        duration: settleDuration,
        ease: [0.25, 0.46, 0.45, 0.94],
        onComplete: () => {
          if (!cancelled) {
            rotate.set(0)
          }
        },
      })
    }

    return () => {
      cancelled = true
      controls?.stop()
    }
  }, [reducedMotion, rotate, spinning])

  return (
    <motion.span
      {...props}
      data-slot="material-shape"
      data-spinning={spinning ? 'true' : undefined}
      className={cn(
        'relative inline-flex items-center justify-center',
        className,
      )}
      style={
        reducedMotion
          ? style
          : {
              ...style,
              rotate,
            }
      }
      initial={false}
      animate={{
        clipPath:
          depth === undefined
            ? active
              ? COOKIE
              : inactiveSquare
                ? SQUARE
                : SOFT_COOKIE
            : cookiePolygon(depth),
      }}
      transition={{
        duration: reducedMotion ? 0 : 0.4,
        ease: [0.22, 1, 0.36, 1],
      }}
    />
  )
}
