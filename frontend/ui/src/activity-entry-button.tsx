import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import { useId } from 'react'
import { cn } from '@nyanpasu/utils'
import { Badge, BadgeDot } from './badge'
import { Button, type ButtonProps } from './button'
import { M3E_MOTION } from './m3e-motion'

export interface ActivityEntryButtonProps extends ButtonProps {
  label: string
  expanded: boolean
  running?: boolean
  value?: number
  count?: number
  unread?: boolean
}

type ActivityGlyphState = 'idle' | 'alert' | 'running'

const BELL_BODY_PATH =
  'M6.5 16.25V10.5a5.5 5.5 0 0 1 11 0v5.75L19.25 18H4.75l1.75-1.75Z'
const BELL_CLAPPER_PATH = 'M9.75 18.25a2.25 2.25 0 0 0 4.5 0'
const BELL_STEM_PATH = 'M12 3.25v1.6'
const HOURGLASS_TOP_PATH =
  'M8.25 4.25h7.5v2.35c0 1.85-1.6 3.55-3.75 4.95-2.15-1.4-3.75-3.1-3.75-4.95V4.25Z'
const HOURGLASS_BOTTOM_PATH =
  'M8.25 19.75h7.5V17.4c0-1.85-1.6-3.55-3.75-4.95-2.15 1.4-3.75 3.1-3.75 4.95v2.35Z'

// Indeterminate hourglass cycle: brisk drain into an immediate 180° flip with a
// brief settle so unknown-duration tasks read as continuously flipping with no
// seam jump when wrapping from 180° back to 0°.
const FLIP_DURATION = 1.6
const FLIP_ROTATE_TIMES = [0, 0.42, 0.84, 1]
const FLIP_SAND_TIMES = [0, 0.42, 1]
const FLIP_TRICKLE_TIMES = [0, 0.05, 0.38, 0.43, 1]
const FLIP_SAND_OPACITY = 0.85

const clamp01 = (input: number) => Math.min(1, Math.max(0, input))

function BellSvg({
  ringing,
  reducedMotion,
}: {
  ringing: boolean
  reducedMotion: boolean
}) {
  const animateRing = ringing && !reducedMotion

  return (
    <motion.svg
      key={ringing ? 'bell-alert' : 'bell-idle'}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.85}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
      className="absolute inset-0 size-5"
      initial={
        reducedMotion
          ? { opacity: 0 }
          : { opacity: 0, scale: 0.72, rotate: ringing ? -18 : 12 }
      }
      animate={{ opacity: 1, scale: 1, rotate: 0 }}
      exit={
        reducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.68, rotate: 24 }
      }
      transition={
        reducedMotion
          ? M3E_MOTION.instant
          : {
              scale: M3E_MOTION.expressive.fastSpatial,
              rotate: M3E_MOTION.expressive.fastSpatial,
              opacity: M3E_MOTION.expressive.fastEffects,
            }
      }
    >
      {/* Subtle soundwave arcs flanking the bell during active ringing */}
      {animateRing && (
        <>
          <motion.path
            d="M4.2 6.8a8.6 8.6 0 0 0-1.45 3.6"
            strokeWidth={1.6}
            initial={{ opacity: 0 }}
            animate={{ opacity: [0, 0.85, 0, 0.7, 0, 0] }}
            transition={{
              duration: 1.1,
              times: [0, 0.16, 0.34, 0.52, 0.75, 1],
              repeat: Infinity,
              repeatDelay: 2.5,
              ease: 'easeOut',
            }}
          />
          <motion.path
            d="M19.8 6.8a8.6 8.6 0 0 1 1.45 3.6"
            strokeWidth={1.6}
            initial={{ opacity: 0 }}
            animate={{ opacity: [0, 0.85, 0, 0.7, 0, 0] }}
            transition={{
              duration: 1.1,
              times: [0, 0.16, 0.34, 0.52, 0.75, 1],
              repeat: Infinity,
              repeatDelay: 2.5,
              ease: 'easeOut',
            }}
          />
        </>
      )}

      {/* Bell body pivoting around the top crown */}
      <motion.g
        style={{ transformBox: 'view-box', transformOrigin: '12px 3.5px' }}
        animate={
          animateRing ? { rotate: [0, 14, -12, 9, -6, 3, 0] } : { rotate: 0 }
        }
        transition={
          animateRing
            ? {
                duration: 1.05,
                repeat: Infinity,
                repeatDelay: 2.55,
                ease: 'easeInOut',
              }
            : M3E_MOTION.expressive.fastSpatial
        }
      >
        <path d={BELL_STEM_PATH} />
        <motion.path
          d={BELL_BODY_PATH}
          fill="currentColor"
          initial={{ fillOpacity: ringing ? 0.18 : 0 }}
          animate={{ fillOpacity: ringing ? 0.18 : 0 }}
          transition={M3E_MOTION.expressive.fastEffects}
        />
        {/* Clapper swings slightly out of phase for natural pendulum lag */}
        <motion.path
          d={BELL_CLAPPER_PATH}
          animate={animateRing ? { x: [0, -1.2, 1.2, -0.8, 0.5, 0] } : { x: 0 }}
          transition={
            animateRing
              ? {
                  duration: 1.05,
                  repeat: Infinity,
                  repeatDelay: 2.55,
                  ease: 'easeInOut',
                }
              : M3E_MOTION.expressive.fastSpatial
          }
        />
      </motion.g>
    </motion.svg>
  )
}

function HourglassSvg({
  value,
  reducedMotion,
}: {
  value?: number
  reducedMotion: boolean
}) {
  const uid = useId().replace(/:/g, '')
  const topClipId = `hg-top-${uid}`
  const bottomClipId = `hg-bot-${uid}`
  const determinate = value != null
  const progress = determinate ? clamp01(value / 100) : 0.5
  const flipCycle = !determinate && !reducedMotion

  // Sand fills span y=4.5..11.2 (top bulb, height 6.7) and y=12.8..19.5 (bottom bulb, height 6.7).
  const topHeight = (1 - progress) * 6.7
  const topY = 11.2 - topHeight
  const bottomHeight = progress * 6.7
  const bottomY = 19.5 - bottomHeight

  return (
    <motion.svg
      key="hourglass"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.85}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
      className="absolute inset-0 size-5"
      initial={
        reducedMotion
          ? { opacity: 0 }
          : { opacity: 0, scale: 0.65, rotate: -90 }
      }
      animate={{ opacity: 1, scale: 1, rotate: 0 }}
      exit={
        reducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.65, rotate: 90 }
      }
      transition={
        reducedMotion
          ? M3E_MOTION.instant
          : {
              scale: M3E_MOTION.expressive.fastSpatial,
              rotate: M3E_MOTION.expressive.fastSpatial,
              opacity: M3E_MOTION.expressive.fastEffects,
            }
      }
    >
      <defs>
        <clipPath id={topClipId}>
          <path d={HOURGLASS_TOP_PATH} />
        </clipPath>
        <clipPath id={bottomClipId}>
          <path d={HOURGLASS_BOTTOM_PATH} />
        </clipPath>
      </defs>

      <motion.g
        key={determinate ? 'determinate' : 'indeterminate'}
        data-hourglass-mode={determinate ? 'determinate' : 'indeterminate'}
        style={{ transformBox: 'view-box', transformOrigin: '12px 12px' }}
        animate={flipCycle ? { rotate: [0, 0, 188, 180] } : { rotate: 0 }}
        transition={
          flipCycle
            ? {
                duration: FLIP_DURATION,
                times: FLIP_ROTATE_TIMES,
                repeat: Infinity,
                ease: ['linear', [0.22, 1, 0.36, 1], 'easeInOut'],
              }
            : M3E_MOTION.expressive.defaultSpatial
        }
      >
        {/* Top bulb sand */}
        <g clipPath={`url(#${topClipId})`}>
          {determinate ? (
            <motion.rect
              x={7}
              width={10}
              fill="currentColor"
              fillOpacity={0.78}
              stroke="none"
              initial={false}
              animate={{ y: topY, height: topHeight }}
              transition={M3E_MOTION.expressive.defaultSpatial}
            />
          ) : (
            <motion.rect
              x={7}
              width={10}
              fill="currentColor"
              fillOpacity={FLIP_SAND_OPACITY}
              stroke="none"
              animate={
                flipCycle
                  ? { y: [4.5, 11.2, 11.2], height: [6.7, 0, 0] }
                  : { y: 7.2, height: 4 }
              }
              transition={
                flipCycle
                  ? {
                      duration: FLIP_DURATION,
                      times: FLIP_SAND_TIMES,
                      repeat: Infinity,
                      ease: 'linear',
                    }
                  : M3E_MOTION.instant
              }
            />
          )}
        </g>

        {/* Bottom bulb sand */}
        <g clipPath={`url(#${bottomClipId})`}>
          {determinate ? (
            <motion.rect
              x={7}
              width={10}
              fill="currentColor"
              fillOpacity={0.9}
              stroke="none"
              initial={false}
              animate={{ y: bottomY, height: bottomHeight }}
              transition={M3E_MOTION.expressive.defaultSpatial}
            />
          ) : (
            <motion.rect
              x={7}
              width={10}
              fill="currentColor"
              fillOpacity={FLIP_SAND_OPACITY}
              stroke="none"
              animate={
                flipCycle
                  ? { y: [19.5, 12.8, 12.8], height: [0, 6.7, 6.7] }
                  : { y: 15.5, height: 4 }
              }
              transition={
                flipCycle
                  ? {
                      duration: FLIP_DURATION,
                      times: FLIP_SAND_TIMES,
                      repeat: Infinity,
                      ease: 'linear',
                    }
                  : M3E_MOTION.instant
              }
            />
          )}
        </g>

        {/* Falling sand trickle through the waist */}
        {!reducedMotion && (!determinate || progress < 0.99) && (
          <motion.line
            x1={12}
            y1={11.8}
            x2={12}
            y2={19.4}
            strokeWidth={1.35}
            strokeDasharray="1.8 2.2"
            animate={
              flipCycle
                ? {
                    opacity: [0, 0.95, 0.95, 0, 0],
                    strokeDashoffset: [0, -8, -8],
                  }
                : { strokeDashoffset: [0, -8] }
            }
            transition={
              flipCycle
                ? {
                    opacity: {
                      duration: FLIP_DURATION,
                      times: FLIP_TRICKLE_TIMES,
                      repeat: Infinity,
                      ease: 'linear',
                    },
                    strokeDashoffset: {
                      duration: FLIP_DURATION,
                      times: [0, 0.43, 1],
                      repeat: Infinity,
                      ease: 'linear',
                    },
                  }
                : {
                    duration: 0.9,
                    repeat: Infinity,
                    ease: 'linear',
                  }
            }
          />
        )}

        {/* Hourglass caps & glass bulbs */}
        <path d="M7 4.25h10M7 19.75h10" />
        <path d={HOURGLASS_TOP_PATH} />
        <path d={HOURGLASS_BOTTOM_PATH} />
      </motion.g>
    </motion.svg>
  )
}

export function ActivityEntryButton({
  label,
  expanded,
  running,
  value,
  count = 0,
  unread,
  className,
  ...props
}: ActivityEntryButtonProps) {
  const reducedMotion = Boolean(useReducedMotion())
  const glyphState: ActivityGlyphState = running
    ? 'running'
    : count > 0 || unread
      ? 'alert'
      : 'idle'

  return (
    <Button
      data-slot="activity-entry-button"
      data-activity-state={glyphState}
      icon
      variant="basic"
      size="sm"
      aria-label={label}
      aria-expanded={expanded}
      className={cn(
        'relative overflow-visible',
        expanded && 'bg-secondary-container text-on-secondary-container',
        className,
      )}
      {...props}
    >
      <span className="relative z-10 block size-5">
        <AnimatePresence mode="popLayout" initial={false}>
          {glyphState === 'running' ? (
            <HourglassSvg
              key="running"
              value={value}
              reducedMotion={reducedMotion}
            />
          ) : (
            <BellSvg
              key={glyphState}
              ringing={glyphState === 'alert'}
              reducedMotion={reducedMotion}
            />
          )}
        </AnimatePresence>
      </span>

      <AnimatePresence initial={false}>
        {count > 0 && (
          <motion.span
            key="count-badge"
            className="pointer-events-none absolute -end-1 top-0 z-10"
            initial={
              reducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.4 }
            }
            animate={{ opacity: 1, scale: 1 }}
            exit={reducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.4 }}
            transition={
              reducedMotion
                ? M3E_MOTION.instant
                : M3E_MOTION.expressive.fastSpatial
            }
          >
            <Badge variant="error" size="count">
              {count > 99 ? '99+' : count}
            </Badge>
          </motion.span>
        )}
        {count === 0 && unread && (
          <motion.span
            key="unread-dot"
            className="pointer-events-none absolute end-1 top-1 z-10"
            initial={
              reducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.4 }
            }
            animate={{ opacity: 1, scale: 1 }}
            exit={reducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.4 }}
            transition={
              reducedMotion
                ? M3E_MOTION.instant
                : M3E_MOTION.expressive.fastSpatial
            }
          >
            <BadgeDot variant="primary" />
          </motion.span>
        )}
      </AnimatePresence>
    </Button>
  )
}
